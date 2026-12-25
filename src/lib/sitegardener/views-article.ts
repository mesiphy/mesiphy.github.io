import type {
  AiSlopReviewReport,
  ArticleRevision,
  CrossPostReport,
  Proposal,
  SiteArticle,
} from './types.ts';
import { computeUnifiedGitDiff, countVisibleChars } from './guardrails.ts';
import { relationLabel } from './cross-post.ts';
import {
  getArticleRevisions,
  getPrimaryProposal,
  resolveActiveModelDisplay,
  type AppState,
} from './app-state.ts';
import { renderDraftPrCard, renderModelMenuPopover } from './views-main.ts';
import {
  escapeHtml,
  formatCnDate,
  formatRevisionShort,
  formatRevisionTitle,
  GOAL_ANCHOR_LABEL,
  ICONS,
  renderHuhuangOfficialPreview,
} from './ui-utils.ts';

/** 文章工作区落盘操作条：下载 .patch / 导出 .md / 复制原文 / 提交 Draft PR */
export function renderArticleExportBar(
  article: SiteArticle,
  targetRev: ArticleRevision | undefined,
  hasDiffChanges: boolean,
  options?: { busyPr?: boolean; blocked?: boolean },
): string {
  const revTag = targetRev ? formatRevisionShort(targetRev) : '原稿';
  const targetPath =
    article.location === 'inbox' ? `content/posts/${article.slug}.md` : article.filePath;
  const busyPr = Boolean(options?.busyPr);
  const blocked = Boolean(options?.blocked);
  return `
    <div class="sg-export-bar" aria-label="落盘导出与 PR 操作栏">
      <span style="font-family:var(--sg-mono);font-size:11.5px;color:var(--sg-text-muted);margin-right:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
        ${escapeHtml(targetPath)} · ${escapeHtml(revTag)}
      </span>
      <button
        type="button"
        class="sg-export-btn"
        data-action="export-patch"
        title="${hasDiffChanges ? `下载可直接 git apply 的标准补丁 ${escapeHtml(article.slug)}.patch` : '当前版本与基线无变更差异，切换对比版本或编辑后可导出 .patch'}"
      >
        ${ICONS.download}
        <span>下载 .patch</span>
      </button>
      <button
        type="button"
        class="sg-export-btn"
        data-action="export-markdown"
        title="下载当前选中版本的完整规范 Markdown 文件 ${escapeHtml(article.slug)}.md"
      >
        ${ICONS.fileText}
        <span>导出 .md</span>
      </button>
      <button
        type="button"
        class="sg-export-btn"
        data-action="copy-markdown"
        title="复制当前选中版本的完整规范 Markdown 到剪贴板"
      >
        ${ICONS.copy}
        <span>复制原文</span>
      </button>
      <button
        type="button"
        class="sg-pr-btn"
        data-action="submit-draft-pr"
        ${busyPr || blocked ? 'disabled' : ''}
        title="${
          blocked
            ? '当前版本被确定性护栏拦截，请先修复或切换至通过护栏的版本'
            : '提交 GitHub Draft PR（支持连带同步 LESSONS.md；未配写回凭据时自动走完整 Dry-Run 预演）'
        }"
      >
        ${ICONS.gitPr}
        <span>${busyPr ? '提交中…' : '提交 Draft PR'}</span>
      </button>
    </div>`;
}

