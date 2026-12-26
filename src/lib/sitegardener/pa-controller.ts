import type {
  CategoryName,
  LongTermReminder,
  PaActionCard,
  PaChatMessage,
  PaChatSession,
  PaContextAttachment,
  RecheckCondition,
  TaskCategory,
} from './types.ts';
import { countVisibleChars, getTodayIsoDate, scanSiteHealth } from './guardrails.ts';
import { makeTrace } from './agent-engine.ts';
import {
  extractCandidateTermsFromRule,
  runRuleGoldenRegression,
} from './rule-regression.ts';
import {
  buildOfflinePaResponse,
  buildSlimPaSiteSnapshot,
  executePaClientTool,
  filterPaSlashCommands,
  inferReminderCadence,
  matchArticleFromText,
  PA_SLASH_COMMANDS,
  parsePaSlashCommand,
  runPaChatStream,
  type PaClientToolRuntimeDeps,
  type PaSlashCommandSpec,
  type PaStreamMessageInput,
} from './pa-assistant.ts';
import {
  getArticleRevisions,
  syncActivePaSession,
  type AppRuntimeContext,
  type AppState,
} from './app-state.ts';
import type { ArticleActions } from './article-actions.ts';
import { escapeHtml, ICONS, nowStamp, renderPaMarkdown, shortTitle } from './ui-utils.ts';

const MAX_TOOL_ROUNDS = 4;
const SESSION_SUMMARY_TRIGGER_COUNT = 16;
const SESSION_RECENT_WINDOW = 12;
const DEFAULT_SESSION_TITLES = new Set(['当前对话', '新对话']);

export interface PaController {
  addLongTermReminder: (params: {
    title: string;
    cadence?: string;
    articleId?: string;
    source: LongTermReminder['source'];
  }) => LongTermReminder;
  toggleReminderDone: (reminderId: string) => void;
  removeReminder: (reminderId: string) => void;
  getVisiblePaSlashCommands: () => PaSlashCommandSpec[];
  syncPaSlashMenuDom: () => void;
  syncPaSendButtonDom: () => void;
  scrollPaThreadToBottom: (onlyIfNearBottom?: boolean) => void;
  focusPaInput: (moveToEnd?: boolean) => void;
  applyPaSlashSelection: (cmdSpec: PaSlashCommandSpec) => void;
  attachContextToPa: (ctxAttachment: PaContextAttachment) => void;
  runPaLearnCommand: (ruleText: string, scope?: TaskCategory | 'global') => Promise<void>;
  submitPaMessage: (rawOverride?: string) => Promise<void>;
  stopPaGeneration: (silent?: boolean) => void;
  executePaAction: (msgId: string, actionId: string) => Promise<void>;
  handlePaRuleCheckDecision: (msgId: string, mode: 'narrow' | 'candidate' | 'dismiss') => void;
  createNewPaSession: () => void;
  switchPaSession: (sessionId: string) => void;
  deletePaSession: (sessionId: string) => void;
  renamePaSession: (sessionId: string, title: string) => void;
  markMessageScopeOnce: (msgId: string) => void;
  promoteMessageToLongTermRule: (msgId: string) => Promise<void>;
}

export function getVisiblePaSlashCommandsFromState(state: AppState): PaSlashCommandSpec[] {
  if (state.paSlashMenuForced && !state.paInput.trim()) {
    return [...PA_SLASH_COMMANDS];
  }
  return filterPaSlashCommands(state.paInput);
}

export function renderPaSlashMenuMarkup(
  cmds: readonly PaSlashCommandSpec[],
  activeIndex: number,
): string {
  if (cmds.length === 0) return '';
  const clampedIdx = Math.max(0, Math.min(activeIndex, cmds.length - 1));
  return `
    <div class="sg-slash-menu" id="sg-pa-slash-menu" role="listbox" aria-label="站点 PA 快捷命令">
      <div class="sg-slash-head">
        <span>快捷命令</span>
        <span class="sg-slash-hint">↑↓ 选择 · Enter 填入</span>
      </div>
      ${cmds
        .map(
          (c, i) => `
        <button
          type="button"
          class="sg-slash-item ${i === clampedIdx ? 'is-active' : ''}"
          role="option"
          aria-selected="${i === clampedIdx}"
          data-pa-pick-cmd="${escapeHtml(c.command)}"
        >
          <span class="sg-slash-cmd">${escapeHtml(c.command)}</span>
          <span class="sg-slash-meta">
            <strong>${escapeHtml(c.title)}</strong>
            <span>${escapeHtml(c.description)}</span>
          </span>
        </button>`,
        )
        .join('')}
    </div>`;
}

/** 当模型仅发出 L2 待审批操作卡而省略自然语言正文时，构造无工具纯文本收口续流提示 */
export function buildActionCardsSummaryFollowupPrompt(
  actions: readonly PaActionCard[],
): string {
  const pendingCardsSummary = actions
    .map(
      (card, idx) =>
        `${idx + 1}. ${card.label}${card.detail ? `（${card.detail}）` : ''}`,
    )
    .join('\n');
  return [
    '[系统衔接：待确认操作卡已生成，尚未执行]',
    '前端已向站主展示以下待确认审批卡（需站主点击「确认执行」后才会生效）：',
    pendingCardsSummary,
    '',
    '请不要再调用任何工具，也不要声称以上操作已经执行完毕。请结合前面已获取的站点与工具核查事实，直接用简洁、平实的中文完整回答站主上一条消息中的所有问题，并明确说明权限边界（例如不会直接修改仓库或合并推送 main 分支），最后简短提醒站主可核对并确认下方操作卡。',
  ].join('\n');
}

/** 渲染单条助手消息的思考过程 + 工具调用轨迹（供整页渲染与流式局部 DOM 更新共用，单一真源） */
export function renderPaTraceBlockMarkup(msg: PaChatMessage): string {
  const thinking = msg.thinking?.trim() ?? '';
  const trace = msg.toolTrace ?? [];
  if (!thinking && trace.length === 0) return '';

  const runningCount = trace.filter((t) => t.status === 'running').length;
  const doneCount = trace.filter((t) => t.status === 'done').length;
  const errorCount = trace.filter((t) => t.status === 'error').length;

  let summaryText = '思考过程';
  if (trace.length > 0) {
    if (runningCount > 0) {
      const activeTool = trace.find((t) => t.status === 'running');
      summaryText = `正在调用工具：${activeTool?.label ?? activeTool?.name ?? '分析中'}（${doneCount}/${trace.length}）`;
    } else if (errorCount > 0) {
      summaryText = `已执行 ${trace.length} 步工具调用（${errorCount} 步异常）`;
    } else {
      summaryText = thinking
        ? `思考与 ${trace.length} 步工具调用`
        : `已完成 ${trace.length} 步工具调用`;
    }
  } else if (msg.streaming) {
    summaryText = '正在思考…';
  }

  return `
    <details class="sg-pa-trace" ${msg.streaming || runningCount > 0 ? 'open' : ''}>
      <summary class="sg-pa-trace-summary">
        <span style="display:inline-flex;align-items:center;gap:7px;min-width:0;">
          ${runningCount > 0 || msg.streaming ? '<span class="sg-pa-dot"></span>' : ICONS.terminal}
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(summaryText)}</span>
        </span>
        <span class="sg-pa-trace-chevron">${ICONS.chevronRight}</span>
      </summary>
      ${
        thinking
          ? `<div class="sg-pa-thinking-block">${escapeHtml(thinking)}</div>`
          : ''
      }
      ${
        trace.length > 0
          ? `<ul class="sg-pa-trace-list">
              ${trace
                .map((item) => {
                  const statusIcon =
                    item.status === 'running'
                      ? '<span class="sg-pa-dot"></span>'
                      : item.status === 'error'
                        ? ICONS.alertCircle
                        : ICONS.check;
                  return `
                  <li class="sg-pa-trace-item is-${item.status}">
                    ${statusIcon}
                    <div style="min-width:0;flex:1;">
                      <div><strong>${escapeHtml(item.label)}</strong> <code>${escapeHtml(item.name)}</code></div>
                      ${
                        item.summary
                          ? `<div style="color:var(--sg-text-muted);margin-top:1px;">${escapeHtml(item.summary)}</div>`
                          : ''
                      }
                    </div>
                  </li>`;
                })
                .join('')}
            </ul>`
          : ''
      }
    </details>`;
}

