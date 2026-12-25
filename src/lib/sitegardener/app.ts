import type {
  AiSlopReviewReport,
  ArticleRevision,
  CrossPostReport,
  CycleTimelineEvent,
  ExecutionAttempt,
  GoalFocusMode,
  GoalSpec,
  GuardrailConfig,
  InlineAnnotation,
  LessonItem,
  LlmModeConfig,
  LongTermReminder,
  MemoryRecord,
  PaActionCard,
  PaChatMessage,
  PaContextAttachment,
  Proposal,
  PublishReviewReport,
  RecheckCondition,
  RuleRegressionReport,
  SiteArticle,
  TaskCategory,
  TraceEvent,
} from './types.ts';
import {
  computeUnifiedGitDiff,
  countVisibleChars,
  findBannedTerms,
  parseMarkdownDocument,
  renderGoalMd,
  renderGuardrailsJson,
  renderLessonsMd,
  renderMemoryLogJson,
  scanSiteHealth,
  serializeArticleMarkdown,
  verifyProposalWithGuardrails,
} from './guardrails.ts';
import {
  buildArticlesFromRealCorpus,
  createCycleTwoArticle,
  createInitialSampleArticles,
  CUSTOM_MARKDOWN_PRESET,
  DEFAULT_GOAL_SPEC,
  DEFAULT_GUARDRAILS,
  type RawRepoPostInput,
} from './sample-site.ts';
import {
  makeTrace,
  parseCustomMarkdown,
  probeServerLlm,
  redoProposalWithFeedback,
  runInspectionCycle,
} from './agent-engine.ts';
import { runAiSlopReview } from './ai-slop-reviewer.ts';
import { runPublishReview } from './publish-reviewer.ts';
import {
  extractCandidateTermsFromRule,
  runRuleGoldenRegression,
} from './rule-regression.ts';
import {
  buildCrossPostLinkPatches,
  detectProactiveCrossPostHints,
  relationLabel,
  runCrossPostCheck,
} from './cross-post.ts';
import { applyStructuredPatch } from './patcher.ts';
import {
  buildContractExportBundle,
  clearHarnessCheckpoint,
  loadHarnessCheckpoint,
  saveHarnessCheckpoint,
} from './storage.ts';
import {
  clearAiUsageStore,
  formatTokenCount,
  formatUsageClock,
  loadAiUsageStore,
  summarizeAiUsage,
  usageActionLabel,
} from './usage.ts';
import {
  filterPaSlashCommands,
  inferReminderCadence,
  matchArticleFromText,
  PA_SLASH_COMMANDS,
  parsePaSlashCommand,
  runPaChat,
  type PaSlashCommandSpec,
} from './pa-assistant.ts';

interface AppState {
  /** 当前主视图：'goal'（站点 PA 主对话框 + 右侧悬浮建议浮窗）| 'harness'（演进与规则二级页）| 'article'（文章工作区） */
  activeView: 'goal' | 'harness' | 'article';
  goalSubTab: 'timeline' | 'lessons' | 'goal' | 'guardrails' | 'memory' | 'trace';
  goalRawMode: boolean;

  cycle: number;
  currentDay: number;
  cycleTwoInjected: boolean;
  draftExpanded: boolean;
  showAllPublished: boolean;
  goal: GoalSpec;
  guardrails: GuardrailConfig;
  articles: SiteArticle[];
  proposals: Proposal[];
  lessons: LessonItem[];
  memoryLog: MemoryRecord[];
  traces: TraceEvent[];
  timeline: CycleTimelineEvent[];

  /** 站点 PA 对话与长期提醒一等能力 */
  reminders: LongTermReminder[];
  paMessages: PaChatMessage[];
  paInput: string;
  paBusy: boolean;
  paDrawerOpen: boolean;
  paAttachedContext: PaContextAttachment | null;
  paSlashMenuIndex: number;
  paSlashMenuForced: boolean;

  /** 每篇文章的不可变版本历史链（v0, v1, v2...） */
  revisionsByArticle: Record<string, ArticleRevision[]>;
  /** 每篇文章当前正式生效（已采纳/线上）的版本 ID */
  appliedRevisionIdByArticle: Record<string, string>;
  /** 独立 AI 痕迹检测报告（按文章缓存，只高亮提醒绝不擅自覆盖正文） */
  slopReportsByArticle: Record<string, AiSlopReviewReport>;
  busySlopReview: boolean;
  /** Agent 发布前复核报告（程序硬检测 + 内容完整性 → Agent 组织自然语言，按文章缓存） */
  publishReviewsByArticle: Record<string, PublishReviewReport>;
  busyPublishReviewArticleId: string | null;
  /** 跨文章观点演进与双向关联对照报告（按文章持久化缓存） */
  crossPostReportsByArticle: Record<string, CrossPostReport>;
  busyCrossPostArticleId: string | null;
  /** 写时黄金回归门禁状态（Agent 试跑 15 篇真旧文后若过宽或冲突则挂起确认） */
  newLessonInput: string;
  busyRuleRegression: boolean;
  pendingRuleCheck: {
    report: RuleRegressionReport;
    targetLessonId?: string;
    badExample?: string;
  } | null;

  /** 当前文章工作区状态 */
  selectedArticleId: string;
  articleTab: 'diff' | 'edit' | 'preview' | 'slop' | 'crosspost';
  previewTheme: 'mist' | 'dusk';
  diffBaseRevId: string;
  diffTargetRevId: string;
  editorDraftText: string;
  editorDirty: boolean;
  marginMode: 'review' | 'snooze';
  /** AGY 风格行内标注注释与中下部对话框状态 */
  annotations: InlineAnnotation[];
  composerText: string;
  composerRemember: boolean;
  suggestRememberLesson?: {
    articleId: string;
    removedTerms: string[];
    oldSummary: string;
    newSummary: string;
  };
  busyRedo: boolean;

  /** 弹窗与设置 */
  pasteModalOpen: boolean;
  pasteDraftText: string;
  settingsOpen: boolean;
  modelMenuOpen: boolean;
  usageSubmenuOpen: boolean;
  llmConfig: LlmModeConfig;
}

const STORAGE_CUSTOM_KEY = 'sg_custom_llm_v1';
const STORAGE_THEME = 'sg_theme_v1';

const GOAL_ANCHOR_LABEL: Record<TaskCategory, { goalTag: string }> = {
  'link-integrity': { goalTag: '死链与旧域名' },
  'metadata-schema': { goalTag: '锚点与元数据' },
  'voice-polish': { goalTag: '表达与笔误' },
  'inbox-promotion': { goalTag: '待发布草稿' },
};

/** 统一 1.5px 极细线性 SVG 图标（对齐 AGY 桌面工作台风格，全站零 Emoji） */
const ICONS = {
  brand:
    '<svg class="sg-ico brand" viewBox="0 0 24 24"><path d="M12 20V10"/><path d="M12 13c-3.5 0-6-2.5-6-6 3.5 0 6 2.5 6 6Z"/><path d="M12 11c3.5 0 6-2.5 6-6-3.5 0-6 2.5-6 6Z"/><path d="M7 20h10"/></svg>',
  plus: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  inbox:
    '<svg class="sg-ico" viewBox="0 0 24 24"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
  pa: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.46 0-2.83-.37-4.03-1.02L3 21l1.52-5.47A8.46 8.46 0 0 1 3.5 12 8.5 8.5 0 1 1 21 12Z"/><path d="M12 8.2 13 10.8 15.6 11.8 13 12.8 12 15.4 11 12.8 8.4 11.8 11 10.8 12 8.2Z"/></svg>',
  panelRight:
    '<svg class="sg-ico sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/></svg>',
  messageDot:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>',
  bell:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  slash:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M15.5 4.5 8.5 19.5"/></svg>',
  close:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  trash:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
  sliders:
    '<svg class="sg-ico" viewBox="0 0 24 24"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
  folder:
    '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  draft:
    '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  shield:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
  sparkle:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>',
  sun: '<svg class="sg-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
  moon: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/></svg>',
  settings: '<svg class="sg-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  arrowUp: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M12 19V5"/><path d="m6 11 6-6 6 6"/></svg>',
  arrowRight: '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
  sendArrow: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  refresh: '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  chevronDown: '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  chevronRight: '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  gauge:
    '<svg class="sg-ico" viewBox="0 0 24 24"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0Z"/></svg>',
  check: '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
};

/** 格式化版本名称：初始基线不暴露内部 v0 编号，仅后续修订呈现简洁版次 */
function formatRevisionTitle(rev: ArticleRevision): string {
  if (rev.versionNumber === 0) return rev.label;
  return `v${rev.versionNumber} · ${rev.label}`;
}

function formatRevisionShort(rev: ArticleRevision): string {
  if (rev.versionNumber === 0) return rev.label;
  return `v${rev.versionNumber}`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function nowStamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

function loadSavedLlmPrefs(): Pick<
  LlmModeConfig,
  'mode' | 'customApiKey' | 'customBaseUrl' | 'customModel'
> {
  try {
    const raw = localStorage.getItem(STORAGE_CUSTOM_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LlmModeConfig>;
      return {
        mode: parsed.mode === 'offline' || parsed.mode === 'custom' ? parsed.mode : 'auto',
        customApiKey: parsed.customApiKey ?? '',
        customBaseUrl: parsed.customBaseUrl ?? 'https://api.openai.com/v1',
        customModel: parsed.customModel ?? 'gpt-6.3-astra',
      };
    }
  } catch {
    // ignore
  }
  return {
    mode: 'auto',
    customApiKey: '',
    customBaseUrl: 'https://api.openai.com/v1',
    customModel: 'gpt-6.3-astra',
  };
}

function saveLlmPrefs(cfg: LlmModeConfig): void {
  try {
    localStorage.setItem(
      STORAGE_CUSTOM_KEY,
      JSON.stringify({
        mode: cfg.mode,
        customApiKey: cfg.customApiKey,
        customBaseUrl: cfg.customBaseUrl,
        customModel: cfg.customModel,
      }),
    );
  } catch {
    // ignore
  }
}

function extractTermsFromFeedback(feedback: string): string[] {
  const terms: string[] = [];
  for (const candidate of ['赋能', '生态', '跃迁', '抓手', '宏大叙事', '底层逻辑', '深度洞察', '范式']) {
    if (feedback.includes(candidate)) terms.push(candidate);
  }
  const quoted = feedback.match(/[「『"“]([^」』"”]{2,12})[」』"”]/g) ?? [];
  for (const q of quoted) {
    const clean = q.slice(1, -1);
    for (const part of clean.split(/[、，,/]/)) {
      const trimmed = part.trim();
      if (trimmed.length >= 2 && trimmed.length <= 8) terms.push(trimmed);
    }
  }
  return [...new Set(terms)];
}

function createOriginalRevision(article: SiteArticle, cycle: number): ArticleRevision {
  const md = serializeArticleMarkdown(article.frontmatter, article.body);
  return {
    id: `${article.id}-v0`,
    versionNumber: 0,
    label: article.location === 'published' ? '线上原稿' : '草稿原稿',
    source: 'original',
    summary: article.location === 'published' ? '当前网站已上线版本基线' : '初始导入草稿版本',
    cycle,
    timestamp: nowStamp(),
    markdown: md,
    frontmatter: { ...article.frontmatter, tags: [...article.frontmatter.tags] },
    body: article.body,
    guardrailPassed: true,
    violations: [],
    checks: [],
    injectedLessonIds: [],
  };
}

function appendAttemptAsRevision(
  revisions: ArticleRevision[],
  articleId: string,
  attempt: ExecutionAttempt,
  cycle: number,
  isRewrite: boolean,
): ArticleRevision {
  const num = revisions.length;
  const md = serializeArticleMarkdown(attempt.proposedFrontmatter, attempt.proposedBody);
  const source: ArticleRevision['source'] = !attempt.guardrailPassed
    ? 'agent-blocked'
    : isRewrite
      ? 'agent-rewrite'
      : 'agent-proposal';
  const label = !attempt.guardrailPassed
    ? '护栏拦截版'
    : isRewrite
      ? attempt.llmUsed
        ? `模型重写 (${attempt.modelName ?? 'LLM'})`
        : '按意见重写'
      : num >= 2 && revisions[num - 1]?.source === 'agent-blocked'
        ? '护栏自愈版'
        : 'Agent 提案';

  const rev: ArticleRevision = {
    id: `${articleId}-v${num}`,
    versionNumber: num,
    label,
    source,
    summary: attempt.summary,
    cycle,
    timestamp: attempt.timestamp,
    markdown: md,
    frontmatter: {
      ...attempt.proposedFrontmatter,
      tags: [...attempt.proposedFrontmatter.tags],
    },
    body: attempt.proposedBody,
    guardrailPassed: attempt.guardrailPassed,
    violations: attempt.violations,
    checks: attempt.checks,
    injectedLessonIds: attempt.injectedLessonIds,
    patchOps: attempt.patchOps,
    contextSnapshot: attempt.contextSnapshot,
    circuitBreakReason: attempt.circuitBreakReason,
    llmUsed: attempt.llmUsed,
    modelName: attempt.modelName,
    feedbackGiven: attempt.feedbackGiven,
  };
  revisions.push(rev);
  return rev;
}

function loadRealCorpusFromDom(): RawRepoPostInput[] | null {
  try {
    const el = document.getElementById('sg-real-corpus');
    if (!el?.textContent) return null;
    const parsed = JSON.parse(el.textContent) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as RawRepoPostInput[];
    }
  } catch {
    // fallback to sample articles
  }
  return null;
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createInitialState(ignoreCheckpoint = false): AppState {
  if (!ignoreCheckpoint) {
    const saved = loadHarnessCheckpoint();
    if (saved) {
      const firstId = saved.proposals[0]?.articleId ?? saved.articles[0]?.id ?? '';
      const firstRevs = saved.revisionsByArticle[firstId] ?? [];
      return {
        activeView: 'goal',
        goalSubTab: 'timeline',
        goalRawMode: false,
        cycle: saved.cycle,
        currentDay: saved.currentDay,
        cycleTwoInjected: saved.cycleTwoInjected,
        draftExpanded: saved.draftExpanded,
        showAllPublished: false,
        goal: saved.goal,
        guardrails: saved.guardrails,
        articles: saved.articles,
        proposals: saved.proposals,
        lessons: saved.lessons,
        memoryLog: saved.memoryLog,
        traces: saved.traces,
        timeline: saved.timeline,
        reminders: Array.isArray(saved.reminders) ? saved.reminders : [],
        paMessages: Array.isArray(saved.paMessages) ? saved.paMessages : [],
        paInput: '',
        paBusy: false,
        paDrawerOpen: saved.paDrawerOpen ?? true,
        paAttachedContext: null,
        paSlashMenuIndex: 0,
        paSlashMenuForced: false,
        revisionsByArticle: saved.revisionsByArticle,
        appliedRevisionIdByArticle: saved.appliedRevisionIdByArticle,
        slopReportsByArticle: saved.slopReportsByArticle ?? {},
        busySlopReview: false,
        publishReviewsByArticle: saved.publishReviewsByArticle ?? {},
        busyPublishReviewArticleId: null,
        crossPostReportsByArticle: saved.crossPostReportsByArticle ?? {},
        busyCrossPostArticleId: null,
        newLessonInput: '',
        busyRuleRegression: false,
        pendingRuleCheck: null,
        selectedArticleId: firstId,
        articleTab: 'diff',
        previewTheme: 'mist',
        diffBaseRevId: firstRevs[0]?.id ?? '',
        diffTargetRevId: firstRevs.at(-1)?.id ?? '',
        editorDraftText: firstRevs.at(-1)?.markdown ?? '',
        editorDirty: false,
        marginMode: 'review',
        annotations: [],
        composerText: '',
        composerRemember: false,
        busyRedo: false,
        pasteModalOpen: false,
        pasteDraftText: CUSTOM_MARKDOWN_PRESET,
        settingsOpen: false,
        modelMenuOpen: false,
        usageSubmenuOpen: false,
        llmConfig: {
          ...loadSavedLlmPrefs(),
          serverAvailable: false,
          serverProvider: 'offline',
          serverProviderLabel: '本地规则引擎',
          serverModel: 'deterministic-engine',
        },
      };
    }
  }

  const realPosts = loadRealCorpusFromDom();
  const articles = realPosts ? buildArticlesFromRealCorpus(realPosts) : createInitialSampleArticles();
  const goal: GoalSpec = {
    ...DEFAULT_GOAL_SPEC,
    permissions: DEFAULT_GOAL_SPEC.permissions.map((p) => ({ ...p })),
  };
  const guardrails: GuardrailConfig = {
    ...DEFAULT_GUARDRAILS,
    bannedAiCliches: [...DEFAULT_GUARDRAILS.bannedAiCliches],
  };

  const healthBefore = scanSiteHealth(articles, guardrails, []).score;
  const cycle1 = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails,
    lessons: [],
    memoryLog: [],
    goal,
  });

  const revisionsByArticle: Record<string, ArticleRevision[]> = {};
  const appliedRevisionIdByArticle: Record<string, string> = {};

  for (const art of articles) {
    const v0 = createOriginalRevision(art, 1);
    revisionsByArticle[art.id] = [v0];
    appliedRevisionIdByArticle[art.id] = v0.id;
  }

  for (const prop of cycle1.proposals) {
    const revs = revisionsByArticle[prop.articleId];
    if (!revs) continue;
    for (const att of prop.attempts) {
      appendAttemptAsRevision(revs, prop.articleId, att, 1, false);
    }
  }

  const blockedCount = cycle1.proposals.filter((p) => p.hadSelfHeal).length;
  const firstArtId = cycle1.proposals[0]?.articleId ?? articles[0].id;
  const firstRevs = revisionsByArticle[firstArtId] ?? [];
  const publishedCount = articles.filter((a) => a.location === 'published').length;
  const inboxCount = articles.filter((a) => a.location === 'inbox').length;

  const timeline: CycleTimelineEvent[] = [
    {
      id: 'tl-1',
      cycle: 1,
      day: 0,
      triggerLabel: '定时周期触发 · 每周日全站巡检',
      healthBefore,
      healthAfter: healthBefore,
      discoveredCount: cycle1.proposals.filter((p) => p.status === 'pending').length,
      blockedSelfHealCount: blockedCount,
      skippedCooldownCount: cycle1.proposals.filter((p) => p.status === 'skipped-cooldown').length,
      rewokenCount: 0,
      lessonsHitIds: [],
      highlights: [
        `扫描仓库真实 ${publishedCount} 篇线上文章 + ${inboxCount} 篇待发布草稿，按注意力预算推呈 ${cycle1.proposals.filter((p) => p.status === 'pending').length} 项待决`,
        blockedCount > 0
          ? `确定性护栏共拦截 ${blockedCount} 次高风险捷径（删段消 404 / 篡改发布日与锚点）并完成自愈`
          : '线上已发布文章均通过站内链接、锚点与主域名校验（合法 GitHub 仓库历史链接已精准放行）',
      ],
    },
  ];

  return {
    activeView: 'goal',
    goalSubTab: 'timeline',
    goalRawMode: false,
    cycle: 1,
    currentDay: 0,
    cycleTwoInjected: false,
    draftExpanded: false,
    showAllPublished: false,
    goal,
    guardrails,
    articles,
    proposals: cycle1.proposals,
    lessons: [],
    memoryLog: [],
    traces: cycle1.traces,
    timeline,
    reminders: [],
    paMessages: [],
    paInput: '',
    paBusy: false,
    paDrawerOpen: true,
    paAttachedContext: null,
    paSlashMenuIndex: 0,
    paSlashMenuForced: false,
    revisionsByArticle,
    appliedRevisionIdByArticle,
    slopReportsByArticle: {},
    busySlopReview: false,
    publishReviewsByArticle: {},
    busyPublishReviewArticleId: null,
    crossPostReportsByArticle: {},
    busyCrossPostArticleId: null,
    newLessonInput: '',
    busyRuleRegression: false,
    pendingRuleCheck: null,
    selectedArticleId: firstArtId,
    articleTab: 'diff',
    previewTheme: 'mist',
    diffBaseRevId: firstRevs[0]?.id ?? '',
    diffTargetRevId: firstRevs.at(-1)?.id ?? '',
    editorDraftText: firstRevs.at(-1)?.markdown ?? '',
    editorDirty: false,
    marginMode: 'review',
    annotations: [],
    composerText: '',
    composerRemember: false,
    busyRedo: false,
    pasteModalOpen: false,
    pasteDraftText: CUSTOM_MARKDOWN_PRESET,
    settingsOpen: false,
    modelMenuOpen: false,
    usageSubmenuOpen: false,
    llmConfig: {
      ...loadSavedLlmPrefs(),
      serverAvailable: false,
      serverProvider: 'offline',
      serverProviderLabel: '本地规则引擎',
      serverModel: 'deterministic-engine',
    },
  };
}