/** 文章审阅与编辑工作区：DSH 极简短底线 Tab + 落盘导出条 + 纯净 Diff/编辑/阅读 + 一体化底部 Composer + 无框右侧栏 */
export function renderArticleWorkspace(state: AppState): string {
  const article = state.articles.find((a) => a.id === state.selectedArticleId) ?? state.articles[0];
  if (!article) {
    return '<div style="padding:36px;color:var(--sg-text-muted);font-size:13px;">当前暂无可展示的文章。</div>';
  }
  const revs = getArticleRevisions(state, article.id);
  const appliedId = state.appliedRevisionIdByArticle[article.id] ?? revs[0]?.id ?? '';
  const baseRev = revs.find((r) => r.id === state.diffBaseRevId) ?? revs[0];
  const targetRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
  const prop = getPrimaryProposal(state, article.id);
  const articleAnns = state.annotations.filter((a) => a.articleId === article.id);
  const modelInfo = resolveActiveModelDisplay(state.llmConfig);

  const unified =
    baseRev && targetRev
      ? computeUnifiedGitDiff(baseRev.markdown, targetRev.markdown, 3)
      : { lines: [], additions: 0, deletions: 0 };

  const isAlreadyApplied = article.location === 'published' && targetRev?.id === appliedId;
  const isBlockedTarget = Boolean(targetRev && !targetRev.guardrailPassed);
  const hasMultipleRevs = revs.length > 1;
  const canSend =
    !state.busyRedo && (articleAnns.length > 0 || state.composerText.trim().length > 0);
  const slopReport = state.slopReportsByArticle[article.id];
  const openSlopCount = slopReport ? slopReport.flags.filter((f) => f.status === 'open').length : 0;
  const crossPostReport = state.crossPostReportsByArticle[article.id];
  const openCrossCount = crossPostReport
    ? crossPostReport.insights.filter((i) => i.status === 'open').length
    : 0;
  const hasDiffChanges = unified.lines.length > 0;
  const articleDraftPr = state.draftPrByArticle[article.id];
  const articlePrStatus = articleDraftPr?.number
    ? state.prStatusByNumber[articleDraftPr.number]
    : undefined;
  const busyDraftPr = state.busyDraftPrArticleId === article.id;
  const busyPrRefresh = Boolean(
    articleDraftPr?.number && state.busyPrStatusNumber === articleDraftPr.number,
  );

  return `
    <!-- Grid-Aligned Top View Tabs -->
    <div class="sg-tabs-bar is-article">
      <div class="sg-tabs" role="tablist" aria-label="视图切换">
        <button type="button" class="sg-tab" data-article-tab="diff" aria-pressed="${state.articleTab === 'diff'}">Git Diff</button>
        <button type="button" class="sg-tab" data-article-tab="edit" aria-pressed="${state.articleTab === 'edit'}">编辑原文</button>
        <button type="button" class="sg-tab" data-article-tab="preview" aria-pressed="${state.articleTab === 'preview'}">发布预览</button>
        <button type="button" class="sg-tab" data-article-tab="slop" aria-pressed="${state.articleTab === 'slop'}">AI 痕迹检测${openSlopCount > 0 ? ` (${openSlopCount})` : ''}</button>
        <button type="button" class="sg-tab" data-article-tab="crosspost" aria-pressed="${state.articleTab === 'crosspost'}">跨篇对照${openCrossCount > 0 ? ` (${openCrossCount})` : ''}</button>
      </div>
      ${
        state.articleTab === 'preview'
          ? `<div style="display:flex;align-items:center;gap:6px;">
              <button type="button" class="sg-btn ghost sm" data-action="toggle-hh-theme">${state.previewTheme === 'mist' ? '阅读底色：晨雾' : '阅读底色：暮色'}</button>
            </div>`
          : ''
      }
    </div>

    <div class="sg-article-stage">
      <!-- Center Column -->
      <section class="sg-main-col">
        <div class="sg-main-content-pad">
          ${renderArticleExportBar(article, targetRev, hasDiffChanges, {
            busyPr: busyDraftPr,
            blocked: isBlockedTarget,
          })}
          ${
            articleDraftPr
              ? renderDraftPrCard({
                  pr: articleDraftPr,
                  status: articlePrStatus,
                  articleId: article.id,
                  busyRefresh: busyPrRefresh,
                  compact: true,
                })
              : ''
          }

          ${
            state.articleTab === 'diff'
              ? `
            <div class="sg-git-sheet">
              <div class="sg-git-toolbar">
                <div class="sg-git-compare">
                  ${
                    hasMultipleRevs
                      ? `
                    <select class="sg-select subtle" id="sg-diff-base" aria-label="基准版本">
                      ${revs
                        .map(
                          (r) =>
                            `<option value="${escapeHtml(r.id)}" ${r.id === baseRev?.id ? 'selected' : ''}>${escapeHtml(formatRevisionTitle(r))}${article.location === 'published' && r.id === appliedId && r.versionNumber > 0 ? ' (线上)' : ''}</option>`,
                        )
                        .join('')}
                    </select>
                    <span class="sg-diff-arrow">→</span>
                    <select class="sg-select subtle" id="sg-diff-target" aria-label="目标版本">
                      ${revs
                        .map(
                          (r) =>
                            `<option value="${escapeHtml(r.id)}" ${r.id === targetRev?.id ? 'selected' : ''}>${escapeHtml(formatRevisionTitle(r))}${r.source === 'agent-blocked' ? ' (拦截)' : ''}</option>`,
                        )
                        .join('')}
                    </select>`
                      : `<span class="sg-git-single-label">${escapeHtml(article.filePath)}</span>`
                  }
                </div>
                <div class="sg-diff-stats">
                  <span class="is-add">+${unified.additions}</span>
                  <span class="is-del">-${unified.deletions}</span>
                </div>
              </div>

              ${
                hasMultipleRevs
                  ? `
                <div class="sg-git-filehead">
                  <span>${escapeHtml(article.filePath)}</span>
                  ${
                    isBlockedTarget
                      ? '<span style="color:var(--sg-cinnabar);font-family:var(--sg-sans);">此版本已被确定性护栏拦截</span>'
                      : targetRev?.injectedLessonIds.length
                        ? `<span style="color:var(--sg-jade);font-family:var(--sg-sans);">已遵循 ${escapeHtml(targetRev.injectedLessonIds.join(', '))}</span>`
                        : '<span style="font-family:var(--sg-sans);color:var(--sg-text-muted);">划选文字或点行尾 + 标注批注</span>'
                  }
                </div>`
                  : ''
              }

              ${
                unified.lines.length === 0
                  ? `<div class="sg-diff-empty">
                      <p>当前尚未产生版本差异。</p>
                      <span>可在「发布预览」或「编辑原文」中划选修改，或在下方直接输入修订要求。</span>
                    </div>`
                  : `
                <div class="sg-diff-table-wrap">
                  <table class="sg-diff-table" aria-label="Git Unified Diff">
                    <tbody>
                      ${unified.lines
                        .map((line) => {
                          if (line.type === 'hunk') {
                            return `<tr class="sg-diff-row hunk"><td class="sg-diff-num">…</td><td class="sg-diff-num">…</td><td class="sg-diff-sign"></td><td class="sg-diff-code" colspan="2">${escapeHtml(line.text)}</td></tr>`;
                          }
                          const sign = line.type === 'del' ? '-' : line.type === 'add' ? '+' : ' ';
                          const contentHtml = line.inlineHtml ?? escapeHtml(line.text);
                          const cleanText = line.text.trim();
                          const lineNum = line.newLine ?? line.oldLine ?? 0;
                          const locLabel = cleanText.startsWith('description:')
                            ? '摘要 description'
                            : `第 ${lineNum} 行`;
                          const hasAnn =
                            cleanText.length >= 2 &&
                            articleAnns.some(
                              (a) =>
                                cleanText.includes(a.quote) ||
                                a.quote.includes(cleanText.slice(0, 14)),
                            );
                          return `<tr class="sg-diff-row ${line.type} ${hasAnn ? 'has-ann' : ''}"><td class="sg-diff-num">${line.oldLine ?? ''}</td><td class="sg-diff-num">${line.newLine ?? ''}</td><td class="sg-diff-sign">${sign}</td><td class="sg-diff-code" data-ann-loc="${escapeHtml(locLabel)}">${contentHtml || ' '}</td><td class="sg-diff-act">${
                            cleanText.length >= 2
                              ? `<button type="button" class="sg-line-add-btn" title="对此行添加批注" data-quick-ann-quote="${escapeHtml(cleanText.slice(0, 180))}" data-quick-ann-loc="${escapeHtml(locLabel)}">+</button>`
                              : ''
                          }</td></tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              }
            </div>`
              : state.articleTab === 'edit'
                ? `
            <div class="sg-editor-sheet">
              <div class="sg-git-toolbar">
                <span style="color:var(--sg-text-sub);">基于「${escapeHtml(targetRev ? formatRevisionTitle(targetRev) : '当前版本')}」编辑</span>
                <div style="display:flex;align-items:center;gap:8px;">
                  <button type="button" class="sg-btn ghost sm" data-action="reset-editor">还原</button>
                  <button type="button" class="sg-btn primary sm" data-action="save-editor-to-diff">保存并查看 Git Diff</button>
                </div>
              </div>
              <textarea id="sg-md-editor" class="sg-md-editor" spellcheck="false" aria-label="Markdown 全文编辑器">${escapeHtml(state.editorDraftText)}</textarea>
            </div>`
                : state.articleTab === 'slop'
                  ? renderAiSlopPanel(state, slopReport)
                  : state.articleTab === 'crosspost'
                    ? renderCrossPostPanel(state, article, crossPostReport)
                    : renderHuhuangOfficialPreview(article, targetRev, state.previewTheme, articleAnns)
          }
        </div>

        <!-- AGY-Style Double-Bezel Elevated Composer Capsule -->
        ${
          state.articleTab !== 'edit' &&
          state.articleTab !== 'slop' &&
          state.articleTab !== 'crosspost'
            ? `
          <div class="sg-composer-dock" aria-label="Agent 修订输入框">
            <div class="sg-composer-bezel">
              <div class="sg-composer-box">
              ${
                articleAnns.length > 0
                  ? `
                <div class="sg-ann-tray">
                  ${articleAnns
                    .map(
                      (a) => `
                    <span class="sg-ann-chip" title="${escapeHtml(`${a.locationLabel}：${a.quote} → ${a.comment}`)}">
                      <span class="sg-ann-chip-quote">“${escapeHtml(a.quote.slice(0, 24))}${a.quote.length > 24 ? '…' : ''}”</span>
                      <span style="color:var(--sg-text-faint);">→</span>
                      <span class="sg-ann-chip-comment">${escapeHtml(a.comment)}</span>
                      <button type="button" class="sg-ann-chip-del" data-del-ann="${escapeHtml(a.id)}" aria-label="移除批注">×</button>
                    </span>`,
                    )
                    .join('')}
                </div>`
                  : ''
              }
              <textarea
                id="sg-composer-input"
                class="sg-composer-input"
                rows="2"
                placeholder="${
                  articleAnns.length > 0
                    ? `已附 ${articleAnns.length} 处批注，直接发送或补充说明（⌘/Ctrl + Enter）`
                    : '划选上方任意文句标注批注，或直接输入修订要求'
                }"
              >${escapeHtml(state.composerText)}</textarea>
              <div class="sg-composer-bar">
                <div class="sg-composer-left">
                  <label class="sg-remember-toggle" title="勾选后经黄金回归校验并写入长期品味 LESSONS.md">
                    <input type="checkbox" id="sg-composer-remember" ${state.composerRemember ? 'checked' : ''} />
                    <span>记住偏好</span>
                  </label>
                  ${
                    articleAnns.length > 0
                      ? `<button type="button" class="sg-link-btn" style="font-size:12px;" data-action="clear-anns">清空批注 (${articleAnns.length})</button>`
                      : ''
                  }
                </div>
                <div class="sg-composer-right">
                  <div class="sg-model-menu-anchor">
                    ${state.modelMenuOpen ? renderModelMenuPopover(state, modelInfo) : ''}
                    <button
                      type="button"
                      class="sg-model-pill ${state.modelMenuOpen ? 'is-open' : ''}"
                      id="sg-model-menu-btn"
                      data-action="toggle-model-menu"
                      aria-haspopup="menu"
                      aria-expanded="${state.modelMenuOpen}"
                      title="切换模型或查看 API 使用与消耗"
                    >
                      <span class="sg-model-dot ${modelInfo.live ? 'live' : ''}"></span>
                      <span class="sg-model-provider">${escapeHtml(modelInfo.providerLabel)}</span>
                      ${modelInfo.live ? `<span class="sg-model-name">${escapeHtml(modelInfo.modelName)}</span>` : ''}
                      ${ICONS.chevronDown}
                    </button>
                  </div>
                  <button
                    type="button"
                    class="sg-send-circle"
                    id="sg-composer-send"
                    data-action="submit-composer"
                    title="${state.busyRedo ? '生成中' : '发送修订 (⌘/Ctrl + Enter)'}"
                    aria-label="发送修订"
                    ${canSend ? '' : 'disabled'}
                  >
                    ${ICONS.sendArrow}
                  </button>
                </div>
              </div>
              </div>
            </div>
          </div>`
            : ''
        }
      </section>

      <!-- Seamless Borderless Right Margin -->
      <aside class="sg-margin-col" aria-label="决策与版次">
        ${renderMarginControls(state, article, prop, targetRev, isAlreadyApplied, isBlockedTarget)}

        ${
          hasMultipleRevs
            ? `
          <div class="sg-divider"></div>

          <div style="display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;align-items:baseline;justify-content:space-between;font-size:12px;">
              <strong style="font-weight:500;color:var(--sg-text);">版本记录 (${revs.length})</strong>
              <span style="color:var(--sg-text-muted);font-size:11px;">点选看 Diff</span>
            </div>
            <div class="sg-rev-list">
              ${[...revs]
                .reverse()
                .map((r) => {
                  const isTarget = r.id === targetRev?.id;
                  const isLive = article.location === 'published' && r.id === appliedId;
                  const tagText =
                    r.source === 'agent-blocked'
                      ? '<span class="sg-heal-pill is-blocked">已拦</span>'
                      : isLive
                        ? '<span class="sg-micro-note jade">线上</span>'
                        : r.source === 'manual-edit'
                          ? '<span class="sg-micro-note">微调</span>'
                          : r.source === 'agent-rewrite'
                            ? '<span class="sg-micro-note">修订</span>'
                            : r.source === 'agent-proposal'
                              ? `<span class="sg-micro-note jade">${r.label.includes('自愈') ? '自愈' : '提案'}</span>`
                              : '<span class="sg-micro-note">基线</span>';
                  return `
                  <button
                    type="button"
                    class="sg-rev-item ${isTarget ? 'is-target' : ''} ${r.source === 'agent-blocked' ? 'is-blocked' : ''}"
                    data-pick-rev="${escapeHtml(r.id)}"
                  >
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                      <span class="sg-rev-title ${isTarget ? 'is-active' : ''}">${escapeHtml(formatRevisionTitle(r))}</span>
                      ${tagText}
                    </div>
                    <span class="sg-rev-summary">${escapeHtml(r.summary)}</span>
                  </button>`;
                })
                .join('')}
            </div>
          </div>`
            : ''
        }
      </aside>
    </div>
  `;
}