/** 从首条用户消息提炼 18 字内简洁会话标题 */
function deriveSessionTitle(rawMessage: string): string {
  const cleaned = rawMessage
    .replace(/^\/[a-z]+\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[，。？！、：:]+|[，。？！、：:]+$/g, '')
    .trim();
  if (!cleaned) return '站点维护对话';
  return cleaned.length > 18 ? `${cleaned.slice(0, 17)}…` : cleaned;
}

/** 会话超过 16 条消息时，将早期轮次压缩为结构化 summary 传给模型，避免硬截断丢上下文 */
function compressSessionHistoryIfNeeded(session: PaChatSession): void {
  if (session.messages.length <= SESSION_SUMMARY_TRIGGER_COUNT) return;
  const older = session.messages.slice(0, session.messages.length - SESSION_RECENT_WINDOW);
  const bullets: string[] = [];

  for (const m of older) {
    const snippet = m.content.replace(/\s+/g, ' ').trim();
    if (!snippet) continue;
    if (m.role === 'user') {
      const refPart = m.referenced ? `[${m.referenced.title}] ` : '';
      bullets.push(`站主：${refPart}${snippet.slice(0, 56)}`);
    } else {
      const executed = (m.actions ?? [])
        .filter((a) => a.status === 'executed')
        .map((a) => a.label);
      const actSuffix = executed.length > 0 ? `（已执行：${executed.join('、')}）` : '';
      bullets.push(`PA：${snippet.slice(0, 68)}${actSuffix}`);
    }
  }

  const compact = bullets.slice(-12).join('\n').slice(0, 880);
  if (compact) {
    session.summary = compact;
  }
}

function buildUserTurnContent(
  message: string,
  command?: string | null,
  referenced?: PaContextAttachment,
): string {
  const parts: string[] = [];
  if (command?.trim()) {
    parts.push(`[指令] ${command.trim()}`);
  }
  if (referenced?.title) {
    parts.push(
      `[引用对象] (${referenced.kind}) ${referenced.title}${
        referenced.articleId ? ` [articleId=${referenced.articleId}]` : ''
      }${referenced.id ? ` [id=${referenced.id}]` : ''}${
        referenced.summary ? `：${referenced.summary}` : ''
      }`,
    );
  }
  parts.push(message.trim());
  return parts.join('\n');
}

function mergeActionCards(existing: PaActionCard[] | undefined, incoming: PaActionCard[]): PaActionCard[] {
  const base = existing ? [...existing] : [];
  for (const card of incoming) {
    if (base.length >= 4) break;
    const dup = base.some(
      (c) =>
        c.kind === card.kind &&
        c.label === card.label &&
        JSON.stringify(c.payload) === JSON.stringify(card.payload),
    );
    if (!dup) base.push(card);
  }
  return base;
}

function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function sanitizeToolCallArgumentsJson(
  rawArguments: string | undefined,
  parsedArgs: Record<string, unknown> | undefined,
): string {
  if (typeof rawArguments === 'string' && rawArguments.trim()) {
    try {
      JSON.parse(rawArguments);
      return rawArguments;
    } catch {
      // 上游流拼接出的残缺 JSON 安全回退为已解析对象序列化
    }
  }
  try {
    return JSON.stringify(parsedArgs ?? {});
  } catch {
    return '{}';
  }
}

function serializeToolResultSafe(data: Record<string, unknown>): string {
  const serialized = JSON.stringify(data);
  if (serialized.length <= 6000) return serialized;
  return JSON.stringify({
    truncated: true,
    preview: serialized.slice(0, 5600),
  });
}

function finalizeRunningToolTraces(msg: PaChatMessage): void {
  if (!msg.toolTrace || msg.toolTrace.length === 0) return;
  let changed = false;
  const next = msg.toolTrace.map((item) => {
    if (item.status === 'running') {
      changed = true;
      return { ...item, status: 'error' as const, summary: '已中止' };
    }
    return item;
  });
  if (changed) {
    msg.toolTrace = next;
  }
}