/** 解析当前生效 API Key 对应的真实厂商与模型名称 */
function resolveActiveModelDisplay(cfg: LlmModeConfig): {
  live: boolean;
  providerLabel: string;
  modelName: string;
  chipText: string;
} {
  if (cfg.mode === 'custom' && cfg.customApiKey.trim()) {
    const url = cfg.customBaseUrl.trim().toLowerCase();
    const providerLabel = url.includes('moonshot')
      ? 'Kimi'
      : url.includes('deepseek')
        ? 'DeepSeek'
        : url.includes('openrouter')
          ? 'OpenRouter'
          : 'OpenAI';
    const modelName =
      cfg.customModel.trim() ||
      (providerLabel === 'Kimi'
        ? 'kimi-k2-turbo-preview'
        : providerLabel === 'DeepSeek'
          ? 'deepseek-chat'
          : 'gpt-6.3-astra');
    return {
      live: true,
      providerLabel,
      modelName,
      chipText: `${providerLabel} · ${modelName}`,
    };
  }
  if (cfg.mode === 'auto' && cfg.serverAvailable) {
    return {
      live: true,
      providerLabel: cfg.serverProviderLabel || 'API',
      modelName: cfg.serverModel,
      chipText: `${cfg.serverProviderLabel || 'API'} · ${cfg.serverModel}`,
    };
  }
  if (cfg.mode === 'offline') {
    return {
      live: false,
      providerLabel: '离线模式',
      modelName: 'deterministic-engine',
      chipText: '确定性规则引擎（离线）',
    };
  }
  return {
    live: false,
    providerLabel: '未配置 Key',
    modelName: 'deterministic-engine',
    chipText: '确定性引擎 · 配置 API Key',
  };
}

function formatCnDate(raw: string): string {
  const m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return raw;
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
}

function formatHuhuangInline(text: string): string {
  let html = escapeHtml(text);
  // 行内代码
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Markdown 链接
  html = html.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    '<a href="javascript:void(0)" title="$2">$1</a>',
  );
  // 加粗（对应惚恍水墨荧光底划线）
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // 斜体
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return html;
}

function renderPreviewProse(body: string, activeAnnotations: readonly InlineAnnotation[]): string {
  const normalized = body.replace(/\r\n/g, '\n').trim();
  const segments = normalized.split(/(```[\s\S]*?```)/g);
  const out: string[] = [];
  let blockIndex = 0;

  const wrapAnnotatable = (innerHtml: string, rawText: string, label: string): string => {
    const cleanQuote = rawText.replace(/<[^>]+>/g, '').replace(/^#+\s*/, '').trim();
    const hasAnn = activeAnnotations.some(
      (a) => cleanQuote.includes(a.quote) || a.quote.includes(cleanQuote.slice(0, 16)),
    );
    return `<div class="sg-hh-annotatable ${hasAnn ? 'has-ann' : ''}" data-ann-block-label="${escapeHtml(label)}">${innerHtml}<button type="button" class="sg-para-add-btn" data-quick-ann-quote="${escapeHtml(cleanQuote.slice(0, 180))}" data-quick-ann-loc="${escapeHtml(label)}">+ 批注</button></div>`;
  };

  for (const seg of segments) {
    const trimmedSeg = seg.trim();
    if (!trimmedSeg) continue;

    if (trimmedSeg.startsWith('```') && trimmedSeg.endsWith('```')) {
      const codeBody = trimmedSeg.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '');
      out.push(`<pre><code>${escapeHtml(codeBody)}</code></pre>`);
      continue;
    }

    const blocks = trimmedSeg
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);

    for (const block of blocks) {
      blockIndex += 1;
      if (/^---+$/.test(block)) {
        out.push('<hr />');
        continue;
      }
      if (block.startsWith('## ')) {
        const raw = block.slice(3).trim();
        const spanId = raw.match(/<span\s+id="([^"]+)"\s*><\/span>/i)?.[1];
        const clean = raw.replace(/<[^>]+>/g, '').trim();
        const headingId =
          spanId ?? clean.replace(/[，。！？、：「」『』（）()\s·—-]+/g, '').toLowerCase();
        out.push(
          wrapAnnotatable(
            `<h2 id="hh-sec-${escapeHtml(headingId)}">${formatHuhuangInline(clean)}</h2>`,
            clean,
            `章节标题 · ${clean.slice(0, 12)}`,
          ),
        );
        continue;
      }
      if (block.startsWith('### ')) {
        const clean = block.slice(4).trim();
        out.push(wrapAnnotatable(`<h3>${formatHuhuangInline(clean)}</h3>`, clean, `小节 · ${clean.slice(0, 12)}`));
        continue;
      }
      const imgMatch = block.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (imgMatch) {
        const [, alt, src] = imgMatch;
        const safeSrc = src.startsWith('/') || /^https?:\/\//i.test(src) ? src : '';
        if (safeSrc) {
          out.push(
            `<figure><img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(alt)}" loading="lazy" />${alt ? `<figcaption>${escapeHtml(alt)}</figcaption>` : ''}</figure>`,
          );
          continue;
        }
      }
      if (block.startsWith('>')) {
        const quoteLines = block
          .split('\n')
          .map((l) => l.replace(/^>\s?/, '').trim())
          .filter(Boolean);
        out.push(
          wrapAnnotatable(
            `<blockquote>${quoteLines.map((l) => `<p>${formatHuhuangInline(l)}</p>`).join('')}</blockquote>`,
            quoteLines.join(' '),
            `引用段 #${blockIndex}`,
          ),
        );
        continue;
      }
      const lines = block.split('\n');
      if (lines.every((l) => /^[-*]\s+/.test(l.trim()))) {
        out.push(`<ul>${lines.map((l) => `<li>${formatHuhuangInline(l.trim().replace(/^[-*]\s+/, ''))}</li>`).join('')}</ul>`);
        continue;
      }
      if (lines.every((l) => /^\d+\.\s+/.test(l.trim()))) {
        out.push(`<ol>${lines.map((l) => `<li>${formatHuhuangInline(l.trim().replace(/^\d+\.\s+/, ''))}</li>`).join('')}</ol>`);
        continue;
      }
      const cleanPara = block.replace(/\n/g, ' ');
      out.push(wrapAnnotatable(`<p>${formatHuhuangInline(cleanPara)}</p>`, cleanPara, `正文第 ${blockIndex} 段`));
    }
  }

  return out.join('');
}