export function renderMarginControls(
  state: AppState,
  article: SiteArticle,
  prop: Proposal | undefined,
  targetRev: ArticleRevision | undefined,
  isAlreadyApplied: boolean,
  isBlockedTarget: boolean,
): string {
  if (!targetRev) return '';

  if (prop?.status === 'skipped-cooldown' && state.marginMode === 'review') {
    return `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <span class="sg-micro-note">冷却期静默跳过</span>
        <strong style="font-size:14px;">按约定暂不打扰</strong>
        <p style="margin:0;font-size:12.5px;color:var(--sg-text-sub);line-height:1.65;">${escapeHtml(prop.skipReason ?? '暂缓条件未满足')}</p>
        ${
          !state.draftExpanded && prop.articleId === 'goal-engineering-draft'
            ? '<button type="button" class="sg-btn primary full" data-action="expand-draft">模拟补写 380 字唤醒</button>'
            : ''
        }
        <button type="button" class="sg-btn ghost full" data-action="focus-composer">或在下方直接提需求</button>
      </div>`;
  }

  if (state.marginMode === 'snooze') {
    return `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <strong style="font-size:13.5px;">设定重新唤醒条件</strong>
          <button type="button" class="sg-link-btn" style="font-size:12px;" data-action="margin-back">返回</button>
        </div>
        <label class="sg-radio-card">
          <input type="radio" name="sg-snooze-opt" value="14d_300w" checked style="margin-top:2px;" />
          <div><strong>两周后，或草稿多写 300 字</strong><div style="font-size:11px;color:var(--sg-text-muted);">满足新证据再唤醒</div></div>
        </label>
        <label class="sg-radio-card">
          <input type="radio" name="sg-snooze-opt" value="7d" style="margin-top:2px;" />
          <div><strong>下周巡检时再看</strong></div>
        </label>
        <label class="sg-radio-card">
          <input type="radio" name="sg-snooze-opt" value="never" style="margin-top:2px;" />
          <div><strong>以后不再提醒</strong></div>
        </label>
        <input id="sg-snooze-reason" class="sg-input" placeholder="备忘理由（可选）" value="${article.location === 'inbox' ? '待补充个人实战案例后再发布' : '当前优先级较低'}" />
        <button type="button" class="sg-btn primary full" data-action="submit-snooze">记下约定并暂缓</button>
      </div>`;
  }

  const anchor = prop ? GOAL_ANCHOR_LABEL[prop.category] : { goalTag: '持续维护' };
  const suggestTweak =
    state.suggestRememberLesson?.articleId === article.id ? state.suggestRememberLesson : undefined;
  const publishReview = state.publishReviewsByArticle[article.id];
  const isReviewLoading = state.busyPublishReviewArticleId === article.id;
  const isCleanPublished =
    article.location === 'published' && isAlreadyApplied && !prop && !publishReview && !isReviewLoading;
  const wordCount = countVisibleChars(targetRev.body);
  const wordsLabel = wordCount >= 1000 ? `约 ${(wordCount / 1000).toFixed(1)} 千字` : `${wordCount} 字`;

  const cleanActionTitle = (() => {
    if (article.location === 'inbox') return '发布前复核';
    if (!prop?.title) return formatRevisionTitle(targetRev);
    const stripped = prop.title
      .replace(`《${article.frontmatter.title}》`, '')
      .replace(/^(?:保鲜|发布前复核)\s*[：:]\s*/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return stripped.length >= 4 ? stripped : prop.title;
  })();

  const readinessBadge = publishReview
    ? publishReview.readiness === 'ready'
      ? '<span class="sg-micro-note jade">可以发布</span>'
      : publishReview.readiness === 'incomplete'
        ? '<span class="sg-micro-note cinnabar">内容未完</span>'
        : '<span class="sg-micro-note amber">建议完善后发</span>'
    : '';

  const applyLabel = (() => {
    if (article.location === 'inbox') {
      return targetRev.versionNumber === 0
        ? '发布上线'
        : `采纳 ${formatRevisionShort(targetRev)} 并发布上线`;
    }
    return targetRev.versionNumber === 0
      ? '恢复为线上原稿'
      : `采纳 ${formatRevisionShort(targetRev)} 为线上版`;
  })();

  return `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--sg-text-muted);">
        <span>${article.location === 'inbox' ? '待发布草稿' : anchor.goalTag}</span>
        ${
          isCleanPublished
            ? ''
            : `<button
                type="button"
                class="sg-link-btn"
                style="font-size:11.5px;"
                data-action="rerun-publish-review"
                ${isReviewLoading ? 'disabled' : ''}
                title="结合程序规范检测与内容完整性重新生成 Agent 复核意见"
              >
                ${isReviewLoading ? '复核中…' : publishReview ? '重新复核' : 'Agent 复核'}
              </button>`
        }
      </div>

      ${
        isReviewLoading && !publishReview
          ? `
        <div class="sg-review-loading">
          <strong style="font-size:13.5px;color:var(--sg-text);">发布前复核</strong>
          <span>Agent 正在结合程序检测结果通读全文，评估内容完整性与发布规范…</span>
        </div>`
          : publishReview
            ? `
        <div class="sg-review-block">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:14px;line-height:1.45;">${escapeHtml(publishReview.headline)}</strong>
            ${readinessBadge}
          </div>
          <p style="margin:0;font-size:12.5px;color:var(--sg-text-sub);line-height:1.68;">
            ${escapeHtml(publishReview.summary)}
          </p>
          ${
            publishReview.completenessNotes.length > 0
              ? `
            <div class="sg-review-section">
              <span class="sg-review-label">内容完整性</span>
              <ul class="sg-review-list">
                ${publishReview.completenessNotes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}
              </ul>
            </div>`
              : ''
          }
          ${
            publishReview.technicalNotes.length > 0
              ? `
            <div class="sg-review-section">
              <span class="sg-review-label">规范与链接</span>
              <ul class="sg-review-list">
                ${publishReview.technicalNotes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}
              </ul>
            </div>`
              : ''
          }
          <div style="font-size:11px;color:var(--sg-text-faint);font-family:var(--sg-mono);">
            ${escapeHtml(publishReview.usedLiveLlm ? publishReview.modelName : '本地复核')} · ${escapeHtml(publishReview.timestamp)}
          </div>
        </div>`
            : isCleanPublished
              ? `
        <div class="sg-live-summary">
          <div class="sg-live-status">
            <span class="sg-live-dot"></span>
            <span>与线上版本一致</span>
          </div>
          <dl class="sg-meta-dl">
            <div><dt>栏目</dt><dd>${escapeHtml(targetRev.frontmatter.category || '未归类')}</dd></div>
            <div><dt>发布</dt><dd>${escapeHtml(formatCnDate(targetRev.frontmatter.date))}</dd></div>
            <div><dt>篇幅</dt><dd>${wordsLabel}</dd></div>
          </dl>
          <div class="sg-quick-actions">
            <button type="button" class="sg-btn sm full" data-action="rerun-publish-review">
              ${ICONS.sparkle}
              <span>运行 Agent 复核</span>
            </button>
            <button type="button" class="sg-btn ghost sm full" data-article-tab="slop">
              <span>AI 痕迹检测</span>
            </button>
          </div>
        </div>`
              : `
        <div>
          <strong style="font-size:14px;display:block;margin-bottom:5px;line-height:1.45;">${escapeHtml(cleanActionTitle)}</strong>
          <p style="margin:0;font-size:12.5px;color:var(--sg-text-sub);line-height:1.65;">
            ${escapeHtml(prop?.evidence ?? targetRev.summary)}
          </p>
        </div>`
      }

      ${
        suggestTweak
          ? `
        <div class="sg-note-box">
          <strong style="color:var(--sg-text);">顺手记住这个口吻偏好？</strong>
          <div style="margin:4px 0 8px;">你在微调中去掉了「${escapeHtml(suggestTweak.removedTerms.join('、'))}」，记住后后续巡检自动遵守。</div>
          <button type="button" class="sg-btn primary sm" data-action="remember-tweak-lesson">记住偏好</button>
        </div>`
          : ''
      }

      ${
        prop?.ambiguity && !prop.ambiguity.answeredOptionId
          ? `
        <div class="sg-amb-card">
          <span class="sg-micro-note accent">需要你拍板</span>
          <strong style="font-size:12.5px;line-height:1.5;">${escapeHtml(prop.ambiguity.prompt)}</strong>
          <div style="display:flex;flex-direction:column;gap:5px;">
            ${prop.ambiguity.options
              .map(
                (opt) => `
              <button type="button" class="sg-amb-opt" data-answer-ambiguity="${escapeHtml(opt.id)}">
                <strong>${escapeHtml(opt.label)}</strong>
                <span style="font-size:11px;color:var(--sg-text-muted);">${escapeHtml(opt.detail)}</span>
              </button>`,
              )
              .join('')}
          </div>
        </div>`
          : ''
      }

      ${
        prop?.status === 'circuit-broken' || targetRev.circuitBreakReason
          ? `
        <div class="sg-note-box cinnabar">
          <strong>自动重试已暂停 · 请手动处理</strong>
          <div style="margin-top:4px;">${escapeHtml(prop?.circuitBreakReason ?? targetRev.circuitBreakReason ?? '连续触发护栏拦截，已暂停自动重试。')}</div>
          <div style="display:flex;gap:6px;margin-top:8px;">
            <button type="button" class="sg-btn sm" data-action="jump-edit">手动微调</button>
            <button type="button" class="sg-btn ghost sm" data-action="reset-circuit">恢复重试</button>
          </div>
        </div>`
          : ''
      }

      ${
        isBlockedTarget
          ? `
        <div class="sg-note-box cinnabar">
          <strong>${escapeHtml(formatRevisionShort(targetRev))} 已被护栏拦下</strong>
          <div style="margin-top:4px;">${escapeHtml(targetRev.violations.map((v) => v.message).join('；'))}</div>
        </div>`
          : ''
      }

      ${
        !isCleanPublished
          ? `
        <div style="display:flex;flex-direction:column;gap:8px;padding-top:2px;">
          ${
            !isAlreadyApplied
              ? `
            <button type="button" class="sg-btn primary full" data-action="apply-target-rev" ${isBlockedTarget ? 'disabled title="被护栏拦截的版本禁止采纳"' : ''}>
              ${escapeHtml(applyLabel)}
            </button>`
              : `
            <div class="sg-live-status is-inline">
              <span class="sg-live-dot"></span>
              <span>已是当前线上版</span>
            </div>`
          }
          ${
            prop && prop.status === 'pending'
              ? '<button type="button" class="sg-btn ghost full" data-action="open-snooze">暂缓处理…</button>'
              : ''
          }
        </div>`
          : ''
      }
    </div>
  `;
}

export function renderCrossPostPanel(
  state: AppState,
  article: SiteArticle,
  report?: CrossPostReport,
): string {
  const busy = state.busyCrossPostArticleId === article.id;
  return `
    <div class="sg-slop-sheet">
      <div class="sg-slop-head">
        <div>
          <strong style="font-size:14px;">跨篇观点对照与双向关联</strong>
          <div style="font-size:12px;color:var(--sg-text-muted);margin-top:3px;">
            从全站已发布文章中召回相关历史章节，对照观点演进、潜在张力与遗漏的双向引用（双端原句与锚点均经代码核验）。
          </div>
        </div>
        <button type="button" class="sg-btn primary sm" data-action="rerun-crosspost" ${busy ? 'disabled' : ''}>
          ${busy ? '对照分析中…' : report ? '重新对照' : '开始对照'}
        </button>
      </div>

      ${
        busy && !report
          ? `<div style="padding:36px 16px;text-align:center;color:var(--sg-text-muted);font-size:13px;">
              正在从全站已发布文章中检索相关章节，并由 Agent 对照观点演进与张力…
            </div>`
          : !report
            ? `<div style="padding:36px 16px;text-align:center;color:var(--sg-text-muted);font-size:13px;">
                点击右上角「开始对照」，将本稿与你过往已发布文章做跨时间观点核对。
              </div>`
            : `
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--sg-text-muted);padding:0 2px;">
          <span>对照旧文：${escapeHtml(report.checkedPastTitles.map((t) => `《${t}》`).join('、') || '暂无强相关旧文')} · 引擎：${escapeHtml(report.modelName)}${report.hallucinatedDropCount > 0 ? ` · 代码过滤 ${report.hallucinatedDropCount} 条未命中引用` : ''}</span>
          <span style="font-family:var(--sg-mono);">${escapeHtml(report.timestamp)}</span>
        </div>
        <div class="sg-note-box ${report.insights.length === 0 ? 'jade' : ''}">
          ${escapeHtml(report.summary)}
        </div>
        ${report.insights
          .map((item) => {
            const relTone =
              item.relation === 'tension'
                ? 'amber'
                : item.relation === 'backlink'
                  ? 'jade'
                  : '';
            return `
          <div class="sg-cp-card ${item.status !== 'open' ? 'is-resolved' : ''}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;">
              <span class="sg-micro-note ${relTone}" ${item.relation === 'evolution' ? 'style="color:var(--sg-accent);"' : ''}>${escapeHtml(relationLabel(item.relation))}</span>
              <button type="button" class="sg-link-btn" style="font-size:12px;" data-open-article="${escapeHtml(item.pastArticleId)}">
                《${escapeHtml(item.pastTitle)}》 · ${escapeHtml(item.pastDate)} →
              </button>
            </div>
            <div class="sg-cp-compare">
              <div class="sg-cp-quote-col">
                <span class="sg-cp-col-label">本文原句</span>
                <blockquote class="sg-cp-quote">“${escapeHtml(item.draftQuote)}”</blockquote>
              </div>
              <div class="sg-cp-quote-col">
                <span class="sg-cp-col-label">旧文原句（${escapeHtml(item.pastDate)}）</span>
                <blockquote class="sg-cp-quote is-past">“${escapeHtml(item.pastQuote)}”</blockquote>
              </div>
            </div>
            <div style="font-size:12.5px;color:var(--sg-text-sub);line-height:1.65;">${escapeHtml(item.analysis)}</div>
            ${
              item.status === 'open'
                ? `
              <div class="sg-slop-actions">
                <button type="button" class="sg-btn primary sm" data-cp-apply-both="${escapeHtml(item.id)}" title="同时给本文与旧文生成过护栏的双向呼应补丁（旧文保留原发布日与锚点）">生成双向补丁</button>
                <button type="button" class="sg-btn sm" data-cp-apply-forward="${escapeHtml(item.id)}">仅在本文呼应</button>
                <button type="button" class="sg-link-btn" style="font-size:12px;margin-left:auto;" data-cp-dismiss="${escapeHtml(item.id)}">已知差异（不再提醒）</button>
              </div>`
                : `
              <div style="display:flex;align-items:center;gap:12px;font-size:12px;color:var(--sg-text-muted);">
                <span>${
                  item.status === 'applied-both'
                    ? '已生成本文与旧文双向补丁（旧文原发布日与锚点已保护）'
                    : item.status === 'applied-forward'
                      ? '已在本文生成呼应补丁'
                      : '已标为已知差异，不再提醒'
                }</span>
                ${
                  item.status === 'applied-both'
                    ? `<button type="button" class="sg-link-btn sg-link-accent" style="font-size:12px;" data-open-article="${escapeHtml(item.pastArticleId)}">查看旧文 Diff →</button>`
                    : ''
                }
              </div>`
            }
          </div>`;
          })
          .join('')}`
      }
    </div>
  `;
}

