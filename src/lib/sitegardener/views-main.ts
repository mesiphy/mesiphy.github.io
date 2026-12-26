import type { DraftPrResult, SiteArticle } from './types.ts';
import {
  computeUnifiedGitDiff,
  countVisibleChars,
  mergeRepoLessons,
  parseLessonsMarkdown,
  renderGoalMd,
  renderGuardrailsJson,
  renderLessonsMd,
  renderMemoryLogJson,
} from './guardrails.ts';
import { detectProactiveCrossPostHints } from './cross-post.ts';
import type { DraftPrStatusInfo } from './pa-assistant.ts';
import {
  getEnabledPaStreamTools,
  normalizeDisabledTools,
  PA_FORBIDDEN_CAPABILITIES,
  PA_L2_TOOL_NAMES,
  PA_TOOL_REGISTRY,
  type PaToolSpec,
} from './pa-tools-registry.ts';
import {
  formatTokenCount,
  formatUsageClock,
  loadAiUsageStore,
  summarizeAiUsage,
  usageActionLabel,
} from './usage.ts';
import {
  getArticleRevisions,
  getPrimaryProposal,
  resolveActiveModelDisplay,
  type AppState,
  type InboxFilterKind,
} from './app-state.ts';
import {
  getVisiblePaSlashCommandsFromState,
  renderPaSlashMenuMarkup,
  renderPaTraceBlockMarkup,
} from './pa-controller.ts';
import {
  escapeHtml,
  formatRevisionShort,
  formatRevisionTitle,
  ICONS,
  renderPaMarkdown,
  renderStatusIcon,
  sanitizeExternalHttpsUrl,
  shortTitle,
} from './ui-utils.ts';

/** 常用模型快捷预设（供底部模型菜单一键切换） */
export const MODEL_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  mode: 'auto' | 'custom';
  baseUrl?: string;
  model?: string;
  hint: string;
}> = [
  { id: 'server', label: '托管默认模型', mode: 'auto', hint: 'Worker 托管' },
  {
    id: 'gpt-5',
    label: 'gpt-5',
    mode: 'custom',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-5',
    hint: 'OpenAI',
  },
  {
    id: 'deepseek-chat',
    label: 'deepseek-chat',
    mode: 'custom',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    hint: 'DeepSeek',
  },
  {
    id: 'kimi-k2-turbo-preview',
    label: 'kimi-k2-turbo-preview',
    mode: 'custom',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'kimi-k2-turbo-preview',
    hint: 'Kimi',
  },
];

