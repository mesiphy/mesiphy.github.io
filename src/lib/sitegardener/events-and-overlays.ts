import type {
  GoalFocusMode,
  LlmModeConfig,
  RecheckCondition,
} from './types.ts';
import { countVisibleChars, serializeArticleMarkdown } from './guardrails.ts';
import { CUSTOM_MARKDOWN_PRESET } from './sample-site.ts';
import { makeTrace } from './agent-engine.ts';
import { detectProactiveCrossPostHints } from './cross-post.ts';
import { buildContractExportBundle } from './storage.ts';
import { clearAiUsageStore } from './usage.ts';
import {
  fetchServerCapabilities,
  PA_SLASH_COMMANDS,
} from './pa-assistant.ts';
import {
  normalizeDisabledTools,
  PA_L2_TOOL_NAMES,
  PA_TOOL_REGISTRY,
} from './pa-tools-registry.ts';
import {
  getArticleRevisions,
  getPrimaryProposal,
  saveLlmPrefs,
  saveSessionCredentials,
  STORAGE_THEME,
  syncActivePaSession,
  type AppRuntimeContext,
  type AppState,
  type InboxFilterKind,
} from './app-state.ts';
import { MODEL_PRESETS } from './views-main.ts';
import type { ArticleActions } from './article-actions.ts';
import type { PaController } from './pa-controller.ts';
import { downloadTextFile, nowStamp } from './ui-utils.ts';

/**
 * 纯局部 DOM 切换「使用与消耗 >」子卡显隐：
 * 绝不调用 render() 与 schedulePersist()，彻底消除悬停整页重绘与闪烁。
 */
export function toggleUsageSubcardDom(root: HTMLElement, open: boolean): void {
  const subcard = root.querySelector<HTMLElement>('.sg-usage-subcard');
  if (subcard) {
    subcard.classList.toggle('is-open', open);
    subcard.classList.toggle('is-hidden', !open);
    subcard.setAttribute('aria-hidden', open ? 'false' : 'true');
  }
  const trigger = root.querySelector<HTMLElement>('#sg-usage-submenu-trigger');
  if (trigger) {
    trigger.classList.toggle('is-active', open);
    trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
}

/** 绑定侧栏与导入弹窗的本地 .md 文件点击选择与拖放上传 */
export function bindUploadDropzone(
  ctx: Pick<AppRuntimeContext, 'showToast'>,
  articleActions: Pick<ArticleActions, 'ingestUploadedMarkdown'>,
): void {
  const zones = [
    document.getElementById('sg-upload-zone'),
    document.getElementById('sg-modal-upload-zone'),
  ].filter((el): el is HTMLElement => Boolean(el));
  const fileInput = document.getElementById('sg-md-file-input') as HTMLInputElement | null;

  const handleFile = (file: File | undefined): void => {
    if (!file) return;
    if (!/\.(md|markdown|txt)$/i.test(file.name)) {
      ctx.showToast('请上传 .md 或 .markdown 格式文件。');
      return;
    }
    void file.text().then((text) => {
      articleActions.ingestUploadedMarkdown(text, file.name);
    });
  };

  if (fileInput) {
    fileInput.addEventListener('change', () => {
      handleFile(fileInput.files?.[0]);
      fileInput.value = '';
    });
  }

  for (const zone of zones) {
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('is-dragover');
    });
    zone.addEventListener('dragleave', () => {
      zone.classList.remove('is-dragover');
    });
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('is-dragover');
      handleFile(e.dataTransfer?.files?.[0]);
    });
  }
}