function renderHuhuangOfficialPreview(
  article: SiteArticle,
  rev: ArticleRevision | undefined,
  previewTheme: 'mist' | 'dusk',
  activeAnnotations: readonly InlineAnnotation[],
): string {
  const fm = rev?.frontmatter ?? article.frontmatter;
  const body = rev?.body ?? article.body;
  const words = countVisibleChars(body);
  const minutes = Math.max(1, Math.round(words / 400));
  const wordsLabel = words >= 1000 ? `约 ${(words / 1000).toFixed(1)} 千字` : `约 ${words} 字`;
  const titleParts = fm.title.split(
    fm.title.includes('：') ? /(?<=：)/u : /(?<=——)|(?<=，)/u,
  );

  return `
    <div class="sg-hh-paper" data-hh-theme="${previewTheme}">
      <article class="sg-hh-article">
        <header class="sg-hh-heading">
          <h1>${titleParts.map((part) => `<span>${escapeHtml(part)}</span>`).join('')}</h1>
          <p class="sg-hh-meta">
            <span class="sg-hh-meta-cat">${escapeHtml(fm.category || '待归类')}</span>
            <time datetime="${escapeHtml(fm.date)}">${escapeHtml(formatCnDate(fm.date))}</time>
            <span>约 ${minutes} 分钟</span>
            ${fm.series ? `<span style="color:var(--hh-lake);">连载 · ${escapeHtml(fm.series)}</span>` : ''}
            ${fm.draft ? '<span class="sg-hh-draft-stamp">草稿</span>' : ''}
          </p>
        </header>

        <div class="sg-hh-prose">
          ${renderPreviewProse(body, activeAnnotations)}
        </div>

        <aside class="sg-hh-post-end" aria-label="文末信息">
          <svg class="sg-hh-page-end" aria-hidden="true" focusable="false" viewBox="0 0 74 24">
            <g fill="var(--hh-water)">
              <path opacity=".48" d="M14 7.8Q24 6 41 7.3L53 7.9Q34 8.9 14 7.8Z" />
              <path opacity=".79" d="M0 12.4Q23 10.8 42 11.2L55 11.9L74 11.7L48 13L28 12.6Z" />
              <path opacity=".6" d="M26 16.3Q42 14.8 60 16L41 16.8Z" />
            </g>
            <path d="M27 11.7L43 11L49 12L32 12.9ZM17 15.6L25 15.1L28 16L19 16.7ZM33 19L40 18.4L44 19.3Z" fill="var(--hh-reflection)" />
          </svg>
          <div class="sg-hh-post-details">
            ${fm.tags.map((tag) => `<span class="hh-tag">#${escapeHtml(tag)}</span>`).join('')}
            <span>${wordsLabel}</span>
            ${fm.updated ? `<span>修订于 ${escapeHtml(formatCnDate(fm.updated))}</span>` : ''}
          </div>
        </aside>
      </article>
    </div>
  `;
}

export function mountSiteGardener(): void {
  const rootEl = document.getElementById('sg-root');
  if (!rootEl) return;
  const root: HTMLElement = rootEl;

  let state = createInitialState();
  let toastTimer: number | undefined;
  let llmProbePromise: Promise<void> = Promise.resolve();

  const initTheme = (): void => {
    try {
      const saved = localStorage.getItem(STORAGE_THEME);
      if (saved === 'dark' || saved === 'light') {
        document.documentElement.dataset.sgTheme = saved;
        return;
      }
    } catch {
      // ignore
    }
    document.documentElement.dataset.sgTheme = 'light';
  };
  initTheme();

  function showToast(msg: string): void {
    const el = document.getElementById('sg-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove('show'), 3300);
  }

  function getArticleRevisions(articleId: string): ArticleRevision[] {
    return state.revisionsByArticle[articleId] ?? [];
  }

  function getPrimaryProposal(articleId: string): Proposal | undefined {
    const matches = state.proposals.filter((p) => p.articleId === articleId);
    return matches.find((p) => p.status === 'pending') ?? matches[0];
  }

  function shortTitle(article: SiteArticle): string {
    if (article.frontmatter.cardTitle) return article.frontmatter.cardTitle;
    const t = article.frontmatter.title;
    return t.length > 13 ? `${t.slice(0, 12)}…` : t;
  }

  /** 打开指定文章的审阅/编辑工作区：有未采纳修订时默认看 Diff，无变更时默认进发布预览 */
  function openArticle(
    articleId: string,
    preferredTab?: 'diff' | 'edit' | 'preview' | 'slop' | 'crosspost',
  ): void {
    const art = state.articles.find((a) => a.id === articleId);
    const revs = getArticleRevisions(articleId);
    const appliedId = state.appliedRevisionIdByArticle[articleId] ?? revs[0]?.id ?? '';
    const latest = revs.at(-1);
    const prevOfLatest = revs.length >= 2 ? revs[revs.length - 2] : revs[0];
    const hasPendingDiff = Boolean(latest && latest.id !== appliedId);
    const resolvedTab = preferredTab ?? (hasPendingDiff ? 'diff' : 'preview');

    state.activeView = 'article';
    state.selectedArticleId = articleId;
    state.articleTab = resolvedTab;
    state.marginMode = 'review';
    state.suggestRememberLesson = undefined;

    if (latest && latest.id !== appliedId) {
      state.diffBaseRevId = appliedId;
      state.diffTargetRevId = latest.id;
    } else {
      state.diffBaseRevId = prevOfLatest?.id ?? appliedId;
      state.diffTargetRevId = latest?.id ?? appliedId;
    }
    state.editorDraftText = latest?.markdown ?? '';
    state.editorDirty = false;
    render();

    // 待发布草稿首次打开时自动异步生成一次「发布前复核」（已生成过的直接复用缓存，不重复调用）
    if (art?.location === 'inbox' && !state.publishReviewsByArticle[articleId]) {
      void triggerPublishReview(articleId, false);
    }
    if (resolvedTab === 'crosspost' && !state.crossPostReportsByArticle[articleId]) {
      void triggerCrossPostCheck(articleId, false);
    }
  }

  /** 接收真实上传或粘贴的 .md 文件，归入「待发布草稿」并运行发布前复核 */
  function ingestUploadedMarkdown(rawText: string, fileName?: string): void {
    const newArticle = parseCustomMarkdown(rawText, fileName);
    // 防止同名 ID 覆盖时保留清晰更新
    state.articles = [...state.articles.filter((a) => a.id !== newArticle.id), newArticle];
    delete state.publishReviewsByArticle[newArticle.id];
    delete state.crossPostReportsByArticle[newArticle.id];

    const v0 = createOriginalRevision(newArticle, state.cycle);
    v0.label = fileName ? `上传原稿 (${fileName})` : '新增草稿原稿';
    state.revisionsByArticle[newArticle.id] = [v0];
    state.appliedRevisionIdByArticle[newArticle.id] = v0.id;

    const scan = runInspectionCycle({
      cycle: state.cycle,
      currentDay: state.currentDay,
      articles: [newArticle],
      guardrails: state.guardrails,
      lessons: state.lessons,
      memoryLog: [],
    });

    state.proposals = [
      ...state.proposals.filter((p) => p.articleId !== newArticle.id),
      ...scan.proposals,
    ];
    state.traces.push(
      makeTrace(
        state.cycle,
        'info',
        'SCAN',
        `事件触发：收到新上传草稿「${fileName ?? newArticle.frontmatter.title}」，自动完成发布前规范与内容完整性复核。`,
      ),
      ...scan.traces,
    );

    const revs = state.revisionsByArticle[newArticle.id];
    for (const p of scan.proposals) {
      for (const att of p.attempts) {
        appendAttemptAsRevision(revs, newArticle.id, att, state.cycle, false);
      }
    }

    const latestTl = state.timeline[0];
    if (latestTl) {
      latestTl.highlights.unshift(
        `新增草稿：上传「${fileName ?? newArticle.frontmatter.title}」，已触发发布前复核并生成修订 Diff`,
      );
    }

    state.pasteModalOpen = false;
    openArticle(newArticle.id, 'diff');
    showToast(`已导入《${newArticle.frontmatter.title}》，正在生成发布前复核意见。`);
  }

  /** 保存全宽 Markdown 编辑器的修改为新版本，并自动切换到 Git Diff 视图展示变化 */
  function commitEditorDraftToRevision(): void {
    const article = state.articles.find((a) => a.id === state.selectedArticleId);
    if (!article) return;

    const editorEl = document.getElementById('sg-md-editor') as HTMLTextAreaElement | null;
    const raw = editorEl ? editorEl.value : state.editorDraftText;
    const revs = getArticleRevisions(article.id);
    const prevRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1);

    if (prevRev && raw.trim() === prevRev.markdown.trim()) {
      state.articleTab = 'diff';
      render();
      showToast('内容暂无变化，已切回 Git Diff 视图。');
      return;
    }

    const parsed = parseMarkdownDocument(raw, article.frontmatter);
    const prop = getPrimaryProposal(article.id);
    const checkCategory: TaskCategory = prop?.category ?? 'voice-polish';
    const verified = verifyProposalWithGuardrails({
      original: article,
      proposedFrontmatter: parsed.frontmatter,
      proposedBody: parsed.body,
      allArticles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      category: checkCategory,
    });

    const num = revs.length;
    const normalizedMd = serializeArticleMarkdown(parsed.frontmatter, parsed.body);
    const newRev: ArticleRevision = {
      id: `${article.id}-v${num}`,
      versionNumber: num,
      label: '主编手动微调',
      source: 'manual-edit',
      summary: '在全宽 Markdown 编辑器中手动微调',
      cycle: state.cycle,
      timestamp: nowStamp(),
      markdown: normalizedMd,
      frontmatter: parsed.frontmatter,
      body: parsed.body,
      guardrailPassed: verified.passed,
      violations: verified.violations,
      checks: verified.checks,
      injectedLessonIds: [],
    };
    revs.push(newRev);

    // 检测主编是否顺手删掉了上一版里的 AI 腔，如是则温和询问是否记入长期偏好
    if (prevRev) {
      const oldCliches = findBannedTerms(
        prevRev.frontmatter.description,
        state.guardrails,
        state.lessons,
      );
      const newCliches = findBannedTerms(
        parsed.frontmatter.description,
        state.guardrails,
        state.lessons,
      );
      const removedTerms = oldCliches.filter((t) => !newCliches.includes(t));
      if (removedTerms.length > 0 && state.lessons.length === 0) {
        state.suggestRememberLesson = {
          articleId: article.id,
          removedTerms,
          oldSummary: prevRev.frontmatter.description,
          newSummary: parsed.frontmatter.description,
        };
      }
    }

    state.diffBaseRevId = prevRev?.id ?? revs[0].id;
    state.diffTargetRevId = newRev.id;
    state.editorDraftText = normalizedMd;
    state.editorDirty = false;
    state.articleTab = 'diff';
    state.traces.push(
      makeTrace(
        state.cycle,
        verified.passed ? 'pass' : 'block',
        'HUMAN',
        `主编在 Markdown 编辑器保存微调为 v${num}（护栏：${verified.passed ? '通过' : '发现违规项'}），已自动切至 Git Diff。`,
      ),
    );
    render();
    showToast(`已生成 v${num}（主编手动微调）并自动切换为 Git Diff 对照！`);
  }

  /** 将指定版本正式应用为文章当前线上版本（支持多次采纳、也支持任意历史版本恢复） */
  function applyRevisionToArticle(articleId: string, rev: ArticleRevision): void {
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) return;

    const wasInbox = art.location === 'inbox';
    art.frontmatter = { ...rev.frontmatter, tags: [...rev.frontmatter.tags] };
    art.body = rev.body;
    if (wasInbox) {
      art.location = 'published';
      art.filePath = `content/posts/${art.slug}.md`;
    }

    state.appliedRevisionIdByArticle[articleId] = rev.id;

    // 同步当前文章关联提案状态（但文章永远可以继续修改、不被锁死）
    const prop = getPrimaryProposal(articleId);
    if (prop && prop.status === 'pending') {
      prop.status = 'approved';
      state.memoryLog.push({
        id: `mem-${Date.now()}-${state.memoryLog.length + 1}`,
        proposalKey: prop.key,
        articleId: art.id,
        title: prop.title,
        decision: 'approved',
        reason: `采纳「${formatRevisionTitle(rev)}」`,
        recordedCycle: state.cycle,
        recordedDay: state.currentDay,
        wordCountAtDecision: countVisibleChars(art.body),
      });
    }

    // 更新最新时间线健康分
    const latestTl = state.timeline[0];
    if (latestTl) {
      latestTl.healthAfter = scanSiteHealth(state.articles, state.guardrails, state.lessons).score;
    }

    state.traces.push(
      makeTrace(
        state.cycle,
        'pass',
        'HUMAN',
        wasInbox
          ? `[发布上线] 《${art.frontmatter.title}》（${formatRevisionShort(rev)}）已归入「已上线文章」。`
          : `[采纳版本] 《${art.frontmatter.title}》已更新为「${formatRevisionTitle(rev)}」。`,
      ),
    );

    state.editorDraftText = rev.markdown;
    state.editorDirty = false;
    state.marginMode = 'review';
    render();
    showToast(
      wasInbox
        ? `已将《${art.frontmatter.title}》发布至左侧「已上线文章」列表。`
        : `已应用「${formatRevisionTitle(rev)}」为当前线上版本（仍可随时继续修改或回滚）。`,
    );
  }

  /** 支持无限次多轮向 Agent 提出新修改要求（支持批量行内定位批注 + 底部指令） */
  async function runAgentIteration(
    articleId: string,
    feedback: string,
    rememberLesson: boolean,
    annotations: InlineAnnotation[] = [],
  ): Promise<void> {
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) return;

    let prop = getPrimaryProposal(articleId);
    const revs = getArticleRevisions(articleId);
    const baseRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1);

    const combinedText = [
      ...annotations.map((a) => `针对「${a.quote.slice(0, 40)}」：${a.comment}`),
      feedback.trim(),
    ]
      .filter(Boolean)
      .join('；');

    if (rememberLesson && combinedText) {
      // 不再裸写入硬护栏：先走 Agent 黄金回归门禁（用 15 篇真旧文回测），通过才固化，过宽则降为待观察
      const terms = [
        ...new Set([
          ...extractTermsFromFeedback(combinedText),
          ...extractCandidateTermsFromRule(combinedText),
        ]),
      ];
      const ruleScope = prop?.category === 'voice-polish' ? 'voice-polish' : 'global';
      void triggerRuleRegression({
        candidateRule: combinedText,
        scope: ruleScope,
        explicitTerms: terms,
        badExample: baseRev?.frontmatter.description || undefined,
        silentCandidateOnFail: true,
      });
    }

    if (!prop) {
      prop = {
        id: `prop-c${state.cycle}-iter-${Date.now()}`,
        key: `iter:${art.id}`,
        cycle: state.cycle,
        articleId: art.id,
        category: art.location === 'inbox' ? 'inbox-promotion' : 'voice-polish',
        priority: 'P1',
        autonomy: 'approval',
        title: `多轮修订《${art.frontmatter.title}》`,
        evidence: combinedText ? `按主编标注修订：${combinedText.slice(0, 68)}` : '按主编最新意图继续打磨内容质量',
        whyNow: '按主编最新行内批注与指令精准定向修改，依然受全部确定性护栏约束。',
        status: 'pending',
        attempts: [],
        activeAttemptIndex: 0,
        hadSelfHeal: false,
      };
      state.proposals.push(prop);
    } else if (prop.status !== 'pending') {
      prop.status = 'pending';
    }

    state.busyRedo = true;
    render();

    const workingArticle: SiteArticle = baseRev
      ? { ...art, frontmatter: { ...baseRev.frontmatter, tags: [...baseRev.frontmatter.tags] }, body: baseRev.body }
      : art;

    const res = await redoProposalWithFeedback({
      proposal: prop,
      article: workingArticle,
      allArticles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      maxRetries: state.goal.maxRetries,
      userFeedback: combinedText,
      annotations,
      llmConfig: state.llmConfig,
      cycle: state.cycle,
    });

    state.busyRedo = false;
    state.marginMode = 'review';
    // 若真实上游 API 回传了实际执行的模型名，实时刷新显示
    if (res.resolvedModel) {
      if (state.llmConfig.mode === 'auto') {
        state.llmConfig.serverModel = res.resolvedModel;
      }
    }
    // 清空本次已发出的当前文章行内批注与输入框
    state.annotations = state.annotations.filter((a) => a.articleId !== articleId);
    state.composerText = '';

    prop.attempts.push(...res.newAttempts);
    prop.activeAttemptIndex = prop.attempts.length - 1;
    state.traces.push(...res.traces);

    if (res.circuitBroken) {
      prop.status = 'circuit-broken';
      prop.circuitBreakReason = res.circuitBreakReason;
    } else {
      prop.circuitBreakReason = undefined;
    }

    let lastCreatedRev: ArticleRevision | undefined;
    for (const att of res.newAttempts) {
      lastCreatedRev = appendAttemptAsRevision(revs, art.id, att, state.cycle, true);
      for (const lid of att.injectedLessonIds) {
        const found = state.lessons.find((l) => l.id === lid);
        if (found) {
          found.hitCount += 1;
          if (att.guardrailPassed && att.proposedFrontmatter.description) {
            found.goodExample = att.proposedFrontmatter.description;
          }
        }
      }
    }

    if (lastCreatedRev) {
      state.diffBaseRevId = baseRev?.id ?? revs[0].id;
      state.diffTargetRevId = lastCreatedRev.id;
      state.editorDraftText = lastCreatedRev.markdown;
      state.editorDirty = false;
      state.articleTab = 'diff';
    }

    render();
    if (res.circuitBroken) {
      showToast('护栏已触发熔断停机，请查看右侧诊断并选择人工接管。');
    } else if (res.fallbackNotice) {
      showToast(res.fallbackNotice);
    } else {
      const annNote = annotations.length > 0 ? `按 ${annotations.length} 处行内批注` : '';
      showToast(
        rememberLesson
          ? `${annNote}已记住偏好并生成 v${lastCreatedRev?.versionNumber ?? ''}！`
          : `${annNote}已生成新版本 v${lastCreatedRev?.versionNumber ?? ''}，已在 Git Diff 中展示变化。`,
      );
    }
  }

  /**
   * 方向 A · 写时黄金回归门禁（代码预筛 + Agent 在 15 篇真实旧文上亲自试跑回测）：
   * - 0 误伤且无冲突：直接固化写入/升格 LESSONS.md；
   * - 存在误伤或冲突：拦截硬固化，亮出被误伤的真旧文原句与收窄建议，由作者决定采纳收窄版或降为待观察。
   */
  async function triggerRuleRegression(params: {
    candidateRule: string;
    scope: TaskCategory | 'global';
    explicitTerms?: string[];
    targetLessonId?: string;
    badExample?: string;
    silentCandidateOnFail?: boolean;
  }): Promise<void> {
    const cleanRule = params.candidateRule.trim();
    if (!cleanRule || state.busyRuleRegression) return;

    state.busyRuleRegression = true;
    state.pendingRuleCheck = null;
    render();

    await llmProbePromise;

    const existing = params.targetLessonId
      ? state.lessons.filter((l) => l.id !== params.targetLessonId)
      : state.lessons;

    const report = await runRuleGoldenRegression({
      candidateRule: cleanRule,
      scope: params.scope,
      explicitTerms: params.explicitTerms,
      existingLessons: existing,
      publishedArticles: state.articles,
      llmConfig: state.llmConfig,
    });

    state.busyRuleRegression = false;

    if (report.verdict === 'pass') {
      const terms = [
        ...new Set([
          ...(params.explicitTerms ?? []),
          ...extractCandidateTermsFromRule(cleanRule),
        ]),
      ];
      const regNote = `${report.goldenSampleCount} 篇真旧文回归 · 0 误伤（${report.usedLiveLlm ? report.modelName : '本地回归'}）`;
      if (params.targetLessonId) {
        const found = state.lessons.find((l) => l.id === params.targetLessonId);
        if (found) {
          found.status = 'confirmed';
          found.regressionNote = regNote;
        }
        state.traces.push(
          makeTrace(state.cycle, 'pass', 'GUARDRAIL', `[黄金回归通过] ${params.targetLessonId} 经 Agent 试跑 0 误伤，已升格为已固化规则。`),
        );
        render();
        showToast(`${params.targetLessonId} 通过 ${report.goldenSampleCount} 篇真旧文回归校验，已升格生效。`);
        return;
      }

      const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
      state.lessons.push({
        id: nextId,
        scope: params.scope,
        status: 'confirmed',
        rule: cleanRule,
        bannedTerms: terms.length > 0 ? terms : undefined,
        badExample: params.badExample,
        regressionNote: regNote,
        addedCycle: state.cycle,
        hitCount: 0,
      });
      state.newLessonInput = '';
      state.traces.push(
        makeTrace(state.cycle, 'pass', 'GUARDRAIL', `[黄金回归通过] 新规则 [${nextId}] 经 Agent 试跑 ${report.goldenSampleCount} 篇真旧文 0 误伤，已写入 LESSONS.md。`),
      );
      render();
      showToast(`已通过 ${report.goldenSampleCount} 篇旧文回归测试并写入 ${nextId}。`);
      return;
    }

    // 规则过宽或冲突：拦截硬固化
    state.pendingRuleCheck = {
      report,
      targetLessonId: params.targetLessonId,
      badExample: params.badExample,
    };

    if (params.silentCandidateOnFail && !params.targetLessonId) {
      // 从文章页勾选「记住偏好」触发且过宽时，先降级存为「待观察」不污染硬护栏，并提示去长期品味页收窄
      const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
      state.lessons.push({
        id: nextId,
        scope: params.scope,
        status: 'candidate',
        rule: cleanRule,
        badExample: params.badExample,
        regressionNote: `回归检出 ${report.falsePositiveHits.length} 处旧文误伤风险 · 暂存待观察`,
        addedCycle: state.cycle,
        hitCount: 0,
      });
      state.pendingRuleCheck.targetLessonId = nextId;
      state.traces.push(
        makeTrace(
          state.cycle,
          'warn',
          'GUARDRAIL',
          `[黄金回归拦截] 偏好 [${nextId}] 经 Agent 试跑可能误伤旧文，已降为「待观察」，待收窄后再升格。`,
        ),
      );
      render();
      showToast(`该偏好回归检出旧文误伤风险，已暂存为「待观察」，可在「演进与规则 → 长期品味」查看收窄建议。`);
      return;
    }

    state.traces.push(
      makeTrace(
        state.cycle,
        'block',
        'GUARDRAIL',
        `[黄金回归拦截] 候选规则「${cleanRule.slice(0, 26)}」经 Agent 试跑判定 ${report.verdict}（检出 ${report.falsePositiveHits.length} 处旧文误伤），已阻止直接固化。`,
      ),
    );
    render();
    showToast(`黄金回归已拦截：检出 ${report.falsePositiveHits.length} 处旧文误伤风险，请查看下方收窄建议。`);
  }

  /**
   * 方向 B · 跨文章观点演进与双向关联对照（缓存复用，支持手动重跑）：
   * 阶段 1 确定性召回 Top 4 相关真实旧文章节 → 阶段 2 Agent 对抗式研判 → 阶段 3 双端原句与锚点逐字核验。
   */
  async function triggerCrossPostCheck(articleId: string, force = false): Promise<void> {
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) return;
    if (!force && state.crossPostReportsByArticle[articleId]) return;
    if (state.busyCrossPostArticleId === articleId) return;

    state.busyCrossPostArticleId = articleId;
    render();

    await llmProbePromise;

    const revs = getArticleRevisions(articleId);
    const targetRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const working: SiteArticle = targetRev
      ? {
          ...art,
          frontmatter: { ...targetRev.frontmatter, tags: [...targetRev.frontmatter.tags] },
          body: targetRev.body,
        }
      : art;

    const report = await runCrossPostCheck({
      article: working,
      revisionId: targetRev?.id ?? 'v0',
      allArticles: state.articles,
      memoryLog: state.memoryLog,
      llmConfig: state.llmConfig,
    });

    state.crossPostReportsByArticle[articleId] = report;
    if (state.busyCrossPostArticleId === articleId) {
      state.busyCrossPostArticleId = null;
    }
    state.traces.push(
      makeTrace(
        state.cycle,
        report.insights.length > 0 ? 'info' : 'pass',
        'CRITIC',
        `[跨篇对照] 《${art.frontmatter.title}》对照 ${report.checkedPastTitles.slice(0, 2).join('、') || '全站旧文'}：识别 ${report.insights.length} 处演进/关联线索${report.hallucinatedDropCount > 0 ? `（代码过滤 ${report.hallucinatedDropCount} 条幻觉）` : ''}。`,
      ),
    );
    render();
    if (force) {
      showToast(`跨篇对照已更新：发现 ${report.insights.length} 处线索。`);
    }
  }

  /** 执行跨篇双向联动补丁（或仅改本文），双方版本均过确定性护栏校验 */
  function applyCrossPostPatchAction(
    articleId: string,
    insightId: string,
    mode: 'both' | 'forward-only',
  ): void {
    const report = state.crossPostReportsByArticle[articleId];
    const insight = report?.insights.find((i) => i.id === insightId);
    const draftArt = state.articles.find((a) => a.id === articleId);
    const pastArt = insight ? state.articles.find((a) => a.id === insight.pastArticleId) : undefined;
    if (!insight || !draftArt || !pastArt) return;

    const draftRevs = getArticleRevisions(draftArt.id);
    const baseDraftRev = draftRevs.find((r) => r.id === state.diffTargetRevId) ?? draftRevs.at(-1) ?? draftRevs[0];
    const workingDraft: SiteArticle = baseDraftRev
      ? {
          ...draftArt,
          frontmatter: { ...baseDraftRev.frontmatter, tags: [...baseDraftRev.frontmatter.tags] },
          body: baseDraftRev.body,
        }
      : draftArt;

    const pastRevs = getArticleRevisions(pastArt.id);
    const latestPastRev = pastRevs.at(-1) ?? pastRevs[0];
    const workingPast: SiteArticle = latestPastRev
      ? {
          ...pastArt,
          frontmatter: { ...latestPastRev.frontmatter, tags: [...latestPastRev.frontmatter.tags] },
          body: latestPastRev.body,
        }
      : pastArt;

    const patched = buildCrossPostLinkPatches({
      draftArticle: workingDraft,
      pastArticle: workingPast,
      insight,
      mode,
      allArticles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
    });

    // 1. 为当前新稿生成新版本
    const dNum = draftRevs.length;
    const newDraftRev: ArticleRevision = {
      id: `${draftArt.id}-v${dNum}`,
      versionNumber: dNum,
      label: mode === 'both' ? '双向呼应补丁' : '跨篇呼应补丁',
      source: 'agent-rewrite',
      summary: `补充与《${pastArt.frontmatter.title}》的跨篇呼应链接`,
      cycle: state.cycle,
      timestamp: nowStamp(),
      markdown: serializeArticleMarkdown(patched.draftResult.frontmatter, patched.draftResult.body),
      frontmatter: patched.draftResult.frontmatter,
      body: patched.draftResult.body,
      guardrailPassed: patched.draftResult.passed,
      violations: patched.draftResult.violations,
      checks: patched.draftResult.checks,
      injectedLessonIds: [],
    };
    draftRevs.push(newDraftRev);
    state.diffBaseRevId = baseDraftRev?.id ?? draftRevs[0].id;
    state.diffTargetRevId = newDraftRev.id;
    state.editorDraftText = newDraftRev.markdown;
    state.editorDirty = false;

    // 2. 若选择双向联动，同步为历史旧文生成过护栏的新版本（保留原 date 与全部历史锚点）
    if (mode === 'both' && patched.pastResult) {
      const pNum = pastRevs.length;
      const newPastRev: ArticleRevision = {
        id: `${pastArt.id}-v${pNum}`,
        versionNumber: pNum,
        label: '反向延伸呼应',
        source: 'agent-rewrite',
        summary: `补充指向《${draftArt.frontmatter.title}》的反向延伸注记（保留原发布日与锚点）`,
        cycle: state.cycle,
        timestamp: nowStamp(),
        markdown: serializeArticleMarkdown(patched.pastResult.frontmatter, patched.pastResult.body),
        frontmatter: patched.pastResult.frontmatter,
        body: patched.pastResult.body,
        guardrailPassed: patched.pastResult.passed,
        violations: patched.pastResult.violations,
        checks: patched.pastResult.checks,
        injectedLessonIds: [],
      };
      pastRevs.push(newPastRev);
      insight.status = 'applied-both';
      state.traces.push(
        makeTrace(
          state.cycle,
          'pass',
          'HUMAN',
          `[双向联动补丁] 已为《${draftArt.frontmatter.title}》生成 v${dNum}，并同步为旧文《${pastArt.frontmatter.title}》生成 v${pNum}（已保原 date 与锚点）。`,
        ),
      );
      render();
      showToast(`已生成双向补丁：本文 v${dNum} + 旧文《${pastArt.frontmatter.title}》v${pNum}。`);
      return;
    }

    insight.status = 'applied-forward';
    state.articleTab = 'diff';
    state.traces.push(
      makeTrace(
        state.cycle,
        'pass',
        'HUMAN',
        `[跨篇呼应] 已在《${draftArt.frontmatter.title}》中补充对《${pastArt.frontmatter.title}》的锚点呼应（v${dNum}）。`,
      ),
    );
    render();
    showToast(`已在本文生成呼应补丁 v${dNum}，可在 Git Diff 核对。`);
  }

  /** 将某条跨篇线索标为「已知差异」，写入 MEMORY_LOG.json 避免重复提醒 */
  function dismissCrossPostInsight(articleId: string, insightId: string): void {
    const report = state.crossPostReportsByArticle[articleId];
    const insight = report?.insights.find((i) => i.id === insightId);
    const art = state.articles.find((a) => a.id === articleId);
    if (!insight || !art) return;
    insight.status = 'dismissed';
    state.memoryLog.push({
      id: `mem-${Date.now()}-${state.memoryLog.length + 1}`,
      proposalKey: `crosspost-pair:${articleId}:${insight.pastArticleId}`,
      articleId,
      title: `跨篇差异：《${art.frontmatter.title}》↔《${insight.pastTitle}》`,
      decision: 'dismissed',
      reason: '作者确认属于刻意保留的视角差异或已知演进，不再提醒',
      recheckCondition: { never: true, label: '已确认差异，不再提醒' },
      recordedCycle: state.cycle,
      recordedDay: state.currentDay,
      wordCountAtDecision: countVisibleChars(art.body),
    });
    state.traces.push(
      makeTrace(state.cycle, 'info', 'HUMAN', `[已知差异] 已记录《${art.frontmatter.title}》与《${insight.pastTitle}》的差异并静默免打扰。`),
    );
    render();
    showToast('已标记为已知差异，后续不再重复提醒。');
  }

  /** 运行两阶段「发布前复核」：先程序检测规范与内容完整性，再由 Agent 综合判断并组织自然语言意见；已生成过则直接复用缓存 */
  async function triggerPublishReview(articleId: string, force = false): Promise<void> {
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) return;
    if (!force && state.publishReviewsByArticle[articleId]) return;
    if (state.busyPublishReviewArticleId === articleId) return;

    state.busyPublishReviewArticleId = articleId;
    render();

    await llmProbePromise;

    const revs = getArticleRevisions(articleId);
    const targetRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const hasAutoFixPatch = revs.some((r) => r.source === 'agent-proposal' && r.guardrailPassed);
    const reviewTarget: SiteArticle =
      force && targetRev
        ? {
            ...art,
            frontmatter: { ...targetRev.frontmatter, tags: [...targetRev.frontmatter.tags] },
            body: targetRev.body,
          }
        : art;

    const report = await runPublishReview({
      article: reviewTarget,
      revisionId: targetRev?.id ?? 'v0',
      allArticles: state.articles,
      guardrails: state.guardrails,
      llmConfig: state.llmConfig,
      hasAutoFixPatch,
    });

    state.publishReviewsByArticle[articleId] = report;
    if (state.busyPublishReviewArticleId === articleId) {
      state.busyPublishReviewArticleId = null;
    }
    state.traces.push(
      makeTrace(
        state.cycle,
        report.readiness === 'ready' ? 'pass' : 'info',
        'CRITIC',
        `[发布前复核] 《${art.frontmatter.title}》（${report.modelName}）：${report.headline}`,
      ),
    );
    render();
    if (force) {
      showToast('已更新发布前复核意见。');
    }
  }

  /** 运行上下文隔离的独立「AI 痕迹检测」（只标出原句与理由，绝不越权自动改动正文） */
  async function triggerAiSlopReview(articleId: string): Promise<void> {
    const art = state.articles.find((a) => a.id === articleId);
    if (!art || state.busySlopReview) return;
    const revs = getArticleRevisions(articleId);
    const targetRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const working: SiteArticle = targetRev
      ? { ...art, frontmatter: { ...targetRev.frontmatter, tags: [...targetRev.frontmatter.tags] }, body: targetRev.body }
      : art;

    state.busySlopReview = true;
    render();

    await llmProbePromise;

    const report = await runAiSlopReview({
      article: working,
      revisionId: targetRev?.id ?? 'v0',
      allArticles: state.articles,
      lessons: state.lessons,
      llmConfig: state.llmConfig,
    });

    state.busySlopReview = false;
    state.slopReportsByArticle[articleId] = report;
    state.traces.push(
      makeTrace(
        state.cycle,
        report.flags.length > 0 ? 'warn' : 'pass',
        'CRITIC',
        `[AI 痕迹检测] 《${art.frontmatter.title}》对照 ${report.referencePosts.slice(0, 2).join('、') || '历史旧文'}：标出 ${report.flags.length} 处提醒${report.hallucinatedDropCount > 0 ? `（代码反查过滤 ${report.hallucinatedDropCount} 条幻觉引用）` : ''}，未改动正文。`,
      ),
    );
    render();
    showToast(
      report.flags.length === 0
        ? 'AI 痕迹检测完成：未检出明显的模板化或生硬润色表达。'
        : `检测标出 ${report.flags.length} 处疑似模板化表达，请决定手改、套用参考或忽略。`,
    );
  }

  /** 按用户选择将某条检测提醒的可选参考以局部补丁安全应用，并走确定性护栏生成新版本 */
  function applySlopSuggestion(articleId: string, flagId: string): void {
    const art = state.articles.find((a) => a.id === articleId);
    const report = state.slopReportsByArticle[articleId];
    const flag = report?.flags.find((f) => f.id === flagId);
    if (!art || !flag || !flag.suggestion) return;

    const revs = getArticleRevisions(articleId);
    const baseRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const nextFm = { ...baseRev.frontmatter, tags: [...baseRev.frontmatter.tags] };
    let nextBody = baseRev.body;
    let applied = false;

    if (nextFm.description.includes(flag.quote)) {
      nextFm.description = nextFm.description.replace(flag.quote, flag.suggestion);
      applied = true;
    } else if (nextBody.includes(flag.quote)) {
      const res = applyStructuredPatch(nextBody, [
        { find: flag.quote, replace: flag.suggestion, reason: `采纳表达检视参考（${flag.tag}）` },
      ]);
      if (res.ok) {
        nextBody = res.body;
        applied = true;
      }
    }

    if (!applied) {
      showToast('该句已在最新版本中发生变化，可切至「编辑原文」手动微调。');
      return;
    }

    const verified = verifyProposalWithGuardrails({
      original: art,
      proposedFrontmatter: nextFm,
      proposedBody: nextBody,
      allArticles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      category: art.location === 'inbox' ? 'inbox-promotion' : 'voice-polish',
    });

    const num = revs.length;
    const newRev: ArticleRevision = {
      id: `${art.id}-v${num}`,
      versionNumber: num,
      label: '采纳表达参考',
      source: 'manual-edit',
      summary: `针对「${flag.tag}」提醒采纳克制参考表述`,
      cycle: state.cycle,
      timestamp: nowStamp(),
      markdown: serializeArticleMarkdown(nextFm, nextBody),
      frontmatter: nextFm,
      body: nextBody,
      guardrailPassed: verified.passed,
      violations: verified.violations,
      checks: verified.checks,
      injectedLessonIds: [],
    };
    revs.push(newRev);
    flag.status = 'applied';
    state.diffBaseRevId = baseRev.id;
    state.diffTargetRevId = newRev.id;
    state.editorDraftText = newRev.markdown;
    state.editorDirty = false;
    state.articleTab = 'diff';
    state.traces.push(makeTrace(state.cycle, 'pass', 'HUMAN', `作者采纳表达提醒参考，生成 v${num} 并切至 Diff。`));
    render();
    showToast(`已局部替换并生成 v${num}，可在 Git Diff 中核对。`);
  }

  /** 将某条检测提醒标为“不算问题”，写入 LESSONS.md 豁免列表防下次误报 */
  function dismissSlopFlagAsAllowed(articleId: string, flagId: string): void {
    const report = state.slopReportsByArticle[articleId];
    const flag = report?.flags.find((f) => f.id === flagId);
    if (!flag) return;
    flag.status = 'dismissed';
    const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
    state.lessons.push({
      id: nextId,
      scope: 'global',
      status: 'confirmed',
      rule: `审校误报豁免：允许保留「${flag.quote.slice(0, 26)}」这类表达，不再误报为「${flag.tag}」。`,
      allowedPattern: flag.quote.slice(0, 48),
      addedCycle: state.cycle,
      hitCount: 0,
    });
    state.traces.push(
      makeTrace(state.cycle, 'info', 'HUMAN', `[误报校准] 已将「${flag.quote.slice(0, 20)}…」记入 LESSONS.md [${nextId}] 豁免列表。`),
    );
    render();
    showToast(`已标记不算问题并写入 ${nextId}，后续审校不再重复报警。`);
  }

  /** 仅当生成内容相对最新版本有实质差异时才追加版本，防止重复巡检膨胀版本链 */
  function appendAttemptIfChanged(
    revs: ArticleRevision[],
    articleId: string,
    attempt: ExecutionAttempt,
    cycle: number,
  ): void {
    const md = serializeArticleMarkdown(attempt.proposedFrontmatter, attempt.proposedBody);
    const existsSame = revs.some(
      (r) => r.markdown === md && r.guardrailPassed === attempt.guardrailPassed,
    );
    if (existsSame) return;
    appendAttemptAsRevision(revs, articleId, attempt, cycle, false);
  }

  /** 收集已经生成过拦截自愈记录的提案 key，避免重复巡检虚增拦截计数 */
  function collectShownDemoHackKeys(): Set<string> {
    const keys = new Set<string>();
    for (const p of state.proposals) {
      const revs = state.revisionsByArticle[p.articleId] ?? [];
      if (p.hadSelfHeal || revs.some((r) => r.source === 'agent-blocked')) {
        keys.add(p.key);
      }
    }
    return keys;
  }

  /** 按当前目标策略、护栏与最新文章状态立即重新巡检（不推进周数、不重复累加拦截） */
  function rescanCurrentCycle(triggerLabel = '手动触发 · 重新扫描全站'): void {
    const shownKeys = collectShownDemoHackKeys();
    const res = runInspectionCycle({
      cycle: state.cycle,
      currentDay: state.currentDay,
      articles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      memoryLog: state.memoryLog,
      goal: state.goal,
      skipDemoHackKeys: shownKeys,
    });

    for (const prop of res.proposals) {
      const revs = state.revisionsByArticle[prop.articleId];
      if (!revs) continue;
      // 保留该文章此前已发生过的拦截自愈印记（只在首轮计数，不重复加）
      if (shownKeys.has(prop.key)) {
        prop.hadSelfHeal = true;
      }
      for (const att of prop.attempts) {
        appendAttemptIfChanged(revs, prop.articleId, att, state.cycle);
      }
    }

    state.proposals = res.proposals;
    state.traces.push(
      makeTrace(state.cycle, 'info', 'SCAN', triggerLabel),
      ...res.traces,
    );
    const latestTl = state.timeline[0];
    if (latestTl) {
      latestTl.healthAfter = scanSiteHealth(state.articles, state.guardrails, state.lessons).score;
      latestTl.discoveredCount = res.proposals.filter((p) => p.status === 'pending').length;
    }

    render();
    const pendingCount = res.proposals.filter((p) => p.status === 'pending').length;
    showToast(`重新巡检完成：当前 ${pendingCount} 项待决。`);
  }

  /** 跨周演示：模拟推进 +7 天（用于检验暂缓冷却跳过与条件唤醒；无变更时静默跳过） */
  function advanceNextCycle(triggerLabel = '模拟定时巡检 · 推进 +7 天', addDays = 7): void {
    const healthBefore = scanSiteHealth(state.articles, state.guardrails, state.lessons).score;
    const prevSignature = state.proposals
      .map((p) => `${p.key}:${p.status}:${p.evidence}`)
      .sort()
      .join('|');
    const shownKeys = collectShownDemoHackKeys();

    state.cycle += 1;
    state.currentDay += addDays;

    const highlights: string[] = [];
    let injectedNewPost = false;
    if (addDays > 0 && !state.cycleTwoInjected) {
      state.cycleTwoInjected = true;
      injectedNewPost = true;
      const newArt = createCycleTwoArticle();
      state.articles.push(newArt);
      const v0 = createOriginalRevision(newArt, state.cycle);
      state.revisionsByArticle[newArt.id] = [v0];
      state.appliedRevisionIdByArticle[newArt.id] = v0.id;
      highlights.push('新发现上线文章《我们为何无聊》缺摘要，已自动纳入保鲜队列');
    }

    const res = runInspectionCycle({
      cycle: state.cycle,
      currentDay: state.currentDay,
      articles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      memoryLog: state.memoryLog,
      goal: state.goal,
      skipDemoHackKeys: shownKeys,
    });

    const nextSignature = res.proposals
      .map((p) => `${p.key}:${p.status}:${p.evidence}`)
      .sort()
      .join('|');
    const skippedCount = res.proposals.filter((p) => p.status === 'skipped-cooldown').length;
    const rewokenCount = res.proposals.filter((p) => Boolean(p.rewokenReason)).length;
    const newBlockedCount = res.proposals.filter((p) => p.hadSelfHeal).length;
    const isNoOpCycle =
      addDays > 0 &&
      !injectedNewPost &&
      rewokenCount === 0 &&
      newBlockedCount === 0 &&
      nextSignature === prevSignature;

    if (isNoOpCycle) {
      state.traces.push(
        makeTrace(
          state.cycle,
          'info',
          'SCAN',
          `第 ${state.cycle} 周（Day +${state.currentDay}）预检：全站无新增变更且无到期唤醒项，已静默跳过重复提案。`,
        ),
      );
      state.timeline.unshift({
        id: `tl-${state.cycle}`,
        cycle: state.cycle,
        day: state.currentDay,
        triggerLabel: `${triggerLabel}（无变更静默跳过）`,
        healthBefore,
        healthAfter: healthBefore,
        discoveredCount: res.proposals.filter((p) => p.status === 'pending').length,
        blockedSelfHealCount: 0,
        skippedCooldownCount: skippedCount,
        rewokenCount: 0,
        lessonsHitIds: [],
        highlights: ['全站内容、待决队列与暂缓唤醒条件均无新增变化，按无变更静默规则跳过空转提案'],
      });
      render();
      showToast(`第 ${state.cycle} 周全站无新增变更，已静默跳过重复提案。`);
      return;
    }

    for (const lid of res.matchedLessonIds) {
      const l = state.lessons.find((item) => item.id === lid);
      if (l) l.hitCount += 1;
    }

    // 仅在版本内容有变化时追加，并保留此前已展示过的护栏印记
    for (const prop of res.proposals) {
      const revs = state.revisionsByArticle[prop.articleId];
      if (!revs) continue;
      if (shownKeys.has(prop.key)) {
        prop.hadSelfHeal = true;
      }
      for (const att of prop.attempts) {
        appendAttemptIfChanged(revs, prop.articleId, att, state.cycle);
      }
    }

    if (res.matchedLessonIds.length > 0) {
      highlights.push(`跨周期复用了已记住的偏好 ${res.matchedLessonIds.join('、')}，首次生成即避开 AI 腔`);
    }
    if (skippedCount > 0) {
      highlights.push(`命中暂缓冷却记忆，为你静默跳过了 ${skippedCount} 项未到期草稿，不重复打扰`);
    }
    if (rewokenCount > 0) {
      highlights.push(`检测到新证据满足唤醒条件，重新浮现 ${rewokenCount} 项待审草稿`);
    }
    if (highlights.length === 0) {
      highlights.push(`巡检完毕：当前共 ${res.proposals.filter((p) => p.status === 'pending').length} 项待决`);
    }

    state.proposals = res.proposals;
    state.traces.push(...res.traces);
    state.timeline.unshift({
      id: `tl-${state.cycle}`,
      cycle: state.cycle,
      day: state.currentDay,
      triggerLabel,
      healthBefore,
      healthAfter: scanSiteHealth(state.articles, state.guardrails, state.lessons).score,
      discoveredCount: res.proposals.filter((p) => p.status === 'pending').length,
      blockedSelfHealCount: newBlockedCount,
      skippedCooldownCount: skippedCount,
      rewokenCount,
      lessonsHitIds: res.matchedLessonIds,
      highlights,
    });

    if (state.activeView !== 'harness') {
      state.activeView = 'goal';
    }
    render();
    showToast(`已完成第 ${state.cycle} 周模拟巡检（Day +${state.currentDay}）。`);
  }

  let persistTimer: number | undefined;
  function schedulePersist(): void {
    window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => {
      saveHarnessCheckpoint({
        cycle: state.cycle,
        currentDay: state.currentDay,
        cycleTwoInjected: state.cycleTwoInjected,
        draftExpanded: state.draftExpanded,
        goal: state.goal,
        guardrails: state.guardrails,
        articles: state.articles,
        proposals: state.proposals,
        lessons: state.lessons,
        memoryLog: state.memoryLog,
        traces: state.traces,
        timeline: state.timeline,
        revisionsByArticle: state.revisionsByArticle,
        appliedRevisionIdByArticle: state.appliedRevisionIdByArticle,
        slopReportsByArticle: state.slopReportsByArticle,
        publishReviewsByArticle: state.publishReviewsByArticle,
        crossPostReportsByArticle: state.crossPostReportsByArticle,
        reminders: state.reminders,
        paMessages: state.paMessages,
        paDrawerOpen: state.paDrawerOpen,
      });
    }, 250);
  }

  function render(): void {
    schedulePersist();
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

    root.innerHTML = `
      <div class="sg-shell">
        <!-- AGY-Style Clean Neutral Sidebar with Refined 1.5px Linear Icons -->
        <aside class="sg-sidebar" aria-label="站点导航">
          <div class="sg-side-head">
            <button type="button" class="sg-brand" data-action="go-goal">
              ${ICONS.brand}
              <span>SiteGardener</span>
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
                  const revs = getArticleRevisions(art.id);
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
                  ? `<div class="sg-nav-empty">暂无待发布草稿</div>`
                  : inboxArticles
                      .map((art) => {
                        const prop = getPrimaryProposal(art.id);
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
                  ? `<span class="sg-crumb-root">tzujan.me</span><span class="sg-crumb-sep">/</span><span class="sg-head-title">站点 PA</span>`
                  : state.activeView === 'harness'
                    ? `<span class="sg-crumb-root">tzujan.me</span><span class="sg-crumb-sep">/</span><span class="sg-head-title">演进与规则</span><span class="sg-head-sub">第 ${state.cycle} 周 · Day +${state.currentDay}</span>`
                    : `<span class="sg-crumb-root">${currentArticle?.location === 'inbox' ? '待发布草稿' : '已上线'}</span><span class="sg-crumb-sep">/</span><span class="sg-head-title">${escapeHtml(currentArticle?.frontmatter.title ?? '')}</span>`
              }
            </div>
            <div class="sg-head-right">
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
                ? renderGoalOverview()
                : state.activeView === 'harness'
                  ? renderHarnessView()
                  : renderArticleWorkspace()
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

      <!-- Settings Modal -->
      <div class="sg-modal-backdrop" ${state.settingsOpen ? '' : 'hidden'} data-action="close-settings-backdrop">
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
          <div style="display:flex;align-items:center;justify-content:space-between;padding-top:6px;">
            <button type="button" class="sg-btn ghost sm" data-action="reset-sandbox">重置演示数据</button>
            <button type="button" class="sg-btn primary sm" data-action="save-settings">保存</button>
          </div>
        </div>
      </div>

      <div id="sg-toast" class="sg-toast" role="status" aria-live="polite"></div>
    `;

    bindUploadDropzone();
  }

  /** Linear 风格定宽状态图标（14px 线性圆环） */
  function renderStatusIcon(p: Proposal): string {
    if (p.status === 'approved') {
      return '<span class="sg-status-icon" style="color:var(--sg-jade);" title="已采纳"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 8.2 7.2 10 10.8 6.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    }
    if (p.status === 'skipped-cooldown' || p.status === 'snoozed') {
      return '<span class="sg-status-icon" style="color:var(--sg-text-muted);" title="暂缓/休眠"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2.4 2.2"/></svg></span>';
    }
    if (p.priority === 'P0') {
      return '<span class="sg-status-icon" style="color:var(--sg-cinnabar);" title="高优先级待决"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/></svg></span>';
    }
    return '<span class="sg-status-icon" style="color:var(--sg-amber);" title="待审阅"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.2A5.8 5.8 0 0 1 13.8 8H8V2.2Z" fill="currentColor" opacity="0.45"/></svg></span>';
  }

  /** 轻量安全的 PA 对话文本排版（段落、列表、加粗、行内代码） */
  function renderPaMarkdown(raw: string): string {
    const inlineFmt = (s: string): string =>
      escapeHtml(s)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const out: string[] = [];
    let listType: 'ul' | 'ol' | null = null;
    let paraBuf: string[] = [];

    const flushPara = (): void => {
      if (paraBuf.length === 0) return;
      out.push(`<p>${paraBuf.map((l) => inlineFmt(l)).join('<br />')}</p>`);
      paraBuf = [];
    };

    const closeList = (): void => {
      if (!listType) return;
      out.push(`</${listType}>`);
      listType = null;
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        flushPara();
        closeList();
        continue;
      }
      const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        flushPara();
        if (listType !== 'ul') {
          closeList();
          out.push('<ul>');
          listType = 'ul';
        }
        out.push(`<li>${inlineFmt(ulMatch[1])}</li>`);
        continue;
      }
      const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        flushPara();
        if (listType !== 'ol') {
          closeList();
          out.push('<ol>');
          listType = 'ol';
        }
        out.push(`<li>${inlineFmt(olMatch[1])}</li>`);
        continue;
      }
      closeList();
      paraBuf.push(trimmed);
    }

    flushPara();
    closeList();
    return out.join('') || `<p>${escapeHtml(raw)}</p>`;
  }

  /** 新增一条一等长期提醒事项 */
  function addLongTermReminder(params: {
    title: string;
    cadence?: string;
    articleId?: string;
    source: LongTermReminder['source'];
  }): LongTermReminder {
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
      makeTrace(
        state.cycle,
        'pass',
        'HUMAN',
        `[长期提醒] 已新增「${rem.title}」（${rem.cadence}）。`,
      ),
    );
    return rem;
  }

  function toggleReminderDone(reminderId: string): void {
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
    const target = state.reminders.find((r) => r.id === reminderId);
    state.reminders = state.reminders.filter((r) => r.id !== reminderId);
    if (state.paAttachedContext?.kind === 'reminder' && state.paAttachedContext.id === reminderId) {
      state.paAttachedContext = null;
    }
    render();
    if (target) showToast('已移除长期提醒。');
  }

  function getVisiblePaSlashCommands(): PaSlashCommandSpec[] {
    if (state.paSlashMenuForced && !state.paInput.trim()) {
      return [...PA_SLASH_COMMANDS];
    }
    return filterPaSlashCommands(state.paInput);
  }

  function renderPaSlashMenuInner(cmds: readonly PaSlashCommandSpec[]): string {
    if (cmds.length === 0) return '';
    const clampedIdx = Math.max(0, Math.min(state.paSlashMenuIndex, cmds.length - 1));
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

  function syncPaSlashMenuDom(): void {
    const slot = document.getElementById('sg-pa-slash-slot');
    if (!slot) return;
    const cmds = getVisiblePaSlashCommands();
    if (cmds.length === 0) {
      state.paSlashMenuIndex = 0;
      slot.innerHTML = '';
      return;
    }
    if (state.paSlashMenuIndex >= cmds.length) state.paSlashMenuIndex = 0;
    slot.innerHTML = renderPaSlashMenuInner(cmds);
  }

  function syncPaSendButtonDom(): void {
    const btn = document.getElementById('sg-pa-send') as HTMLButtonElement | null;
    if (!btn) return;
    btn.disabled = state.paBusy || state.paInput.trim().length === 0;
  }

  function scrollPaThreadToBottom(): void {
    window.requestAnimationFrame(() => {
      const thread = document.getElementById('sg-pa-thread');
      if (thread) {
        thread.scrollTop = thread.scrollHeight;
      }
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

  function applyPaSlashSelection(cmdSpec: PaSlashCommandSpec): void {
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

  function attachContextToPa(ctx: PaContextAttachment): void {
    state.paAttachedContext = ctx;
    state.paSlashMenuForced = false;
    render();
    focusPaInput();
  }

  /** 在 PA 对话内执行规则黄金回归检验（复用于 /learn 与 propose_lesson 动作卡） */
  async function runPaLearnCommand(ruleText: string, scope: TaskCategory | 'global' = 'global'): Promise<void> {
    const cleanRule = ruleText.trim();
    if (!cleanRule) return;

    state.paBusy = true;
    render();
    scrollPaThreadToBottom();

    await llmProbePromise;

    const report = await runRuleGoldenRegression({
      candidateRule: cleanRule,
      scope,
      existingLessons: state.lessons,
      publishedArticles: state.articles,
      llmConfig: state.llmConfig,
    });

    state.paBusy = false;

    if (report.verdict === 'pass') {
      const terms = extractCandidateTermsFromRule(cleanRule);
      const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
      const regNote = `${report.goldenSampleCount} 篇真旧文回归 · 0 误伤（${report.usedLiveLlm ? report.modelName : '本地回归'}）`;
      state.lessons.push({
        id: nextId,
        scope,
        status: 'confirmed',
        rule: cleanRule,
        bannedTerms: terms.length > 0 ? terms : undefined,
        regressionNote: regNote,
        addedCycle: state.cycle,
        hitCount: 0,
      });
      state.traces.push(
        makeTrace(
          state.cycle,
          'pass',
          'GUARDRAIL',
          `[站点 PA /learn] 新规则 [${nextId}] 通过 ${report.goldenSampleCount} 篇真旧文回归（0 误伤），已写入 LESSONS.md。`,
        ),
      );
      state.paMessages.push({
        id: `pa-msg-${Date.now()}-a`,
        role: 'assistant',
        content: `已通过 **${report.goldenSampleCount} 篇真实已发布旧文** 黄金回归校验（0 误伤），正式沉淀为 **${nextId}** 并写入 \`LESSONS.md\`：\n\n- ${cleanRule}\n\n后续巡检与修订都会自动遵循这条规则。`,
        timestamp: nowStamp(),
        modelName: report.modelName,
        usedLiveLlm: report.usedLiveLlm,
      });
      render();
      scrollPaThreadToBottom();
      showToast(`已通过旧文回归并固化 ${nextId}。`);
      return;
    }

    state.traces.push(
      makeTrace(
        state.cycle,
        'block',
        'GUARDRAIL',
        `[站点 PA /learn] 候选规则「${cleanRule.slice(0, 26)}」回归检出 ${report.falsePositiveHits.length} 处旧文误伤风险，等待收窄确认。`,
      ),
    );
    state.paMessages.push({
      id: `pa-msg-${Date.now()}-a`,
      role: 'assistant',
      content:
        report.verdict === 'conflict'
          ? `黄金回归校验发现这条规则与已有长期品味存在冲突，已暂缓直接固化。你可以直接在下方采纳收窄版本或降为「待观察」：`
          : `我拿你已发布的 **${report.goldenSampleCount} 篇真实旧文** 试跑了这条规则，发现直接硬固化可能会误伤 **${report.falsePositiveHits.length} 处** 原本写得很自然的句子。建议采纳下方收窄版本：`,
      timestamp: nowStamp(),
      modelName: report.modelName,
      usedLiveLlm: report.usedLiveLlm,
      ruleCheck: report,
    });
    render();
    scrollPaThreadToBottom();
  }

  /** 提交 PA 对话消息或斜杠命令 */
  async function submitPaMessage(rawOverride?: string): Promise<void> {
    if (state.paBusy) return;
    const raw = (rawOverride ?? state.paInput).trim();
    if (!raw) return;

    const parsed = parsePaSlashCommand(raw);
    const attached = state.paAttachedContext ?? undefined;

    // 需要参数的斜杠命令为空时给出就地引导，不浪费对话轮次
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

    state.paMessages.push({
      id: `pa-msg-${Date.now()}-u`,
      role: 'user',
      content: raw,
      command: parsed.command ?? undefined,
      referenced: attached,
      timestamp: nowStamp(),
    });

    // 命令 1：/inspect 直接执行真实全站巡检并汇总
    if (parsed.command === '/inspect') {
      rescanCurrentCycle('站点 PA /inspect · 重新扫描全站');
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
      render();
      scrollPaThreadToBottom();
      return;
    }

    // 命令 2：/remind 一步记入一等长期提醒，同步置入右侧悬浮浮窗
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
        content: `已记入长期提醒，并同步显示在右侧「建议与提醒」浮窗：\n\n- **${rem.title}**（${rem.cadence}${rem.articleTitle ? ` · 关联《${rem.articleTitle}》` : ''}）\n\n完成时可直接在右侧浮窗勾选，或随时点「聊这条」继续讨论。`,
        timestamp: nowStamp(),
        modelName: 'site-pa',
        usedLiveLlm: false,
        actions,
      });
      render();
      scrollPaThreadToBottom();
      showToast('已加入右侧长期提醒列表。');
      return;
    }

    // 命令 3：/learn 走写时黄金回归门禁，对全站真实旧文回测后入库
    if (parsed.command === '/learn') {
      await runPaLearnCommand(parsed.arg, 'global');
      return;
    }

    // 其他对话、/brief、/snooze：调用真实 PA 模型通道（离线自动兜底）
    state.paBusy = true;
    render();
    scrollPaThreadToBottom();

    await llmProbePromise;

    const result = await runPaChat({
      message: raw,
      command: parsed.command,
      referenced: attached,
      history: state.paMessages.slice(0, -1),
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
    });

    state.paBusy = false;
    state.paMessages.push({
      id: `pa-msg-${Date.now()}-a`,
      role: 'assistant',
      content: result.reply,
      timestamp: nowStamp(),
      modelName: result.modelName,
      usedLiveLlm: result.usedLiveLlm,
      actions: result.actions,
    });
    render();
    scrollPaThreadToBottom();
    if (result.fallbackNotice) {
      showToast(result.fallbackNotice);
    }
  }

  /** 执行 PA 在对话中提出的可确认读写动作卡 */
  async function executePaAction(msgId: string, actionId: string): Promise<void> {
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
        openArticle(artId, act.payload.articleTab);
        break;
      }
      case 'rescan_site': {
        act.status = 'executed';
        act.resultNote = '已完成全站重新巡检';
        rescanCurrentCycle('站点 PA 触发 · 重新扫描全站');
        break;
      }
    }
  }

  /** 在 PA 对话内直接采纳 /learn 黄金回归收窄版规则 */
  function handlePaRuleCheckDecision(
    msgId: string,
    mode: 'narrow' | 'candidate' | 'dismiss',
  ): void {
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
      msg.content = `已采纳收窄版本并固化为 **${nextId}**（写入 \`LESSONS.md\`）：\n\n- ${report.narrowedRuleSuggestion}`;
      state.traces.push(
        makeTrace(state.cycle, 'pass', 'HUMAN', `[站点 PA /learn] 已采纳收窄版本写入 ${nextId}。`),
      );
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
      render();
      showToast(`已暂存为待观察 ${nextId}。`);
      return;
    }

    msg.ruleCheck = undefined;
    msg.content = `已放弃写入候选规则「${report.candidateRule}」。`;
    render();
  }

  /** 右侧可展开/折叠悬浮浮窗：集中呈现「巡检建议 + 跨篇呼应 + 长期提醒」 */
  function renderPaFloatingDrawer(
    proactiveHints: ReturnType<typeof detectProactiveCrossPostHints>,
  ): string {
    const pendingProps = state.proposals.filter(
      (p) => p.status === 'pending' || p.status === 'circuit-broken',
    );
    const activeReminders = state.reminders.filter((r) => r.status === 'active');
    const doneReminders = state.reminders.filter((r) => r.status === 'done');
    const totalActiveCount = pendingProps.length + proactiveHints.length + activeReminders.length;

    if (!state.paDrawerOpen) {
      return `
        <button
          type="button"
          class="sg-float-toggle-pill"
          data-action="toggle-pa-drawer"
          title="展开右侧巡检建议与长期提醒浮窗"
          aria-expanded="false"
        >
          ${ICONS.panelRight}
          <span>建议与提醒</span>
          ${totalActiveCount > 0 ? `<span class="sg-float-pill-badge">${totalActiveCount}</span>` : ''}
        </button>`;
    }

    return `
      <aside class="sg-float-drawer" aria-label="巡检建议与长期提醒浮窗">
        <div class="sg-float-head">
          <div class="sg-float-head-title">
            <span>建议与提醒</span>
            ${totalActiveCount > 0 ? `<span class="sg-float-count">${totalActiveCount}</span>` : ''}
          </div>
          <button
            type="button"
            class="sg-float-collapse-btn"
            data-action="toggle-pa-drawer"
            title="折叠浮窗"
            aria-label="折叠建议与提醒浮窗"
          >
            <span>收起</span>
            ${ICONS.chevronRight}
          </button>
        </div>

        <div class="sg-float-scroll">
          <!-- 分区 1：巡检建议与跨篇呼应 -->
          <div class="sg-float-section">
            <div class="sg-float-section-head">
              <span>巡检建议</span>
              <span class="sg-float-section-meta">${pendingProps.length} 待决${proactiveHints.length > 0 ? ` · ${proactiveHints.length} 呼应` : ''}</span>
            </div>
            ${
              state.proposals.length === 0 && proactiveHints.length === 0
                ? `<div class="sg-float-empty">当前全站无待处理建议</div>`
                : `<div class="sg-float-list">
                ${state.proposals
                  .map((p) => {
                    const art = state.articles.find((a) => a.id === p.articleId);
                    const subText =
                      p.status === 'skipped-cooldown' ? (p.skipReason ?? '') : p.evidence;
                    const statusBadge =
                      p.status === 'approved'
                        ? '<span class="sg-micro-note jade">已采纳</span>'
                        : p.status === 'snoozed'
                          ? '<span class="sg-micro-note amber">已暂缓</span>'
                          : p.status === 'skipped-cooldown'
                            ? '<span class="sg-micro-note">休眠</span>'
                            : p.hadSelfHeal
                              ? `<span class="sg-heal-pill">${ICONS.shield}<span>已自愈</span></span>`
                              : art?.location === 'inbox'
                                ? '<span class="sg-micro-note">待发布</span>'
                                : '';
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
                      </div>`;
                  })
                  .join('')}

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
                  </div>`,
                  )
                  .join('')}
              </div>`
            }
          </div>

          <!-- 分区 2：一等长期提醒事项 -->
          <div class="sg-float-section">
            <div class="sg-float-section-head">
              <span>长期提醒</span>
              <button type="button" class="sg-float-add-link" data-action="prefill-remind">+ 记一条</button>
            </div>
            ${
              state.reminders.length === 0
                ? `<div class="sg-float-empty">暂无长期提醒，输入 <code>/remind</code> 或直接交代给 PA</div>`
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
          </div>
        </div>
      </aside>`;
  }

  /** 主视图：站点 PA 对话工作台 + 右侧可展开/折叠悬浮「建议与提醒」浮窗 */
  function renderGoalOverview(): string {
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
    const visibleCmds = getVisiblePaSlashCommands();
    const canSend = !state.paBusy && state.paInput.trim().length > 0;

    return `
      <main class="sg-pa-stage ${state.paDrawerOpen ? 'is-drawer-open' : ''}">
        <div class="sg-pa-main">
          <div class="sg-pa-thread" id="sg-pa-thread" role="log" aria-label="站点 PA 对话流">
            <div class="sg-pa-thread-inner">
              ${
                state.paMessages.length === 0
                  ? `
                <section class="sg-pa-welcome">
                  <div class="sg-pa-welcome-head">
                    <h1 class="sg-pa-title">站点 PA</h1>
                    <p class="sg-pa-subtitle">
                      已同步 ${publishedCount} 篇线上文章、${inboxCount} 篇待发布草稿与 ${state.lessons.length} 条长期品味${pendingCount > 0 ? ` · 当前有 ${pendingCount} 项巡检建议待确认` : ''}${activeReminderCount > 0 ? ` · ${activeReminderCount} 条长期提醒` : ''}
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
                      <span>发文核对清单或回看计划，同步显示在右侧浮窗</span>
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
                        <div class="sg-pa-msg is-user">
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
                      return `
                        <div class="sg-pa-msg is-assistant">
                          <div class="sg-pa-prose">${renderPaMarkdown(m.content)}</div>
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
                                        >${act.kind === 'open_article' ? '前往查看' : '确认执行'}</button>`
                                  }
                                </div>`,
                                )
                                .join('')}
                            </div>`
                              : ''
                          }
                          <div class="sg-pa-msg-foot">
                            <span>${escapeHtml(m.timestamp)}</span>
                            ${m.modelName ? `<span>· ${escapeHtml(m.modelName)}</span>` : ''}
                          </div>
                        </div>`;
                    })
                    .join('')}
                  ${
                    state.paBusy
                      ? `
                    <div class="sg-pa-msg is-assistant">
                      <div class="sg-pa-thinking">
                        <span class="sg-pa-dot"></span>
                        <span>站点 PA 正在结合全站上下文整理回复…</span>
                      </div>
                    </div>`
                      : ''
                  }
                </div>`
              }
            </div>
          </div>

          <!-- AGY-Style Double-Bezel PA Composer with Slash Commands & Usage Menu -->
          <div class="sg-pa-composer-wrap">
            <div class="sg-pa-composer-inner">
              <div id="sg-pa-slash-slot">${renderPaSlashMenuInner(visibleCmds)}</div>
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
                        ? `围绕「${state.paAttachedContext.title}」提问，或输入 /remind、/snooze（Enter 发送）`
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
                      ${
                        state.paMessages.length > 0
                          ? `<button type="button" class="sg-link-btn" style="font-size:12px;" data-action="clear-pa-chat">清空对话</button>`
                          : ''
                      }
                    </div>
                    <div class="sg-composer-right">
                      <div class="sg-model-menu-anchor">
                        ${state.modelMenuOpen ? renderModelMenuPopover(modelInfo) : ''}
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
                        id="sg-pa-send"
                        data-action="submit-pa"
                        title="${state.paBusy ? '处理中' : '发送给站点 PA (Enter)'}"
                        aria-label="发送给站点 PA"
                        ${canSend ? '' : 'disabled'}
                      >
                        ${ICONS.sendArrow}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        ${renderPaFloatingDrawer(proactiveHints)}
      </main>
    `;
  }

  /** 二级独立页：演进与规则（跨周时间线、长期品味、目标契约、确定性护栏、暂缓记忆、运行轨迹） */
  function renderHarnessView(): string {
    return `
      <div class="sg-tabs-bar is-harness">
        <div class="sg-tabs" role="tablist" aria-label="演进与规则切换">
          ${(
            [
              ['timeline', `跨周演进 (${state.timeline.length})`],
              ['lessons', `长期品味 (${state.lessons.length})`],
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
        ${renderGoalSubTabBody()}
      </main>
    `;
  }

  function renderGoalSubTabBody(): string {
    if (state.goalSubTab === 'timeline') {
      const hasSnoozedDraft =
        state.memoryLog.some((m) => m.decision === 'snoozed' && m.articleId === 'goal-engineering-draft') &&
        !state.draftExpanded;
      return `
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:18px;font-size:12px;color:var(--sg-text-muted);">
          <span>跨周期演示：验证暂缓冷却、增字唤醒与长期偏好复用（无新增变化时静默跳过）。</span>
          <div style="display:flex;align-items:center;gap:8px;">
            ${
              hasSnoozedDraft
                ? `<button type="button" class="sg-btn sm" data-action="expand-draft">模拟补写 380 字</button>`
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
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;font-size:12px;color:var(--sg-text-muted);gap:10px;flex-wrap:wrap;">
          <span>写时黄金回归门禁：任何新规则写入或升格前，先由 Agent 拿全站 ${publishedCount} 篇真实已发布文章试跑回测，防止规则过宽误伤好文或与旧规则冲突。</span>
          <button type="button" class="sg-btn ghost sm" data-action="toggle-goal-raw">${state.goalRawMode ? '列表视图' : '查看 LESSONS.md'}</button>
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
                    ? `<button type="button" class="sg-btn primary sm" data-action="accept-narrowed-rule">采纳收窄版本写入</button>`
                    : ''
                }
                ${
                  !pending.targetLessonId
                    ? `<button type="button" class="sg-btn sm" data-action="save-rule-as-candidate">降为「待观察」暂存</button>`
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
              ? `<div style="padding:18px 0;font-size:12.5px;color:var(--sg-text-muted);">尚未沉淀长期偏好。可在上方输入一条规则测试黄金回归门禁，或在文章页勾选「记住偏好」。</div>`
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

    if (state.goalSubTab === 'goal') {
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
              ? `<div style="padding:18px 0;font-size:12.5px;color:var(--sg-text-muted);">暂无历史决策记录。</div>`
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
            <span style="font-family:var(--sg-mono);font-size:11px;color:var(--sg-text-faint);flex-shrink:0;">${t.time}</span>
            <span class="sg-micro-note ${t.level === 'block' ? 'cinnabar' : t.level === 'pass' ? 'jade' : t.level === 'warn' ? 'amber' : ''}" style="font-family:var(--sg-mono);flex-shrink:0;">C${t.cycle}·${t.stage}</span>
            <span style="color:var(--sg-text-sub);">${escapeHtml(t.message)}</span>
          </div>`,
          )
          .join('')}
      </div>`;
  }

  /** 文章审阅与编辑工作区：DSH 极简短底线 Tab + 纯净 Diff/编辑/阅读 + 一体化底部 Composer + 无框右侧栏 */
  function renderArticleWorkspace(): string {
    const article = state.articles.find((a) => a.id === state.selectedArticleId) ?? state.articles[0];
    const revs = getArticleRevisions(article.id);
    const appliedId = state.appliedRevisionIdByArticle[article.id] ?? revs[0]?.id ?? '';
    const baseRev = revs.find((r) => r.id === state.diffBaseRevId) ?? revs[0];
    const targetRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const prop = getPrimaryProposal(article.id);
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
                                (a) => cleanText.includes(a.quote) || a.quote.includes(cleanText.slice(0, 14)),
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
                    ? renderAiSlopPanel(slopReport)
                    : state.articleTab === 'crosspost'
                      ? renderCrossPostPanel(article, crossPostReport)
                      : renderHuhuangOfficialPreview(article, targetRev, state.previewTheme, articleAnns)
            }
          </div>

          <!-- AGY-Style Double-Bezel Elevated Composer Capsule -->
          ${
            state.articleTab !== 'edit' && state.articleTab !== 'slop' && state.articleTab !== 'crosspost'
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
                      ${
                        state.modelMenuOpen
                          ? renderModelMenuPopover(modelInfo)
                          : ''
                      }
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
          ${renderMarginControls(article, prop, targetRev, isAlreadyApplied, isBlockedTarget)}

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

  /** AGY 同款「使用与消耗」统计区块（复用于底部浮层子卡与设置弹窗） */
  function renderUsageSummaryBlock(variant: 'popover' | 'settings'): string {
    const summary = summarizeAiUsage(loadAiUsageStore());
    const hasAny = summary.allTime.calls > 0;

    const bucketSub = (b: typeof summary.today): string => {
      if (b.calls === 0) return '暂无调用';
      const parts = [`入 ${formatTokenCount(b.promptTokens)}`, `出 ${formatTokenCount(b.completionTokens)}`];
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
      <div class="sg-usage-subcard" role="region" aria-label="API 使用与消耗">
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

  /** AGY 同款底部模型向上弹出菜单（含快速模式切换 + 「使用与消耗 >」二级展开） */
  function renderModelMenuPopover(modelInfo: ReturnType<typeof resolveActiveModelDisplay>): string {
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

        ${state.usageSubmenuOpen ? renderUsageSummaryBlock('popover') : ''}
      </div>`;
  }

  function renderMarginControls(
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
              ? `<button type="button" class="sg-btn primary full" data-action="expand-draft">模拟补写 380 字唤醒</button>`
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
              ${escapeHtml(publishReview.usedLiveLlm ? publishReview.modelName : '本地复核')} · ${publishReview.timestamp}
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
                ? `<button type="button" class="sg-btn ghost full" data-action="open-snooze">暂缓处理…</button>`
                : ''
            }
          </div>`
            : ''
        }
      </div>
    `;
  }

  function renderCrossPostPanel(article: SiteArticle, report?: CrossPostReport): string {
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
            <span style="font-family:var(--sg-mono);">${report.timestamp}</span>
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
                <span class="sg-micro-note ${relTone}" ${item.relation === 'evolution' ? 'style="color:var(--sg-accent);"' : ''}>${relationLabel(item.relation)}</span>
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

  function renderAiSlopPanel(report?: AiSlopReviewReport): string {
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
            <span style="font-family:var(--sg-mono);">${report.timestamp}</span>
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

  function bindUploadDropzone(): void {
    const zones = [
      document.getElementById('sg-upload-zone'),
      document.getElementById('sg-modal-upload-zone'),
    ].filter((el): el is HTMLElement => Boolean(el));
    const fileInput = document.getElementById('sg-md-file-input') as HTMLInputElement | null;

    const handleFile = (file: File | undefined): void => {
      if (!file) return;
      if (!/\.(md|markdown|txt)$/i.test(file.name)) {
        showToast('请上传 .md 或 .markdown 格式文件。');
        return;
      }
      void file.text().then((text) => {
        ingestUploadedMarkdown(text, file.name);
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

  // =========================================================================
  // AGY 风格划词标注与行内注释浮层（独立挂载在 body 上，绝不打断原生选区高亮）
  // =========================================================================
  let activeAnnDraft: { quote: string; locationLabel: string; x: number; y: number } | null = null;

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

  function openAnnPopover(quote: string, locationLabel: string, clientX: number, clientY: number): void {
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
    openAnnPopover(activeAnnDraft.quote, activeAnnDraft.locationLabel, activeAnnDraft.x, activeAnnDraft.y);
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
      locNode?.dataset.annLoc ?? locNode?.dataset.annBlockLabel ?? (inDiff ? 'Git Diff 选区' : '文章选区');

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
    const t = e.target as HTMLElement | null;
    if (!t?.closest('#sg-sel-trigger')) {
      hideSelectionTrigger();
    }
    if (!annPopover.hidden && !t?.closest('#sg-ann-popover') && !t?.closest('[data-quick-ann-quote]')) {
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
      syncPaSlashMenuDom();
      const cmdBtn = document.getElementById('sg-pa-cmd-btn');
      cmdBtn?.classList.remove('is-active');
    }
  });

  // 鼠标悬停到「使用与消耗 >」时顺滑展开右侧 AGY 子卡，移回模型切换项时自动收起
  root.addEventListener('mouseover', (e) => {
    if (!state.modelMenuOpen) return;
    const t = e.target as HTMLElement | null;
    if (!t) return;
    if (t.closest('#sg-usage-submenu-trigger')) {
      if (!state.usageSubmenuOpen) {
        state.usageSubmenuOpen = true;
        render();
      }
    } else if (
      state.usageSubmenuOpen &&
      t.closest('#sg-model-popover') &&
      !t.closest('.sg-usage-subcard') &&
      !t.closest('#sg-usage-submenu-trigger')
    ) {
      if (t.closest('[data-action="switch-llm-mode"]') || t.closest('.sg-popover-foot')) {
        state.usageSubmenuOpen = false;
        render();
      }
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideSelectionTrigger();
      closeAnnPopover();
      if (state.modelMenuOpen) {
        state.modelMenuOpen = false;
        state.usageSubmenuOpen = false;
        render();
      }
      if (state.paSlashMenuForced) {
        state.paSlashMenuForced = false;
        syncPaSlashMenuDom();
      }
    }
  });

  // 下拉选择与勾选变更事件
  root.addEventListener('change', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.dataset.toggleReminder) {
      toggleReminderDone(target.dataset.toggleReminder);
      return;
    }
    if (target.id === 'sg-diff-base') {
      state.diffBaseRevId = (target as HTMLSelectElement).value;
      render();
    } else if (target.id === 'sg-diff-target') {
      const nextId = (target as HTMLSelectElement).value;
      state.diffTargetRevId = nextId;
      const rev = getArticleRevisions(state.selectedArticleId).find((r) => r.id === nextId);
      if (rev) {
        state.editorDraftText = rev.markdown;
        state.editorDirty = false;
      }
      render();
    } else if (target.id === 'sg-composer-remember') {
      state.composerRemember = (target as HTMLInputElement).checked;
    } else if (target.id === 'sg-goal-focus') {
      state.goal.focusMode = (target as HTMLSelectElement).value as GoalFocusMode;
      rescanCurrentCycle(`目标策略切换 · ${state.goal.focusMode}`);
    } else if (target.id === 'sg-goal-budget') {
      const n = Number((target as HTMLSelectElement).value);
      if (Number.isFinite(n) && n >= 1) {
        state.goal.weeklyAttentionBudget = n;
        rescanCurrentCycle(`注意力预算调整 · 每轮最多推呈 ${n} 项`);
      }
    }
  });

  // 编辑器与中下部对话框实时输入追踪（不重绘 DOM，保持输入法与光标稳定）
  root.addEventListener('input', (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.id === 'sg-md-editor') {
      state.editorDraftText = (target as HTMLTextAreaElement).value;
      state.editorDirty = true;
    } else if (target?.id === 'sg-new-lesson-input') {
      state.newLessonInput = (target as HTMLInputElement).value;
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
      syncPaSlashMenuDom();
      syncPaSendButtonDom();
    }
  });

  // 中下部对话框快捷发送与 PA 斜杠命令键盘导航
  root.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.id === 'sg-pa-input') {
      const visibleCmds = getVisiblePaSlashCommands();
      if (visibleCmds.length > 0 && !event.isComposing) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          state.paSlashMenuIndex = (state.paSlashMenuIndex + 1) % visibleCmds.length;
          syncPaSlashMenuDom();
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          state.paSlashMenuIndex =
            (state.paSlashMenuIndex - 1 + visibleCmds.length) % visibleCmds.length;
          syncPaSlashMenuDom();
          return;
        }
        if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
          event.preventDefault();
          const chosen = visibleCmds[state.paSlashMenuIndex] ?? visibleCmds[0];
          if (chosen) applyPaSlashSelection(chosen);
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
          void submitPaMessage();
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
        void triggerRuleRegression({ candidateRule: text, scope: 'global' });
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
      void runAgentIteration(art.id, state.composerText, state.composerRemember, anns);
    }
  });

  // 点击事件委托
  root.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // 优先拦截右侧悬浮浮窗内的按钮操作，防止冒泡误触发整行文章跳转
    if (target.closest('[data-toggle-reminder]')) {
      return;
    }

    const delRemBtn = target.closest<HTMLElement>('[data-remove-reminder]');
    if (delRemBtn?.dataset.removeReminder) {
      event.stopPropagation();
      removeReminder(delRemBtn.dataset.removeReminder);
      return;
    }

    const discussPropBtn = target.closest<HTMLElement>('[data-pa-discuss-proposal]');
    if (discussPropBtn?.dataset.paDiscussProposal) {
      event.stopPropagation();
      const prop = state.proposals.find((p) => p.id === discussPropBtn.dataset.paDiscussProposal);
      if (prop) {
        attachContextToPa({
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
        attachContextToPa({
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
        attachContextToPa({
          kind: 'reminder',
          id: rem.id,
          title: rem.title,
          summary: `长期提醒 · ${rem.cadence ?? '长期关注'}${rem.articleTitle ? ` · 关联《${rem.articleTitle}》` : ''}`,
          articleId: rem.articleId,
        });
      }
      return;
    }

    const pickCmdBtn = target.closest<HTMLElement>('[data-pa-pick-cmd]');
    if (pickCmdBtn?.dataset.paPickCmd) {
      const spec = PA_SLASH_COMMANDS.find((c) => c.command === pickCmdBtn.dataset.paPickCmd);
      if (spec) applyPaSlashSelection(spec);
      return;
    }

    const quickCmdBtn = target.closest<HTMLElement>('[data-pa-quick-cmd]');
    if (quickCmdBtn?.dataset.paQuickCmd) {
      const spec = PA_SLASH_COMMANDS.find((c) => c.command === quickCmdBtn.dataset.paQuickCmd);
      if (spec) applyPaSlashSelection(spec);
      return;
    }

    const quickSendBtn = target.closest<HTMLElement>('[data-pa-quick-send]');
    if (quickSendBtn?.dataset.paQuickSend) {
      void submitPaMessage(quickSendBtn.dataset.paQuickSend);
      return;
    }

    const execActBtn = target.closest<HTMLElement>('[data-pa-exec-act]');
    if (execActBtn?.dataset.paExecAct && execActBtn.dataset.paExecMsg) {
      void executePaAction(execActBtn.dataset.paExecMsg, execActBtn.dataset.paExecAct);
      return;
    }

    const ruleNarrowBtn = target.closest<HTMLElement>('[data-pa-rule-narrow]');
    if (ruleNarrowBtn?.dataset.paRuleNarrow) {
      handlePaRuleCheckDecision(ruleNarrowBtn.dataset.paRuleNarrow, 'narrow');
      return;
    }

    const ruleCandBtn = target.closest<HTMLElement>('[data-pa-rule-candidate]');
    if (ruleCandBtn?.dataset.paRuleCandidate) {
      handlePaRuleCheckDecision(ruleCandBtn.dataset.paRuleCandidate, 'candidate');
      return;
    }

    const ruleDismissBtn = target.closest<HTMLElement>('[data-pa-rule-dismiss]');
    if (ruleDismissBtn?.dataset.paRuleDismiss) {
      handlePaRuleCheckDecision(ruleDismissBtn.dataset.paRuleDismiss, 'dismiss');
      return;
    }

    const openCrossEl = target.closest<HTMLElement>('[data-open-crosspost]');
    if (openCrossEl?.dataset.openCrosspost) {
      openArticle(openCrossEl.dataset.openCrosspost, 'crosspost');
      return;
    }

    const openArtEl = target.closest<HTMLElement>('[data-open-article]');
    if (openArtEl?.dataset.openArticle) {
      openArticle(openArtEl.dataset.openArticle);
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
      // 如果在 Markdown 编辑器改了内容，直接点「Git Diff」时自动生成新微调版本并呈现 Git Diff！
      if (state.articleTab === 'edit' && nextTab === 'diff' && state.editorDirty) {
        commitEditorDraftToRevision();
        return;
      }
      if (nextTab === 'edit') {
        const rev = getArticleRevisions(state.selectedArticleId).find(
          (r) => r.id === state.diffTargetRevId,
        );
        if (rev && !state.editorDirty) {
          state.editorDraftText = rev.markdown;
        }
      }
      state.articleTab = nextTab;
      render();
      if (nextTab === 'slop' && !state.slopReportsByArticle[state.selectedArticleId]) {
        void triggerAiSlopReview(state.selectedArticleId);
      } else if (nextTab === 'crosspost' && !state.crossPostReportsByArticle[state.selectedArticleId]) {
        void triggerCrossPostCheck(state.selectedArticleId, false);
      }
      return;
    }

    const pickRevEl = target.closest<HTMLElement>('[data-pick-rev]');
    if (pickRevEl?.dataset.pickRev) {
      const revId = pickRevEl.dataset.pickRev;
      const revs = getArticleRevisions(state.selectedArticleId);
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
          // 升格硬护栏前必须通过 Agent 黄金回归门禁
          void triggerRuleRegression({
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
      applyCrossPostPatchAction(state.selectedArticleId, cpBothBtn.dataset.cpApplyBoth, 'both');
      return;
    }

    const cpForwardBtn = target.closest<HTMLElement>('[data-cp-apply-forward]');
    if (cpForwardBtn?.dataset.cpApplyForward) {
      applyCrossPostPatchAction(state.selectedArticleId, cpForwardBtn.dataset.cpApplyForward, 'forward-only');
      return;
    }

    const cpDismissBtn = target.closest<HTMLElement>('[data-cp-dismiss]');
    if (cpDismissBtn?.dataset.cpDismiss) {
      dismissCrossPostInsight(state.selectedArticleId, cpDismissBtn.dataset.cpDismiss);
      return;
    }

    const answerAmbBtn = target.closest<HTMLElement>('[data-answer-ambiguity]');
    if (answerAmbBtn?.dataset.answerAmbiguity) {
      const optId = answerAmbBtn.dataset.answerAmbiguity;
      const curArt = state.articles.find((a) => a.id === state.selectedArticleId);
      const prop = curArt ? getPrimaryProposal(curArt.id) : undefined;
      const opt = prop?.ambiguity?.options.find((o) => o.id === optId);
      if (curArt && prop?.ambiguity && opt) {
        prop.ambiguity.answeredOptionId = opt.id;
        state.traces.push(
          makeTrace(state.cycle, 'pass', 'HUMAN', `[歧义拍板] 《${curArt.frontmatter.title}》选择「${opt.label}」，从断点继续修订。`),
        );
        void runAgentIteration(curArt.id, opt.resolvedInstruction, false, []);
      }
      return;
    }

    const applySlopBtn = target.closest<HTMLElement>('[data-apply-slop]');
    if (applySlopBtn?.dataset.applySlop) {
      applySlopSuggestion(state.selectedArticleId, applySlopBtn.dataset.applySlop);
      return;
    }

    const dismissSlopBtn = target.closest<HTMLElement>('[data-dismiss-slop]');
    if (dismissSlopBtn?.dataset.dismissSlop) {
      dismissSlopFlagAsAllowed(state.selectedArticleId, dismissSlopBtn.dataset.dismissSlop);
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
      (action === 'close-paste-backdrop' || action === 'close-settings-backdrop') &&
      target !== actionEl
    ) {
      return;
    }

    const currentArticle = state.articles.find((a) => a.id === state.selectedArticleId);
    const currentRevs = currentArticle ? getArticleRevisions(currentArticle.id) : [];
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
        focusPaInput();
        break;
      case 'clear-pa-ref':
        state.paAttachedContext = null;
        render();
        focusPaInput();
        break;
      case 'toggle-pa-slash-menu': {
        const currentVisible = getVisiblePaSlashCommands();
        if (currentVisible.length > 0 && state.paSlashMenuForced) {
          state.paSlashMenuForced = false;
        } else {
          state.paSlashMenuForced = true;
          state.paSlashMenuIndex = 0;
        }
        syncPaSlashMenuDom();
        const cmdBtn = document.getElementById('sg-pa-cmd-btn');
        cmdBtn?.classList.toggle('is-active', getVisiblePaSlashCommands().length > 0);
        focusPaInput();
        break;
      }
      case 'clear-pa-chat':
        state.paMessages = [];
        state.paAttachedContext = null;
        render();
        showToast('已清空当前对话（长期提醒与规则记忆均完整保留）。');
        break;
      case 'submit-pa':
        void submitPaMessage();
        break;
      case 'go-harness':
        state.activeView = 'harness';
        render();
        break;
      case 'toggle-goal-raw':
        state.goalRawMode = !state.goalRawMode;
        render();
        break;
      case 'rescan-site':
        rescanCurrentCycle('手动触发 · 重新扫描全站');
        break;
      case 'next-cycle':
        advanceNextCycle();
        break;
      case 'expand-draft': {
        const draft = state.articles.find((a) => a.id === 'goal-engineering-draft');
        if (!draft) break;
        draft.body +=
          '\n\n## 个人站运维实战案例（新增）\n\n' +
          '把这套目标工程搬进自己的 Astro 个人站 tzujan.me 之后，最明显的体感变化是「护栏必须落在确定性脚本里，而不是写在 Prompt 的求情句子里」。当巡检扫描出悬空双链与旧域名残留时，如果只告诉模型把死链数降到零，它最省事的捷径往往是直接删掉整段延伸阅读；只有把最大正文删减比例、禁止改写原始发布日期、保留二级标题历史锚点写进程序化校验器，再把人工审阅时对克制文风的批注沉淀成 LESSONS.md，并让已确认的风格规则自动升格为硬拦截护栏，Agent 才能真正持续接管个人网站的日常维护，而不会越帮越忙。\n\n' +
          '更关键的是节奏控制：对于暂时不想公开的收件箱草稿，人不需要每次都重复拒绝。只要在暂缓时约定好重新检查的客观条件——比如满十四天，或者草稿补充了至少三百字的新材料——系统在条件未满足时保持静默，直到真正出现新证据再附带依据重新浮现。';
        state.draftExpanded = true;
        delete state.publishReviewsByArticle[draft.id];
        delete state.crossPostReportsByArticle[draft.id];
        const revs = getArticleRevisions(draft.id);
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
        advanceNextCycle('事件触发 · 暂缓草稿增写 380 字满足唤醒条件', 0);
        break;
      }
      case 'load-sample-upload':
        ingestUploadedMarkdown(CUSTOM_MARKDOWN_PRESET, 'agent-blog-pitfalls.md');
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
        ingestUploadedMarkdown(raw, 'pasted-draft.md');
        break;
      }
      case 'toggle-all-published':
        state.showAllPublished = !state.showAllPublished;
        render();
        break;
      case 'run-slop-review':
        if (currentArticle) {
          void triggerAiSlopReview(currentArticle.id);
        }
        break;
      case 'rerun-publish-review':
        if (currentArticle) {
          void triggerPublishReview(currentArticle.id, true);
        }
        break;
      case 'rerun-crosspost':
        if (currentArticle) {
          void triggerCrossPostCheck(currentArticle.id, true);
        }
        break;
      case 'check-new-lesson': {
        const inputEl = document.getElementById('sg-new-lesson-input') as HTMLInputElement | null;
        const text = (inputEl?.value ?? state.newLessonInput).trim();
        if (!text) {
          showToast('请先输入一条想要校验并写入的规则。');
          break;
        }
        state.newLessonInput = text;
        void triggerRuleRegression({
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
          state.traces.push(makeTrace(state.cycle, 'pass', 'HUMAN', `[收窄固化] 已按回归建议收窄并固化 ${p.targetLessonId}。`));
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
          state.traces.push(makeTrace(state.cycle, 'pass', 'HUMAN', `[收窄固化] 已采纳回归收窄版规则写入 ${nextId}。`));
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
        state.traces.push(makeTrace(state.cycle, 'info', 'HUMAN', `已将未通过硬回归的候选规则暂存为待观察 [${nextId}]。`));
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
        const prop = getPrimaryProposal(currentArticle.id);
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
        commitEditorDraftToRevision();
        break;
      case 'apply-target-rev':
        if (currentArticle && targetRev && targetRev.guardrailPassed) {
          applyRevisionToArticle(currentArticle.id, targetRev);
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
        void runAgentIteration(currentArticle.id, note, state.composerRemember, anns);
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
        const prop = getPrimaryProposal(currentArticle.id);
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
        state.traces.push(
          makeTrace(state.cycle, 'info', 'HUMAN', `[暂缓] ${prop.title}（${cond.label}）。`),
        );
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
        rescanCurrentCycle('规则变更触发 · 按最新护栏重新巡检');
        break;
      }
      case 'open-settings':
        state.modelMenuOpen = false;
        state.usageSubmenuOpen = false;
        state.settingsOpen = true;
        render();
        break;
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
        render();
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
        state.llmConfig = {
          ...state.llmConfig,
          mode: (modeEl?.value as LlmModeConfig['mode']) ?? 'auto',
          customApiKey: keyEl?.value.trim() ?? '',
          customBaseUrl: urlEl?.value.trim() || 'https://api.openai.com/v1',
          customModel: modelEl?.value.trim() || 'gpt-6.3-astra',
        };
        saveLlmPrefs(state.llmConfig);
        state.settingsOpen = false;
        render();
        showToast('设置已保存。');
        break;
      }
      case 'reset-sandbox': {
        const prevLlm = state.llmConfig;
        clearHarnessCheckpoint();
        state = createInitialState(true);
        state.llmConfig = prevLlm;
        render();
        showToast('已清空检查点并重置至第 1 周初始状态。');
        break;
      }
    }
  });

  render();
  window.addEventListener('sg-usage-updated', () => {
    if (state.modelMenuOpen || state.settingsOpen) {
      render();
    }
  });
  llmProbePromise = probeServerLlm().then((info) => {
    state.llmConfig.serverAvailable = info.available;
    state.llmConfig.serverProvider = info.provider;
    state.llmConfig.serverProviderLabel = info.providerLabel;
    state.llmConfig.serverModel = info.model;
    render();
  });
}