/** 复用于 PA 对话流与文章工作区的 Draft PR 状态 / 预演卡片（严格使用 .sg-pr-card 体系） */
export function renderDraftPrCard(params: {
  pr: DraftPrResult;
  status?: DraftPrStatusInfo;
  articleId?: string;
  busyRefresh?: boolean;
  compact?: boolean;
}): string {
  const { pr, status, articleId, busyRefresh = false, compact = false } = params;
  const isLive = pr.mode === 'live';
  const badgeClass = isLive ? 'is-live' : 'is-dry-run';
  const safePrNumber =
    typeof pr.number === 'number' && Number.isInteger(pr.number) && pr.number > 0
      ? pr.number
      : null;
  const badgeText = isLive
    ? `已创建 Draft PR${safePrNumber ? ` #${safePrNumber}` : ''}`
    : '预演模式 · Dry-Run';
  const safePrUrl = isLive ? sanitizeExternalHttpsUrl(pr.url) : null;
  const safePreviewUrl = sanitizeExternalHttpsUrl(status?.previewUrl || pr.previewUrl);
  const totalBytes = pr.files.reduce(
    (sum, f) => sum + (Number.isFinite(Number(f.bytes)) ? Number(f.bytes) : 0),
    0,
  );

  const checksTone =
    status?.checksConclusion === 'success'
      ? 'jade'
      : status?.checksConclusion === 'failure'
        ? 'cinnabar'
        : status?.checksConclusion === 'pending'
          ? 'amber'
          : '';
  const checksLabel =
    status?.checksConclusion === 'success'
      ? 'CI 检查通过'
      : status?.checksConclusion === 'failure'
        ? 'CI 检查失败'
        : status?.checksConclusion === 'pending'
          ? 'CI 运行中'
          : status && status.checks.length === 0
            ? '暂无 CI 记录'
            : '';

  return `
    <div class="sg-pr-card" ${compact ? 'style="padding:12px 14px;gap:8px;"' : ''}>
      <div class="sg-pr-card-head">
        <div style="display:flex;align-items:center;gap:7px;min-width:0;">
          ${ICONS.gitPr}
          <span class="sg-pr-card-title">${escapeHtml(pr.commitMessage || 'SiteGardener Draft PR')}</span>
        </div>
        <span class="sg-pr-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
      </div>

      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:11.5px;color:var(--sg-text-muted);font-family:var(--sg-mono);">
        <span>${escapeHtml(pr.baseBranch)} &lt;- ${escapeHtml(pr.branchName)}</span>
        <span>· ${escapeHtml(String(pr.files.length))} 文件 / ${escapeHtml(totalBytes.toLocaleString('en-US'))} B</span>
        ${
          status
            ? `<span class="sg-micro-note ${checksTone}" style="font-family:var(--sg-sans);">${escapeHtml(status.state)}${checksLabel ? ` · ${escapeHtml(checksLabel)}` : ''}</span>`
            : ''
        }
      </div>

      ${
        !isLive
          ? `<div style="font-size:11.5px;color:var(--sg-text-muted);line-height:1.5;">
              当前为无凭据预演结果，已完成分支命名、路径白名单门禁与 PR 说明装配，未触碰真实 GitHub 仓库。
            </div>`
          : ''
      }

      <ul class="sg-pr-files">
        ${pr.files
          .map(
            (f) => `
          <li>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</span>
            <span style="color:var(--sg-text-muted);flex-shrink:0;">${escapeHtml(f.summary)} · ${escapeHtml(String(f.bytes ?? 0))} B</span>
          </li>`,
          )
          .join('')}
      </ul>

      ${
        status && status.checks.length > 0
          ? `<div style="display:flex;flex-wrap:wrap;gap:6px;font-size:11px;color:var(--sg-text-muted);">
              ${status.checks
                .slice(0, 4)
                .map(
                  (c) =>
                    `<span class="sg-micro-note ${
                      c.conclusion === 'success'
                        ? 'jade'
                        : c.conclusion === 'failure'
                          ? 'cinnabar'
                          : 'amber'
                    }">${escapeHtml(c.name)}：${escapeHtml(c.conclusion ?? c.status)}</span>`,
                )
                .join('')}
            </div>`
          : ''
      }

      <div class="sg-pr-links">
        ${
          safePrUrl
            ? `<a href="${escapeHtml(safePrUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.externalLink}<span>打开 GitHub PR</span></a>`
            : ''
        }
        ${
          safePreviewUrl
            ? `<a href="${escapeHtml(safePreviewUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.externalLink}<span>打开 Preview</span></a>`
            : ''
        }
        ${
          isLive && safePrNumber
            ? `<button
                type="button"
                class="sg-export-btn"
                data-refresh-pr-status="${escapeHtml(String(safePrNumber))}"
                ${articleId ? `data-pr-article-id="${escapeHtml(articleId)}"` : ''}
                ${busyRefresh ? 'disabled' : ''}
              >
                ${ICONS.refresh}
                <span>${busyRefresh ? '刷新中…' : '刷新状态'}</span>
              </button>`
            : ''
        }
        ${
          articleId
            ? `<button
                type="button"
                class="sg-export-btn"
                data-download-pr-patch="${escapeHtml(articleId)}"
              >
                ${ICONS.download}
                <span>下载 .patch</span>
              </button>`
            : ''
        }
      </div>
    </div>`;
}

/** AGY 同款「使用与消耗」统计区块（复用于底部浮层子卡与设置弹窗） */
export function renderUsageSummaryBlock(
  variant: 'popover' | 'settings',
  usageSubmenuOpen = false,
): string {
  const summary = summarizeAiUsage(loadAiUsageStore());
  const hasAny = summary.allTime.calls > 0;

  const bucketSub = (b: typeof summary.today): string => {
    if (b.calls === 0) return '暂无调用';
    const parts = [
      `入 ${formatTokenCount(b.promptTokens)}`,
      `出 ${formatTokenCount(b.completionTokens)}`,
    ];
    if (b.reasoningTokens > 0) parts.push(`思考 ${formatTokenCount(b.reasoningTokens)}`);
    return parts.join(' · ');
  };

  const bucketRight = (b: typeof summary.today): string => {
    if (b.calls === 0) return '<span class="sg-usage-val is-zero">0 tokens</span>';
    const exactTitle = `总计 ${b.totalTokens.toLocaleString('en-US')} tokens（输入 ${b.promptTokens.toLocaleString('en-US')} / 输出 ${b.completionTokens.toLocaleString('en-US')}），共 ${b.calls} 次调用`;
    return `
      <div class="sg-usage-right" title="${escapeHtml(exactTitle)}">
        <span class="sg-usage-val">${formatTokenCount(b.totalTokens)} tokens</span>
        <span class="sg-usage-calls">${b.calls} 次</span>
      </div>`;
  };

  if (variant === 'settings') {
    return `
      <div class="sg-usage-settings-card">
        <div class="sg-usage-head">
          <span class="sg-usage-title">API 使用与消耗</span>
          ${hasAny ? '<button type="button" class="sg-link-btn sg-usage-clear" data-action="clear-usage-log">清空记录</button>' : '<span class="sg-usage-hint">本地记录</span>'}
        </div>
        <div class="sg-usage-grid-3">
          <div class="sg-usage-stat" title="输入 ${summary.today.promptTokens.toLocaleString('en-US')} · 输出 ${summary.today.completionTokens.toLocaleString('en-US')}">
            <span class="sg-usage-stat-label">今日消耗</span>
            <strong class="sg-usage-stat-num">${formatTokenCount(summary.today.totalTokens)}</strong>
            <span class="sg-usage-stat-sub">${summary.today.calls} 次调用</span>
          </div>
          <div class="sg-usage-stat" title="输入 ${summary.last7Days.promptTokens.toLocaleString('en-US')} · 输出 ${summary.last7Days.completionTokens.toLocaleString('en-US')}">
            <span class="sg-usage-stat-label">近 7 天</span>
            <strong class="sg-usage-stat-num">${formatTokenCount(summary.last7Days.totalTokens)}</strong>
            <span class="sg-usage-stat-sub">${summary.last7Days.calls} 次调用</span>
          </div>
          <div class="sg-usage-stat" title="输入 ${summary.allTime.promptTokens.toLocaleString('en-US')} · 输出 ${summary.allTime.completionTokens.toLocaleString('en-US')}">
            <span class="sg-usage-stat-label">累计总计</span>
            <strong class="sg-usage-stat-num">${formatTokenCount(summary.allTime.totalTokens)}</strong>
            <span class="sg-usage-stat-sub">${summary.allTime.calls} 次调用</span>
          </div>
        </div>
        ${
          summary.byModel.length > 0
            ? `
          <div class="sg-usage-models-compact">
            ${summary.byModel
              .slice(0, 4)
              .map(
                (m) => `
              <div class="sg-usage-model-line">
                <span class="sg-usage-model-name">${escapeHtml(m.providerLabel)} · ${escapeHtml(m.model)}</span>
                <span class="sg-usage-model-val">${formatTokenCount(m.totalTokens)} tokens · ${m.calls} 次</span>
              </div>`,
              )
              .join('')}
          </div>`
            : '<div class="sg-usage-empty-inline">触发修订、发布复核或审校后，自动统计真实 API Token 消耗。</div>'
        }
      </div>`;
  }

  return `
    <div
      class="sg-usage-subcard ${usageSubmenuOpen ? 'is-open' : 'is-hidden'}"
      id="sg-usage-subcard"
      role="region"
      aria-label="API 使用与消耗"
      aria-hidden="${usageSubmenuOpen ? 'false' : 'true'}"
    >
      <div class="sg-usage-head">
        <span class="sg-usage-title">使用与消耗</span>
        ${hasAny ? '<button type="button" class="sg-link-btn sg-usage-clear" data-action="clear-usage-log">清空</button>' : '<span class="sg-usage-hint">API Key</span>'}
      </div>

      <div class="sg-usage-section">
        <div class="sg-usage-row">
          <div class="sg-usage-left">
            <span class="sg-usage-label">今日消耗</span>
            <span class="sg-usage-sub">${escapeHtml(bucketSub(summary.today))}</span>
          </div>
          ${bucketRight(summary.today)}
        </div>
        <div class="sg-usage-row">
          <div class="sg-usage-left">
            <span class="sg-usage-label">近 7 天</span>
            <span class="sg-usage-sub">${escapeHtml(bucketSub(summary.last7Days))}</span>
          </div>
          ${bucketRight(summary.last7Days)}
        </div>
        <div class="sg-usage-row">
          <div class="sg-usage-left">
            <span class="sg-usage-label">累计总计</span>
            <span class="sg-usage-sub">${escapeHtml(bucketSub(summary.allTime))}</span>
          </div>
          ${bucketRight(summary.allTime)}
        </div>
      </div>

      ${
        summary.byModel.length > 0
          ? `
        <div class="sg-usage-divider"></div>
        <div class="sg-usage-section">
          <div class="sg-usage-group-title">按模型统计</div>
          ${summary.byModel
            .slice(0, 4)
            .map(
              (m) => `
            <div class="sg-usage-row is-model">
              <div class="sg-usage-left">
                <span class="sg-usage-model-heading">${escapeHtml(m.model)}</span>
                <span class="sg-usage-sub">${escapeHtml(m.providerLabel)} · 入 ${formatTokenCount(m.promptTokens)} · 出 ${formatTokenCount(m.completionTokens)}</span>
              </div>
              <div class="sg-usage-right" title="总计 ${m.totalTokens.toLocaleString('en-US')} tokens">
                <span class="sg-usage-val">${formatTokenCount(m.totalTokens)}</span>
                <span class="sg-usage-calls">${m.calls} 次</span>
              </div>
            </div>`,
            )
            .join('')}
        </div>`
          : ''
      }

      ${
        summary.recent.length > 0
          ? `
        <div class="sg-usage-divider"></div>
        <div class="sg-usage-section">
          <div class="sg-usage-group-title">最近调用</div>
          <div class="sg-usage-recent-list">
            ${summary.recent
              .map((rec) => {
                const detailTitle = [
                  `${usageActionLabel(rec.action)}`,
                  rec.targetLabel ? `《${rec.targetLabel}》` : '',
                  `${rec.providerLabel} · ${rec.model}`,
                  rec.reported
                    ? `输入 ${rec.promptTokens.toLocaleString('en-US')} / 输出 ${rec.completionTokens.toLocaleString('en-US')}`
                    : '上游未回传 Token 数',
                  rec.elapsedMs ? `${(rec.elapsedMs / 1000).toFixed(1)}s` : '',
                ]
                  .filter(Boolean)
                  .join(' · ');
                return `
                <div class="sg-usage-recent-row" title="${escapeHtml(detailTitle)}">
                  <span class="sg-usage-recent-left">
                    <span class="sg-usage-recent-time">${escapeHtml(formatUsageClock(rec.timestamp))}</span>
                    <span class="sg-usage-recent-act">${escapeHtml(usageActionLabel(rec.action))}</span>
                  </span>
                  <span class="sg-usage-recent-tok">${rec.reported ? formatTokenCount(rec.totalTokens) : '未回传'}</span>
                </div>`;
              })
              .join('')}
          </div>
        </div>`
          : `
        <div class="sg-usage-empty">
          触发一次修订、发布复核或审校后，将自动记录真实的输入与输出 Token 消耗。
        </div>`
      }
    </div>`;
}

/**
 * AGY 同款底部模型向上弹出菜单：
 * 始终挂载 .sg-usage-subcard 并按 state.usageSubmenuOpen 附带 .is-open/.is-hidden，
 * 悬停「使用与消耗 >」时由局部 DOM 类名切换完成显隐，零整页重绘。
 */
export function renderModelMenuPopover(
  state: AppState,
  modelInfo: ReturnType<typeof resolveActiveModelDisplay>,
): string {
  const hasCustomKey = Boolean(state.llmConfig.customApiKey.trim());
  const isAuto = state.llmConfig.mode === 'auto';
  const isOffline = state.llmConfig.mode === 'offline';
  const isCustom = state.llmConfig.mode === 'custom';
  const autoSub = state.llmConfig.serverAvailable
    ? `${state.llmConfig.serverProviderLabel} · ${state.llmConfig.serverModel}`
    : '服务端未配置 Key';
  const customSub = hasCustomKey
    ? state.llmConfig.customModel.trim() || '自定义模型'
    : '去设置中填写 API Key';

  return `
    <div class="sg-model-popover" id="sg-model-popover" role="menu" aria-label="模型与使用消耗">
      <div class="sg-popover-group">
        <button
          type="button"
          class="sg-popover-item ${isAuto ? 'is-selected' : ''}"
          role="menuitemradio"
          aria-checked="${isAuto}"
          data-action="switch-llm-mode"
          data-llm-mode="auto"
        >
          <div class="sg-popover-item-main">
            <span class="sg-popover-item-title">
              <span class="sg-model-dot ${state.llmConfig.serverAvailable ? 'live' : ''}"></span>
              <span>${state.llmConfig.serverAvailable ? escapeHtml(state.llmConfig.serverProviderLabel) : '托管自动模式'}</span>
              ${state.llmConfig.serverAvailable ? `<span class="sg-popover-item-tag">${escapeHtml(state.llmConfig.serverModel)}</span>` : ''}
            </span>
            ${!state.llmConfig.serverAvailable ? `<span class="sg-popover-item-sub">${escapeHtml(autoSub)}</span>` : ''}
          </div>
          <span class="sg-popover-check">${isAuto ? ICONS.check : ''}</span>
        </button>

        <button
          type="button"
          class="sg-popover-item ${isCustom ? 'is-selected' : ''}"
          role="menuitemradio"
          aria-checked="${isCustom}"
          data-action="switch-llm-mode"
          data-llm-mode="custom"
        >
          <div class="sg-popover-item-main">
            <span class="sg-popover-item-title">
              <span>自有 API Key</span>
              <span class="sg-popover-item-tag">${escapeHtml(customSub)}</span>
            </span>
          </div>
          <span class="sg-popover-check">${isCustom ? ICONS.check : ''}</span>
        </button>

        <button
          type="button"
          class="sg-popover-item ${isOffline ? 'is-selected' : ''}"
          role="menuitemradio"
          aria-checked="${isOffline}"
          data-action="switch-llm-mode"
          data-llm-mode="offline"
        >
          <div class="sg-popover-item-main">
            <span class="sg-popover-item-title">
              <span>纯离线规则引擎</span>
              <span class="sg-popover-item-tag">零消耗</span>
            </span>
          </div>
          <span class="sg-popover-check">${isOffline ? ICONS.check : ''}</span>
        </button>
      </div>

      <div class="sg-popover-sep"></div>

      <div class="sg-popover-group" aria-label="快捷模型预设">
        <div style="padding:3px 10px 4px;font-size:11px;color:var(--sg-text-faint);display:flex;justify-content:space-between;align-items:center;">
          <span>模型预设</span>
          <span>${hasCustomKey ? '自有 Key 可即切' : '切自有 Key 生效'}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;padding:0 8px 4px;">
          ${MODEL_PRESETS.map((preset) => {
            const isActivePreset =
              preset.mode === 'auto'
                ? isAuto
                : isCustom && state.llmConfig.customModel.trim() === preset.model;
            return `
              <button
                type="button"
                class="sg-chip ${isActivePreset ? 'is-active' : ''}"
                style="${isActivePreset ? 'border-color:var(--sg-accent);color:var(--sg-accent);background:var(--sg-accent-soft);' : ''}"
                data-pick-model-preset="${escapeHtml(preset.id)}"
                title="${escapeHtml(preset.hint)}${preset.model ? ` · ${escapeHtml(preset.model)}` : ''}"
              >${escapeHtml(preset.label)}</button>`;
          }).join('')}
        </div>
      </div>

      <div class="sg-popover-sep"></div>

      <div class="sg-popover-group">
        <button
          type="button"
          class="sg-popover-item sg-popover-usage-trigger ${state.usageSubmenuOpen ? 'is-active' : ''}"
          id="sg-usage-submenu-trigger"
          data-action="toggle-usage-submenu"
          aria-expanded="${state.usageSubmenuOpen}"
        >
          <span class="sg-popover-item-title">
            ${ICONS.gauge}
            <span>使用与消耗</span>
          </span>
          <span class="sg-popover-arrow">${ICONS.chevronRight}</span>
        </button>
      </div>

      <div class="sg-popover-sep"></div>

      <div class="sg-popover-foot">
        <div class="sg-popover-foot-meta">
          <strong>${modelInfo.live ? 'API Key 在线' : '本地规则模式'}</strong>
          <span>${modelInfo.live ? '按调用真实记录 Token' : '点击右侧配置代理或 Key'}</span>
        </div>
        <button type="button" class="sg-popover-foot-btn" data-action="open-settings-from-menu">设置</button>
      </div>

      ${renderUsageSummaryBlock('popover', state.usageSubmenuOpen)}
    </div>`;
}

function resolveArtifactArticle(state: AppState): SiteArticle | undefined {
  if (state.artifactArticleId) {
    const exact = state.articles.find((a) => a.id === state.artifactArticleId);
    if (exact) return exact;
  }
  const withPendingDiff = state.articles.find((a) => {
    const revs = getArticleRevisions(state, a.id);
    const appliedId = state.appliedRevisionIdByArticle[a.id] ?? revs[0]?.id;
    return revs.length > 1 && revs.at(-1)?.id !== appliedId;
  });
  if (withPendingDiff) return withPendingDiff;
  const firstInbox = state.articles.find((a) => a.location === 'inbox');
  if (firstInbox) return firstInbox;
  return state.articles.find((a) => a.id === state.selectedArticleId) ?? state.articles[0];
}

function renderInlineArtifactDrawerBody(state: AppState): string {
  const artifactArticle = resolveArtifactArticle(state);
  if (!artifactArticle) {
    return '<div class="sg-float-empty">当前暂无可原地审阅的补丁或草稿。可在对话中让 PA 生成文章修订或草稿骨架。</div>';
  }

  const revs = getArticleRevisions(state, artifactArticle.id);
  const appliedId = state.appliedRevisionIdByArticle[artifactArticle.id] ?? revs[0]?.id ?? '';
  const latestRev = revs.at(-1) ?? revs[0];
  const baseRev =
    (latestRev && latestRev.id !== appliedId
      ? revs.find((r) => r.id === appliedId)
      : revs[Math.max(0, revs.length - 2)]) ?? revs[0];

  const unified =
    baseRev && latestRev
      ? computeUnifiedGitDiff(baseRev.markdown, latestRev.markdown, 2)
      : { lines: [], additions: 0, deletions: 0 };

  const isApplied = artifactArticle.location === 'published' && latestRev?.id === appliedId;
  const isBlocked = Boolean(latestRev && !latestRev.guardrailPassed);
  const busyPr = state.busyDraftPrArticleId === artifactArticle.id;
  const existingPr = state.draftPrByArticle[artifactArticle.id];

  // 列出有未采纳修订或属于待发布草稿的候选文章供原地切换
  const candidateArticles = state.articles.filter((a) => {
    if (a.id === artifactArticle.id || a.location === 'inbox') return true;
    const list = getArticleRevisions(state, a.id);
    const appId = state.appliedRevisionIdByArticle[a.id] ?? list[0]?.id;
    return list.length > 1 && list.at(-1)?.id !== appId;
  });

  return `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;flex-direction:column;gap:6px;padding:2px 4px;">
        ${
          candidateArticles.length > 1
            ? `<select class="sg-select" id="sg-artifact-select" aria-label="切换原地审阅文章" style="width:100%;">
                ${candidateArticles
                  .map(
                    (a) =>
                      `<option value="${escapeHtml(a.id)}" ${a.id === artifactArticle.id ? 'selected' : ''}>${a.location === 'inbox' ? '[草稿] ' : ''}${escapeHtml(a.frontmatter.title)}</option>`,
                  )
                  .join('')}
              </select>`
            : `<strong style="font-size:12.8px;color:var(--sg-text);line-height:1.4;">《${escapeHtml(artifactArticle.frontmatter.title)}》</strong>`
        }
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:11px;color:var(--sg-text-muted);font-family:var(--sg-mono);">
          <span>${artifactArticle.location === 'inbox' ? '待发布草稿' : '已上线'}</span>
          <span>· ${escapeHtml(latestRev ? formatRevisionShort(latestRev) : '原稿')}</span>
          ${
            unified.lines.length > 0
              ? `<span style="color:var(--sg-jade);">+${unified.additions}</span><span style="color:var(--sg-cinnabar);">-${unified.deletions}</span>`
              : `<span>· ${countVisibleChars(latestRev?.body ?? artifactArticle.body)} 字</span>`
          }
          ${
            isBlocked
              ? '<span class="sg-micro-note cinnabar" style="font-family:var(--sg-sans);">护栏已拦截</span>'
              : '<span class="sg-micro-note jade" style="font-family:var(--sg-sans);">护栏通过</span>'
          }
        </div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:6px;padding:0 4px;">
        ${
          !isApplied && latestRev
            ? `<button
                type="button"
                class="sg-btn primary sm"
                style="flex:1;"
                data-artifact-apply="${escapeHtml(artifactArticle.id)}"
                ${isBlocked ? 'disabled title="护栏拦截版本不可采纳"' : ''}
              >${artifactArticle.location === 'inbox' ? '采纳并发布' : '采纳修订'}</button>`
            : ''
        }
        <button
          type="button"
          class="sg-pr-btn"
          data-artifact-pr="${escapeHtml(artifactArticle.id)}"
          ${isBlocked || busyPr ? 'disabled' : ''}
        >${ICONS.gitPr}<span>${busyPr ? '提交中…' : 'Draft PR'}</span></button>
        <button
          type="button"
          class="sg-export-btn"
          data-artifact-fullscreen="${escapeHtml(artifactArticle.id)}"
          title="切到完整文章工作区"
        >全屏</button>
      </div>

      ${
        existingPr
          ? renderDraftPrCard({
              pr: existingPr,
              status: existingPr.number ? state.prStatusByNumber[existingPr.number] : undefined,
              articleId: artifactArticle.id,
              busyRefresh: existingPr.number ? state.busyPrStatusNumber === existingPr.number : false,
              compact: true,
            })
          : ''
      }

      ${
        isBlocked && latestRev
          ? `<div class="sg-note-box cinnabar" style="font-size:11.5px;">
              <strong>护栏已拦截此版本</strong>
              <div style="margin-top:3px;">${escapeHtml(latestRev.violations.map((v) => v.message).join('；'))}</div>
            </div>`
          : ''
      }

      ${
        unified.lines.length > 0
          ? `<div style="border:1px solid var(--sg-hairline-soft);border-radius:10px;overflow:hidden;background:var(--sg-canvas-bg);">
              <div style="padding:6px 9px;background:var(--sg-surface-subtle);border-bottom:1px solid var(--sg-hairline-soft);font-size:11px;font-family:var(--sg-mono);color:var(--sg-text-muted);display:flex;justify-content:space-between;gap:6px;">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(artifactArticle.filePath)}</span>
                <span style="flex-shrink:0;">Diff</span>
              </div>
              <div style="overflow-x:auto;max-height:360px;overflow-y:auto;">
                <table class="sg-diff-table" style="font-size:11px;" aria-label="原地 Unified Diff 预览">
                  <tbody>
                    ${unified.lines
                      .slice(0, 80)
                      .map((line) => {
                        if (line.type === 'hunk') {
                          return `<tr class="sg-diff-row hunk"><td class="sg-diff-sign"></td><td class="sg-diff-code">${escapeHtml(line.text)}</td></tr>`;
                        }
                        const sign = line.type === 'del' ? '-' : line.type === 'add' ? '+' : ' ';
                        const html = line.inlineHtml ?? escapeHtml(line.text);
                        return `<tr class="sg-diff-row ${line.type}"><td class="sg-diff-sign">${sign}</td><td class="sg-diff-code">${html || ' '}</td></tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>`
          : `<div style="border:1px solid var(--sg-hairline-soft);border-radius:10px;padding:10px 12px;background:var(--sg-surface-subtle);display:flex;flex-direction:column;gap:6px;">
              <div style="font-size:11px;color:var(--sg-text-muted);display:flex;justify-content:space-between;">
                <span>当前正文预览</span>
                <span>${escapeHtml(latestRev?.frontmatter.category || '未归类')}</span>
              </div>
              ${
                latestRev?.frontmatter.description
                  ? `<div style="font-size:11.5px;color:var(--sg-text-sub);">摘要：${escapeHtml(latestRev.frontmatter.description)}</div>`
                  : ''
              }
              <div class="sg-pa-prose" style="font-size:12px;line-height:1.6;max-height:320px;overflow-y:auto;">
                ${renderPaMarkdown((latestRev?.body ?? artifactArticle.body).slice(0, 1400))}
              </div>
            </div>`
      }
    </div>`;
}