export function createPaController(
  ctx: AppRuntimeContext,
  articleActions: ArticleActions,
): PaController {
  const { getState, render, showToast, awaitLlmProbe, schedulePersist } = ctx;

  let activeStreamAbort: AbortController | null = null;
  let activeRequestId = 0;
  let pendingRafId: number | null = null;
  let pendingTimerId: number | null = null;
  let lastDomPatchAt = 0;

  function clearScheduledStreamPatch(): void {
    if (pendingTimerId !== null) {
      window.clearTimeout(pendingTimerId);
      pendingTimerId = null;
    }
    if (pendingRafId !== null) {
      window.cancelAnimationFrame(pendingRafId);
      pendingRafId = null;
    }
  }

  function ensureActiveSession(state: AppState): PaChatSession {
    syncActivePaSession(state);
    return (
      state.paSessions.find((s) => s.id === state.activePaSessionId) ?? state.paSessions[0]
    );
  }

  /** 新增一条一等长期提醒事项 */
  function addLongTermReminder(params: {
    title: string;
    cadence?: string;
    articleId?: string;
    source: LongTermReminder['source'];
  }): LongTermReminder {
    const state = getState();
    const cleanTitle = params.title.trim();
    const matchedArt =
      (params.articleId ? state.articles.find((a) => a.id === params.articleId) : undefined) ??
      matchArticleFromText(cleanTitle, state.articles);
    const rem: LongTermReminder = {
      id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: cleanTitle,
      cadence: params.cadence?.trim() || inferReminderCadence(cleanTitle),
      articleId: matchedArt?.id,
      articleTitle: matchedArt ? shortTitle(matchedArt) : undefined,
      status: 'active',
      createdAt: nowStamp(),
      source: params.source,
    };
    state.reminders = [rem, ...state.reminders];
    state.traces.push(
      makeTrace(state.cycle, 'pass', 'HUMAN', `[长期提醒] 已新增「${rem.title}」（${rem.cadence}）。`),
    );
    return rem;
  }

  function toggleReminderDone(reminderId: string): void {
    const state = getState();
    const found = state.reminders.find((r) => r.id === reminderId);
    if (!found) return;
    if (found.status === 'active') {
      found.status = 'done';
      found.completedAt = nowStamp();
      showToast(`已完成提醒：${found.title.slice(0, 20)}`);
    } else {
      found.status = 'active';
      found.completedAt = undefined;
      showToast(`已恢复提醒：${found.title.slice(0, 20)}`);
    }
    render();
  }

  function removeReminder(reminderId: string): void {
    const state = getState();
    const target = state.reminders.find((r) => r.id === reminderId);
    state.reminders = state.reminders.filter((r) => r.id !== reminderId);
    if (state.paAttachedContext?.kind === 'reminder' && state.paAttachedContext.id === reminderId) {
      state.paAttachedContext = null;
    }
    render();
    if (target) showToast('已移除长期提醒。');
  }

  function getVisiblePaSlashCommands(): PaSlashCommandSpec[] {
    return getVisiblePaSlashCommandsFromState(getState());
  }

  function syncPaSlashMenuDom(): void {
    const state = getState();
    const slot = document.getElementById('sg-pa-slash-slot');
    if (!slot) return;
    const cmds = getVisiblePaSlashCommands();
    if (cmds.length === 0) {
      state.paSlashMenuIndex = 0;
      slot.innerHTML = '';
      return;
    }
    if (state.paSlashMenuIndex >= cmds.length) state.paSlashMenuIndex = 0;
    slot.innerHTML = renderPaSlashMenuMarkup(cmds, state.paSlashMenuIndex);
  }

  function syncPaSendButtonDom(): void {
    const state = getState();
    const btn = document.getElementById('sg-pa-send') as HTMLButtonElement | null;
    if (!btn) return;
    btn.disabled = state.paBusy || state.paInput.trim().length === 0;
  }

  function scrollPaThreadToBottom(onlyIfNearBottom = false): void {
    window.requestAnimationFrame(() => {
      const thread = document.getElementById('sg-pa-thread');
      if (!thread) return;
      if (onlyIfNearBottom) {
        const dist = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
        if (dist > 140) return;
      }
      thread.scrollTop = thread.scrollHeight;
    });
  }

  function focusPaInput(moveToEnd = true): void {
    window.requestAnimationFrame(() => {
      const ta = document.getElementById('sg-pa-input') as HTMLTextAreaElement | null;
      if (!ta) return;
      ta.focus();
      if (moveToEnd) {
        const len = ta.value.length;
        ta.setSelectionRange(len, len);
      }
    });
  }

  /**
   * 高频流式输出专用局部 DOM 刷新：
   * 只更新正在流式输出的那条助手消息内部的 trace 与正文槽位，绝不触发整页 innerHTML 重绘。
   */
  function patchStreamingMessageDomNow(msg: PaChatMessage, targetSessionId?: string): void {
    const curState = getState();
    if (targetSessionId && curState.activePaSessionId !== targetSessionId) return;

    const row = document.querySelector<HTMLElement>(
      `[data-pa-msg-id="${escapeCssAttrValue(msg.id)}"]`,
    );
    if (!row) return;

    const traceSlot = row.querySelector<HTMLElement>('[data-pa-trace-slot]');
    if (traceSlot) {
      traceSlot.innerHTML = renderPaTraceBlockMarkup(msg);
    }

    const proseEl = row.querySelector<HTMLElement>('[data-pa-prose]');
    if (proseEl) {
      if (msg.content.trim()) {
        proseEl.innerHTML = renderPaMarkdown(msg.content);
      } else {
        const runningTool = msg.toolTrace?.find((t) => t.status === 'running');
        const statusLabel = runningTool
          ? `正在调用「${runningTool.label}」…`
          : msg.thinking?.trim()
            ? '正在结合站点数据组织结论…'
            : '站点 PA 正在读取上下文…';
        proseEl.innerHTML = `<div class="sg-pa-thinking"><span class="sg-pa-dot"></span><span>${escapeHtml(statusLabel)}</span></div>`;
      }
    }

    scrollPaThreadToBottom(true);
  }

  function scheduleStreamDomPatch(
    msg: PaChatMessage,
    targetSessionId: string,
    immediate = false,
  ): void {
    if (getState().activePaSessionId !== targetSessionId) return;

    if (immediate) {
      clearScheduledStreamPatch();
      lastDomPatchAt = performance.now();
      patchStreamingMessageDomNow(msg, targetSessionId);
      return;
    }

    if (pendingRafId !== null || pendingTimerId !== null) return;
    const now = performance.now();
    const wait = Math.max(0, 45 - (now - lastDomPatchAt));
    if (wait === 0) {
      pendingRafId = window.requestAnimationFrame(() => {
        pendingRafId = null;
        lastDomPatchAt = performance.now();
        patchStreamingMessageDomNow(msg, targetSessionId);
      });
    } else {
      pendingTimerId = window.setTimeout(() => {
        pendingTimerId = null;
        pendingRafId = window.requestAnimationFrame(() => {
          pendingRafId = null;
          lastDomPatchAt = performance.now();
          patchStreamingMessageDomNow(msg, targetSessionId);
        });
      }, wait);
    }
  }

  function applyPaSlashSelection(cmdSpec: PaSlashCommandSpec): void {
    const state = getState();
    state.paSlashMenuForced = false;
    state.paSlashMenuIndex = 0;
    if (!cmdSpec.requiresArg) {
      state.paInput = '';
      void submitPaMessage(cmdSpec.command);
      return;
    }
    state.paInput = `${cmdSpec.command} `;
    const ta = document.getElementById('sg-pa-input') as HTMLTextAreaElement | null;
    if (ta) {
      ta.value = state.paInput;
      syncPaSlashMenuDom();
      syncPaSendButtonDom();
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    } else {
      render();
      focusPaInput();
    }
  }

  function attachContextToPa(ctxAttachment: PaContextAttachment): void {
    const state = getState();
    state.paAttachedContext = ctxAttachment;
    state.paSlashMenuForced = false;
    render();
    focusPaInput();
  }

  function stopPaGeneration(silent = false): void {
    const state = getState();
    const hadActive = Boolean(activeStreamAbort || state.paBusy);
    clearScheduledStreamPatch();
    if (activeStreamAbort) {
      const controller = activeStreamAbort;
      activeStreamAbort = null;
      controller.abort();
    }
    if (hadActive) {
      activeRequestId += 1;
      state.paBusy = false;
      for (const s of state.paSessions) {
        for (const m of s.messages) {
          if (m.streaming) {
            m.streaming = false;
            finalizeRunningToolTraces(m);
            if (!m.content.trim()) {
              m.content = '已停止生成。';
            }
          }
        }
      }
      if (!silent) {
        showToast('已停止生成。');
      }
    }
  }

  /** 在 PA 对话内执行规则黄金回归检验（锁定 targetSessionId 与 activeRequestId，杜绝串写与状态锁死） */
  async function runPaLearnCommand(
    ruleText: string,
    scope: TaskCategory | 'global' = 'global',
  ): Promise<void> {
    const state = getState();
    const cleanRule = ruleText.trim();
    if (!cleanRule || state.paBusy) return;

    const lockedSessionInit = ensureActiveSession(state);
    const targetSessionId = lockedSessionInit.id;
    const reqId = ++activeRequestId;

    state.paBusy = true;
    render();
    scrollPaThreadToBottom();

    try {
      await awaitLlmProbe();

      const report = await runRuleGoldenRegression({
        candidateRule: cleanRule,
        scope,
        existingLessons: getState().lessons,
        publishedArticles: getState().articles,
        llmConfig: getState().llmConfig,
      });

      const curState = getState();
      const targetSession = curState.paSessions.find((s) => s.id === targetSessionId);

      if (report.verdict === 'pass') {
        const terms = extractCandidateTermsFromRule(cleanRule);
        const nextId = `L-${String(curState.lessons.length + 1).padStart(2, '0')}`;
        const regNote = `${report.goldenSampleCount} 篇真旧文回归 · 0 误伤（${report.usedLiveLlm ? report.modelName : '本地回归'}）`;
        curState.lessons.push({
          id: nextId,
          scope,
          status: 'confirmed',
          rule: cleanRule,
          bannedTerms: terms.length > 0 ? terms : undefined,
          regressionNote: regNote,
          addedCycle: curState.cycle,
          hitCount: 0,
        });
        curState.traces.push(
          makeTrace(
            curState.cycle,
            'pass',
            'GUARDRAIL',
            `[站点 PA /learn] 新规则 [${nextId}] 通过 ${report.goldenSampleCount} 篇真旧文回归（0 误伤），已写入 LESSONS.md。`,
          ),
        );
        if (targetSession) {
          targetSession.messages.push({
            id: `pa-msg-${Date.now()}-a`,
            role: 'assistant',
            content: `已通过 **${report.goldenSampleCount} 篇真实已发布旧文** 黄金回归校验（0 误伤），正式沉淀为 **${nextId}** 并写入 \`LESSONS.md\`：\n\n- ${cleanRule}\n\n后续巡检与修订都会自动遵循这条规则。`,
            timestamp: nowStamp(),
            modelName: report.modelName,
            usedLiveLlm: report.usedLiveLlm,
            scopeHint: 'long-term',
          });
          compressSessionHistoryIfNeeded(targetSession);
          targetSession.updatedAt = nowStamp();
          if (curState.activePaSessionId === targetSessionId) {
            curState.paMessages = targetSession.messages;
          }
        }
        showToast(`已通过旧文回归并固化 ${nextId}。`);
        return;
      }

      curState.traces.push(
        makeTrace(
          curState.cycle,
          'block',
          'GUARDRAIL',
          `[站点 PA /learn] 候选规则「${cleanRule.slice(0, 26)}」回归检出 ${report.falsePositiveHits.length} 处旧文误伤风险，等待收窄确认。`,
        ),
      );
      if (targetSession) {
        targetSession.messages.push({
          id: `pa-msg-${Date.now()}-a`,
          role: 'assistant',
          content:
            report.verdict === 'conflict'
              ? '黄金回归校验发现这条规则与已有长期品味存在冲突，已暂缓直接固化。你可以直接在下方采纳收窄版本或降为「待观察」：'
              : `我拿你已发布的 **${report.goldenSampleCount} 篇真实旧文** 试跑了这条规则，发现直接硬固化可能会误伤 **${report.falsePositiveHits.length} 处** 原本写得很自然的句子。建议采纳下方收窄版本：`,
          timestamp: nowStamp(),
          modelName: report.modelName,
          usedLiveLlm: report.usedLiveLlm,
          ruleCheck: report,
        });
        compressSessionHistoryIfNeeded(targetSession);
        targetSession.updatedAt = nowStamp();
        if (curState.activePaSessionId === targetSessionId) {
          curState.paMessages = targetSession.messages;
        }
      }
    } finally {
      const curState = getState();
      if (reqId === activeRequestId) {
        curState.paBusy = false;
      }
      render();
      if (curState.activePaSessionId === targetSessionId) {
        scrollPaThreadToBottom();
      }
    }
  }

  /** 提交 PA 对话消息或斜杠命令（在线态走 SSE 流式 + 多轮受控工具循环，离线态平滑降级） */
  async function submitPaMessage(rawOverride?: string): Promise<void> {
    const state = getState();
    if (state.paBusy) return;
    const raw = (rawOverride ?? state.paInput).trim();
    if (!raw) return;

    const parsed = parsePaSlashCommand(raw);
    const attached = state.paAttachedContext ?? undefined;

    if (parsed.command === '/learn' && !parsed.arg) {
      state.paInput = '/learn ';
      state.paSlashMenuForced = false;
      render();
      focusPaInput();
      showToast('请在 /learn 后补充想沉淀的写作偏好或规则。');
      return;
    }
    if (parsed.command === '/remind' && !parsed.arg) {
      state.paInput = '/remind ';
      state.paSlashMenuForced = false;
      render();
      focusPaInput();
      showToast('请在 /remind 后补充想长期记住的提醒事项。');
      return;
    }
    if (parsed.command === '/snooze' && !parsed.arg && !attached) {
      state.paInput = '/snooze ';
      state.paSlashMenuForced = false;
      render();
      focusPaInput();
      showToast('请指定要暂缓的建议（或从右侧浮窗点「聊这条」）。');
      return;
    }

    state.paInput = '';
    state.paAttachedContext = null;
    state.paSlashMenuForced = false;
    state.paSlashMenuIndex = 0;

    const session = ensureActiveSession(state);
    const isFirstUserTurn = !state.paMessages.some((m) => m.role === 'user');
    state.paMessages.push({
      id: `pa-msg-${Date.now()}-u`,
      role: 'user',
      content: raw,
      command: parsed.command ?? undefined,
      referenced: attached,
      timestamp: nowStamp(),
    });
    if (isFirstUserTurn && DEFAULT_SESSION_TITLES.has(session.title)) {
      session.title = deriveSessionTitle(raw);
    }
    syncActivePaSession(state);

    // 直连命令 1：/inspect 直接执行真实全站巡检并汇总
    if (parsed.command === '/inspect') {
      articleActions.rescanCurrentCycle('站点 PA /inspect · 重新扫描全站');
      const pendingProps = state.proposals.filter(
        (p) => p.status === 'pending' || p.status === 'circuit-broken',
      );
      const health = scanSiteHealth(state.articles, state.guardrails, state.lessons);
      const summaryLines = [
        `已完成全站重新巡检（当前健康度 **${health.score} 分**），共扫描 ${state.articles.length} 篇文章与草稿：`,
        pendingProps.length > 0
          ? `\n- 发现 **${pendingProps.length} 项待决建议**，已同步刷新至右侧浮窗：\n` +
            pendingProps
              .slice(0, 4)
              .map((p) => `  - **${p.title}** — ${p.evidence}`)
              .join('\n')
          : '\n- 当前全站无待决异常，状态健康。',
      ];
      const topProp = pendingProps[0];
      state.paMessages.push({
        id: `pa-msg-${Date.now()}-a`,
        role: 'assistant',
        content: summaryLines.join('\n'),
        timestamp: nowStamp(),
        modelName: 'deterministic-scanner',
        usedLiveLlm: false,
        actions: topProp
          ? [
              {
                id: `pa-act-${Date.now()}-1`,
                kind: 'open_article',
                label: '打开首要待决项',
                detail: topProp.title,
                status: 'pending',
                payload: { articleId: topProp.articleId, articleTab: 'diff' },
              },
            ]
          : [],
      });
      compressSessionHistoryIfNeeded(session);
      syncActivePaSession(state);
      render();
      scrollPaThreadToBottom();
      return;
    }

    // 直连命令 2：/remind 一步记入一等长期提醒，同步置入右侧悬浮浮窗
    if (parsed.command === '/remind') {
      const rem = addLongTermReminder({
        title: parsed.arg,
        articleId: attached?.articleId,
        source: 'slash',
      });
      const actions: PaActionCard[] = rem.articleId
        ? [
            {
              id: `pa-act-${Date.now()}-1`,
              kind: 'open_article',
              label: `查看《${rem.articleTitle ?? '关联文章'}》`,
              detail: '打开关联文章工作区',
              status: 'pending',
              payload: { articleId: rem.articleId, articleTab: 'preview' },
            },
          ]
        : [];
      state.paMessages.push({
        id: `pa-msg-${Date.now()}-a`,
        role: 'assistant',
        content: `已记入长期提醒，并同步显示在右侧「收件箱」浮窗：\n\n- **${rem.title}**（${rem.cadence}${rem.articleTitle ? ` · 关联《${rem.articleTitle}》` : ''}）\n\n完成时可直接在右侧浮窗勾选，或随时点「聊这条」继续讨论。`,
        timestamp: nowStamp(),
        modelName: 'site-pa',
        usedLiveLlm: false,
        actions,
      });
      compressSessionHistoryIfNeeded(session);
      syncActivePaSession(state);
      render();
      scrollPaThreadToBottom();
      showToast('已加入右侧长期提醒列表。');
      return;
    }

    // 直连命令 3：/learn 走写时黄金回归门禁，对全站真实旧文回测后入库
    if (parsed.command === '/learn') {
      await runPaLearnCommand(parsed.arg, 'global');
      return;
    }

    // 流式 + 多轮受控工具循环通道（在线态走 SSE，离线或异常自动平滑回退）
    const targetSessionId = session.id;
    const reqId = ++activeRequestId;
    compressSessionHistoryIfNeeded(session);
    const historyPrior = session.messages.slice(0, -1);
    const assistantMsg: PaChatMessage = {
      id: `pa-msg-${Date.now()}-a`,
      role: 'assistant',
      content: '',
      thinking: '',
      toolTrace: [],
      actions: [],
      streaming: true,
      timestamp: nowStamp(),
    };
    session.messages.push(assistantMsg);
    if (state.activePaSessionId === targetSessionId) {
      state.paMessages = session.messages;
    }
    state.paBusy = true;

    const abortController = new AbortController();
    activeStreamAbort = abortController;

    session.updatedAt = nowStamp();
    render();
    scrollPaThreadToBottom();

    let fallbackNotice: string | undefined;
    let hitToolRoundLimit = false;
    let lastStreamError: string | undefined;

    const fallbackContext = {
      message: raw,
      command: parsed.command,
      referenced: attached,
      history: historyPrior,
      cycle: state.cycle,
      currentDay: state.currentDay,
      goal: state.goal,
      guardrails: state.guardrails,
      articles: state.articles,
      proposals: state.proposals,
      lessons: state.lessons,
      memoryLog: state.memoryLog,
      reminders: state.reminders,
      crossPostReports: state.crossPostReportsByArticle,
      llmConfig: state.llmConfig,
      disabledTools: state.disabledPaTools,
    };

    try {
      await awaitLlmProbe();
      if (abortController.signal.aborted) return;

      const curBeforeStream = getState();
      const slimSnapshot = buildSlimPaSiteSnapshot({
        cycle: curBeforeStream.cycle,
        currentDay: curBeforeStream.currentDay,
        goal: curBeforeStream.goal,
        guardrails: curBeforeStream.guardrails,
        articles: curBeforeStream.articles,
        proposals: curBeforeStream.proposals,
        lessons: curBeforeStream.lessons,
        reminders: curBeforeStream.reminders,
        sessionSummary: session.summary,
      });

      // 构建多轮续流消息序列（滑窗最近 16 条，突破原 8×600 字截断）
      const loopMessages: PaStreamMessageInput[] = historyPrior
        .slice(-16)
        .filter((m) => m.content.trim().length > 0)
        .map((m) => ({
          role: m.role,
          content: m.content.slice(0, 1800),
        }));
      loopMessages.push({
        role: 'user',
        content: buildUserTurnContent(raw, parsed.command, attached),
      });

      const toolDeps: PaClientToolRuntimeDeps = {
        articles: curBeforeStream.articles,
        proposals: curBeforeStream.proposals,
        lessons: curBeforeStream.lessons,
        guardrails: curBeforeStream.guardrails,
        memoryLog: curBeforeStream.memoryLog,
        llmConfig: curBeforeStream.llmConfig,
        slopReportsByArticle: curBeforeStream.slopReportsByArticle,
        publishReviewsByArticle: curBeforeStream.publishReviewsByArticle,
        crossPostReportsByArticle: curBeforeStream.crossPostReportsByArticle,
        getWorkingArticle: (articleId: string) => {
          const latestState = getState();
          const art = latestState.articles.find((a) => a.id === articleId);
          if (!art) return null;
          const revs = getArticleRevisions(latestState, articleId);
          const latest = revs.at(-1) ?? revs[0];
          if (!latest) return { article: art, revisionId: `${art.id}-v0` };
          return {
            article: {
              ...art,
              frontmatter: { ...latest.frontmatter, tags: [...latest.frontmatter.tags] },
              body: latest.body,
            },
            revisionId: latest.id,
          };
        },
        onReportUpdated: () => {
          schedulePersist();
        },
      };

      let summaryFollowupDone = false;

      const runSingleStreamRound = async (
        effectiveToolRound: number,
        isInitialRound: boolean,
      ) => {
        let roundDelta = '';
        let roundHadContentBefore = assistantMsg.content.trim().length > 0;

        const streamRes = await runPaChatStream({
          messages: loopMessages,
          command: parsed.command,
          referenced: attached,
          siteSnapshot: slimSnapshot,
          toolRound: effectiveToolRound,
          disabledTools: getState().disabledPaTools,
          llmConfig: getState().llmConfig,
          signal: abortController.signal,
          fallbackContext: isInitialRound ? fallbackContext : undefined,
          onMeta: (meta) => {
            assistantMsg.modelName = meta.model;
            assistantMsg.usedLiveLlm = true;
          },
          onThinking: (chunk) => {
            assistantMsg.thinking = `${assistantMsg.thinking ?? ''}${chunk}`;
            scheduleStreamDomPatch(assistantMsg, targetSessionId);
          },
          onDelta: (chunk) => {
            if (roundHadContentBefore && !roundDelta) {
              assistantMsg.content += '\n\n';
              roundHadContentBefore = false;
            }
            roundDelta += chunk;
            assistantMsg.content += chunk;
            scheduleStreamDomPatch(assistantMsg, targetSessionId);
          },
          onActionCards: (cards) => {
            assistantMsg.actions = mergeActionCards(assistantMsg.actions, cards);
          },
          onError: (err) => {
            lastStreamError = err.message;
            fallbackNotice = err.message;
          },
        });

        if (streamRes.modelName) {
          assistantMsg.modelName = streamRes.modelName;
        }
        if (streamRes.usedLiveLlm || isInitialRound) {
          assistantMsg.usedLiveLlm = streamRes.usedLiveLlm;
        }
        if (streamRes.fallbackNotice) {
          fallbackNotice = streamRes.fallbackNotice;
        }
        if (streamRes.actionCards.length > 0) {
          assistantMsg.actions = mergeActionCards(assistantMsg.actions, streamRes.actionCards);
        }

        return { streamRes, roundDelta };
      };

      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        if (abortController.signal.aborted) break;

        const { streamRes, roundDelta } = await runSingleStreamRound(round, round === 0);

        if (streamRes.aborted || abortController.signal.aborted) {
          break;
        }

        if (!streamRes.ok) {
          if (streamRes.error) {
            lastStreamError = streamRes.error;
          }
          fallbackNotice = streamRes.error
            ? round > 0
              ? `工具续流中断（${streamRes.error}），已保留已获取分析。`
              : `流式请求异常（${streamRes.error}）。`
            : '流式请求中断。';
          break;
        }

        // 收到客户端 L0/L1 工具调用请求：依次本地执行并续流（硬上限 MAX_TOOL_ROUNDS = 4）
        if (streamRes.toolCalls.length > 0) {
          if (round >= MAX_TOOL_ROUNDS) {
            hitToolRoundLimit = true;
            break;
          }

          loopMessages.push({
            role: 'assistant',
            content: roundDelta || null,
            tool_calls: streamRes.toolCalls.map((tc) => ({
              id: tc.id,
              type: 'function',
              function: {
                name: tc.name,
                arguments: sanitizeToolCallArgumentsJson(tc.rawArguments, tc.arguments),
              },
            })),
          });

          for (const tc of streamRes.toolCalls) {
            if (abortController.signal.aborted) break;
            const traceItem = {
              id: tc.id,
              name: tc.name,
              label: tc.label || tc.name,
              status: 'running' as const,
              summary: '执行中…',
            };
            assistantMsg.toolTrace = [...(assistantMsg.toolTrace ?? []), traceItem];
            scheduleStreamDomPatch(assistantMsg, targetSessionId, true);

            let execRes: { ok: boolean; traceSummary: string; data: Record<string, unknown> };
            const currentDisabled = new Set(getState().disabledPaTools);
            if (currentDisabled.has(tc.name)) {
              execRes = {
                ok: false,
                traceSummary: '已被站主禁用',
                data: {
                  ok: false,
                  error: `工具 ${tc.name} 当前已在「演进与规则 → 工具与权限」中禁用`,
                },
              };
            } else {
              try {
                execRes = await executePaClientTool(tc, toolDeps);
              } catch (err) {
                execRes = {
                  ok: false,
                  traceSummary: err instanceof Error ? err.message : '工具执行异常',
                  data: {
                    ok: false,
                    error: err instanceof Error ? err.message : '工具执行异常',
                  },
                };
              }
            }

            assistantMsg.toolTrace = (assistantMsg.toolTrace ?? []).map((item) =>
              item.id === tc.id
                ? {
                    ...item,
                    status: execRes.ok ? 'done' : 'error',
                    summary: execRes.traceSummary,
                  }
                : item,
            );
            scheduleStreamDomPatch(assistantMsg, targetSessionId, true);

            const latestState = getState();
            latestState.traces.push(
              makeTrace(
                latestState.cycle,
                execRes.ok ? 'info' : 'warn',
                'AGENT',
                `[PA 工具 ${tc.tier}] ${tc.label}（${tc.name}）：${execRes.traceSummary}`,
              ),
            );

            loopMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.name,
              content: serializeToolResultSafe(execRes.data),
            });
          }
          continue;
        }

        // 若模型仅产出 L2 待确认审批卡而未同步输出正文，追加 1 轮无工具（MAX_TOOL_ROUNDS）纯文本收口续流
        if (
          streamRes.usedLiveLlm &&
          !assistantMsg.content.trim() &&
          (assistantMsg.actions ?? []).length > 0 &&
          !summaryFollowupDone &&
          !abortController.signal.aborted
        ) {
          summaryFollowupDone = true;
          loopMessages.push({
            role: 'user',
            content: buildActionCardsSummaryFollowupPrompt(assistantMsg.actions ?? []),
          });
          const followup = await runSingleStreamRound(MAX_TOOL_ROUNDS, false);
          if (!followup.streamRes.ok && !followup.streamRes.aborted && followup.streamRes.error) {
            lastStreamError = followup.streamRes.error;
            fallbackNotice = `补充文字总结失败（${followup.streamRes.error}），已保留待确认操作卡。`;
          }
        }

        break;
      }
    } finally {
      const curState = getState();
      if (reqId === activeRequestId) {
        clearScheduledStreamPatch();
        if (activeStreamAbort === abortController) {
          activeStreamAbort = null;
        }
        curState.paBusy = false;
      }

      assistantMsg.streaming = false;
      finalizeRunningToolTraces(assistantMsg);

      const hasExecutedTools = (assistantMsg.toolTrace?.length ?? 0) > 0;
      if (!assistantMsg.content.trim()) {
        if (abortController.signal.aborted) {
          assistantMsg.content = '已停止生成。';
        } else if (hitToolRoundLimit) {
          assistantMsg.content =
            '已完成多步检索与检查（触达单轮工具上限），请缩小问题范围或直接查看上方工具结果。';
        } else if ((assistantMsg.actions ?? []).length > 0) {
          assistantMsg.content = '已整理好以下待确认操作，请核对后决定是否执行：';
        } else if (hasExecutedTools) {
          assistantMsg.content = lastStreamError
            ? `已完成前置工具检索，但续流返回异常（${lastStreamError}），请直接查看上方工具结果或重试。`
            : '已完成多步检索与检查（触达单轮工具上限），请缩小问题范围或直接查看上方工具结果。';
        } else if (lastStreamError) {
          assistantMsg.content = `流式请求未完成（${lastStreamError}），请稍后重试或切换模型。`;
        } else {
          const offlineFallback = buildOfflinePaResponse(fallbackContext);
          assistantMsg.content = offlineFallback.reply;
          assistantMsg.actions = mergeActionCards(assistantMsg.actions, offlineFallback.actions);
          assistantMsg.modelName = offlineFallback.modelName;
          assistantMsg.usedLiveLlm = false;
        }
      }

      if ((assistantMsg.toolTrace ?? []).length === 0) {
        assistantMsg.toolTrace = undefined;
      }
      if (!assistantMsg.thinking?.trim()) {
        assistantMsg.thinking = undefined;
      }

      const lockedSession = curState.paSessions.find((s) => s.id === targetSessionId);
      if (lockedSession) {
        compressSessionHistoryIfNeeded(lockedSession);
        lockedSession.updatedAt = nowStamp();
        if (curState.activePaSessionId === targetSessionId) {
          curState.paMessages = lockedSession.messages;
        }
      }

      render();
      if (curState.activePaSessionId === targetSessionId) {
        scrollPaThreadToBottom(true);
      }
      if (fallbackNotice) {
        showToast(fallbackNotice);
      }
    }
  }

  /** 执行 PA 在对话中提出的可确认 L2 写操作审批卡 */
  async function executePaAction(msgId: string, actionId: string): Promise<void> {
    const state = getState();
    const msg = state.paMessages.find((m) => m.id === msgId);
    const act = msg?.actions?.find((a) => a.id === actionId);
    if (!msg || !act || act.status === 'executed') return;

    switch (act.kind) {
      case 'add_reminder': {
        const title = act.payload.reminderTitle?.trim() || act.detail || act.label;
        const rem = addLongTermReminder({
          title,
          cadence: act.payload.reminderCadence,
          articleId: act.payload.articleId,
          source: 'pa',
        });
        act.status = 'executed';
        act.resultNote = `已加入右侧长期提醒（${rem.cadence}）`;
        syncActivePaSession(state);
        render();
        showToast('已加入长期提醒。');
        break;
      }
      case 'complete_reminder': {
        const rem = state.reminders.find((r) => r.id === act.payload.reminderId);
        if (rem) {
          rem.status = 'done';
          rem.completedAt = nowStamp();
          act.status = 'executed';
          act.resultNote = '已勾选完成';
          syncActivePaSession(state);
          render();
          showToast('提醒已标为完成。');
        } else {
          showToast('未找到对应的提醒记录。');
        }
        break;
      }
      case 'propose_lesson': {
        const rule = act.payload.lessonRule?.trim() || act.detail;
        if (!rule) break;
        act.status = 'executed';
        act.resultNote = '已发起黄金回归检验';
        syncActivePaSession(state);
        render();
        await runPaLearnCommand(rule, act.payload.lessonScope ?? 'global');
        break;
      }
      case 'snooze_proposal': {
        const artId = act.payload.proposalArticleId || act.payload.articleId;
        const prop = artId
          ? state.proposals.find((p) => p.articleId === artId)
          : state.proposals.find((p) => p.status === 'pending');
        const art = prop ? state.articles.find((a) => a.id === prop.articleId) : undefined;
        if (!prop || !art) {
          showToast('未找到可暂缓的巡检建议。');
          break;
        }
        const days = act.payload.snoozeDays && act.payload.snoozeDays > 0 ? act.payload.snoozeDays : 14;
        const cond: RecheckCondition =
          days >= 14
            ? { minDays: days, minWordDelta: 300, label: `${days} 天后，或草稿多写 300 字时` }
            : { minDays: days, label: `${days} 天后巡检时再看` };
        prop.status = 'snoozed';
        state.memoryLog.push({
          id: `mem-${Date.now()}-${state.memoryLog.length + 1}`,
          proposalKey: prop.key,
          articleId: art.id,
          title: prop.title,
          decision: 'snoozed',
          reason: act.payload.snoozeReason?.trim() || '通过站点 PA 暂缓处理',
          recheckCondition: cond,
          recordedCycle: state.cycle,
          recordedDay: state.currentDay,
          wordCountAtDecision: countVisibleChars(art.body),
        });
        state.traces.push(
          makeTrace(state.cycle, 'info', 'HUMAN', `[站点 PA 暂缓] ${prop.title}（${cond.label}）。`),
        );
        act.status = 'executed';
        act.resultNote = `已暂缓（${cond.label}）`;
        syncActivePaSession(state);
        render();
        showToast(`已暂缓：${cond.label}。`);
        break;
      }
      case 'open_article': {
        const artId = act.payload.articleId;
        if (!artId || !state.articles.some((a) => a.id === artId)) {
          showToast('未找到对应的文章。');
          break;
        }
        act.status = 'executed';
        act.resultNote = '已打开文章工作区';
        syncActivePaSession(state);
        articleActions.openArticle(artId, act.payload.articleTab);
        break;
      }
      case 'rescan_site': {
        act.status = 'executed';
        act.resultNote = '已完成全站重新巡检';
        syncActivePaSession(state);
        articleActions.rescanCurrentCycle('站点 PA 触发 · 重新扫描全站');
        break;
      }
      case 'propose_article_patch': {
        const artId = act.payload.articleId;
        const instruction = act.payload.instruction?.trim() || act.detail;
        const targetArt = artId
          ? state.articles.find((a) => a.id === artId || a.slug === artId)
          : undefined;
        if (!targetArt) {
          showToast('未找到需要修订的目标文章。');
          break;
        }
        act.status = 'executed';
        act.resultNote = '正在生成 Patch-First 补丁并在右侧展开审阅…';
        state.paDrawerOpen = true;
        state.drawerTab = 'artifact';
        state.artifactArticleId = targetArt.id;
        syncActivePaSession(state);
        render();

        await articleActions.runAgentIteration(
          targetArt.id,
          instruction || '按当前审阅要点做局部克制修订',
          false,
          [],
          { stayInCurrentView: true },
        );

        act.resultNote = `已生成补丁，请在右侧「原地审阅」核对 Diff`;
        syncActivePaSession(state);
        render();
        break;
      }
      case 'create_draft_skeleton': {
        const title = act.payload.draftTitle?.trim() || '未命名新稿';
        const validCats: readonly CategoryName[] = ['格物', '论世', '观心'];
        const rawCat = act.payload.draftCategory;
        const category: CategoryName =
          rawCat && validCats.includes(rawCat) ? rawCat : '格物';
        const outline =
          Array.isArray(act.payload.draftOutline) && act.payload.draftOutline.length > 0
            ? act.payload.draftOutline
            : ['背景与问题起点', '核心判断与观察', '待补充案例与收束'];
        const md = [
          '---',
          `title: ${title}`,
          `date: ${getTodayIsoDate()}`,
          'description: ""',
          `category: ${category}`,
          'tags: []',
          'draft: true',
          '---',
          '',
          ...outline.flatMap((h) => [`## ${h}`, '', '待补充内容。', '']),
        ].join('\n');

        const created = articleActions.ingestUploadedMarkdown(md, `${title}.md`, {
          stayInCurrentView: true,
        });
        act.status = 'executed';
        act.resultNote = `已创建草稿骨架《${created.frontmatter.title}》，已在右侧展开预览`;
        syncActivePaSession(state);
        render();
        break;
      }
      case 'prepare_draft_pr': {
        const rawArtId = act.payload.articleId;
        const matchedArt =
          (rawArtId
            ? state.articles.find((a) => a.id === rawArtId || a.slug === rawArtId)
            : undefined) ??
          (state.artifactArticleId
            ? state.articles.find((a) => a.id === state.artifactArticleId)
            : undefined) ??
          state.articles.find((a) => {
            const revs = getArticleRevisions(state, a.id);
            const appliedId = state.appliedRevisionIdByArticle[a.id] ?? revs[0]?.id;
            return revs.length > 1 && revs.at(-1)?.id !== appliedId;
          }) ??
          state.articles.find((a) => a.id === state.selectedArticleId) ??
          state.articles[0];

        if (!matchedArt) {
          showToast('当前没有可用于提交 Draft PR 的文章。');
          break;
        }

        act.status = 'executed';
        act.resultNote = '正在准备 Draft PR…';
        syncActivePaSession(state);
        render();

        const prRes = await articleActions.submitArticleDraftPr(matchedArt.id, {
          prTitle: act.payload.prTitle,
          includeLessons: state.lessons.some((l) => l.status === 'confirmed'),
        });

        if (prRes) {
          msg.draftPr = prRes;
          act.resultNote =
            prRes.mode === 'live'
              ? `已创建 Draft PR #${prRes.number ?? ''}`
              : `已生成 Dry-Run 预演（分支 ${prRes.branchName}）`;
        } else {
          act.status = 'pending';
          act.resultNote = undefined;
        }
        syncActivePaSession(state);
        render();
        break;
      }
    }
  }

  /** 在 PA 对话内直接采纳 /learn 黄金回归收窄版规则 */
  function handlePaRuleCheckDecision(
    msgId: string,
    mode: 'narrow' | 'candidate' | 'dismiss',
  ): void {
    const state = getState();
    const msg = state.paMessages.find((m) => m.id === msgId);
    const report = msg?.ruleCheck;
    if (!msg || !report) return;

    if (mode === 'narrow' && report.narrowedRuleSuggestion) {
      const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
      state.lessons.push({
        id: nextId,
        scope: report.narrowedScopeSuggestion ?? 'voice-polish',
        status: 'confirmed',
        rule: report.narrowedRuleSuggestion,
        bannedTerms: report.narrowedBannedTerms,
        regressionNote: `经 PA /learn 回归收窄 · 避开 ${report.falsePositiveHits.length} 处旧文误伤`,
        addedCycle: state.cycle,
        hitCount: 0,
      });
      msg.ruleCheck = undefined;
      msg.scopeHint = 'long-term';
      msg.content = `已采纳收窄版本并固化为 **${nextId}**（写入 \`LESSONS.md\`）：\n\n- ${report.narrowedRuleSuggestion}`;
      state.traces.push(
        makeTrace(state.cycle, 'pass', 'HUMAN', `[站点 PA /learn] 已采纳收窄版本写入 ${nextId}。`),
      );
      syncActivePaSession(state);
      render();
      showToast(`已采纳收窄版本并安全写入 ${nextId}。`);
      return;
    }

    if (mode === 'candidate') {
      const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
      state.lessons.push({
        id: nextId,
        scope: report.scope,
        status: 'candidate',
        rule: report.candidateRule,
        regressionNote: `回归检出 ${report.falsePositiveHits.length} 处误伤风险 · 暂存待观察`,
        addedCycle: state.cycle,
        hitCount: 0,
      });
      msg.ruleCheck = undefined;
      msg.content = `已将「${report.candidateRule}」暂存为待观察案例 **${nextId}**（暂不触发硬拦截，可在「演进与规则 → 长期品味」中随时升格）。`;
      state.traces.push(
        makeTrace(state.cycle, 'info', 'HUMAN', `[站点 PA /learn] 已暂存为待观察 [${nextId}]。`),
      );
      syncActivePaSession(state);
      render();
      showToast(`已暂存为待观察 ${nextId}。`);
      return;
    }

    msg.ruleCheck = undefined;
    msg.content = `已放弃写入候选规则「${report.candidateRule}」。`;
    syncActivePaSession(state);
    render();
  }

  // =========================================================================
  // 多会话管理与范围提示快捷操作
  // =========================================================================

  function createNewPaSession(): void {
    stopPaGeneration(true);
    const state = getState();
    syncActivePaSession(state);

    const stamp = nowStamp();
    const nextSession: PaChatSession = {
      id: `pa-session-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: '新对话',
      createdAt: stamp,
      updatedAt: stamp,
      messages: [],
    };
    state.paSessions = [nextSession, ...state.paSessions];
    state.activePaSessionId = nextSession.id;
    state.paMessages = nextSession.messages;
    state.paAttachedContext = null;
    state.paInput = '';
    render();
    focusPaInput();
    showToast('已创建新对话。');
  }

  function switchPaSession(sessionId: string): void {
    const state = getState();
    if (sessionId === state.activePaSessionId) return;
    const target = state.paSessions.find((s) => s.id === sessionId);
    if (!target) return;
    stopPaGeneration(true);

    syncActivePaSession(state);
    state.activePaSessionId = target.id;
    state.paMessages = target.messages;
    state.paAttachedContext = null;
    render();
    scrollPaThreadToBottom();
  }

  function deletePaSession(sessionId: string): void {
    const state = getState();
    const target = state.paSessions.find((s) => s.id === sessionId);
    if (!target) return;
    if (sessionId === state.activePaSessionId) {
      stopPaGeneration(true);
    }

    const remaining = state.paSessions.filter((s) => s.id !== sessionId);
    if (remaining.length === 0) {
      const stamp = nowStamp();
      const fresh: PaChatSession = {
        id: `pa-session-${Date.now()}`,
        title: '当前对话',
        createdAt: stamp,
        updatedAt: stamp,
        messages: [],
      };
      state.paSessions = [fresh];
      state.activePaSessionId = fresh.id;
      state.paMessages = fresh.messages;
    } else {
      state.paSessions = remaining;
      if (state.activePaSessionId === sessionId) {
        state.activePaSessionId = remaining[0].id;
        state.paMessages = remaining[0].messages;
      }
    }
    state.paAttachedContext = null;
    render();
    showToast('已删除会话（长期提醒与规则记忆完整保留）。');
  }

  function renamePaSession(sessionId: string, title: string): void {
    const state = getState();
    const target = state.paSessions.find((s) => s.id === sessionId);
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, 28);
    if (!target || !clean) return;
    target.title = clean;
    target.updatedAt = nowStamp();
    render();
    showToast(`已将对话重命名为「${clean}」。`);
  }

  function markMessageScopeOnce(msgId: string): void {
    const state = getState();
    const msg = state.paMessages.find((m) => m.id === msgId);
    if (!msg) return;
    msg.scopeHint = 'once';
    syncActivePaSession(state);
    render();
    showToast('已标记为仅本次生效，不写入长期规则。');
  }

  async function promoteMessageToLongTermRule(msgId: string): Promise<void> {
    const state = getState();
    const idx = state.paMessages.findIndex((m) => m.id === msgId);
    if (idx === -1) return;
    const msg = state.paMessages[idx];
    const prevUser = [...state.paMessages.slice(0, idx)]
      .reverse()
      .find((m) => m.role === 'user');
    const candidate = (prevUser?.content || msg.content)
      .replace(/^\/[a-z]+\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    if (!candidate) {
      showToast('未提取到可沉淀的规则表述，请使用 /learn 手动输入。');
      return;
    }
    msg.scopeHint = 'long-term';
    syncActivePaSession(state);
    await runPaLearnCommand(candidate, 'global');
  }

  return {
    addLongTermReminder,
    toggleReminderDone,
    removeReminder,
    getVisiblePaSlashCommands,
    syncPaSlashMenuDom,
    syncPaSendButtonDom,
    scrollPaThreadToBottom,
    focusPaInput,
    applyPaSlashSelection,
    attachContextToPa,
    runPaLearnCommand,
    submitPaMessage,
    stopPaGeneration,
    executePaAction,
    handlePaRuleCheckDecision,
    createNewPaSession,
    switchPaSession,
    deletePaSession,
    renamePaSession,
    markMessageScopeOnce,
    promoteMessageToLongTermRule,
  };
}