/** 绑定全站事件委托、AGY 划词批注浮层、悬停子卡切换与键盘导航 */
export function bindAllEventsAndOverlays(
  ctx: AppRuntimeContext,
  articleActions: ArticleActions,
  paController: PaController,
): void {
  const { root, getState, render, showToast } = ctx;

  // =========================================================================
  // AGY 风格划词标注与行内注释浮层（独立挂载在 body 上，绝不打断原生选区高亮）
  // =========================================================================
  let activeAnnDraft: { quote: string; locationLabel: string; x: number; y: number } | null = null;

  document.getElementById('sg-sel-trigger')?.remove();
  document.getElementById('sg-ann-popover')?.remove();

  const selTrigger = document.createElement('button');
  selTrigger.type = 'button';
  selTrigger.id = 'sg-sel-trigger';
  selTrigger.className = 'sg-sel-trigger';
  selTrigger.hidden = true;
  selTrigger.textContent = '+ 添加批注';
  document.body.appendChild(selTrigger);

  const annPopover = document.createElement('div');
  annPopover.id = 'sg-ann-popover';
  annPopover.className = 'sg-ann-popover';
  annPopover.hidden = true;
  annPopover.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;">
      <strong id="sg-ann-loc">添加定位批注</strong>
      <button type="button" class="sg-btn ghost sm" id="sg-ann-close">取消</button>
    </div>
    <div id="sg-ann-quote" class="sg-ann-quote-box"></div>
    <div class="sg-chip-row">
      <button type="button" class="sg-chip" data-ann-quick="去掉 AI 腔，换平实克制口吻">去 AI 腔</button>
      <button type="button" class="sg-chip" data-ann-quick="精简这句表达，更凝练">精简这句</button>
      <button type="button" class="sg-chip" data-ann-quick="加粗强调这句">加粗强调</button>
    </div>
    <input id="sg-ann-input" class="sg-input" placeholder="写下针对这段话的修改注释（Enter 添加）…" />
    <div style="display:flex;justify-content:flex-end;gap:6px;">
      <button type="button" class="sg-btn primary sm" id="sg-ann-submit">加入批注</button>
    </div>
  `;
  document.body.appendChild(annPopover);

  function hideSelectionTrigger(): void {
    selTrigger.hidden = true;
  }

  function closeAnnPopover(): void {
    annPopover.hidden = true;
    activeAnnDraft = null;
  }

  function openAnnPopover(
    quote: string,
    locationLabel: string,
    clientX: number,
    clientY: number,
  ): void {
    hideSelectionTrigger();
    const cleaned = quote.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!cleaned) return;
    activeAnnDraft = { quote: cleaned, locationLabel, x: clientX, y: clientY };

    const locEl = document.getElementById('sg-ann-loc');
    const quoteEl = document.getElementById('sg-ann-quote');
    const inputEl = document.getElementById('sg-ann-input') as HTMLInputElement | null;
    if (locEl) locEl.textContent = `批注 · ${locationLabel}`;
    if (quoteEl) quoteEl.textContent = `“${cleaned}”`;
    if (inputEl) inputEl.value = '';

    annPopover.hidden = false;
    const popW = 370;
    const popH = 210;
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, clientX - popW / 2));
    const top =
      clientY + 14 + popH > window.innerHeight
        ? Math.max(12, clientY - popH - 12)
        : Math.max(12, clientY + 14);
    annPopover.style.left = `${left}px`;
    annPopover.style.top = `${top}px`;
    window.setTimeout(() => inputEl?.focus(), 10);
  }

  function commitActiveAnnotation(): void {
    if (!activeAnnDraft) return;
    const inputEl = document.getElementById('sg-ann-input') as HTMLInputElement | null;
    const comment = inputEl?.value.trim() ?? '';
    if (!comment) {
      showToast('请输入批注说明或点上方快捷选项。');
      inputEl?.focus();
      return;
    }
    const state = getState();
    const art = state.articles.find((a) => a.id === state.selectedArticleId);
    if (!art) return;
    state.annotations.push({
      id: `ann-${Date.now()}-${state.annotations.length + 1}`,
      articleId: art.id,
      revisionId: state.diffTargetRevId,
      quote: activeAnnDraft.quote,
      locationLabel: activeAnnDraft.locationLabel,
      comment,
    });
    closeAnnPopover();
    window.getSelection()?.removeAllRanges();
    render();
    showToast('已加入批注，可继续标注或直接发送。');
  }

  selTrigger.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
  selTrigger.addEventListener('click', () => {
    if (!activeAnnDraft) return;
    openAnnPopover(
      activeAnnDraft.quote,
      activeAnnDraft.locationLabel,
      activeAnnDraft.x,
      activeAnnDraft.y,
    );
  });

  annPopover.addEventListener('click', (e) => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    if (t.id === 'sg-ann-close') {
      closeAnnPopover();
      return;
    }
    if (t.id === 'sg-ann-submit') {
      commitActiveAnnotation();
      return;
    }
    const quick = t.closest<HTMLElement>('[data-ann-quick]');
    if (quick?.dataset.annQuick) {
      const inputEl = document.getElementById('sg-ann-input') as HTMLInputElement | null;
      if (inputEl) {
        inputEl.value = quick.dataset.annQuick;
        inputEl.focus();
      }
    }
  });

  annPopover.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      commitActiveAnnotation();
    } else if (e.key === 'Escape') {
      closeAnnPopover();
    }
  });

  // 划词监听：在 Git Diff 代码区或阅读预览正文划选任意文本即弹出 AGY 同款「+ 添加批注」
  document.addEventListener('mouseup', (e) => {
    const state = getState();
    const t = e.target as HTMLElement | null;
    if (t?.closest('#sg-sel-trigger') || t?.closest('#sg-ann-popover')) return;
    if (state.activeView !== 'article' || state.articleTab === 'edit') {
      hideSelectionTrigger();
      return;
    }

    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? '';
    if (!sel || sel.isCollapsed || text.length < 2 || text.length > 260) {
      hideSelectionTrigger();
      return;
    }

    const anchorEl =
      sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode?.parentElement;
    const inDiff = anchorEl?.closest('.sg-diff-table');
    const inPreview = anchorEl?.closest('.sg-hh-article');
    if (!inDiff && !inPreview) {
      hideSelectionTrigger();
      return;
    }

    const locNode =
      anchorEl?.closest<HTMLElement>('[data-ann-loc]') ??
      anchorEl?.closest<HTMLElement>('[data-ann-block-label]');
    const locationLabel =
      locNode?.dataset.annLoc ??
      locNode?.dataset.annBlockLabel ??
      (inDiff ? 'Git Diff 选区' : '文章选区');

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const x = Math.max(70, Math.min(window.innerWidth - 70, rect.left + rect.width / 2));
    const y = Math.max(44, rect.top - 8);
    activeAnnDraft = { quote: text, locationLabel, x, y: rect.bottom };
    selTrigger.style.left = `${x}px`;
    selTrigger.style.top = `${y}px`;
    selTrigger.hidden = false;
  });

  document.addEventListener('mousedown', (e) => {
    const state = getState();
    const t = e.target as HTMLElement | null;
    if (!t?.closest('#sg-sel-trigger')) {
      hideSelectionTrigger();
    }
    if (
      !annPopover.hidden &&
      !t?.closest('#sg-ann-popover') &&
      !t?.closest('[data-quick-ann-quote]')
    ) {
      closeAnnPopover();
    }
    if (
      state.modelMenuOpen &&
      !t?.closest('#sg-model-popover') &&
      !t?.closest('#sg-model-menu-btn')
    ) {
      state.modelMenuOpen = false;
      state.usageSubmenuOpen = false;
      render();
    }
    if (
      state.paSlashMenuForced &&
      !t?.closest('#sg-pa-slash-menu') &&
      !t?.closest('#sg-pa-cmd-btn') &&
      !t?.closest('#sg-pa-input')
    ) {
      state.paSlashMenuForced = false;
      paController.syncPaSlashMenuDom();
      const cmdBtn = document.getElementById('sg-pa-cmd-btn');
      cmdBtn?.classList.remove('is-active');
    }
  });

  // 鼠标悬停到「使用与消耗 >」时局部切换 .is-open/.is-hidden，绝不调用 render() 与 schedulePersist()
  root.addEventListener('mouseover', (e) => {
    const state = getState();
    if (!state.modelMenuOpen) return;
    const t = e.target as HTMLElement | null;
    if (!t) return;
    if (t.closest('#sg-usage-submenu-trigger')) {
      if (!state.usageSubmenuOpen) {
        state.usageSubmenuOpen = true;
        toggleUsageSubcardDom(root, true);
      }
    } else if (
      state.usageSubmenuOpen &&
      t.closest('#sg-model-popover') &&
      !t.closest('.sg-usage-subcard') &&
      !t.closest('#sg-usage-submenu-trigger')
    ) {
      if (
        t.closest('[data-action="switch-llm-mode"]') ||
        t.closest('[data-pick-model-preset]') ||
        t.closest('[aria-label="快捷模型预设"]') ||
        t.closest('.sg-popover-foot')
      ) {
        state.usageSubmenuOpen = false;
        toggleUsageSubcardDom(root, false);
      }
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const state = getState();
      hideSelectionTrigger();
      closeAnnPopover();
      let needRender = false;
      if (state.modelMenuOpen) {
        state.modelMenuOpen = false;
        state.usageSubmenuOpen = false;
        needRender = true;
      }
      if (state.paSlashMenuForced) {
        state.paSlashMenuForced = false;
        paController.syncPaSlashMenuDom();
      }
      if (state.pasteModalOpen) {
        state.pasteModalOpen = false;
        needRender = true;
      }
      if (state.settingsOpen) {
        state.settingsOpen = false;
        needRender = true;
      }
      if (state.prModalArticleId) {
        state.prModalArticleId = null;
        needRender = true;
      }
      if (needRender) {
        render();
      }
    }
  });

  // 下拉选择与勾选变更事件
  root.addEventListener('change', (event) => {
    const state = getState();
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.dataset.toggleReminder) {
      paController.toggleReminderDone(target.dataset.toggleReminder);
      return;
    }
    if (target.dataset.togglePaTool) {
      const toolName = target.dataset.togglePaTool;
      const spec = PA_TOOL_REGISTRY.find((t) => t.name === toolName);
      if (!spec) return;
      const checked = (target as HTMLInputElement).checked;
      const nextSet = new Set(normalizeDisabledTools(state.disabledPaTools));
      if (checked) {
        nextSet.delete(toolName);
      } else {
        nextSet.add(toolName);
      }
      state.disabledPaTools = normalizeDisabledTools([...nextSet]);
      state.traces.push(
        makeTrace(
          state.cycle,
          checked ? 'info' : 'warn',
          'HUMAN',
          `[工具权限] ${checked ? '启用' : '禁用'} PA 工具「${spec.label}」（${spec.name}），当前可用 ${PA_TOOL_REGISTRY.length - state.disabledPaTools.length}/${PA_TOOL_REGISTRY.length}。`,
        ),
      );
      render();
      showToast(
        checked
          ? `已启用「${spec.label}」（${spec.name}）。`
          : `已禁用「${spec.label}」（${spec.name}），网关与本地执行均已拦截。`,
      );
      return;
    }
    if (target.id === 'sg-pa-session-select') {
      paController.switchPaSession((target as HTMLSelectElement).value);
      return;
    }
    if (target.id === 'sg-artifact-select') {
      state.artifactArticleId = (target as HTMLSelectElement).value;
      render();
      return;
    }
    if (target.id === 'sg-pr-modal-lessons') {
      state.prModalIncludeLessons = (target as HTMLInputElement).checked;
      render();
      return;
    }
    if (target.id === 'sg-diff-base') {
      state.diffBaseRevId = (target as HTMLSelectElement).value;
      render();
    } else if (target.id === 'sg-diff-target') {
      const nextId = (target as HTMLSelectElement).value;
      state.diffTargetRevId = nextId;
      const rev = getArticleRevisions(state, state.selectedArticleId).find((r) => r.id === nextId);
      if (rev) {
        state.editorDraftText = rev.markdown;
        state.editorDirty = false;
      }
      render();
    } else if (target.id === 'sg-composer-remember') {
      state.composerRemember = (target as HTMLInputElement).checked;
    } else if (target.id === 'sg-goal-focus') {
      state.goal.focusMode = (target as HTMLSelectElement).value as GoalFocusMode;
      articleActions.rescanCurrentCycle(`目标策略切换 · ${state.goal.focusMode}`);
    } else if (target.id === 'sg-goal-budget') {
      const n = Number((target as HTMLSelectElement).value);
      if (Number.isFinite(n) && n >= 1) {
        state.goal.weeklyAttentionBudget = n;
        articleActions.rescanCurrentCycle(`注意力预算调整 · 每轮最多推呈 ${n} 项`);
      }
    }
  });

  // 编辑器与中下部对话框实时输入追踪（不重绘 DOM，保持输入法与光标稳定）
  root.addEventListener('input', (event) => {
    const state = getState();
    const target = event.target as HTMLElement | null;
    if (target?.id === 'sg-md-editor') {
      state.editorDraftText = (target as HTMLTextAreaElement).value;
      state.editorDirty = true;
    } else if (target?.id === 'sg-new-lesson-input') {
      state.newLessonInput = (target as HTMLInputElement).value;
    } else if (target?.id === 'sg-pr-modal-title') {
      state.prModalTitle = (target as HTMLInputElement).value;
    } else if (target?.id === 'sg-composer-input') {
      state.composerText = (target as HTMLTextAreaElement).value;
      const sendBtn = document.getElementById('sg-composer-send') as HTMLButtonElement | null;
      if (sendBtn) {
        const hasAnns = state.annotations.some((a) => a.articleId === state.selectedArticleId);
        sendBtn.disabled = state.busyRedo || (!hasAnns && state.composerText.trim().length === 0);
      }
    } else if (target?.id === 'sg-pa-input') {
      state.paInput = (target as HTMLTextAreaElement).value;
      if (state.paInput.trim().length > 0) {
        state.paSlashMenuForced = false;
      }
      state.paSlashMenuIndex = 0;
      paController.syncPaSlashMenuDom();
      paController.syncPaSendButtonDom();
    }
  });

  // 中下部对话框快捷发送与 PA 斜杠命令键盘导航
  root.addEventListener('keydown', (event) => {
    const state = getState();
    const target = event.target as HTMLElement | null;
    if (target?.id === 'sg-pa-input') {
      const visibleCmds = paController.getVisiblePaSlashCommands();
      if (visibleCmds.length > 0 && !event.isComposing) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          state.paSlashMenuIndex = (state.paSlashMenuIndex + 1) % visibleCmds.length;
          paController.syncPaSlashMenuDom();
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          state.paSlashMenuIndex =
            (state.paSlashMenuIndex - 1 + visibleCmds.length) % visibleCmds.length;
          paController.syncPaSlashMenuDom();
          return;
        }
        if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
          event.preventDefault();
          const chosen = visibleCmds[state.paSlashMenuIndex] ?? visibleCmds[0];
          if (chosen) paController.applyPaSlashSelection(chosen);
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          state.paSlashMenuForced = false;
          const slot = document.getElementById('sg-pa-slash-slot');
          if (slot) slot.innerHTML = '';
          return;
        }
      }
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.isComposing &&
        (!event.altKey || event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault();
        if (!state.paBusy && state.paInput.trim()) {
          void paController.submitPaMessage();
        }
        return;
      }
    }
    if (
      target?.id === 'sg-new-lesson-input' &&
      event.key === 'Enter' &&
      !event.isComposing
    ) {
      event.preventDefault();
      const text = ((target as HTMLInputElement).value ?? state.newLessonInput).trim();
      if (text && !state.busyRuleRegression) {
        state.newLessonInput = text;
        void articleActions.triggerRuleRegression({ candidateRule: text, scope: 'global' });
      }
      return;
    }
    if (
      target?.id === 'sg-composer-input' &&
      event.key === 'Enter' &&
      (event.metaKey || event.ctrlKey)
    ) {
      event.preventDefault();
      const art = state.articles.find((a) => a.id === state.selectedArticleId);
      if (!art || state.busyRedo) return;
      const anns = state.annotations.filter((a) => a.articleId === art.id);
      if (anns.length === 0 && !state.composerText.trim()) return;
      void articleActions.runAgentIteration(art.id, state.composerText, state.composerRemember, anns);
    }
  });

  // 点击事件委托（完整覆盖原有 40+ 动作与 M1 新增动作）
  root.addEventListener('click', (event) => {
    const state = getState();
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // 优先拦截右侧悬浮浮窗内的按钮操作，防止冒泡误触发整行文章跳转
    if (target.closest('[data-toggle-reminder]')) {
      return;
    }

    const delRemBtn = target.closest<HTMLElement>('[data-remove-reminder]');
    if (delRemBtn?.dataset.removeReminder) {
      event.stopPropagation();
      paController.removeReminder(delRemBtn.dataset.removeReminder);
      return;
    }

    const discussPropBtn = target.closest<HTMLElement>('[data-pa-discuss-proposal]');
    if (discussPropBtn?.dataset.paDiscussProposal) {
      event.stopPropagation();
      const prop = state.proposals.find((p) => p.id === discussPropBtn.dataset.paDiscussProposal);
      if (prop) {
        paController.attachContextToPa({
          kind: 'proposal',
          id: prop.id,
          title: prop.title,
          summary: prop.evidence,
          articleId: prop.articleId,
        });
      }
      return;
    }

    const discussCpBtn = target.closest<HTMLElement>('[data-pa-discuss-crosspost]');
    if (discussCpBtn?.dataset.paDiscussCrosspost) {
      event.stopPropagation();
      const artId = discussCpBtn.dataset.paDiscussCrosspost;
      const hints = detectProactiveCrossPostHints({
        articles: state.articles,
        memoryLog: state.memoryLog,
        cachedReports: state.crossPostReportsByArticle,
      });
      const hint = hints.find((h) => h.articleId === artId);
      if (hint) {
        paController.attachContextToPa({
          kind: 'crosspost',
          id: `cp-${hint.articleId}`,
          title: `《${hint.articleTitle}》跨篇脉络呼应`,
          summary: `关联旧文：${hint.relatedTitles.map((t) => `《${t}》`).join('、')}（围绕 ${hint.sharedTopics.join('、')}）`,
          articleId: hint.articleId,
        });
      }
      return;
    }

    const discussRemBtn = target.closest<HTMLElement>('[data-pa-discuss-reminder]');
    if (discussRemBtn?.dataset.paDiscussReminder) {
      event.stopPropagation();
      const rem = state.reminders.find((r) => r.id === discussRemBtn.dataset.paDiscussReminder);
      if (rem) {
        paController.attachContextToPa({
          kind: 'reminder',
          id: rem.id,
          title: rem.title,
          summary: `长期提醒 · ${rem.cadence ?? '长期关注'}${rem.articleTitle ? ` · 关联《${rem.articleTitle}》` : ''}`,
          articleId: rem.articleId,
        });
      }
      return;
    }

    const discussPatrolBtn = target.closest<HTMLElement>('[data-pa-discuss-patrol]');
    if (discussPatrolBtn?.dataset.paDiscussPatrol) {
      event.stopPropagation();
      const item = state.patrolItems.find((p) => p.id === discussPatrolBtn.dataset.paDiscussPatrol);
      if (item) {
        const matchedLocal = state.articles.find(
          (a) => a.id === item.articleId || a.slug === item.articleId,
        );
        paController.attachContextToPa({
          kind: 'proposal',
          id: item.id,
          title: `[云端巡检] ${item.title}`,
          summary: item.evidence || item.whyNow,
          articleId: matchedLocal?.id,
        });
      }
      return;
    }

    const inboxFilterBtn = target.closest<HTMLElement>('[data-inbox-filter]');
    if (inboxFilterBtn?.dataset.inboxFilter) {
      state.inboxFilter = inboxFilterBtn.dataset.inboxFilter as InboxFilterKind;
      render();
      return;
    }

    const drawerTabBtn = target.closest<HTMLElement>('[data-drawer-tab]');
    if (drawerTabBtn?.dataset.drawerTab) {
      const nextTab = drawerTabBtn.dataset.drawerTab === 'artifact' ? 'artifact' : 'inbox';
      state.drawerTab = nextTab;
      render();
      return;
    }

    const artifactApplyBtn = target.closest<HTMLElement>('[data-artifact-apply]');
    if (artifactApplyBtn?.dataset.artifactApply) {
      const artId = artifactApplyBtn.dataset.artifactApply;
      const revs = getArticleRevisions(state, artId);
      const latest = revs.at(-1);
      if (latest && latest.guardrailPassed) {
        articleActions.applyRevisionToArticle(artId, latest);
      }
      return;
    }

    const artifactPrBtn = target.closest<HTMLElement>('[data-artifact-pr]');
    if (artifactPrBtn?.dataset.artifactPr) {
      articleActions.openDraftPrModal(artifactPrBtn.dataset.artifactPr);
      return;
    }

    const artifactFullBtn = target.closest<HTMLElement>('[data-artifact-fullscreen]');
    if (artifactFullBtn?.dataset.artifactFullscreen) {
      articleActions.openArticle(artifactFullBtn.dataset.artifactFullscreen, 'diff');
      return;
    }

    const scopeOnceBtn = target.closest<HTMLElement>('[data-pa-scope-once]');
    if (scopeOnceBtn?.dataset.paScopeOnce) {
      paController.markMessageScopeOnce(scopeOnceBtn.dataset.paScopeOnce);
      return;
    }

    const promoteRuleBtn = target.closest<HTMLElement>('[data-pa-promote-rule]');
    if (promoteRuleBtn?.dataset.paPromoteRule) {
      void paController.promoteMessageToLongTermRule(promoteRuleBtn.dataset.paPromoteRule);
      return;
    }

    const refreshPrBtn = target.closest<HTMLElement>('[data-refresh-pr-status]');
    if (refreshPrBtn?.dataset.refreshPrStatus) {
      const prNum = Number(refreshPrBtn.dataset.refreshPrStatus);
      const artId = refreshPrBtn.dataset.prArticleId;
      void articleActions.refreshDraftPrStatus(prNum, artId);
      return;
    }

    const dlPrPatchBtn = target.closest<HTMLElement>('[data-download-pr-patch]');
    if (dlPrPatchBtn?.dataset.downloadPrPatch) {
      articleActions.downloadArticlePatch(dlPrPatchBtn.dataset.downloadPrPatch);
      return;
    }

    const modelPresetBtn = target.closest<HTMLElement>('[data-pick-model-preset]');
    if (modelPresetBtn?.dataset.pickModelPreset) {
      const preset = MODEL_PRESETS.find((p) => p.id === modelPresetBtn.dataset.pickModelPreset);
      if (!preset) return;
      if (preset.mode === 'auto') {
        state.llmConfig.mode = 'auto';
        saveLlmPrefs(state.llmConfig);
        state.modelMenuOpen = false;
        state.usageSubmenuOpen = false;
        render();
        showToast(
          state.llmConfig.serverAvailable
            ? `已切回托管模型：${state.llmConfig.serverModel}`
            : '已切回托管自动模式。',
        );
      } else {
        if (preset.baseUrl) state.llmConfig.customBaseUrl = preset.baseUrl;
        if (preset.model) state.llmConfig.customModel = preset.model;
        if (state.llmConfig.customApiKey.trim()) {
          state.llmConfig.mode = 'custom';
          saveLlmPrefs(state.llmConfig);
          state.modelMenuOpen = false;
          state.usageSubmenuOpen = false;
          render();
          showToast(`已切换自有 Key 模型预设：${preset.label}`);
        } else {
          state.modelMenuOpen = false;
          state.usageSubmenuOpen = false;
          state.settingsOpen = true;
          render();
          showToast(`已预填 ${preset.label}（${preset.hint}），请补充 API Key 后保存。`);
        }
      }
      return;
    }

    const pickCmdBtn = target.closest<HTMLElement>('[data-pa-pick-cmd]');
    if (pickCmdBtn?.dataset.paPickCmd) {
      const spec = PA_SLASH_COMMANDS.find((c) => c.command === pickCmdBtn.dataset.paPickCmd);
      if (spec) paController.applyPaSlashSelection(spec);
      return;
    }

    const quickCmdBtn = target.closest<HTMLElement>('[data-pa-quick-cmd]');
    if (quickCmdBtn?.dataset.paQuickCmd) {
      const spec = PA_SLASH_COMMANDS.find((c) => c.command === quickCmdBtn.dataset.paQuickCmd);
      if (spec) paController.applyPaSlashSelection(spec);
      return;
    }

    const quickSendBtn = target.closest<HTMLElement>('[data-pa-quick-send]');
    if (quickSendBtn?.dataset.paQuickSend) {
      void paController.submitPaMessage(quickSendBtn.dataset.paQuickSend);
      return;
    }

    const execActBtn = target.closest<HTMLElement>('[data-pa-exec-act]');
    if (execActBtn?.dataset.paExecAct && execActBtn.dataset.paExecMsg) {
      void paController.executePaAction(execActBtn.dataset.paExecMsg, execActBtn.dataset.paExecAct);
      return;
    }

    const ruleNarrowBtn = target.closest<HTMLElement>('[data-pa-rule-narrow]');
    if (ruleNarrowBtn?.dataset.paRuleNarrow) {
      paController.handlePaRuleCheckDecision(ruleNarrowBtn.dataset.paRuleNarrow, 'narrow');
      return;
    }

    const ruleCandBtn = target.closest<HTMLElement>('[data-pa-rule-candidate]');
    if (ruleCandBtn?.dataset.paRuleCandidate) {
      paController.handlePaRuleCheckDecision(ruleCandBtn.dataset.paRuleCandidate, 'candidate');
      return;
    }

    const ruleDismissBtn = target.closest<HTMLElement>('[data-pa-rule-dismiss]');
    if (ruleDismissBtn?.dataset.paRuleDismiss) {
      paController.handlePaRuleCheckDecision(ruleDismissBtn.dataset.paRuleDismiss, 'dismiss');
      return;
    }

    const openCrossEl = target.closest<HTMLElement>('[data-open-crosspost]');
    if (openCrossEl?.dataset.openCrosspost) {
      articleActions.openArticle(openCrossEl.dataset.openCrosspost, 'crosspost');
      return;
    }

    const openArtEl = target.closest<HTMLElement>('[data-open-article]');
    if (openArtEl?.dataset.openArticle) {
      articleActions.openArticle(openArtEl.dataset.openArticle);
      return;
    }

    const tryPaToolEl = target.closest<HTMLElement>('[data-try-pa-tool]');
    if (tryPaToolEl?.dataset.tryPaTool) {
      const spec = PA_TOOL_REGISTRY.find((t) => t.name === tryPaToolEl.dataset.tryPaTool);
      if (!spec) return;
      if (state.disabledPaTools.includes(spec.name)) {
        showToast(`「${spec.label}」当前处于禁用状态，请先开启后再试。`);
        return;
      }
      state.activeView = 'goal';
      state.paInput = spec.samplePrompt;
      state.paSlashMenuForced = false;
      render();
      paController.focusPaInput(true);
      showToast(`已填入示例提问，按 Enter 即可实测「${spec.label}」。`);
      return;
    }

    const goalTabEl = target.closest<HTMLElement>('[data-goal-tab]');
    if (goalTabEl?.dataset.goalTab) {
      state.goalSubTab = goalTabEl.dataset.goalTab as AppState['goalSubTab'];
      state.goalRawMode = false;
      render();
      return;
    }

    const artTabEl = target.closest<HTMLElement>('[data-article-tab]');
    if (artTabEl?.dataset.articleTab) {
      const nextTab = artTabEl.dataset.articleTab as AppState['articleTab'];
      if (state.articleTab === 'edit' && nextTab === 'diff' && state.editorDirty) {
        articleActions.commitEditorDraftToRevision();
        return;
      }
      if (nextTab === 'edit') {
        const rev = getArticleRevisions(state, state.selectedArticleId).find(
          (r) => r.id === state.diffTargetRevId,
        );
        if (rev && !state.editorDirty) {
          state.editorDraftText = rev.markdown;
        }
      }
      state.articleTab = nextTab;
      render();
      if (nextTab === 'slop' && !state.slopReportsByArticle[state.selectedArticleId]) {
        void articleActions.triggerAiSlopReview(state.selectedArticleId);
      } else if (
        nextTab === 'crosspost' &&
        !state.crossPostReportsByArticle[state.selectedArticleId]
      ) {
        void articleActions.triggerCrossPostCheck(state.selectedArticleId, false);
      }
      return;
    }

    const pickRevEl = target.closest<HTMLElement>('[data-pick-rev]');
    if (pickRevEl?.dataset.pickRev) {
      const revId = pickRevEl.dataset.pickRev;
      const revs = getArticleRevisions(state, state.selectedArticleId);
      const idx = revs.findIndex((r) => r.id === revId);
      if (idx !== -1) {
        state.diffTargetRevId = revs[idx].id;
        state.diffBaseRevId = idx > 0 ? revs[idx - 1].id : revs[0].id;
        state.editorDraftText = revs[idx].markdown;
        state.editorDirty = false;
        state.articleTab = 'diff';
        render();
      }
      return;
    }

    const quickAnnBtn = target.closest<HTMLElement>('[data-quick-ann-quote]');
    if (quickAnnBtn?.dataset.quickAnnQuote) {
      const rect = quickAnnBtn.getBoundingClientRect();
      openAnnPopover(
        quickAnnBtn.dataset.quickAnnQuote,
        quickAnnBtn.dataset.quickAnnLoc ?? '选定位置',
        rect.left,
        rect.bottom,
      );
      return;
    }

    const delAnnBtn = target.closest<HTMLElement>('[data-del-ann]');
    if (delAnnBtn?.dataset.delAnn) {
      state.annotations = state.annotations.filter((a) => a.id !== delAnnBtn.dataset.delAnn);
      render();
      return;
    }

    const toggleLessonBtn = target.closest<HTMLElement>('[data-toggle-lesson-status]');
    if (toggleLessonBtn?.dataset.toggleLessonStatus) {
      const lid = toggleLessonBtn.dataset.toggleLessonStatus;
      const found = state.lessons.find((l) => l.id === lid);
      if (found) {
        if (found.status === 'confirmed') {
          found.status = 'candidate';
          state.traces.push(makeTrace(state.cycle, 'info', 'HUMAN', `已将偏好 [${lid}] 降为待观察案例。`));
          render();
          showToast(`${lid} 已降为待观察案例。`);
        } else {
          void articleActions.triggerRuleRegression({
            candidateRule: found.rule,
            scope: found.scope,
            explicitTerms: found.bannedTerms,
            targetLessonId: found.id,
          });
        }
      }
      return;
    }

    const cpBothBtn = target.closest<HTMLElement>('[data-cp-apply-both]');
    if (cpBothBtn?.dataset.cpApplyBoth) {
      articleActions.applyCrossPostPatchAction(
        state.selectedArticleId,
        cpBothBtn.dataset.cpApplyBoth,
        'both',
      );
      return;
    }

    const cpForwardBtn = target.closest<HTMLElement>('[data-cp-apply-forward]');
    if (cpForwardBtn?.dataset.cpApplyForward) {
      articleActions.applyCrossPostPatchAction(
        state.selectedArticleId,
        cpForwardBtn.dataset.cpApplyForward,
        'forward-only',
      );
      return;
    }

    const cpDismissBtn = target.closest<HTMLElement>('[data-cp-dismiss]');
    if (cpDismissBtn?.dataset.cpDismiss) {
      articleActions.dismissCrossPostInsight(state.selectedArticleId, cpDismissBtn.dataset.cpDismiss);
      return;
    }

    const answerAmbBtn = target.closest<HTMLElement>('[data-answer-ambiguity]');
    if (answerAmbBtn?.dataset.answerAmbiguity) {
      const optId = answerAmbBtn.dataset.answerAmbiguity;
      const curArt = state.articles.find((a) => a.id === state.selectedArticleId);
      const prop = curArt ? getPrimaryProposal(state, curArt.id) : undefined;
      const opt = prop?.ambiguity?.options.find((o) => o.id === optId);
      if (curArt && prop?.ambiguity && opt) {
        prop.ambiguity.answeredOptionId = opt.id;
        state.traces.push(
          makeTrace(
            state.cycle,
            'pass',
            'HUMAN',
            `[歧义拍板] 《${curArt.frontmatter.title}》选择「${opt.label}」，从断点继续修订。`,
          ),
        );
        void articleActions.runAgentIteration(curArt.id, opt.resolvedInstruction, false, []);
      }
      return;
    }

    const applySlopBtn = target.closest<HTMLElement>('[data-apply-slop]');
    if (applySlopBtn?.dataset.applySlop) {
      articleActions.applySlopSuggestion(state.selectedArticleId, applySlopBtn.dataset.applySlop);
      return;
    }

    const dismissSlopBtn = target.closest<HTMLElement>('[data-dismiss-slop]');
    if (dismissSlopBtn?.dataset.dismissSlop) {
      articleActions.dismissSlopFlagAsAllowed(
        state.selectedArticleId,
        dismissSlopBtn.dataset.dismissSlop,
      );
      return;
    }

    const removeLessonBtn = target.closest<HTMLElement>('[data-remove-lesson]');
    if (removeLessonBtn?.dataset.removeLesson) {
      const lid = removeLessonBtn.dataset.removeLesson;
      state.lessons = state.lessons.filter((l) => l.id !== lid);
      state.traces.push(makeTrace(state.cycle, 'info', 'HUMAN', `已从长期偏好中移除 [${lid}]。`));
      render();
      showToast(`已移除偏好 ${lid}。`);
      return;
    }

    const actionEl = target.closest<HTMLElement>('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (
      (action === 'close-paste-backdrop' ||
        action === 'close-settings-backdrop' ||
        action === 'close-pr-modal-backdrop') &&
      target !== actionEl
    ) {
      return;
    }

    const currentArticle = state.articles.find((a) => a.id === state.selectedArticleId);
    const currentRevs = currentArticle ? getArticleRevisions(state, currentArticle.id) : [];
    const targetRev = currentRevs.find((r) => r.id === state.diffTargetRevId) ?? currentRevs.at(-1);

    switch (action) {
      case 'go-goal':
        state.activeView = 'goal';
        render();
        break;
      case 'toggle-pa-drawer':
        state.paDrawerOpen = !state.paDrawerOpen;
        render();
        break;
      case 'prefill-remind':
        state.paInput = '/remind ';
        state.paSlashMenuForced = false;
        render();
        paController.focusPaInput();
        break;
      case 'clear-pa-ref':
        state.paAttachedContext = null;
        render();
        paController.focusPaInput();
        break;
      case 'toggle-pa-slash-menu': {
        const currentVisible = paController.getVisiblePaSlashCommands();
        if (currentVisible.length > 0 && state.paSlashMenuForced) {
          state.paSlashMenuForced = false;
        } else {
          state.paSlashMenuForced = true;
          state.paSlashMenuIndex = 0;
        }
        paController.syncPaSlashMenuDom();
        const cmdBtn = document.getElementById('sg-pa-cmd-btn');
        cmdBtn?.classList.toggle('is-active', paController.getVisiblePaSlashCommands().length > 0);
        paController.focusPaInput();
        break;
      }
      case 'clear-pa-chat':
        paController.stopPaGeneration(true);
        state.paMessages = [];
        state.paAttachedContext = null;
        syncActivePaSession(state);
        render();
        showToast('已清空当前对话（长期提醒与规则记忆均完整保留）。');
        break;
      case 'submit-pa':
        void paController.submitPaMessage();
        break;
      case 'stop-pa':
        paController.stopPaGeneration();
        break;
      case 'pa-new-session':
        paController.createNewPaSession();
        break;
      case 'pa-rename-session': {
        const cur = state.paSessions.find((s) => s.id === state.activePaSessionId);
        const nextTitle = window.prompt('重命名当前对话会话', cur?.title ?? '当前对话');
        if (nextTitle && nextTitle.trim()) {
          paController.renamePaSession(state.activePaSessionId, nextTitle);
        }
        break;
      }
      case 'pa-delete-session':
        paController.deletePaSession(state.activePaSessionId);
        break;
      case 'toggle-adopted-collapse':
        state.paAdoptedCollapsed = !state.paAdoptedCollapsed;
        break;
      case 'go-harness':
        state.activeView = 'harness';
        render();
        break;
      case 'open-pa-tools':
        state.activeView = 'harness';
        state.goalSubTab = 'tools';
        state.goalRawMode = false;
        render();
        break;
      case 'pa-tools-enable-all':
        state.disabledPaTools = [];
        state.traces.push(
          makeTrace(
            state.cycle,
            'info',
            'HUMAN',
            `[工具权限] 已恢复启用全部 ${PA_TOOL_REGISTRY.length} 项 PA 工具。`,
          ),
        );
        render();
        showToast(`已恢复启用全部 ${PA_TOOL_REGISTRY.length} 项 PA 工具。`);
        break;
      case 'pa-tools-readonly-only':
        state.disabledPaTools = normalizeDisabledTools([...PA_L2_TOOL_NAMES]);
        state.traces.push(
          makeTrace(
            state.cycle,
            'warn',
            'HUMAN',
            `[工具权限] 已切换为仅只读模式：禁用全部 ${PA_L2_TOOL_NAMES.length} 项 L2 写入工具，仅保留 L0/L1 只读检索与分析。`,
          ),
        );
        render();
        showToast('已切换为仅只读模式（9 项 L2 写入工具均已禁用）。');
        break;
      case 'toggle-goal-raw':
        state.goalRawMode = !state.goalRawMode;
        render();
        break;
      case 'toggle-workspace-mode':
        articleActions.switchWorkspaceMode();
        break;
      case 'load-repo-lessons':
        articleActions.loadRepoBaselineLessons({ includeReminders: false });
        break;
      case 'rescan-site':
        articleActions.rescanCurrentCycle('手动触发 · 重新扫描全站');
        break;
      case 'next-cycle':
        articleActions.advanceNextCycle();
        break;
      case 'expand-draft': {
        const draft = state.articles.find((a) => a.id === 'goal-engineering-draft');
        if (!draft) break;
        draft.body +=
          '\n\n## 个人站运维实战案例（新增）\n\n' +
          '把这套目标工程搬进自己的 Astro 个人站 tzujan.me 之后，最明显的体感变化是「护栏必须落在确定性脚本里，而不是写在 Prompt 的求情句子里」。当巡检扫描出悬空双链与旧域名残留时，如果只告诉模型把死链数降到零，它最省事的捷径往往是直接删掉整段延伸阅读；只有把最大正文删减比例、禁止改写原始发布日期、保留二级标题历史锚点写进程序化校验器，再把人工审阅时对克制文风的批注沉淀成 LESSONS.md，并让已确认的风格规则自动升格为硬拦截护栏，Agent 才能真正持续接管个人网站的日常维护，而不会越帮越忙。\n\n' +
          '更关键的是节奏控制：对于暂时不想公开的收件箱草稿，人不需要每次都重复拒绝。只要在暂缓时约定好重新检查的客观条件——比如满十四天，或者草稿补充了至少三百字的新材料——系统在条件未满足时保持静默，直到真正出现新证据再附带依据重新浮现。';
        draft.userModified = true;
        state.draftExpanded = true;
        delete state.publishReviewsByArticle[draft.id];
        delete state.crossPostReportsByArticle[draft.id];
        const revs = getArticleRevisions(state, draft.id);
        revs.push({
          id: `${draft.id}-v${revs.length}`,
          versionNumber: revs.length,
          label: '作者补充 +380 字',
          source: 'manual-edit',
          summary: '草稿新增实战案例，触发字数唤醒阈值',
          cycle: state.cycle + 1,
          timestamp: nowStamp(),
          markdown: serializeArticleMarkdown(draft.frontmatter, draft.body),
          frontmatter: { ...draft.frontmatter, tags: [...draft.frontmatter.tags] },
          body: draft.body,
          guardrailPassed: true,
          violations: [],
          checks: [],
          injectedLessonIds: [],
        });
        articleActions.advanceNextCycle('事件触发 · 暂缓草稿增写 380 字满足唤醒条件', 0);
        break;
      }
      case 'load-sample-upload':
        articleActions.ingestUploadedMarkdown(CUSTOM_MARKDOWN_PRESET, 'agent-blog-pitfalls.md');
        break;
      case 'open-paste':
        state.pasteModalOpen = true;
        render();
        break;
      case 'close-paste':
      case 'close-paste-backdrop':
        state.pasteModalOpen = false;
        render();
        break;
      case 'fill-paste-preset': {
        state.pasteDraftText = CUSTOM_MARKDOWN_PRESET;
        const ta = document.getElementById('sg-paste-input') as HTMLTextAreaElement | null;
        if (ta) ta.value = CUSTOM_MARKDOWN_PRESET;
        break;
      }
      case 'submit-paste': {
        const ta = document.getElementById('sg-paste-input') as HTMLTextAreaElement | null;
        const raw = ta?.value.trim() ?? '';
        if (!raw) {
          showToast('请先粘贴 Markdown 内容。');
          break;
        }
        state.pasteDraftText = raw;
        articleActions.ingestUploadedMarkdown(raw, 'pasted-draft.md');
        break;
      }
      case 'toggle-all-published':
        state.showAllPublished = !state.showAllPublished;
        render();
        break;
      case 'run-slop-review':
        if (currentArticle) {
          void articleActions.triggerAiSlopReview(currentArticle.id);
        }
        break;
      case 'rerun-publish-review':
        if (currentArticle) {
          void articleActions.triggerPublishReview(currentArticle.id, true);
        }
        break;
      case 'rerun-crosspost':
        if (currentArticle) {
          void articleActions.triggerCrossPostCheck(currentArticle.id, true);
        }
        break;
      case 'export-patch':
        articleActions.downloadArticlePatch(currentArticle?.id);
        break;
      case 'export-markdown':
        articleActions.downloadArticleMarkdown(currentArticle?.id);
        break;
      case 'copy-markdown':
        void articleActions.copyArticleMarkdown(currentArticle?.id);
        break;
      case 'submit-draft-pr':
        articleActions.openDraftPrModal(currentArticle?.id);
        break;
      case 'close-pr-modal':
      case 'close-pr-modal-backdrop':
        state.prModalArticleId = null;
        render();
        break;
      case 'confirm-submit-draft-pr': {
        const artId = state.prModalArticleId;
        if (!artId) break;
        const titleEl = document.getElementById('sg-pr-modal-title') as HTMLInputElement | null;
        const lessonsEl = document.getElementById('sg-pr-modal-lessons') as HTMLInputElement | null;
        const prTitle = titleEl?.value.trim() || state.prModalTitle;
        const includeLessons = lessonsEl ? lessonsEl.checked : state.prModalIncludeLessons;
        void articleActions.submitArticleDraftPr(artId, { prTitle, includeLessons });
        break;
      }
      case 'check-new-lesson': {
        const inputEl = document.getElementById('sg-new-lesson-input') as HTMLInputElement | null;
        const text = (inputEl?.value ?? state.newLessonInput).trim();
        if (!text) {
          showToast('请先输入一条想要校验并写入的规则。');
          break;
        }
        state.newLessonInput = text;
        void articleActions.triggerRuleRegression({
          candidateRule: text,
          scope: 'global',
        });
        break;
      }
      case 'accept-narrowed-rule': {
        const p = state.pendingRuleCheck;
        if (!p?.report.narrowedRuleSuggestion) break;
        const narrowedRule = p.report.narrowedRuleSuggestion;
        const narrowedScope = p.report.narrowedScopeSuggestion ?? 'voice-polish';
        const narrowedTerms = p.report.narrowedBannedTerms;
        const regNote = `经 Agent 回归收窄 · 避开 ${p.report.falsePositiveHits.length} 处旧文误伤`;
        if (p.targetLessonId) {
          const found = state.lessons.find((l) => l.id === p.targetLessonId);
          if (found) {
            found.rule = narrowedRule;
            found.scope = narrowedScope;
            found.bannedTerms = narrowedTerms;
            found.status = 'confirmed';
            found.regressionNote = regNote;
          }
          state.pendingRuleCheck = null;
          state.traces.push(
            makeTrace(state.cycle, 'pass', 'HUMAN', `[收窄固化] 已按回归建议收窄并固化 ${p.targetLessonId}。`),
          );
          render();
          showToast(`已采纳收窄版本并固化 ${p.targetLessonId}。`);
        } else {
          const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
          state.lessons.push({
            id: nextId,
            scope: narrowedScope,
            status: 'confirmed',
            rule: narrowedRule,
            bannedTerms: narrowedTerms,
            badExample: p.badExample,
            regressionNote: regNote,
            addedCycle: state.cycle,
            hitCount: 0,
          });
          state.pendingRuleCheck = null;
          state.newLessonInput = '';
          state.traces.push(
            makeTrace(state.cycle, 'pass', 'HUMAN', `[收窄固化] 已采纳回归收窄版规则写入 ${nextId}。`),
          );
          render();
          showToast(`已采纳收窄版本并安全写入 ${nextId}。`);
        }
        break;
      }
      case 'save-rule-as-candidate': {
        const p = state.pendingRuleCheck;
        if (!p) break;
        const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
        state.lessons.push({
          id: nextId,
          scope: p.report.scope,
          status: 'candidate',
          rule: p.report.candidateRule,
          badExample: p.badExample,
          regressionNote: `回归检出 ${p.report.falsePositiveHits.length} 处误伤风险 · 暂存待观察`,
          addedCycle: state.cycle,
          hitCount: 0,
        });
        state.pendingRuleCheck = null;
        state.newLessonInput = '';
        state.traces.push(
          makeTrace(state.cycle, 'info', 'HUMAN', `已将未通过硬回归的候选规则暂存为待观察 [${nextId}]。`),
        );
        render();
        showToast(`已降为「待观察」暂存为 ${nextId}（不会触发硬拦截）。`);
        break;
      }
      case 'dismiss-rule-check':
        state.pendingRuleCheck = null;
        render();
        break;
      case 'reset-circuit': {
        if (!currentArticle) break;
        const prop = getPrimaryProposal(state, currentArticle.id);
        if (prop) {
          prop.status = 'pending';
          prop.circuitBreakReason = undefined;
          state.traces.push(makeTrace(state.cycle, 'info', 'HUMAN', `已手动解除「${prop.title}」的熔断冻结态。`));
          render();
          showToast('已恢复重试，可重新修订或调整指令。');
        }
        break;
      }
      case 'export-contracts': {
        const bundle = buildContractExportBundle({
          goal: state.goal,
          guardrails: state.guardrails,
          lessons: state.lessons,
          memoryLog: state.memoryLog,
          reminders: state.reminders,
          cycle: state.cycle,
          currentDay: state.currentDay,
        });
        downloadTextFile('sitegardener-contracts.json', bundle, 'application/json;charset=utf-8');
        showToast('已导出外部状态契约包（含 GOAL.md / GUARDRAILS / LESSONS / MEMORY / REMINDERS）。');
        break;
      }
      case 'jump-edit':
        if (targetRev) {
          state.editorDraftText = targetRev.markdown;
          state.editorDirty = false;
          state.articleTab = 'edit';
          render();
        }
        break;
      case 'reset-editor':
        if (targetRev) {
          state.editorDraftText = targetRev.markdown;
          state.editorDirty = false;
          render();
          showToast('已还原编辑器中的未保存修改。');
        }
        break;
      case 'save-editor-to-diff':
        articleActions.commitEditorDraftToRevision();
        break;
      case 'apply-target-rev':
        if (currentArticle && targetRev && targetRev.guardrailPassed) {
          articleActions.applyRevisionToArticle(currentArticle.id, targetRev);
        }
        break;
      case 'focus-composer': {
        if (state.articleTab === 'edit') {
          state.articleTab = 'diff';
          render();
        }
        const input = document.getElementById('sg-composer-input') as HTMLTextAreaElement | null;
        if (input) {
          input.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          input.focus();
        }
        break;
      }
      case 'clear-anns':
        state.annotations = state.annotations.filter((a) => a.articleId !== state.selectedArticleId);
        render();
        break;
      case 'submit-composer': {
        if (!currentArticle || state.busyRedo) break;
        const anns = state.annotations.filter((a) => a.articleId === currentArticle.id);
        const note = state.composerText.trim();
        if (anns.length === 0 && !note) {
          showToast('请先在文章中划词/点 + 添加批注，或在下方输入修改意见。');
          break;
        }
        void articleActions.runAgentIteration(currentArticle.id, note, state.composerRemember, anns);
        break;
      }
      case 'open-snooze':
        state.marginMode = 'snooze';
        render();
        break;
      case 'margin-back':
        state.marginMode = 'review';
        render();
        break;
      case 'remember-tweak-lesson': {
        const info = state.suggestRememberLesson;
        if (!info) break;
        const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
        state.lessons.push({
          id: nextId,
          scope: 'voice-polish',
          status: 'confirmed',
          rule: `避免使用「${info.removedTerms.join('、')}」等公关 AI 腔，保持平实克制口吻。`,
          bannedTerms: info.removedTerms,
          badExample: info.oldSummary,
          goodExample: info.newSummary,
          addedCycle: state.cycle,
          hitCount: 0,
        });
        state.suggestRememberLesson = undefined;
        state.traces.push(makeTrace(state.cycle, 'pass', 'HUMAN', `已从你的手动微调自动沉淀偏好 [${nextId}]。`));
        render();
        showToast(`已记住偏好 ${nextId}，后续巡检自动生效！`);
        break;
      }
      case 'submit-snooze': {
        if (!currentArticle) break;
        const prop = getPrimaryProposal(state, currentArticle.id);
        if (!prop) break;
        const optEl = root.querySelector<HTMLInputElement>('input[name="sg-snooze-opt"]:checked');
        const reasonEl = document.getElementById('sg-snooze-reason') as HTMLInputElement | null;
        const val = optEl?.value ?? '14d_300w';
        const reason = reasonEl?.value.trim() || '当前暂不处理';

        let cond: RecheckCondition;
        let decision: 'snoozed' | 'dismissed' = 'snoozed';
        if (val === 'never') {
          decision = 'dismissed';
          cond = { never: true, label: '以后不再提醒' };
        } else if (val === '7d') {
          cond = { minDays: 7, label: '下周巡检时再看' };
        } else {
          cond = { minDays: 14, minWordDelta: 300, label: '两周后，或草稿多写 300 字时' };
        }
        prop.status = decision;
        state.marginMode = 'review';
        state.memoryLog.push({
          id: `mem-${Date.now()}-${state.memoryLog.length + 1}`,
          proposalKey: prop.key,
          articleId: currentArticle.id,
          title: prop.title,
          decision,
          reason,
          recheckCondition: cond,
          recordedCycle: state.cycle,
          recordedDay: state.currentDay,
          wordCountAtDecision: countVisibleChars(currentArticle.body),
        });
        state.traces.push(makeTrace(state.cycle, 'info', 'HUMAN', `[暂缓] ${prop.title}（${cond.label}）。`));
        render();
        showToast(`已记下约定：${cond.label}。`);
        break;
      }
      case 'apply-guardrails': {
        const delEl = root.querySelector<HTMLInputElement>('[data-guard-input="forbidDelete"]');
        const dateEl = root.querySelector<HTMLInputElement>('[data-guard-input="forbidDate"]');
        const clicheEl = root.querySelector<HTMLInputElement>('[data-guard-input="cliches"]');
        if (delEl) state.guardrails.forbidDeleteToFixLink = delEl.checked;
        if (dateEl) state.guardrails.forbidMutatePublishedDate = dateEl.checked;
        if (clicheEl) {
          state.guardrails.bannedAiCliches = clicheEl.value
            .split(/[、,，\s]+/)
            .map((s) => s.trim())
            .filter(Boolean);
        }
        articleActions.rescanCurrentCycle('规则变更触发 · 按最新护栏重新巡检');
        break;
      }
      case 'open-settings':
      case 'open-settings-from-menu':
        state.modelMenuOpen = false;
        state.usageSubmenuOpen = false;
        state.settingsOpen = true;
        render();
        break;
      case 'toggle-model-menu':
        state.modelMenuOpen = !state.modelMenuOpen;
        if (!state.modelMenuOpen) state.usageSubmenuOpen = false;
        render();
        break;
      case 'toggle-usage-submenu':
        state.usageSubmenuOpen = !state.usageSubmenuOpen;
        toggleUsageSubcardDom(root, state.usageSubmenuOpen);
        break;
      case 'switch-llm-mode': {
        const nextMode = actionEl.dataset.llmMode as LlmModeConfig['mode'] | undefined;
        if (!nextMode) break;
        if (nextMode === 'custom' && !state.llmConfig.customApiKey.trim()) {
          state.modelMenuOpen = false;
          state.usageSubmenuOpen = false;
          state.settingsOpen = true;
          render();
          showToast('请先填写你的 API Key。');
          break;
        }
        state.llmConfig.mode = nextMode;
        saveLlmPrefs(state.llmConfig);
        state.modelMenuOpen = false;
        state.usageSubmenuOpen = false;
        render();
        showToast(
          nextMode === 'offline'
            ? '已切换至纯离线规则引擎（零 Token 消耗）。'
            : nextMode === 'custom'
              ? '已切换至自有 API Key 模式。'
              : '已切换至托管自动模式。',
        );
        break;
      }
      case 'clear-usage-log':
        clearAiUsageStore();
        render();
        showToast('已清空本地 AI 使用与消耗记录。');
        break;
      case 'close-settings':
      case 'close-settings-backdrop':
        state.settingsOpen = false;
        render();
        break;
      case 'toggle-hh-theme':
        state.previewTheme = state.previewTheme === 'mist' ? 'dusk' : 'mist';
        render();
        break;
      case 'toggle-theme': {
        const next = document.documentElement.dataset.sgTheme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.sgTheme = next;
        try {
          localStorage.setItem(STORAGE_THEME, next);
        } catch {
          // ignore
        }
        render();
        break;
      }
      case 'save-settings': {
        const modeEl = root.querySelector<HTMLInputElement>('input[name="sg-llm-mode"]:checked');
        const keyEl = document.getElementById('sg-custom-key') as HTMLInputElement | null;
        const urlEl = document.getElementById('sg-custom-url') as HTMLInputElement | null;
        const modelEl = document.getElementById('sg-custom-model') as HTMLInputElement | null;
        const secretEl = document.getElementById('sg-owner-write-secret') as HTMLInputElement | null;
        const ghTokenEl = document.getElementById('sg-custom-github-token') as HTMLInputElement | null;

        state.llmConfig = {
          ...state.llmConfig,
          mode: (modeEl?.value as LlmModeConfig['mode']) ?? 'auto',
          customApiKey: keyEl?.value.trim() ?? '',
          customBaseUrl: urlEl?.value.trim() || 'https://api.openai.com/v1',
          customModel: modelEl?.value.trim() || 'gpt-6.3-astra',
        };
        state.ownerWriteSecret = secretEl?.value.trim() ?? '';
        state.customGithubToken = ghTokenEl?.value.trim() ?? '';

        saveLlmPrefs(state.llmConfig);
        saveSessionCredentials({
          ownerWriteSecret: state.ownerWriteSecret,
          customGithubToken: state.customGithubToken,
        });

        state.settingsOpen = false;
        render();
        showToast('设置已保存（写回凭据仅保存在当前标签页 sessionStorage）。');

        // 凭据变更后静默重测服务端鉴权角色态（demo / owner）
        void fetchServerCapabilities(state.ownerWriteSecret).then((info) => {
          const cur = getState();
          cur.actorMode = info.actorMode;
          cur.serverCapabilities = info.capabilities;
          cur.llmConfig.serverAvailable = info.available;
          cur.llmConfig.serverProvider = info.provider;
          cur.llmConfig.serverProviderLabel = info.providerLabel;
          cur.llmConfig.serverModel = info.model;
          render();
        });
        break;
      }
      case 'reset-articles-only':
        articleActions.resetArticleCacheOnly();
        break;
      case 'reset-sandbox':
        articleActions.resetAllSandbox();
        break;
    }
  });
}