/** 右侧双模抽屉：Agent Inbox（分标签 + 依据留痕 + 云端巡检异常合入）与 原地 Artifact 审阅 */
export function renderPaFloatingDrawer(
  state: AppState,
  proactiveHints: ReturnType<typeof detectProactiveCrossPostHints>,
): string {
  const pendingProps = state.proposals.filter(
    (p) => p.status === 'pending' || p.status === 'circuit-broken',
  );
  const adoptedProps = state.proposals.filter((p) => p.status === 'approved');
  const snoozedProps = state.proposals.filter(
    (p) => p.status === 'snoozed' || p.status === 'skipped-cooldown',
  );
  const alertProps = state.proposals.filter(
    (p) => p.priority === 'P0' || p.status === 'circuit-broken' || p.hadSelfHeal,
  );
  const activeReminders = state.reminders.filter((r) => r.status === 'active');
  const doneReminders = state.reminders.filter((r) => r.status === 'done');
  const patrolItems = state.patrolItems ?? [];
  const snoozedMemories = state.memoryLog.filter(
    (m) => m.decision === 'snoozed' || m.decision === 'dismissed',
  );
  const totalActiveCount =
    pendingProps.length + proactiveHints.length + activeReminders.length + patrolItems.length;

  const hasArtifactReady = Boolean(
    state.artifactArticleId ||
      state.articles.some((a) => {
        if (a.location === 'inbox') return true;
        const list = getArticleRevisions(state, a.id);
        const appId = state.appliedRevisionIdByArticle[a.id] ?? list[0]?.id;
        return list.length > 1 && list.at(-1)?.id !== appId;
      }),
  );

  if (!state.paDrawerOpen) {
    return `
      <button
        type="button"
        class="sg-float-toggle-pill"
        data-action="toggle-pa-drawer"
        title="展开右侧 Agent Inbox 与原地审阅抽屉"
        aria-expanded="false"
      >
        ${ICONS.panelRight}
        <span>收件箱</span>
        ${totalActiveCount > 0 ? `<span class="sg-float-pill-badge">${totalActiveCount}</span>` : ''}
      </button>`;
  }

  const renderProposalRow = (p: AppState['proposals'][number]): string => {
    const art = state.articles.find((a) => a.id === p.articleId);
    const subText = p.status === 'skipped-cooldown' ? (p.skipReason ?? p.evidence) : p.evidence;
    const latestMem = [...state.memoryLog].reverse().find((m) => m.proposalKey === p.key);
    const statusBadge =
      p.status === 'approved'
        ? '<span class="sg-micro-note jade">已采纳</span>'
        : p.status === 'snoozed'
          ? '<span class="sg-micro-note amber">已暂缓</span>'
          : p.status === 'skipped-cooldown'
            ? '<span class="sg-micro-note">休眠</span>'
            : p.status === 'circuit-broken'
              ? '<span class="sg-micro-note cinnabar">熔断挂起</span>'
              : p.hadSelfHeal
                ? `<span class="sg-heal-pill">${ICONS.shield}<span>已自愈</span></span>`
                : art?.location === 'inbox'
                  ? '<span class="sg-micro-note">待发布</span>'
                  : '';

    const evidenceParts: string[] = [];
    if (p.rewokenReason) {
      evidenceParts.push(`<strong>唤醒依据</strong>：${escapeHtml(p.rewokenReason)}`);
    } else if (p.status === 'skipped-cooldown' && p.skipReason) {
      evidenceParts.push(`<strong>休眠条件</strong>：${escapeHtml(p.skipReason)}`);
    } else if (latestMem) {
      evidenceParts.push(
        `<strong>上次决策</strong>：${escapeHtml(latestMem.reason)}${
          latestMem.recheckCondition ? ` · ${escapeHtml(latestMem.recheckCondition.label)}` : ''
        }`,
      );
    } else if (p.hadSelfHeal) {
      evidenceParts.push('<strong>护栏留痕</strong>：拦截激进捷径并已通过自愈重试');
    } else if (p.whyNow) {
      evidenceParts.push(`<strong>触发依据</strong>：${escapeHtml(p.whyNow.slice(0, 72))}`);
    }

    return `
      <div class="sg-float-item" data-open-article="${escapeHtml(p.articleId)}">
        <div class="sg-float-item-top">
          ${renderStatusIcon(p)}
          <span class="sg-float-item-title">${escapeHtml(p.title)}</span>
          <button
            type="button"
            class="sg-float-chat-btn"
            data-pa-discuss-proposal="${escapeHtml(p.id)}"
            title="带入站点 PA 对话框讨论"
          >
            ${ICONS.messageDot}
            <span>聊这条</span>
          </button>
        </div>
        <div class="sg-float-item-sub">${escapeHtml(subText)}</div>
        ${statusBadge ? `<div class="sg-float-item-foot">${statusBadge}</div>` : ''}
        ${
          evidenceParts.length > 0
            ? `<div class="sg-inbox-evidence">${evidenceParts.map((line) => `<span>${line}</span>`).join('')}</div>`
            : ''
        }
      </div>`;
  };

  const renderPatrolSection = (): string => {
    if (patrolItems.length === 0 && !state.patrolLatestRun) return '';
    return `
      <div class="sg-float-section">
        <div class="sg-float-section-head">
          <span>云端巡检异常</span>
          <span class="sg-float-section-meta">${
            state.patrolLatestRun
              ? `健康 ${state.patrolLatestRun.healthScore} · ${patrolItems.length} 项`
              : `${patrolItems.length} 项`
          }</span>
        </div>
        ${
          patrolItems.length === 0
            ? `<div class="sg-float-empty">${escapeHtml(state.patrolLatestRun?.summary ?? '最新云端定时巡检未发现异常。')}</div>`
            : `<div class="sg-float-list">
                ${patrolItems
                  .map((item) => {
                    const matchedLocal = state.articles.find(
                      (a) => a.id === item.articleId || a.slug === item.articleId,
                    );
                    return `
                    <div class="sg-float-item" ${matchedLocal ? `data-open-article="${escapeHtml(matchedLocal.id)}"` : ''}>
                      <div class="sg-float-item-top">
                        <span class="sg-status-icon" style="color:${item.priority === 'P0' ? 'var(--sg-cinnabar)' : 'var(--sg-amber)'};">${ICONS.alertCircle}</span>
                        <span class="sg-float-item-title">${escapeHtml(item.title)}</span>
                        <button
                          type="button"
                          class="sg-float-chat-btn"
                          data-pa-discuss-patrol="${escapeHtml(item.id)}"
                          title="带入站点 PA 对话框排查"
                        >
                          ${ICONS.messageDot}
                          <span>聊这条</span>
                        </button>
                      </div>
                      <div class="sg-float-item-sub">${escapeHtml(item.evidence || item.whyNow)}</div>
                      <div class="sg-inbox-evidence">
                        <span><strong>巡检来源</strong>：${escapeHtml(item.priority)} · ${escapeHtml(item.whyNow || 'GitHub Actions 定时巡检')}</span>
                      </div>
                    </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>`;
  };

  const renderRemindersSection = (): string => `
    <div class="sg-float-section">
      <div class="sg-float-section-head">
        <span>长期提醒</span>
        <button type="button" class="sg-float-add-link" data-action="prefill-remind">+ 记一条</button>
      </div>
      ${
        state.reminders.length === 0
          ? '<div class="sg-float-empty">暂无长期提醒，输入 <code>/remind</code> 或直接交代给 PA</div>'
          : `<div class="sg-float-list">
          ${[...activeReminders, ...doneReminders]
            .map(
              (r) => `
            <div class="sg-rem-row ${r.status === 'done' ? 'is-done' : ''}">
              <input
                type="checkbox"
                class="sg-rem-check"
                data-toggle-reminder="${escapeHtml(r.id)}"
                ${r.status === 'done' ? 'checked' : ''}
                aria-label="标记提醒完成"
              />
              <div class="sg-rem-body">
                <div class="sg-rem-title">${escapeHtml(r.title)}</div>
                <div class="sg-rem-meta">
                  ${r.cadence ? `<span>${escapeHtml(r.cadence)}</span>` : ''}
                  ${
                    r.articleId && r.articleTitle
                      ? `<button type="button" class="sg-rem-art-link" data-open-article="${escapeHtml(r.articleId)}">《${escapeHtml(r.articleTitle)}》</button>`
                      : ''
                  }
                </div>
              </div>
              <div class="sg-rem-actions">
                <button
                  type="button"
                  class="sg-float-chat-btn is-icon-compact"
                  data-pa-discuss-reminder="${escapeHtml(r.id)}"
                  title="和 PA 聊这条提醒"
                >聊这条</button>
                <button
                  type="button"
                  class="sg-rem-del"
                  data-remove-reminder="${escapeHtml(r.id)}"
                  title="删除提醒"
                  aria-label="删除提醒"
                >${ICONS.close}</button>
              </div>
            </div>`,
            )
            .join('')}
        </div>`
      }
    </div>`;

  const renderSnoozedSection = (): string => `
    <div class="sg-float-section">
      <div class="sg-float-section-head">
        <span>休眠与冷却记忆</span>
        <span class="sg-float-section-meta">${snoozedProps.length + snoozedMemories.length} 条</span>
      </div>
      ${
        snoozedProps.length === 0 && snoozedMemories.length === 0
          ? '<div class="sg-float-empty">暂无休眠或暂缓项。使用 <code>/snooze</code> 设定唤醒条件。</div>'
          : `<div class="sg-float-list">
              ${snoozedProps.map(renderProposalRow).join('')}
              ${snoozedMemories
                .filter((m) => !snoozedProps.some((p) => p.key === m.proposalKey))
                .slice(-8)
                .reverse()
                .map(
                  (m) => `
                  <div class="sg-float-item" data-open-article="${escapeHtml(m.articleId)}">
                    <div class="sg-float-item-top">
                      <span class="sg-micro-note ${m.decision === 'snoozed' ? 'amber' : ''}">${m.decision === 'snoozed' ? '暂缓' : '忽略'}</span>
                      <span class="sg-float-item-title">${escapeHtml(m.title)}</span>
                    </div>
                    <div class="sg-inbox-evidence">
                      <span><strong>决策依据</strong>：${escapeHtml(m.reason)}</span>
                      ${
                        m.recheckCondition
                          ? `<span><strong>唤醒条件</strong>：${escapeHtml(m.recheckCondition.label)}（第 ${m.recordedCycle} 周记录）</span>`
                          : ''
                      }
                    </div>
                  </div>`,
                )
                .join('')}
            </div>`
      }
    </div>`;

  const inboxTabs: ReadonlyArray<{ id: InboxFilterKind; label: string; title: string; count?: number }> = [
    { id: 'all', label: '全部', title: '查看全部活跃事项', count: totalActiveCount },
    { id: 'pending', label: '需拍板', title: '需拍板的巡检建议与脉络呼应', count: pendingProps.length + proactiveHints.length },
    { id: 'alerts', label: '异常', title: '云端巡检异常与本地高优告警', count: alertProps.length + patrolItems.length },
    { id: 'reminders', label: '提醒', title: '长期提醒清单', count: activeReminders.length },
    { id: 'snoozed', label: '休眠', title: '已暂缓休眠事项', count: snoozedProps.length + snoozedMemories.length },
  ];

  const renderInboxBody = (): string => {
    const f = state.inboxFilter;
    const blocks: string[] = [];

    if (f === 'all' || f === 'pending') {
      blocks.push(`
        <div class="sg-float-section">
          <div class="sg-float-section-head">
            <span>需拍板建议</span>
            <span class="sg-float-section-meta">${pendingProps.length} 待决${proactiveHints.length > 0 ? ` · ${proactiveHints.length} 呼应` : ''}</span>
          </div>
          ${
            pendingProps.length === 0 && proactiveHints.length === 0
              ? '<div class="sg-float-empty">当前没有需要拍板的巡检建议</div>'
              : `<div class="sg-float-list">
                  ${pendingProps.map(renderProposalRow).join('')}
                  ${proactiveHints
                    .map(
                      (h) => `
                    <div class="sg-float-item" data-open-crosspost="${escapeHtml(h.articleId)}">
                      <div class="sg-float-item-top">
                        <span class="sg-status-icon" style="color:var(--sg-accent);" title="跨篇脉络呼应"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="5.2" cy="8" r="3" stroke="currentColor" stroke-width="1.35"/><circle cx="10.8" cy="8" r="3" stroke="currentColor" stroke-width="1.35"/></svg></span>
                        <span class="sg-float-item-title">《${escapeHtml(h.articleTitle)}》脉络呼应</span>
                        <button
                          type="button"
                          class="sg-float-chat-btn"
                          data-pa-discuss-crosspost="${escapeHtml(h.articleId)}"
                          title="带入站点 PA 对话框讨论"
                        >
                          ${ICONS.messageDot}
                          <span>聊这条</span>
                        </button>
                      </div>
                      <div class="sg-float-item-sub">关联 ${escapeHtml(h.relatedTitles.map((t) => `《${t}》`).join('、'))}</div>
                      <div class="sg-inbox-evidence"><span><strong>共享主题</strong>：${escapeHtml(h.sharedTopics.join('、') || '主题延续')}</span></div>
                    </div>`,
                    )
                    .join('')}
                </div>`
          }
        </div>`);
    }

    if (f === 'alerts') {
      if (patrolItems.length > 0 || state.patrolLatestRun) {
        blocks.push(renderPatrolSection());
      }
      blocks.push(`
        <div class="sg-float-section">
          <div class="sg-float-section-head">
            <span>本地高优 / 护栏告警</span>
            <span class="sg-float-section-meta">${alertProps.length} 项</span>
          </div>
          ${
            alertProps.length === 0
              ? '<div class="sg-float-empty">当前本地扫描无 P0 告警或护栏熔断异常</div>'
              : `<div class="sg-float-list">${alertProps.map(renderProposalRow).join('')}</div>`
          }
        </div>`);
    } else if (f === 'all' && patrolItems.length > 0) {
      blocks.push(renderPatrolSection());
    }

    if (f === 'all' || f === 'reminders') {
      blocks.push(renderRemindersSection());
    }

    if (f === 'snoozed') {
      blocks.push(renderSnoozedSection());
    }

    if (f === 'all' && adoptedProps.length > 0) {
      blocks.push(`
        <details class="sg-pa-trace" ${state.paAdoptedCollapsed ? '' : 'open'}>
          <summary class="sg-pa-trace-summary" data-action="toggle-adopted-collapse">
            <span>已采纳项（${adoptedProps.length}）</span>
            <span class="sg-pa-trace-chevron">${ICONS.chevronRight}</span>
          </summary>
          <div class="sg-float-list" style="padding:6px;">
            ${adoptedProps.map(renderProposalRow).join('')}
          </div>
        </details>`);
    }

    return `
      <div class="sg-inbox-tabs" role="tablist" aria-label="Agent Inbox 筛选">
        ${inboxTabs
          .map(
            (t) => `
          <button
            type="button"
            role="tab"
            class="sg-inbox-tab ${state.inboxFilter === t.id ? 'is-active' : ''}"
            aria-selected="${state.inboxFilter === t.id}"
            data-inbox-filter="${t.id}"
            title="${escapeHtml(t.title)}"
          >
            <span>${t.label}</span>
            ${t.count && t.count > 0 ? `<span style="opacity:0.72;">${t.count}</span>` : ''}
          </button>`,
          )
          .join('')}
      </div>
      ${blocks.join('')}`;
  };

  return `
    <aside class="sg-float-drawer" aria-label="Agent Inbox 与原地审阅抽屉">
      <div class="sg-float-head">
        <div class="sg-drawer-mode-switch" role="tablist" aria-label="抽屉模式切换">
          <button
            type="button"
            role="tab"
            class="${state.drawerTab === 'inbox' ? 'is-active' : ''}"
            aria-selected="${state.drawerTab === 'inbox'}"
            data-drawer-tab="inbox"
          >
            <span>收件箱</span>
            ${totalActiveCount > 0 ? `<span class="sg-float-count">${totalActiveCount}</span>` : ''}
          </button>
          <button
            type="button"
            role="tab"
            class="${state.drawerTab === 'artifact' ? 'is-active' : ''}"
            aria-selected="${state.drawerTab === 'artifact'}"
            data-drawer-tab="artifact"
          >
            <span>原地审阅</span>
            ${hasArtifactReady ? '<span class="sg-nav-dot" aria-hidden="true"></span>' : ''}
          </button>
        </div>
        <button
          type="button"
          class="sg-float-collapse-btn"
          data-action="toggle-pa-drawer"
          title="折叠浮窗"
          aria-label="折叠右侧抽屉"
        >
          <span>收起</span>
          ${ICONS.chevronRight}
        </button>
      </div>

      <div class="sg-float-scroll">
        ${state.drawerTab === 'artifact' ? renderInlineArtifactDrawerBody(state) : renderInboxBody()}
      </div>
    </aside>`;
}

/** 主视图：站点 PA 流式对话工作台（多会话栏 + 工具轨迹 + 停止生成）+ 右侧 Agent Inbox/原地 Artifact 双模抽屉 */
export function renderGoalOverview(state: AppState): string {
  const proactiveHints = detectProactiveCrossPostHints({
    articles: state.articles,
    memoryLog: state.memoryLog,
    cachedReports: state.crossPostReportsByArticle,
  });
  const pendingCount = state.proposals.filter(
    (p) => p.status === 'pending' || p.status === 'circuit-broken',
  ).length;
  const activeReminderCount = state.reminders.filter((r) => r.status === 'active').length;
  const publishedCount = state.articles.filter((a) => a.location === 'published').length;
  const inboxCount = state.articles.filter((a) => a.location === 'inbox').length;
  const modelInfo = resolveActiveModelDisplay(state.llmConfig);
  const visibleCmds = getVisiblePaSlashCommandsFromState(state);
  const hasStreamingMsg = state.paMessages.some((m) => m.streaming);
  const canSend = !state.paBusy && state.paInput.trim().length > 0;
  const activeSession =
    state.paSessions.find((s) => s.id === state.activePaSessionId) ?? state.paSessions[0];
  const canDeleteSession = state.paSessions.length > 1 || state.paMessages.length > 0;

  return `
    <main class="sg-pa-stage ${state.paDrawerOpen ? 'is-drawer-open' : ''}">
      <div class="sg-pa-main">
        <!-- M2 多会话管理条 -->
        <div class="sg-pa-session-bar" aria-label="PA 对话会话切换">
          <select
            class="sg-pa-session-select"
            id="sg-pa-session-select"
            aria-label="切换当前会话"
            ${state.paBusy ? 'disabled' : ''}
          >
            ${state.paSessions
              .map(
                (s) =>
                  `<option value="${escapeHtml(s.id)}" ${s.id === state.activePaSessionId ? 'selected' : ''}>${escapeHtml(s.title)}${s.messages.length > 0 ? ` (${s.messages.length})` : ''}</option>`,
              )
              .join('')}
          </select>
          <button
            type="button"
            class="sg-pa-new-chat-btn"
            data-action="pa-new-session"
            ${state.paBusy ? 'disabled' : ''}
            title="开启一段全新对话"
          >
            ${ICONS.plus}
            <span>新对话</span>
          </button>
          <button
            type="button"
            class="sg-btn icon"
            data-action="pa-rename-session"
            title="重命名当前会话"
            aria-label="重命名当前会话"
            ${state.paBusy ? 'disabled' : ''}
          >${ICONS.edit}</button>
          <button
            type="button"
            class="sg-btn icon"
            data-action="pa-delete-session"
            title="${state.paSessions.length > 1 ? '删除当前会话' : '清空当前会话'}"
            aria-label="删除或清空当前会话"
            ${canDeleteSession && !state.paBusy ? '' : 'disabled'}
          >${ICONS.trash}</button>
          ${
            activeSession?.summary
              ? '<span class="sg-micro-note" style="margin-left:auto;" title="早期多轮对话已自动压缩为结构化上下文摘要">已压缩长程记忆</span>'
              : ''
          }
        </div>

        <div class="sg-pa-thread" id="sg-pa-thread" role="log" aria-label="站点 PA 对话流">
          <div class="sg-pa-thread-inner">
            ${
              state.paMessages.length === 0
                ? `
              <section class="sg-pa-welcome">
                <div class="sg-pa-welcome-head">
                  <div class="sg-pa-title-row">
                    <h1 class="sg-pa-title">站点 PA</h1>
                    <span class="sg-pa-tagline">把自由还给思考</span>
                  </div>
                  <p class="sg-pa-subtitle">
                    已同步 ${publishedCount} 篇线上文章、${inboxCount} 篇待发布草稿与 ${state.lessons.length} 条长期品味${pendingCount > 0 ? ` · 当前有 ${pendingCount} 项巡检建议待确认` : ''}${activeReminderCount > 0 ? ` · ${activeReminderCount} 条长期提醒` : ''}${state.patrolItems.length > 0 ? ` · 云端巡检 ${state.patrolItems.length} 项` : ''}
                  </p>
                </div>

                <div class="sg-pa-starter-grid" aria-label="常用指令与起手式">
                  <button type="button" class="sg-pa-starter" data-pa-quick-cmd="/learn">
                    <span class="sg-pa-starter-cmd">/learn</span>
                    <strong>沉淀写作偏好与规则</strong>
                    <span>写进 LESSONS.md 前先拿全站旧文做回归校验</span>
                  </button>
                  <button type="button" class="sg-pa-starter" data-pa-quick-cmd="/remind">
                    <span class="sg-pa-starter-cmd">/remind</span>
                    <strong>记一条长期提醒事项</strong>
                    <span>发文核对清单或回看计划，同步显示在右侧收件箱</span>
                  </button>
                  <button type="button" class="sg-pa-starter" data-pa-quick-send="/brief">
                    <span class="sg-pa-starter-cmd">/brief</span>
                    <strong>梳理当前最值得先处理的事</strong>
                    <span>综合全站健康度、待决巡检建议与长期提醒</span>
                  </button>
                  <button type="button" class="sg-pa-starter" data-pa-quick-cmd="/snooze">
                    <span class="sg-pa-starter-cmd">/snooze</span>
                    <strong>暂缓某条巡检建议</strong>
                    <span>约定冷却天数或扩写字数条件，到期再唤醒</span>
                  </button>
                </div>
              </section>`
                : `
              <div class="sg-pa-messages">
                ${state.paMessages
                  .map((m) => {
                    if (m.role === 'user') {
                      return `
                      <div class="sg-pa-msg is-user" data-pa-msg-id="${escapeHtml(m.id)}">
                        <div class="sg-pa-user-bubble">
                          ${
                            m.referenced
                              ? `<div class="sg-pa-ref-tag">${ICONS.messageDot}<span>${escapeHtml(m.referenced.title)}</span></div>`
                              : ''
                          }
                          <div class="sg-pa-user-text">${escapeHtml(m.content)}</div>
                        </div>
                      </div>`;
                    }

                    const prStatus = m.draftPr?.number
                      ? state.prStatusByNumber[m.draftPr.number]
                      : undefined;
                    const prArticleId =
                      m.actions?.find((a) => a.kind === 'prepare_draft_pr')?.payload.articleId ??
                      state.artifactArticleId;

                    return `
                      <div class="sg-pa-msg is-assistant" data-pa-msg-id="${escapeHtml(m.id)}">
                        <div data-pa-trace-slot>${renderPaTraceBlockMarkup(m)}</div>
                        <div class="sg-pa-prose" data-pa-prose>
                          ${
                            m.streaming && !m.content.trim()
                              ? '<div class="sg-pa-thinking"><span class="sg-pa-dot"></span><span>站点 PA 正在读取上下文…</span></div>'
                              : renderPaMarkdown(m.content)
                          }
                        </div>
                        ${
                          m.ruleCheck
                            ? `
                          <div class="sg-reg-gate-card sg-pa-reg-card">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                              <strong style="font-size:13px;color:var(--sg-text);">
                                ${m.ruleCheck.verdict === 'conflict' ? '规则回归拦截 · 与已有记忆冲突' : '规则回归拦截 · 检出旧文误伤风险'}
                              </strong>
                              <span class="sg-micro-note cinnabar">回测 ${m.ruleCheck.goldenSampleCount} 篇真旧文</span>
                            </div>
                            <div style="font-size:12.5px;color:var(--sg-text-sub);line-height:1.6;">
                              ${escapeHtml(m.ruleCheck.summary)}
                              ${m.ruleCheck.conflictReason ? `<div style="margin-top:4px;color:var(--sg-cinnabar);">${escapeHtml(m.ruleCheck.conflictReason)}</div>` : ''}
                            </div>
                            ${
                              m.ruleCheck.falsePositiveHits.length > 0
                                ? `
                              <div class="sg-reg-hits">
                                ${m.ruleCheck.falsePositiveHits
                                  .slice(0, 3)
                                  .map(
                                    (hit) => `
                                  <div class="sg-reg-hit-row">
                                    <div style="font-size:11.5px;color:var(--sg-text-muted);">《${escapeHtml(hit.articleTitle)}》· ${hit.location === 'description' ? '摘要' : '正文'}</div>
                                    <div class="sg-reg-hit-quote">“${escapeHtml(hit.quote)}”</div>
                                    <div style="font-size:11.5px;color:var(--sg-text-sub);">${escapeHtml(hit.reason)}</div>
                                  </div>`,
                                  )
                                  .join('')}
                              </div>`
                                : ''
                            }
                            ${
                              m.ruleCheck.narrowedRuleSuggestion
                                ? `<div class="sg-slop-suggestion"><strong>收窄建议：</strong>${escapeHtml(m.ruleCheck.narrowedRuleSuggestion)}</div>`
                                : ''
                            }
                            <div style="display:flex;flex-wrap:wrap;gap:8px;padding-top:2px;">
                              ${
                                m.ruleCheck.narrowedRuleSuggestion
                                  ? `<button type="button" class="sg-btn primary sm" data-pa-rule-narrow="${escapeHtml(m.id)}">采纳收窄版本写入</button>`
                                  : ''
                              }
                              <button type="button" class="sg-btn sm" data-pa-rule-candidate="${escapeHtml(m.id)}">暂存为待观察</button>
                              <button type="button" class="sg-btn ghost sm" data-pa-rule-dismiss="${escapeHtml(m.id)}">放弃</button>
                            </div>
                          </div>`
                            : ''
                        }
                        ${
                          m.draftPr
                            ? renderDraftPrCard({
                                pr: m.draftPr,
                                status: prStatus,
                                articleId: prArticleId,
                                busyRefresh: m.draftPr.number
                                  ? state.busyPrStatusNumber === m.draftPr.number
                                  : false,
                              })
                            : ''
                        }
                        ${
                          m.actions && m.actions.length > 0
                            ? `
                          <div class="sg-pa-actions">
                            ${m.actions
                              .map(
                                (act) => `
                              <div class="sg-pa-action-card ${act.status === 'executed' ? 'is-done' : ''}">
                                <div class="sg-pa-action-info">
                                  <strong>${escapeHtml(act.label)}</strong>
                                  <span>${escapeHtml(act.resultNote || act.detail)}</span>
                                </div>
                                ${
                                  act.status === 'executed'
                                    ? `<span class="sg-pa-action-done">${ICONS.check}<span>已执行</span></span>`
                                    : `<button
                                        type="button"
                                        class="sg-btn sm ${act.kind === 'open_article' ? '' : 'primary'}"
                                        data-pa-exec-msg="${escapeHtml(m.id)}"
                                        data-pa-exec-act="${escapeHtml(act.id)}"
                                      >${
                                        act.kind === 'open_article'
                                          ? '前往查看'
                                          : act.kind === 'prepare_draft_pr'
                                            ? '生成 Draft PR'
                                            : '确认执行'
                                      }</button>`
                                }
                              </div>`,
                              )
                              .join('')}
                          </div>`
                            : ''
                        }
                        <div class="sg-pa-msg-foot" style="justify-content:space-between;flex-wrap:wrap;">
                          <div style="display:inline-flex;align-items:center;gap:6px;">
                            <span>${escapeHtml(m.timestamp)}</span>
                            ${m.modelName ? `<span>· ${escapeHtml(m.modelName)}</span>` : ''}
                            ${m.streaming ? '<span>· 流式输出中</span>' : ''}
                          </div>
                          ${
                            !m.streaming && !m.ruleCheck
                              ? `<div style="display:inline-flex;align-items:center;gap:8px;">
                                  ${
                                    m.scopeHint === 'long-term'
                                      ? '<span class="sg-micro-note jade">已写入长期规则</span>'
                                      : m.scopeHint === 'once'
                                        ? '<span class="sg-micro-note">已标：仅本次生效</span>'
                                        : `<button type="button" class="sg-link-btn" style="font-size:11px;" data-pa-scope-once="${escapeHtml(m.id)}" title="标记本轮交互仅临时有效">仅本次生效</button>
                                           <span style="opacity:0.4;">/</span>
                                           <button type="button" class="sg-link-btn" style="font-size:11px;color:var(--sg-accent);" data-pa-promote-rule="${escapeHtml(m.id)}" title="提取本轮要求并走 /learn 黄金回归门禁写入 LESSONS.md">写入长期规则</button>`
                                  }
                                </div>`
                              : ''
                          }
                        </div>
                      </div>`;
                  })
                  .join('')}
                ${
                  state.paBusy && !hasStreamingMsg
                    ? `
                  <div class="sg-pa-msg is-assistant">
                    <div class="sg-pa-thinking">
                      <span class="sg-pa-dot"></span>
                      <span>站点 PA 正在运行回归校验与分析…</span>
                    </div>
                  </div>`
                    : ''
                }
              </div>`
            }
          </div>
        </div>

        <!-- AGY-Style Double-Bezel PA Composer with Slash Commands, Usage Menu & Stop Control -->
        <div class="sg-pa-composer-wrap">
          <div class="sg-pa-composer-inner">
            <div id="sg-pa-slash-slot">${renderPaSlashMenuMarkup(visibleCmds, state.paSlashMenuIndex)}</div>
            <div class="sg-composer-bezel">
              <div class="sg-composer-box">
                ${
                  state.paAttachedContext
                    ? `
                  <div class="sg-ann-tray">
                    <span class="sg-ann-chip is-pa-ref" title="${escapeHtml(state.paAttachedContext.summary)}">
                      ${ICONS.messageDot}
                      <span class="sg-ann-chip-comment">${escapeHtml(state.paAttachedContext.title)}</span>
                      <button type="button" class="sg-ann-chip-del" data-action="clear-pa-ref" aria-label="移除引用">×</button>
                    </span>
                  </div>`
                    : ''
                }
                <textarea
                  id="sg-pa-input"
                  class="sg-composer-input"
                  rows="2"
                  placeholder="${
                    state.paAttachedContext
                      ? `围绕「${escapeHtml(state.paAttachedContext.title)}」提问，或输入 /remind、/snooze（Enter 发送）`
                      : '和站点 PA 对话，或输入 / 使用 /learn、/remind、/snooze、/inspect 等命令（Enter 发送）'
                  }"
                >${escapeHtml(state.paInput)}</textarea>
                <div class="sg-composer-bar">
                  <div class="sg-composer-left">
                    <button
                      type="button"
                      class="sg-pa-cmd-trigger ${visibleCmds.length > 0 ? 'is-active' : ''}"
                      id="sg-pa-cmd-btn"
                      data-action="toggle-pa-slash-menu"
                      title="查看 /learn、/remind、/snooze 等快捷命令"
                    >
                      <span class="sg-pa-cmd-slash">/</span>
                      <span>命令</span>
                    </button>
                    ${(() => {
                      const totalTools = PA_TOOL_REGISTRY.length;
                      const disabledCount = normalizeDisabledTools(state.disabledPaTools).length;
                      const enabledCount = totalTools - disabledCount;
                      return `<button
                        type="button"
                        class="sg-pa-tools-pill ${disabledCount > 0 ? 'has-disabled' : ''}"
                        data-action="open-pa-tools"
                        title="${
                          disabledCount > 0
                            ? `当前启用 ${enabledCount}/${totalTools} 项 PA 工具（已禁用 ${disabledCount} 项），点击前往管理开关与权限分层`
                            : `查看或按项开关站点 PA 装配的 ${totalTools} 项工具与权限分层`
                        }"
                      >
                        <span>工具 ${enabledCount}/${totalTools}</span>
                      </button>`;
                    })()}
                    ${
                      state.paMessages.length > 0
                        ? `<button type="button" class="sg-link-btn" style="font-size:12px;" data-action="clear-pa-chat" ${state.paBusy ? 'disabled' : ''}>清空对话</button>`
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
                    ${
                      state.paBusy && hasStreamingMsg
                        ? `<button
                            type="button"
                            class="sg-pa-stop-btn"
                            id="sg-pa-stop"
                            data-action="stop-pa"
                            title="停止生成"
                            aria-label="停止生成"
                          >
                            ${ICONS.stop}
                          </button>`
                        : `<button
                            type="button"
                            class="sg-send-circle"
                            id="sg-pa-send"
                            data-action="submit-pa"
                            title="${state.paBusy ? '处理中' : '发送给站点 PA (Enter)'}"
                            aria-label="发送给站点 PA"
                            ${canSend ? '' : 'disabled'}
                          >
                            ${ICONS.sendArrow}
                          </button>`
                    }
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      ${renderPaFloatingDrawer(state, proactiveHints)}
    </main>
  `;
}

/** 二级独立页：演进与规则（跨周时间线、长期品味、工具与权限、目标契约、确定性护栏、暂缓记忆、运行轨迹） */
export function renderHarnessView(state: AppState): string {
  const totalTools = PA_TOOL_REGISTRY.length;
  const disabledToolCount = normalizeDisabledTools(state.disabledPaTools).length;
  const enabledToolCount = totalTools - disabledToolCount;
  const toolsTabLabel =
    disabledToolCount > 0
      ? `工具与权限 (${enabledToolCount}/${totalTools})`
      : `工具与权限 (${totalTools})`;

  return `
    <div class="sg-tabs-bar is-harness">
      <div class="sg-tabs" role="tablist" aria-label="演进与规则切换">
        ${(
          [
            ['timeline', `跨周演进 (${state.timeline.length})`],
            ['lessons', `长期品味 (${state.lessons.length})`],
            ['tools', toolsTabLabel],
            ['goal', '目标契约'],
            ['guardrails', '确定性护栏'],
            ['memory', `暂缓记忆 (${state.memoryLog.length})`],
            ['trace', `轨迹 (${state.traces.length})`],
          ] as const
        )
          .map(
            ([k, label]) => `
          <button type="button" role="tab" class="sg-tab" data-goal-tab="${k}" aria-selected="${state.goalSubTab === k}">${label}</button>`,
          )
          .join('')}
      </div>
      <button type="button" class="sg-btn ghost sm" data-action="export-contracts" title="导出 GOAL.md / GUARDRAILS.json / LESSONS.md / MEMORY_LOG.json 外部状态包">导出契约包</button>
    </div>

    <main class="sg-harness-view">
      ${renderGoalSubTabBody(state)}
    </main>
  `;
}

export function renderGoalSubTabBody(state: AppState): string {
  if (state.goalSubTab === 'timeline') {
    const hasSnoozedDraft =
      state.memoryLog.some(
        (m) => m.decision === 'snoozed' && m.articleId === 'goal-engineering-draft',
      ) && !state.draftExpanded;
    return `
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:18px;font-size:12px;color:var(--sg-text-muted);">
        <span>跨周期演示：验证暂缓冷却、增字唤醒与长期偏好复用（无新增变化时静默跳过）。</span>
        <div style="display:flex;align-items:center;gap:8px;">
          ${
            hasSnoozedDraft
              ? '<button type="button" class="sg-btn sm" data-action="expand-draft">模拟补写 380 字</button>'
              : ''
          }
          <button type="button" class="sg-btn sm" data-action="next-cycle" title="模拟时间向后推进 7 天并触发新一轮例行巡检">
            <span>模拟 +7 天巡检</span>
            ${ICONS.arrowRight}
          </button>
        </div>
      </div>
      <div class="sg-timeline">
        ${state.timeline
          .map(
            (ev) => `
          <div class="sg-timeline-item">
            <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px;">
              <div style="display:flex;align-items:baseline;gap:10px;">
                <strong style="font-size:13.5px;">第 ${ev.cycle} 周 · Day +${ev.day}</strong>
                <span style="font-size:12px;color:var(--sg-text-muted);">${escapeHtml(ev.triggerLabel)}</span>
              </div>
              <span style="font-family:var(--sg-mono);font-size:11.5px;color:var(--sg-text-muted);">健康 ${ev.healthBefore} → ${ev.healthAfter}</span>
            </div>
            <ul style="margin:2px 0 0;padding-left:16px;font-size:12.5px;color:var(--sg-text-sub);line-height:1.7;">
              ${ev.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
            </ul>
          </div>`,
          )
          .join('')}
      </div>`;
  }

  if (state.goalSubTab === 'lessons') {
    const pending = state.pendingRuleCheck;
    const publishedCount = state.articles.filter((a) => a.location === 'published').length;
    const repoLessons = parseLessonsMarkdown(state.repoContracts['LESSONS.md'] ?? '');
    const missingRepoLessonsCount =
      repoLessons.length > 0
        ? mergeRepoLessons(state.lessons, repoLessons).addedCount
        : 0;
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;font-size:12px;color:var(--sg-text-muted);gap:10px;flex-wrap:wrap;">
        <span>写时黄金回归门禁：任何新规则写入或升格前，先由 Agent 拿全站 ${publishedCount} 篇真实已发布文章试跑回测，防止规则过宽误伤好文或与旧规则冲突。</span>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${
            missingRepoLessonsCount > 0
              ? `<button type="button" class="sg-btn sm" data-action="load-repo-lessons" title="从仓库 .sitegardener/LESSONS.md 无损载入已固化的长期品味规则">载入仓库基线品味 (+${missingRepoLessonsCount})</button>`
              : ''
          }
          <button type="button" class="sg-btn ghost sm" data-action="toggle-goal-raw">${state.goalRawMode ? '列表视图' : '查看 LESSONS.md'}</button>
        </div>
      </div>

      ${
        !state.goalRawMode
          ? `
        <div class="sg-rule-add-bar">
          <input
            id="sg-new-lesson-input"
            class="sg-input"
            style="flex:1;"
            placeholder="输入想记住的规则（如：不要用反问句开头 / 禁用「系统」 / 避免「深度赋能」）"
            value="${escapeHtml(state.newLessonInput)}"
          />
          <button type="button" class="sg-btn primary sm" data-action="check-new-lesson" ${state.busyRuleRegression ? 'disabled' : ''}>
            ${state.busyRuleRegression ? 'Agent 回归试跑中…' : '回归校验并写入'}
          </button>
        </div>

        ${
          pending
            ? `
          <div class="sg-reg-gate-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:13.5px;color:var(--sg-text);">
                ${pending.report.verdict === 'conflict' ? '规则回归拦截 · 与已有记忆冲突' : '规则回归拦截 · 检出已发布旧文误伤风险'}
              </strong>
              <span class="sg-micro-note cinnabar">${escapeHtml(pending.report.usedLiveLlm ? pending.report.modelName : '本地回归')} · 回测 ${pending.report.goldenSampleCount} 篇真旧文</span>
            </div>
            <div style="font-size:12.5px;color:var(--sg-text-sub);line-height:1.65;">
              ${escapeHtml(pending.report.summary)}
              ${pending.report.conflictReason ? `<div style="margin-top:4px;color:var(--sg-cinnabar);">${escapeHtml(pending.report.conflictReason)}</div>` : ''}
            </div>
            ${
              pending.report.falsePositiveHits.length > 0
                ? `
              <div class="sg-reg-hits">
                ${pending.report.falsePositiveHits
                  .map(
                    (hit) => `
                  <div class="sg-reg-hit-row">
                    <div style="font-size:11.5px;color:var(--sg-text-muted);">
                      《${escapeHtml(hit.articleTitle)}》· ${hit.location === 'description' ? '摘要' : '正文'}
                    </div>
                    <div class="sg-reg-hit-quote">“${escapeHtml(hit.quote)}”</div>
                    <div style="font-size:11.5px;color:var(--sg-text-sub);">${escapeHtml(hit.reason)}</div>
                  </div>`,
                  )
                  .join('')}
              </div>`
                : ''
            }
            ${
              pending.report.narrowedRuleSuggestion
                ? `
              <div class="sg-slop-suggestion">
                <strong>Agent 收窄建议：</strong>${escapeHtml(pending.report.narrowedRuleSuggestion)}
              </div>`
                : ''
            }
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-top:2px;">
              ${
                pending.report.narrowedRuleSuggestion
                  ? '<button type="button" class="sg-btn primary sm" data-action="accept-narrowed-rule">采纳收窄版本写入</button>'
                  : ''
              }
              ${
                !pending.targetLessonId
                  ? '<button type="button" class="sg-btn sm" data-action="save-rule-as-candidate">降为「待观察」暂存</button>'
                  : ''
              }
              <button type="button" class="sg-btn ghost sm" data-action="dismiss-rule-check">放弃</button>
            </div>
          </div>`
            : ''
        }`
          : ''
      }

      ${
        state.goalRawMode
          ? `<pre class="sg-code">${escapeHtml(renderLessonsMd(state.lessons))}</pre>`
          : state.lessons.length === 0
            ? '<div style="padding:18px 0;font-size:12.5px;color:var(--sg-text-muted);">尚未沉淀长期偏好。可在上方输入一条规则测试黄金回归门禁，或在文章页勾选「记住偏好」。</div>'
            : `<div class="sg-plain-list">${state.lessons
                .map(
                  (l) => `
                <div class="sg-plain-row">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span style="font-family:var(--sg-mono);font-size:11.5px;color:var(--sg-text-muted);">${escapeHtml(l.id)} · ${l.status === 'confirmed' ? '已固化' : '待观察'} · 第 ${l.addedCycle} 周 · 命中 ${l.hitCount} 次</span>
                    <div style="display:flex;gap:10px;align-items:center;">
                      <button type="button" class="sg-link-btn" style="font-size:12px;" data-toggle-lesson-status="${escapeHtml(l.id)}">${l.status === 'confirmed' ? '降为待观察' : '回归校验并升格'}</button>
                      <button type="button" class="sg-link-btn" style="font-size:12px;color:var(--sg-cinnabar);" data-remove-lesson="${escapeHtml(l.id)}">移除</button>
                    </div>
                  </div>
                  <strong style="font-size:13.5px;">${escapeHtml(l.rule)}</strong>
                  ${l.regressionNote ? `<span style="font-size:11.5px;color:var(--sg-jade);">${escapeHtml(l.regressionNote)}</span>` : ''}
                  ${l.allowedPattern ? `<span style="font-size:12px;color:var(--sg-accent);">审校豁免：${escapeHtml(l.allowedPattern)}</span>` : ''}
                  ${l.badExample ? `<span style="font-size:12px;color:var(--sg-text-muted);">反例：${escapeHtml(l.badExample)}</span>` : ''}
                  ${l.goodExample ? `<span style="font-size:12px;color:var(--sg-jade);">正例：${escapeHtml(l.goodExample)}</span>` : ''}
                </div>`,
                )
                .join('')}</div>`
      }`;
  }

  if (state.goalSubTab === 'tools') {
    const disabledList = normalizeDisabledTools(state.disabledPaTools);
    const disabledSet = new Set(disabledList);
    const totalCount = PA_TOOL_REGISTRY.length;
    const enabledCount = totalCount - disabledSet.size;
    const isReadonlyPreset =
      disabledSet.size === PA_L2_TOOL_NAMES.length &&
      PA_L2_TOOL_NAMES.every((name) => disabledSet.has(name));
    const modelInfo = resolveActiveModelDisplay(state.llmConfig);
    const caps = state.serverCapabilities;
    const prModeLabel = state.customGithubToken.trim()
      ? '自带 Token · 可写回'
      : state.actorMode === 'owner' && caps.draftPrLive
        ? '站主托管 · 可创建 Draft PR'
        : '无凭据 · 仅 Dry-Run 预演';

    const renderToolCard = (tool: PaToolSpec): string => {
      const enabled = !disabledSet.has(tool.name);
      const tierTone = tool.tier === 'L0' ? 'jade' : tool.tier === 'L1' ? 'accent' : 'amber';
      const requiredSet = new Set(tool.parameters.required ?? []);
      const paramEntries = Object.entries(tool.parameters.properties);

      return `
        <div class="sg-tool-row ${enabled ? '' : 'is-disabled'}" data-tool-card="${escapeHtml(tool.name)}">
          <div class="sg-tool-row-top">
            <div class="sg-tool-meta">
              <span class="sg-micro-note ${tierTone}" style="font-family:var(--sg-mono);">${tool.tier}</span>
              <strong class="sg-tool-label">${escapeHtml(tool.label)}</strong>
              <code class="sg-tool-name">${escapeHtml(tool.name)}</code>
              ${
                tool.executionMode === 'approval-card'
                  ? '<span class="sg-tool-exec-tag">需审批卡</span>'
                  : '<span class="sg-tool-exec-tag is-auto">本地自动</span>'
              }
            </div>
            <div class="sg-tool-controls">
              <button
                type="button"
                class="sg-btn ghost sm"
                data-try-pa-tool="${escapeHtml(tool.name)}"
                title="${enabled ? '带着示例提问跳回站点 PA 试用此工具' : '请先启用此工具后再试用'}"
                ${enabled ? '' : 'disabled'}
              >去 PA 试试</button>
              <label class="sg-switch" title="${enabled ? `点击禁用 ${tool.label}` : `点击重新启用 ${tool.label}`}">
                <input
                  type="checkbox"
                  data-toggle-pa-tool="${escapeHtml(tool.name)}"
                  aria-label="启用工具 ${escapeHtml(tool.label)}"
                  ${enabled ? 'checked' : ''}
                />
                <span class="sg-switch-track"></span>
              </label>
            </div>
          </div>
          <p class="sg-tool-desc">${escapeHtml(tool.description)}</p>
          ${
            paramEntries.length > 0
              ? `
            <details class="sg-tool-params">
              <summary>查看参数 Schema（${paramEntries.length} 项）</summary>
              <ul class="sg-tool-param-list">
                ${paramEntries
                  .map(([pName, pSpec]) => {
                    const isReq = requiredSet.has(pName);
                    const enumHint = pSpec.enum?.length ? ` · 枚举：${pSpec.enum.join(' / ')}` : '';
                    return `<li>
                      <code>${escapeHtml(pName)}</code>
                      <span class="sg-tool-param-type">${escapeHtml(pSpec.type)}${isReq ? ' · 必填' : ' · 可选'}</span>
                      <span class="sg-tool-param-desc">${escapeHtml(pSpec.description)}${escapeHtml(enumHint)}</span>
                    </li>`;
                  })
                  .join('')}
              </ul>
            </details>`
              : ''
          }
        </div>`;
    };

    const groups: ReadonlyArray<{
      tier: 'L0' | 'L1' | 'L2';
      title: string;
      badge: string;
      tone: string;
      subtitle: string;
      items: readonly PaToolSpec[];
    }> = [
      {
        tier: 'L0',
        title: 'L0 · 只读检索',
        badge: 'AUTO',
        tone: 'jade',
        subtitle: '前端本地自动读取站内文章、健康度与提案事实并回传续流，零写入副作用。',
        items: PA_TOOL_REGISTRY.filter((t) => t.tier === 'L0'),
      },
      {
        tier: 'L1',
        title: 'L1 · 专项分析',
        badge: 'AUTO',
        tone: 'accent',
        subtitle: '调用独立审校或确定性回归检核，只输出核验报告，绝不自动覆盖作者正文。',
        items: PA_TOOL_REGISTRY.filter((t) => t.tier === 'L1'),
      },
      {
        tier: 'L2',
        title: 'L2 · 受控写入',
        badge: 'ASK',
        tone: 'amber',
        subtitle: '永不静默执行；模型发起调用后由网关拦截转为待确认审批卡，点击「确认执行」才生效。',
        items: PA_TOOL_REGISTRY.filter((t) => t.tier === 'L2'),
      },
    ];

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;font-size:12px;color:var(--sg-text-muted);gap:10px;flex-wrap:wrap;">
        <span>站点 PA 工具清单与实时权限开关（前后端共享单一真源）。关闭某项后，网关不再向模型暴露该工具 Schema 并在分发与本地执行层双重拦截。</span>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button
            type="button"
            class="sg-btn sm ${isReadonlyPreset ? 'is-active-preset' : ''}"
            data-action="pa-tools-readonly-only"
            title="禁用全部 9 项 L2 写入工具，仅保留 L0/L1 只读检索与分析"
          >${isReadonlyPreset ? '当前：仅只读模式' : '仅保留只读（禁 L2）'}</button>
          ${
            disabledSet.size > 0
              ? '<button type="button" class="sg-btn sm" data-action="pa-tools-enable-all">全部启用 (18/18)</button>'
              : ''
          }
          <button type="button" class="sg-btn ghost sm" data-action="toggle-goal-raw">${state.goalRawMode ? '卡片视图' : '查看有效 Schema'}</button>
        </div>
      </div>

      <div class="sg-tools-cap-strip" aria-label="运行时外部能力状态">
        <div class="sg-tools-cap-item">
          <span class="sg-tools-cap-label">已启用工具</span>
          <strong class="sg-tools-cap-val">${enabledCount} / ${totalCount}</strong>
          <span class="sg-tools-cap-sub">${disabledSet.size > 0 ? `已手动禁用 ${disabledSet.size} 项` : '全部三档工具已就绪'}</span>
        </div>
        <div class="sg-tools-cap-item">
          <span class="sg-tools-cap-label">流式工具通道</span>
          <strong class="sg-tools-cap-val">${modelInfo.live ? escapeHtml(`${modelInfo.providerLabel} ${modelInfo.modelName}`) : '本地规则引擎'}</strong>
          <span class="sg-tools-cap-sub">${caps.stream && modelInfo.live ? 'SSE 多轮续流 + L2 纯文本收口' : '离线确定性回退'}</span>
        </div>
        <div class="sg-tools-cap-item">
          <span class="sg-tools-cap-label">GitHub 落盘能力</span>
          <strong class="sg-tools-cap-val">${escapeHtml(prModeLabel)}</strong>
          <span class="sg-tools-cap-sub">路径白名单硬门禁 · 强制 draft: true</span>
        </div>
        <div class="sg-tools-cap-item">
          <span class="sg-tools-cap-label">云端定期巡检</span>
          <strong class="sg-tools-cap-val">${caps.d1 || caps.patrol ? 'D1 巡检已连接' : '本地浏览器态'}</strong>
          <span class="sg-tools-cap-sub">${state.patrolLatestRun ? `最近巡检：健康 ${state.patrolLatestRun.healthScore}` : 'HMAC-SHA256 静默巡检通道'}</span>
        </div>
      </div>

      ${
        state.goalRawMode
          ? `<pre class="sg-code">${escapeHtml(
              JSON.stringify(
                {
                  enabledCount,
                  totalCount,
                  disabledTools: disabledList,
                  activeUpstreamTools: getEnabledPaStreamTools(disabledList),
                },
                null,
                2,
              ),
            )}</pre>`
          : `
        <div class="sg-tools-sections">
          ${groups
            .map((g) => {
              const groupEnabled = g.items.filter((t) => !disabledSet.has(t.name)).length;
              return `
                <section class="sg-tools-group" aria-label="${escapeHtml(g.title)}">
                  <div class="sg-tools-group-head">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="sg-micro-note ${g.tone}" style="font-family:var(--sg-mono);">${g.badge}</span>
                      <h3>${escapeHtml(g.title)}</h3>
                      <span class="sg-tools-group-count">${groupEnabled}/${g.items.length} 已启用</span>
                    </div>
                    <span class="sg-tools-group-sub">${escapeHtml(g.subtitle)}</span>
                  </div>
                  <div class="sg-plain-list">
                    ${g.items.map(renderToolCard).join('')}
                  </div>
                </section>`;
            })
            .join('')}

          <section class="sg-tools-group is-forbidden" aria-label="L3 硬禁红线">
            <div class="sg-tools-group-head">
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="sg-micro-note cinnabar" style="font-family:var(--sg-mono);">FORBID</span>
                <h3>L3 · 硬禁红线（锁定不可开启）</h3>
                <span class="sg-tools-group-count">${PA_FORBIDDEN_CAPABILITIES.length} 项底线</span>
              </div>
              <span class="sg-tools-group-sub">永不向模型注册；即使模型强行编造对应工具调用，服务端白名单与路径门禁也会 100% 拦截丢弃。</span>
            </div>
            <div class="sg-plain-list">
              ${PA_FORBIDDEN_CAPABILITIES.map(
                (item) => `
                <div class="sg-tool-row is-forbidden">
                  <div class="sg-tool-row-top">
                    <div class="sg-tool-meta">
                      <span class="sg-micro-note cinnabar" style="font-family:var(--sg-mono);">L3</span>
                      <strong class="sg-tool-label">${escapeHtml(item.label)}</strong>
                      <code class="sg-tool-name">${escapeHtml(item.blockedExamples.join(' / '))}</code>
                    </div>
                    <span class="sg-tool-forbid-lock">硬拦截 · 不可开启</span>
                  </div>
                  <p class="sg-tool-desc">${escapeHtml(item.rationale)}</p>
                </div>`,
              ).join('')}
            </div>
          </section>
        </div>`
      }`;
  }

  if (state.goalSubTab === 'goal') {
    const soulMd = state.repoContracts['SOUL.md'];
    const lessonsMd = state.repoContracts['LESSONS.md'];
    const heartbeatMd = state.repoContracts['HEARTBEAT.md'];
    const hasRepoRefDocs = Boolean(soulMd || lessonsMd || heartbeatMd);
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;font-size:12px;color:var(--sg-text-muted);">
        <span>巡检策略与三级权限边界（自动执行 / 人工确认 / 严格禁止），修改策略后即时生效。</span>
        <button type="button" class="sg-btn ghost sm" data-action="toggle-goal-raw">${state.goalRawMode ? '列表视图' : '查看 GOAL.md'}</button>
      </div>
      ${
        state.goalRawMode
          ? `<pre class="sg-code">${escapeHtml(renderGoalMd(state.goal))}</pre>`
          : `
        <div class="sg-goal-policy-bar">
          <label class="sg-policy-field">
            <span class="sg-policy-label">维护重点</span>
            <select class="sg-select" id="sg-goal-focus" aria-label="维护重点">
              <option value="balanced" ${state.goal.focusMode === 'balanced' ? 'selected' : ''}>均衡维护</option>
              <option value="publish-intake" ${state.goal.focusMode === 'publish-intake' ? 'selected' : ''}>新稿发布优先</option>
              <option value="integrity-first" ${state.goal.focusMode === 'integrity-first' ? 'selected' : ''}>线上稳态优先</option>
            </select>
          </label>
          <label class="sg-policy-field">
            <span class="sg-policy-label">每轮推送上限</span>
            <select class="sg-select" id="sg-goal-budget" aria-label="每轮推送上限">
              <option value="2" ${state.goal.weeklyAttentionBudget === 2 ? 'selected' : ''}>最多 2 项</option>
              <option value="4" ${state.goal.weeklyAttentionBudget === 4 ? 'selected' : ''}>最多 4 项</option>
              <option value="6" ${state.goal.weeklyAttentionBudget === 6 ? 'selected' : ''}>最多 6 项</option>
            </select>
          </label>
        </div>
        <div class="sg-plain-list">${state.goal.permissions
          .map(
            (p) => `
          <div class="sg-plain-row">
            <div style="display:flex;align-items:baseline;gap:10px;">
              <span class="sg-micro-note ${p.tier === 'auto' ? 'jade' : p.tier === 'approval' ? 'amber' : 'cinnabar'}" style="font-family:var(--sg-mono);min-width:56px;">
                ${p.tier === 'auto' ? 'AUTO' : p.tier === 'approval' ? 'ASK' : 'FORBID'}
              </span>
              <strong style="font-size:13px;">${escapeHtml(p.action)}</strong>
            </div>
            <span style="padding-left:66px;font-size:12px;color:var(--sg-text-muted);">${escapeHtml(p.rationale)}</span>
          </div>`,
          )
          .join('')}</div>`
      }
      ${
        hasRepoRefDocs
          ? `
        <div style="margin-top:22px;padding-top:16px;border-top:1px solid var(--sg-hairline-soft);display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:11.5px;color:var(--sg-text-muted);">
            仓库只读契约参考（构建期同步自 <code>.sitegardener/</code>）
          </div>
          ${
            soulMd
              ? `
            <details class="sg-pa-trace">
              <summary class="sg-pa-trace-summary">
                <span><code>.sitegardener/SOUL.md</code> · 站主文风与人机分工契约</span>
                <span class="sg-pa-trace-chevron">${ICONS.chevronRight}</span>
              </summary>
              <pre class="sg-code" style="margin:8px;max-height:360px;overflow:auto;">${escapeHtml(soulMd)}</pre>
            </details>`
              : ''
          }
          ${
            lessonsMd
              ? `
            <details class="sg-pa-trace">
              <summary class="sg-pa-trace-summary">
                <span><code>.sitegardener/LESSONS.md</code> · 仓库已固化长期品味与规则清单</span>
                <span class="sg-pa-trace-chevron">${ICONS.chevronRight}</span>
              </summary>
              <pre class="sg-code" style="margin:8px;max-height:360px;overflow:auto;">${escapeHtml(lessonsMd)}</pre>
            </details>`
              : ''
          }
          ${
            heartbeatMd
              ? `
            <details class="sg-pa-trace">
              <summary class="sg-pa-trace-summary">
                <span><code>.sitegardener/HEARTBEAT.md</code> · 主动巡检清单与静默告警契约</span>
                <span class="sg-pa-trace-chevron">${ICONS.chevronRight}</span>
              </summary>
              <pre class="sg-code" style="margin:8px;max-height:360px;overflow:auto;">${escapeHtml(heartbeatMd)}</pre>
            </details>`
              : ''
          }
        </div>`
          : ''
      }`;
  }

  if (state.goalSubTab === 'guardrails') {
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;font-size:12px;color:var(--sg-text-muted);">
        <span>代码层确定性护栏，拦截删段清零死链与篡改发布日期等捷径行为。</span>
        <button type="button" class="sg-btn ghost sm" data-action="toggle-goal-raw">${state.goalRawMode ? '参数配置' : '查看 JSON'}</button>
      </div>
      ${
        state.goalRawMode
          ? `<pre class="sg-code">${escapeHtml(renderGuardrailsJson(state.guardrails))}</pre>`
          : `
        <div style="display:flex;flex-direction:column;gap:12px;font-size:13px;max-width:540px;">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-guard-input="forbidDelete" ${state.guardrails.forbidDeleteToFixLink ? 'checked' : ''} />
            <span>禁止通过删除段落消除死链（NO_DELETE_TO_FIX_LINK）</span>
          </label>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-guard-input="forbidDate" ${state.guardrails.forbidMutatePublishedDate ? 'checked' : ''} />
            <span>禁止修改已发布文章的原始 date（IMMUTABLE_PUBLISHED_DATE）</span>
          </label>
          <label style="display:flex;flex-direction:column;gap:5px;">
            <span style="font-size:12px;color:var(--sg-text-muted);">禁用词表（顿号或逗号分隔）</span>
            <input class="sg-input" data-guard-input="cliches" value="${escapeHtml(state.guardrails.bannedAiCliches.join('、'))}" />
          </label>
          <button type="button" class="sg-btn primary sm" style="align-self:flex-start;" data-action="apply-guardrails">保存并重新巡检</button>
        </div>`
      }`;
  }

  if (state.goalSubTab === 'memory') {
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;font-size:12px;color:var(--sg-text-muted);">
        <span>记录历次采纳、暂缓理由与重新唤醒条件。</span>
        <button type="button" class="sg-btn ghost sm" data-action="toggle-goal-raw">${state.goalRawMode ? '列表视图' : '查看 JSON'}</button>
      </div>
      ${
        state.goalRawMode
          ? `<pre class="sg-code">${escapeHtml(renderMemoryLogJson(state.memoryLog))}</pre>`
          : state.memoryLog.length === 0
            ? '<div style="padding:18px 0;font-size:12.5px;color:var(--sg-text-muted);">暂无历史决策记录。</div>'
            : `<div class="sg-plain-list">${[...state.memoryLog]
                .reverse()
                .map(
                  (m) => `
                <div class="sg-plain-row">
                  <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">
                    <span class="sg-micro-note ${m.decision === 'approved' ? 'jade' : m.decision === 'snoozed' ? 'amber' : ''}">
                      ${m.decision === 'approved' ? '已采纳' : m.decision === 'snoozed' ? '暂缓中' : '已忽略'}
                    </span>
                    <span style="font-family:var(--sg-mono);font-size:11px;color:var(--sg-text-muted);">第 ${m.recordedCycle} 周 · Day +${m.recordedDay}</span>
                  </div>
                  <strong>${escapeHtml(m.title)}</strong>
                  <span style="font-size:12px;color:var(--sg-text-sub);">${escapeHtml(m.reason)}${m.recheckCondition ? ` · 唤醒条件：${escapeHtml(m.recheckCondition.label)}` : ''}</span>
                </div>`,
                )
                .join('')}</div>`
      }`;
  }

  return `
    <div class="sg-plain-list" style="max-height:320px;overflow-y:auto;">
      ${[...state.traces]
        .reverse()
        .map(
          (t) => `
        <div style="display:flex;align-items:baseline;gap:10px;padding:7px 10px;border-radius:7px;background:var(--sg-tonal-1);font-size:12px;">
          <span style="font-family:var(--sg-mono);font-size:11px;color:var(--sg-text-faint);flex-shrink:0;">${escapeHtml(t.time)}</span>
          <span class="sg-micro-note ${t.level === 'block' ? 'cinnabar' : t.level === 'pass' ? 'jade' : t.level === 'warn' ? 'amber' : ''}" style="font-family:var(--sg-mono);flex-shrink:0;">C${escapeHtml(String(t.cycle))}·${escapeHtml(t.stage)}</span>
          <span style="color:var(--sg-text-sub);">${escapeHtml(t.message)}</span>
        </div>`,
        )
        .join('')}
    </div>`;
}

/** 渲染整页外壳（侧栏、顶栏含模式切换胶囊、主舞台、导入弹窗、设置弹窗含两档重置与 Toast） */
export function renderAppShell(state: AppState, articleViewHtml: string): string {
  const pendingProps = state.proposals.filter(
    (p) => p.status === 'pending' || p.status === 'circuit-broken',
  );
  const activeReminderCount = state.reminders.filter((r) => r.status === 'active').length;
  const paBadgeCount = pendingProps.length + activeReminderCount;
  const publishedArticles = state.articles.filter((a) => a.location === 'published');
  const visiblePublished = state.showAllPublished
    ? publishedArticles
    : publishedArticles.slice(0, 6);
  const inboxArticles = state.articles.filter((a) => a.location === 'inbox');
  const isDark = document.documentElement.dataset.sgTheme === 'dark';
  const currentArticle = state.articles.find((a) => a.id === state.selectedArticleId);
  const isLiveMode = state.workspaceMode === 'live';

  return `
    <div class="sg-shell">
      <!-- AGY-Style Clean Neutral Sidebar with Refined 1.5px Linear Icons -->
      <aside class="sg-sidebar" aria-label="站点导航">
        <div class="sg-side-head">
          <button type="button" class="sg-brand" data-action="go-goal">
            ${ICONS.brand}
            <span class="sg-brand-text">
              <span class="sg-brand-name">SiteGardener</span>
              <span class="sg-brand-tagline">把自由还给思考</span>
            </span>
          </button>
        </div>

        <div class="sg-nav-group sg-nav-primary">
          <button
            type="button"
            class="sg-nav-item sg-nav-upload"
            id="sg-upload-zone"
            data-action="open-paste"
            title="点击导入或直接拖入本地 .md 文件"
          >
            <span class="sg-nav-title">
              ${ICONS.plus}
              <span class="sg-nav-text">导入 .md 新稿</span>
            </span>
          </button>
          <button
            type="button"
            class="sg-nav-item"
            data-action="go-goal"
            aria-current="${state.activeView === 'goal' ? 'page' : 'false'}"
          >
            <span class="sg-nav-title">
              ${ICONS.pa}
              <span class="sg-nav-text">站点 PA</span>
            </span>
            ${paBadgeCount > 0 ? `<span class="sg-nav-count">${paBadgeCount}</span>` : ''}
          </button>
          <button
            type="button"
            class="sg-nav-item"
            data-action="go-harness"
            aria-current="${state.activeView === 'harness' ? 'page' : 'false'}"
          >
            <span class="sg-nav-title">
              ${ICONS.sliders}
              <span class="sg-nav-text">演进与规则</span>
            </span>
          </button>
        </div>

        <div class="sg-nav-scroll">
          <div class="sg-nav-group">
            <div class="sg-nav-label">
              ${ICONS.folder}
              <span>已上线文章</span>
            </div>
            ${visiblePublished
              .map((art) => {
                const revs = getArticleRevisions(state, art.id);
                const appliedId = state.appliedRevisionIdByArticle[art.id] ?? revs[0]?.id ?? '';
                const latestRev = revs.at(-1);
                const hasUnappliedRevision = Boolean(latestRev && latestRev.id !== appliedId);
                return `
                  <button
                    type="button"
                    class="sg-nav-item is-child"
                    data-open-article="${escapeHtml(art.id)}"
                    aria-current="${state.activeView === 'article' && state.selectedArticleId === art.id ? 'page' : 'false'}"
                  >
                    <span class="sg-nav-title">
                      <span class="sg-nav-text">${escapeHtml(shortTitle(art))}</span>
                    </span>
                    ${hasUnappliedRevision ? '<span class="sg-nav-dot" title="存在未采纳的新修订"></span>' : ''}
                  </button>`;
              })
              .join('')}
            ${
              publishedArticles.length > 6
                ? `<button type="button" class="sg-nav-more" data-action="toggle-all-published">${state.showAllPublished ? '收起列表' : `展开其余 ${publishedArticles.length - 6} 篇`}</button>`
                : ''
            }
          </div>

          <div class="sg-nav-group">
            <div class="sg-nav-label">
              ${ICONS.draft}
              <span>待发布草稿</span>
            </div>
            ${
              inboxArticles.length === 0
                ? '<div class="sg-nav-empty">暂无待发布草稿</div>'
                : inboxArticles
                    .map((art) => {
                      const prop = getPrimaryProposal(state, art.id);
                      const isCool = prop?.status === 'skipped-cooldown';
                      return `
                      <button
                        type="button"
                        class="sg-nav-item is-child"
                        data-open-article="${escapeHtml(art.id)}"
                        aria-current="${state.activeView === 'article' && state.selectedArticleId === art.id ? 'page' : 'false'}"
                      >
                        <span class="sg-nav-title">
                          <span class="sg-nav-text">${escapeHtml(shortTitle(art))}</span>
                        </span>
                        ${isCool ? '<span class="sg-nav-meta">休眠</span>' : ''}
                      </button>`;
                    })
                    .join('')
            }
          </div>
        </div>

        <div class="sg-side-foot">
          <div class="sg-side-foot-actions">
            <button
              type="button"
              class="sg-nav-item sg-foot-settings"
              data-action="open-settings"
              title="模型代理与外观设置"
            >
              <span class="sg-nav-title">
                ${ICONS.settings}
                <span class="sg-nav-text">设置</span>
              </span>
            </button>
            <button
              type="button"
              class="sg-btn icon"
              data-action="toggle-theme"
              title="${isDark ? '切换至亮色主题' : '切换至暗色主题'}"
              aria-label="切换明暗主题"
            >
              ${isDark ? ICONS.sun : ICONS.moon}
            </button>
          </div>
          <div class="sg-side-cycle">第 ${state.cycle} 周 · 下次巡检 Day +${state.currentDay + 7}</div>
        </div>
      </aside>

      <!-- AGY-Style Right Stage: Neutral Chrome Header + Elevated Pure White Surface -->
      <div class="sg-stage">
        <header class="sg-stage-head">
          <div class="sg-head-left">
            ${
              state.activeView === 'goal'
                ? '<span class="sg-crumb-root">tzujan.me</span><span class="sg-crumb-sep">/</span><span class="sg-head-title">站点 PA</span>'
                : state.activeView === 'harness'
                  ? `<span class="sg-crumb-root">tzujan.me</span><span class="sg-crumb-sep">/</span><span class="sg-head-title">演进与规则</span><span class="sg-head-sub">第 ${state.cycle} 周 · Day +${state.currentDay}</span>`
                  : `<span class="sg-crumb-root">${currentArticle?.location === 'inbox' ? '待发布草稿' : '已上线'}</span><span class="sg-crumb-sep">/</span><span class="sg-head-title">${escapeHtml(currentArticle?.frontmatter.title ?? '')}</span>`
            }
          </div>
          <div class="sg-head-right">
            <button
              type="button"
              class="sg-mode-pill ${isLiveMode ? 'is-live' : 'is-demo'}"
              data-action="toggle-workspace-mode"
              title="${
                isLiveMode
                  ? '当前为纯净主站语料（仅加载真实仓库文章）；点击切回面试演示模式（含示范草稿）'
                  : '当前为面试演示模式（含 2 篇示范待审草稿）；点击切换至纯净主站语料'
              }"
            >
              <span class="sg-mode-pill-dot" aria-hidden="true"></span>
              <span>${isLiveMode ? '纯净主站语料' : '面试演示模式'}</span>
            </button>
            <button
              type="button"
              class="sg-btn sm ghost"
              data-action="rescan-site"
              title="按当前目标策略与文章状态立即重新扫描全站"
            >
              ${ICONS.refresh}
              <span>重新巡检</span>
            </button>
          </div>
        </header>

        <div class="sg-stage-surface ${state.activeView === 'goal' ? 'is-pa' : ''}">
          ${
            state.activeView === 'goal'
              ? renderGoalOverview(state)
              : state.activeView === 'harness'
                ? renderHarnessView(state)
                : articleViewHtml
          }
        </div>
      </div>
    </div>

    <!-- Unified Import / Paste Markdown Modal -->
    <div class="sg-modal-backdrop" ${state.pasteModalOpen ? '' : 'hidden'} data-action="close-paste-backdrop">
      <div class="sg-modal" role="dialog" aria-modal="true" aria-label="导入 Markdown 新稿">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <strong style="font-size:15px;">导入 Markdown 新稿</strong>
          <button type="button" class="sg-btn ghost sm" data-action="close-paste">取消</button>
        </div>
        <label class="sg-side-upload" id="sg-modal-upload-zone" style="height:40px;">
          <input type="file" id="sg-md-file-input" accept=".md,.markdown,text/markdown" hidden />
          ${ICONS.plus}
          <span>选择或拖入本地 .md 文件</span>
        </label>
        <textarea id="sg-paste-input" class="sg-textarea" style="min-height:185px;font-family:var(--sg-mono);font-size:12px;" placeholder="或直接在此粘贴 Markdown 原文…">${escapeHtml(state.pasteDraftText)}</textarea>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <button type="button" class="sg-btn ghost sm" data-action="load-sample-upload">直接载入测试稿</button>
          <button type="button" class="sg-btn primary" data-action="submit-paste">导入并生成 Diff</button>
        </div>
      </div>
    </div>

    ${state.settingsOpen ? renderSettingsModal(state, isDark) : ''}

    ${renderDraftPrConfirmModal(state)}

    <div id="sg-toast" class="sg-toast" role="status" aria-live="polite"></div>
  `;
}

/** 仅在 settingsOpen 为 true 时渲染设置弹窗，杜绝关闭态将 API Key 与写回凭据明文驻留隐藏 DOM */
function renderSettingsModal(state: AppState, isDark: boolean): string {
  return `
    <div class="sg-modal-backdrop" data-action="close-settings-backdrop">
      <div class="sg-modal" role="dialog" aria-modal="true" aria-label="外观与模型代理设置">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <strong style="font-size:15px;">模型代理与外观</strong>
          <button type="button" class="sg-btn ghost sm" data-action="close-settings">关闭</button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-radius:10px;background:var(--sg-tonal-2);font-size:12.5px;">
          <span>当前外观</span>
          <button type="button" class="sg-btn sm" data-action="toggle-theme">${isDark ? '暗色主题 → 切换亮色' : '亮色主题 → 切换暗色'}</button>
        </div>
        ${renderUsageSummaryBlock('settings')}
        <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;">
          <strong>推理后端</strong>
          <p style="margin:0;font-size:12px;color:var(--sg-text-muted);">
            服务端通过 Cloudflare Worker 托管 API Key（前端零暴露），未配置或不可用时自动平滑降级到本地确定性引擎。
          </p>
          <label class="sg-radio-card">
            <input type="radio" name="sg-llm-mode" value="auto" ${state.llmConfig.mode === 'auto' ? 'checked' : ''} />
            <div>
              <strong>自动模式（推荐）</strong>
              <div style="color:var(--sg-text-muted);">${state.llmConfig.serverAvailable ? `已连接 ${escapeHtml(state.llmConfig.serverProviderLabel)} · ${escapeHtml(state.llmConfig.serverModel)}` : '当前无服务端 Key，使用本地确定性引擎'}</div>
            </div>
          </label>
          <label class="sg-radio-card">
            <input type="radio" name="sg-llm-mode" value="offline" ${state.llmConfig.mode === 'offline' ? 'checked' : ''} />
            <div><strong>纯离线确定性引擎</strong>（零延迟演示）</div>
          </label>
          <label class="sg-radio-card">
            <input type="radio" name="sg-llm-mode" value="custom" ${state.llmConfig.mode === 'custom' ? 'checked' : ''} />
            <div><strong>自有 API Key</strong>（仅存当前浏览器 localStorage）</div>
          </label>
          <input class="sg-input" id="sg-custom-key" type="password" placeholder="sk-... (OpenAI / Kimi API Key)" value="${escapeHtml(state.llmConfig.customApiKey)}" />
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
            <input class="sg-input" id="sg-custom-url" placeholder="Base URL" value="${escapeHtml(state.llmConfig.customBaseUrl)}" />
            <input class="sg-input" id="sg-custom-model" placeholder="模型名" value="${escapeHtml(state.llmConfig.customModel)}" />
          </div>
        </div>

        <!-- M3 云端 Draft PR 写回凭据（仅存 sessionStorage，关闭标签页即焚） -->
        <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;padding-top:8px;border-top:1px solid var(--sg-hairline-soft);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong>云端 Draft PR 写回凭据（可选）</strong>
            <span class="sg-micro-note ${state.actorMode === 'owner' || state.customGithubToken ? 'jade' : ''}">
              ${
                state.actorMode === 'owner'
                  ? '站主态已鉴权'
                  : state.customGithubToken
                    ? '已配置自带 PAT'
                    : 'Dry-Run 预演态'
              }
            </span>
          </div>
          <p style="margin:0;font-size:12px;color:var(--sg-text-muted);line-height:1.55;">
            仅保存在当前标签页的 <code>sessionStorage</code>，关闭标签页即自动销毁，绝不写入 <code>localStorage</code>。面试体验留空即可自动走完整 Dry-Run 预演，不触碰真实仓库。
          </p>
          <input
            class="sg-input"
            id="sg-owner-write-secret"
            type="password"
            autocomplete="off"
            placeholder="站主写回口令（对应 Worker SITEGARDENER_WRITE_SECRET）"
            value="${escapeHtml(state.ownerWriteSecret)}"
          />
          <input
            class="sg-input"
            id="sg-custom-github-token"
            type="password"
            autocomplete="off"
            placeholder="自带 GitHub Fine-grained PAT（仅需目标仓库 Contents & Pull requests 写权限）"
            value="${escapeHtml(state.customGithubToken)}"
          />
          <div style="font-size:11.5px;color:var(--sg-text-faint);">
            服务端能力：流式对话 ${state.serverCapabilities.stream ? '已就绪' : '离线'} · 托管 Draft PR ${state.serverCapabilities.draftPrLive ? '已配置' : '仅预演'} · D1 云端巡检 ${state.serverCapabilities.patrol ? '已启用' : '未启用'}
          </div>
        </div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px solid var(--sg-hairline-soft);">
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
            <button
              type="button"
              class="sg-btn ghost sm"
              data-action="reset-articles-only"
              title="重新从主站同步文章并清空修订缓存，完整保留长期提醒、规则偏好与对话记录"
            >仅重置文章缓存（保留提醒与规则）</button>
            <button
              type="button"
              class="sg-btn ghost sm"
              style="color:var(--sg-cinnabar);"
              data-action="reset-sandbox"
              title="清空全部本地检查点、提醒、规则与修订历史"
            >全部重置</button>
          </div>
          <button type="button" class="sg-btn primary sm" data-action="save-settings">保存</button>
        </div>
      </div>
    </div>`;
}

function renderDraftPrConfirmModal(state: AppState): string {
  if (!state.prModalArticleId) return '';
  const article = state.articles.find((a) => a.id === state.prModalArticleId);
  if (!article) return '';
  const revs = getArticleRevisions(state, article.id);
  const targetRev =
    (article.id === state.selectedArticleId
      ? revs.find((r) => r.id === state.diffTargetRevId)
      : undefined) ??
    revs.at(-1) ??
    revs[0];
  const appliedId = state.appliedRevisionIdByArticle[article.id] ?? revs[0]?.id;
  const baseRev = revs.find((r) => r.id === appliedId) ?? revs[0];
  const diff =
    baseRev && targetRev
      ? computeUnifiedGitDiff(baseRev.markdown, targetRev.markdown, 3)
      : { lines: [], additions: 0, deletions: 0 };
  const targetPath = article.filePath.startsWith('content/posts/')
    ? article.filePath
    : `content/posts/${article.slug}.md`;
  const willLive = Boolean(
    state.customGithubToken.trim() ||
      (state.actorMode === 'owner' && state.serverCapabilities.draftPrLive),
  );
  const confirmedLessons = state.lessons.filter((l) => l.status === 'confirmed').length;
  const busy = state.busyDraftPrArticleId === article.id;

  return `
    <div class="sg-modal-backdrop" data-action="close-pr-modal-backdrop">
      <div class="sg-pr-modal" role="dialog" aria-modal="true" aria-label="确认提交 Draft PR">
        <div class="sg-pr-card-head">
          <strong style="font-size:15px;">提交 GitHub Draft PR</strong>
          <span class="sg-pr-badge ${willLive ? 'is-live' : 'is-dry-run'}">
            ${willLive ? '真实创建 Draft PR' : '预演模式 · Dry-Run'}
          </span>
        </div>

        <p style="margin:0;font-size:12.5px;color:var(--sg-text-sub);line-height:1.6;">
          ${
            willLive
              ? '将通过 Worker 路径白名单安全门禁与 GitHub 5 步 Git Database API 创建独立分支和 Draft PR（绝不直接 push main）。'
              : '当前未填写写回凭据，将执行完整路径门禁校验并生成分支名、Commit 说明与 PR 正文预演卡，不触碰真实仓库。'
          }
        </p>

        <div style="display:flex;flex-direction:column;gap:6px;">
          <label for="sg-pr-modal-title" style="font-size:12px;color:var(--sg-text-muted);">Draft PR 标题</label>
          <input
            id="sg-pr-modal-title"
            class="sg-input"
            value="${escapeHtml(state.prModalTitle)}"
            placeholder="SiteGardener: 修订文章"
          />
        </div>

        <ul class="sg-pr-files">
          <li>
            <span>${escapeHtml(targetPath)}</span>
            <span style="color:var(--sg-text-muted);">${escapeHtml(targetRev ? formatRevisionTitle(targetRev) : '当前版本')} · +${diff.additions}/-${diff.deletions}</span>
          </li>
          ${
            state.prModalIncludeLessons && state.lessons.length > 0
              ? `<li><span>.sitegardener/LESSONS.md</span><span style="color:var(--sg-text-muted);">同步 ${state.lessons.length} 条规则</span></li>`
              : ''
          }
        </ul>

        ${
          state.lessons.length > 0
            ? `<label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
                <input type="checkbox" id="sg-pr-modal-lessons" ${state.prModalIncludeLessons ? 'checked' : ''} />
                <span>同时打包 <code>.sitegardener/LESSONS.md</code>（含 ${confirmedLessons} 条已固化规则）</span>
              </label>`
            : ''
        }

        <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:4px;border-top:1px solid var(--sg-hairline-soft);">
          <button type="button" class="sg-btn ghost sm" data-action="close-pr-modal">取消</button>
          <button
            type="button"
            class="sg-pr-btn"
            data-action="confirm-submit-draft-pr"
            ${busy ? 'disabled' : ''}
          >
            ${ICONS.gitPr}
            <span>${busy ? '提交中…' : willLive ? '创建 Draft PR' : '生成 Dry-Run 预演'}</span>
          </button>
        </div>
      </div>
    </div>`;
}