export function renderAiSlopPanel(state: AppState, report?: AiSlopReviewReport): string {
  return `
    <div class="sg-slop-sheet">
      <div class="sg-slop-head">
        <div>
          <strong style="font-size:14px;">AI 痕迹检测（仅标出原句 · 不自动改写正文）</strong>
          <div style="font-size:12px;color:var(--sg-text-muted);margin-top:3px;">
            对照同栏目已发布旧文语感，标出疑似模板化或过度润色的句段，由你决定手改、套用参考或记入豁免。
          </div>
        </div>
        <button type="button" class="sg-btn primary sm" data-action="run-slop-review" ${state.busySlopReview ? 'disabled' : ''}>
          ${state.busySlopReview ? '检测中…' : report ? '重新检测' : '开始检测'}
        </button>
      </div>

      ${
        !report
          ? `<div style="padding:36px 16px;text-align:center;color:var(--sg-text-muted);font-size:13px;">
              点击右上角「开始检测」，对照你已发布的真实旧文检视本稿（不会改动任何原文）。
            </div>`
          : `
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--sg-text-muted);padding:0 2px;">
          <span>参照旧文：${escapeHtml(report.referencePosts.join('、') || '全站语料')} · 引擎：${escapeHtml(report.modelName)}${report.hallucinatedDropCount > 0 ? ` · 代码已过滤 ${report.hallucinatedDropCount} 条幻觉引用` : ''}</span>
          <span style="font-family:var(--sg-mono);">${escapeHtml(report.timestamp)}</span>
        </div>
        <div class="sg-note-box ${report.flags.length === 0 ? 'jade' : ''}">
          ${escapeHtml(report.summary)}
        </div>
        ${report.flags
          .map(
            (f) => `
          <div class="sg-slop-card ${f.status !== 'open' ? 'is-resolved' : ''}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;">
              <span class="sg-micro-note amber">${escapeHtml(f.tag)}</span>
              <span style="color:var(--sg-text-muted);">${
                f.status === 'applied'
                  ? '已采纳参考'
                  : f.status === 'dismissed'
                    ? '已记入豁免'
                    : f.referencePostTitle
                      ? `参照《${escapeHtml(f.referencePostTitle)}》`
                      : '原句已核验存在'
              }</span>
            </div>
            <blockquote class="sg-slop-quote">“${escapeHtml(f.quote)}”</blockquote>
            <div style="font-size:12.5px;color:var(--sg-text-sub);line-height:1.6;">${escapeHtml(f.reason)}</div>
            ${
              f.suggestion
                ? `<div class="sg-slop-suggestion"><strong>可选克制参考：</strong>${escapeHtml(f.suggestion)}</div>`
                : ''
            }
            ${
              f.status === 'open'
                ? `<div class="sg-slop-actions">
                    <button type="button" class="sg-btn sm" data-action="jump-edit">自己去手改</button>
                    ${
                      f.suggestion
                        ? `<button type="button" class="sg-btn ghost sm" data-apply-slop="${escapeHtml(f.id)}">套用此参考</button>`
                        : ''
                    }
                    <button type="button" class="sg-link-btn" style="font-size:12px;margin-left:auto;" data-dismiss-slop="${escapeHtml(f.id)}">不算问题（记入豁免）</button>
                  </div>`
                : ''
            }
          </div>`,
          )
          .join('')}`
      }
    </div>
  `;
}
