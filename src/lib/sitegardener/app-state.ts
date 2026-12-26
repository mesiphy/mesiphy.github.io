import type {
  AiSlopReviewReport,
  ArticleRevision,
  CrossPostReport,
  CycleTimelineEvent,
  DraftPrResult,
  GoalSpec,
  GuardrailConfig,
  InlineAnnotation,
  LessonItem,
  LlmModeConfig,
  LongTermReminder,
  MemoryRecord,
  PaChatMessage,
  PaChatSession,
  PaContextAttachment,
  Proposal,
  PublishReviewReport,
  RuleRegressionReport,
  SiteArticle,
  TraceEvent,
  WorkspaceMode,
} from './types.ts';
import {
  buildDefaultLiveReminders,
  parseGuardrailsContractJson,
  parseLessonsMarkdown,
  scanSiteHealth,
} from './guardrails.ts';
import {
  buildArticlesFromRealCorpus,
  createInitialSampleArticles,
  CUSTOM_MARKDOWN_PRESET,
  DEFAULT_GOAL_SPEC,
  DEFAULT_GUARDRAILS,
  type RawRepoPostInput,
} from './sample-site.ts';
import { makeTrace, runInspectionCycle } from './agent-engine.ts';
import {
  loadHarnessCheckpoint,
  mergeRealCorpusWithSaved,
  saveHarnessCheckpointDetailed,
} from './storage.ts';
import { loadRevisionsFromIdb, saveRevisionsToIdb } from './storage-idb.ts';
import {
  appendAttemptAsRevision,
  appendAttemptIfChanged,
  createOriginalRevision,
  nowStamp,
} from './ui-utils.ts';
import type {
  DraftPrStatusInfo,
  PatrolInboxItem,
  PatrolRunSummary,
  ServerCapabilitiesInfo,
} from './pa-assistant.ts';
import { normalizeDisabledTools } from './pa-tools-registry.ts';

export const STORAGE_CUSTOM_KEY = 'sg_custom_llm_v1';
export const STORAGE_SESSION_CREDS = 'sg_write_creds_session_v1';
export const STORAGE_THEME = 'sg_theme_v1';

export type InboxFilterKind = 'all' | 'pending' | 'alerts' | 'reminders' | 'snoozed';

export interface AppState {
  /** 当前主视图：'goal'（站点 PA 主对话框 + 右侧悬浮建议浮窗）| 'harness'（演进与规则二级页）| 'article'（文章工作区） */
  activeView: 'goal' | 'harness' | 'article';
  goalSubTab: 'timeline' | 'lessons' | 'tools' | 'goal' | 'guardrails' | 'memory' | 'trace';
  goalRawMode: boolean;

  /** 演示/纯净主站语料工作模式 */
  workspaceMode: WorkspaceMode;
  includeDemoDrafts: boolean;

  /** 站主按工具禁用的 PA 工具名列表（端到端同步到 Worker 网关与本地执行器） */
  disabledPaTools: string[];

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
  lastPatrolAt?: string;

  /** 站点 PA 对话、多会话与长期提醒一等能力 */
  reminders: LongTermReminder[];
  paMessages: PaChatMessage[];
  paSessions: PaChatSession[];
  activePaSessionId: string;
  paInput: string;
  paBusy: boolean;
  paDrawerOpen: boolean;
  paAttachedContext: PaContextAttachment | null;
  paSlashMenuIndex: number;
  paSlashMenuForced: boolean;
  inboxFilter: InboxFilterKind;
  drawerTab: 'inbox' | 'artifact';
  artifactArticleId?: string;
  paAdoptedCollapsed: boolean;

  /** 云端巡检快照与服务端能力（静态/无 D1 时保持空态，0 报错） */
  actorMode: 'demo' | 'owner';
  serverCapabilities: ServerCapabilitiesInfo['capabilities'];
  patrolLatestRun: PatrolRunSummary | null;
  patrolItems: PatrolInboxItem[];

  /** 启动期运行态上下文（非持久化：记录本次主站增量刷新 slug 与构建期仓库只读契约） */
  startupRefreshedSlugs: string[];
  repoContracts: Record<string, string>;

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
  /** Draft PR 落盘记录与远端状态缓存 */
  draftPrByArticle: Record<string, DraftPrResult>;
  prStatusByNumber: Record<number, DraftPrStatusInfo>;
  busyDraftPrArticleId: string | null;
  busyPrStatusNumber: number | null;
  prModalArticleId: string | null;
  prModalTitle: string;
  prModalIncludeLessons: boolean;
  /** 写时黄金回归门禁状态（Agent 试跑全站真旧文后若过宽或冲突则挂起确认） */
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

  /** 弹窗、鉴权与设置 */
  pasteModalOpen: boolean;
  pasteDraftText: string;
  settingsOpen: boolean;
  modelMenuOpen: boolean;
  usageSubmenuOpen: boolean;
  llmConfig: LlmModeConfig;
  ownerWriteSecret: string;
  customGithubToken: string;
}

export interface AppRuntimeContext {
  root: HTMLElement;
  getState: () => AppState;
  setState: (next: AppState) => void;
  render: () => void;
  schedulePersist: () => void;
  showToast: (msg: string) => void;
  awaitLlmProbe: () => Promise<void>;
  /** IndexedDB 水合完成门禁：水合结束前禁止回写覆盖 IDB */
  isIdbHydrated: () => boolean;
  setIdbHydrated: (hydrated: boolean) => void;
  /** 单调递增状态世代号：重置沙箱/切模式时递增以作废在途异步水合 */
  getStateGeneration: () => number;
  bumpStateGeneration: () => number;
}

type SavedLocalPrefs = Pick<
  LlmModeConfig,
  'mode' | 'customApiKey' | 'customBaseUrl' | 'customModel'
>;

export interface SessionWriteCredentials {
  ownerWriteSecret: string;
  customGithubToken: string;
}

export function loadSavedLlmPrefs(): SavedLocalPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_CUSTOM_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedLocalPrefs>;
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

/** 仅将 LLM 模式与自有 API Key 持久化到 localStorage，绝不写入 GitHub 写回凭据 */
export function saveLlmPrefs(cfg: LlmModeConfig): void {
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

/** 站主写回口令与 GitHub PAT 严格仅存 sessionStorage（关闭标签页即焚，绝不写入 localStorage） */
export function loadSessionCredentials(): SessionWriteCredentials {
  if (typeof sessionStorage === 'undefined') {
    return { ownerWriteSecret: '', customGithubToken: '' };
  }
  try {
    const raw = sessionStorage.getItem(STORAGE_SESSION_CREDS);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SessionWriteCredentials>;
      return {
        ownerWriteSecret: typeof parsed.ownerWriteSecret === 'string' ? parsed.ownerWriteSecret : '',
        customGithubToken:
          typeof parsed.customGithubToken === 'string' ? parsed.customGithubToken : '',
      };
    }
  } catch {
    // ignore
  }
  return { ownerWriteSecret: '', customGithubToken: '' };
}

export function saveSessionCredentials(creds: SessionWriteCredentials): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    const ownerWriteSecret = creds.ownerWriteSecret.trim();
    const customGithubToken = creds.customGithubToken.trim();
    if (!ownerWriteSecret && !customGithubToken) {
      sessionStorage.removeItem(STORAGE_SESSION_CREDS);
      return;
    }
    sessionStorage.setItem(
      STORAGE_SESSION_CREDS,
      JSON.stringify({ ownerWriteSecret, customGithubToken }),
    );
  } catch {
    // ignore
  }
}

export function initTheme(): void {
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
}

export function loadRealCorpusFromDom(): RawRepoPostInput[] | null {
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

/** 读取构建期注入的 .sitegardener/ 只读仓库契约（SOUL.md / HEARTBEAT.md 等），缺失时静默返回空对象 */
export function loadRepoContractsFromDom(): Record<string, string> {
  if (typeof document === 'undefined') return {};
  try {
    const el = document.getElementById('sg-repo-contracts');
    if (!el?.textContent) return {};
    const parsed = JSON.parse(el.textContent) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const contracts: Record<string, string> = {};
    for (const [name, content] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof content === 'string' && content.trim()) {
        contracts[name] = content;
      }
    }
    return contracts;
  } catch {
    return {};
  }
}

export function getArticleRevisions(state: AppState, articleId: string): ArticleRevision[] {
  return state.revisionsByArticle[articleId] ?? [];
}

export function getPrimaryProposal(state: AppState, articleId: string): Proposal | undefined {
  const matches = state.proposals.filter((p) => p.articleId === articleId);
  return matches.find((p) => p.status === 'pending') ?? matches[0];
}

function normalizePaSessions(
  savedSessions: PaChatSession[] | undefined,
  savedActiveId: string | undefined,
  savedMessages: PaChatMessage[] | undefined,
): { sessions: PaChatSession[]; activeId: string; activeMessages: PaChatMessage[] } {
  const fallbackMessages = Array.isArray(savedMessages) ? [...savedMessages] : [];
  if (Array.isArray(savedSessions) && savedSessions.length > 0) {
    const sessions = savedSessions.map((s) => ({
      ...s,
      messages: Array.isArray(s.messages) ? [...s.messages] : [],
    }));
    const active = sessions.find((s) => s.id === savedActiveId) ?? sessions[0];
    if (active.messages.length === 0 && fallbackMessages.length > 0) {
      active.messages = fallbackMessages;
    }
    return {
      sessions,
      activeId: active.id,
      activeMessages: active.messages,
    };
  }

  const stamp = nowStamp();
  const defaultSession: PaChatSession = {
    id: 'pa-session-1',
    title: '当前对话',
    createdAt: stamp,
    updatedAt: stamp,
    messages: fallbackMessages,
  };
  return {
    sessions: [defaultSession],
    activeId: defaultSession.id,
    activeMessages: defaultSession.messages,
  };
}

/** 保持 state.paMessages 与当前活跃 PA 会话一致 */
export function syncActivePaSession(state: AppState): void {
  let active = state.paSessions.find((s) => s.id === state.activePaSessionId);
  if (!active) {
    const stamp = nowStamp();
    active = {
      id: state.activePaSessionId || 'pa-session-1',
      title: '当前对话',
      createdAt: stamp,
      updatedAt: stamp,
      messages: state.paMessages,
    };
    state.paSessions = [active, ...state.paSessions];
    state.activePaSessionId = active.id;
  } else {
    active.messages = state.paMessages;
    active.updatedAt = nowStamp();
  }
}

export function ensureRevisionsForArticles(
  articles: readonly SiteArticle[],
  revisionsByArticle: Record<string, ArticleRevision[]>,
  appliedRevisionIdByArticle: Record<string, string>,
  cycle: number,
  refreshedSlugSet?: ReadonlySet<string>,
): void {
  for (const art of articles) {
    const needsFreshBaseline = Boolean(refreshedSlugSet?.has(art.slug));
    const existing = revisionsByArticle[art.id];
    if (!existing || existing.length === 0 || needsFreshBaseline) {
      const v0 = createOriginalRevision(art, cycle);
      revisionsByArticle[art.id] = [v0];
      appliedRevisionIdByArticle[art.id] = v0.id;
    } else if (!appliedRevisionIdByArticle[art.id]) {
      appliedRevisionIdByArticle[art.id] = existing[0].id;
    }
  }
}

export function buildFreshArticlesForMode(includeDemoDrafts: boolean): SiteArticle[] {
  const realPosts = loadRealCorpusFromDom();
  if (realPosts) {
    return buildArticlesFromRealCorpus(realPosts, { includeDemoDrafts });
  }
  const samples = createInitialSampleArticles();
  return includeDemoDrafts
    ? samples
    : samples.filter((a) => a.id !== 'goal-engineering-draft');
}

export interface CreateInitialStateOptions {
  ignoreCheckpoint?: boolean;
  includeDemoDrafts?: boolean;
}

export function createInitialState(
  options: boolean | CreateInitialStateOptions = false,
): AppState {
  const opts: CreateInitialStateOptions =
    typeof options === 'boolean' ? { ignoreCheckpoint: options } : options;
  const ignoreCheckpoint = opts.ignoreCheckpoint ?? false;
  const savedPrefs = loadSavedLlmPrefs();
  const sessionCreds = loadSessionCredentials();
  const realPosts = loadRealCorpusFromDom();
  const repoContracts = loadRepoContractsFromDom();
  const defaultCapabilities: ServerCapabilitiesInfo['capabilities'] = {
    stream: false,
    draftPrLive: false,
    d1: false,
    patrol: false,
    authEnabled: false,
  };

  if (!ignoreCheckpoint) {
    const saved = loadHarnessCheckpoint();
    if (saved) {
      const includeDemoDrafts =
        opts.includeDemoDrafts ??
        saved.includeDemoDrafts ??
        (saved.workspaceMode === 'live' ? false : true);
      const workspaceMode: WorkspaceMode = includeDemoDrafts ? 'demo' : 'live';

      let articles = saved.articles;
      let proposals = saved.proposals;
      const traces = [...saved.traces];
      const revisionsByArticle: Record<string, ArticleRevision[]> = {
        ...saved.revisionsByArticle,
      };
      const appliedRevisionIdByArticle: Record<string, string> = {
        ...saved.appliedRevisionIdByArticle,
      };
      const slopReportsByArticle = { ...(saved.slopReportsByArticle ?? {}) };
      const publishReviewsByArticle = { ...(saved.publishReviewsByArticle ?? {}) };
      const crossPostReportsByArticle = { ...(saved.crossPostReportsByArticle ?? {}) };
      let startupRefreshedSlugs: string[] = [];

      // 彻底修复 #sg-real-corpus 覆盖断点：始终以构建期最新主站语料为真源做无损增量合并
      if (realPosts) {
        const freshBase = buildArticlesFromRealCorpus(realPosts, { includeDemoDrafts });
        const merged = mergeRealCorpusWithSaved(freshBase, saved.articles, { includeDemoDrafts });
        articles = merged.articles;
        startupRefreshedSlugs = [...merged.refreshedSlugs];

        const validIds = new Set(articles.map((a) => a.id));
        const refreshedSet = new Set(merged.refreshedSlugs);
        const addedSet = new Set(merged.addedSlugs);

        ensureRevisionsForArticles(
          articles,
          revisionsByArticle,
          appliedRevisionIdByArticle,
          saved.cycle,
          refreshedSet,
        );

        // 清理已下线/剔除示范草稿关联的陈旧提案，并清理刷新文章的旧报告缓存
        proposals = proposals.filter((p) => validIds.has(p.articleId));
        for (const art of articles) {
          if (refreshedSet.has(art.slug)) {
            delete slopReportsByArticle[art.id];
            delete publishReviewsByArticle[art.id];
            delete crossPostReportsByArticle[art.id];
          }
        }

        if (merged.addedSlugs.length > 0 || merged.refreshedSlugs.length > 0) {
          const changedIds = new Set(
            articles
              .filter((a) => addedSet.has(a.slug) || refreshedSet.has(a.slug))
              .map((a) => a.id),
          );
          // 始终传入完整全站 articles 供站内链接与双链索引核验，仅用 targetArticleIds 限定本次增量扫描目标
          const deltaScan = runInspectionCycle({
            cycle: saved.cycle,
            currentDay: saved.currentDay,
            articles,
            targetArticleIds: changedIds,
            guardrails: saved.guardrails,
            lessons: saved.lessons,
            memoryLog: saved.memoryLog,
            goal: saved.goal,
          });

          for (const prop of deltaScan.proposals) {
            const revs = revisionsByArticle[prop.articleId];
            if (!revs) continue;
            for (const att of prop.attempts) {
              appendAttemptIfChanged(revs, prop.articleId, att, saved.cycle);
            }
          }

          proposals = [
            ...proposals.filter((p) => !changedIds.has(p.articleId)),
            ...deltaScan.proposals,
          ];
          traces.push(
            makeTrace(
              saved.cycle,
              'info',
              'SCAN',
              `主站增量同步：新增 ${merged.addedSlugs.length} 篇、更新 ${merged.refreshedSlugs.length} 篇、保留本地改稿 ${merged.preservedLocalSlugs.length} 篇。`,
            ),
          );
        }
      } else {
        ensureRevisionsForArticles(
          articles,
          revisionsByArticle,
          appliedRevisionIdByArticle,
          saved.cycle,
        );
      }

      const validArticleIds = new Set(articles.map((a) => a.id));
      const firstId =
        proposals.find((p) => validArticleIds.has(p.articleId))?.articleId ??
        articles[0]?.id ??
        '';
      const firstRevs = revisionsByArticle[firstId] ?? [];
      const paSessionBundle = normalizePaSessions(
        saved.paSessions,
        saved.activePaSessionId,
        saved.paMessages,
      );

      const contractGuardrails = parseGuardrailsContractJson(
        repoContracts['GUARDRAILS.json'],
        DEFAULT_GUARDRAILS,
      );
      const hydratedGuardrails: GuardrailConfig = {
        ...contractGuardrails,
        ...saved.guardrails,
        controlledTags: saved.guardrails.controlledTags ?? contractGuardrails.controlledTags,
        recommendedDescriptionLength:
          saved.guardrails.recommendedDescriptionLength ??
          contractGuardrails.recommendedDescriptionLength,
        recommendedTagsRange:
          saved.guardrails.recommendedTagsRange ?? contractGuardrails.recommendedTagsRange,
        knownTypos: saved.guardrails.knownTypos ?? contractGuardrails.knownTypos,
      };

      return {
        activeView: 'goal',
        goalSubTab: 'timeline',
        goalRawMode: false,
        workspaceMode,
        includeDemoDrafts,
        disabledPaTools: normalizeDisabledTools(saved.disabledPaTools),
        cycle: saved.cycle,
        currentDay: saved.currentDay,
        cycleTwoInjected: saved.cycleTwoInjected,
        draftExpanded: saved.draftExpanded,
        showAllPublished: false,
        goal: saved.goal,
        guardrails: hydratedGuardrails,
        articles,
        proposals,
        lessons: saved.lessons,
        memoryLog: saved.memoryLog,
        traces,
        timeline: saved.timeline,
        lastPatrolAt: saved.lastPatrolAt,
        reminders: Array.isArray(saved.reminders) ? saved.reminders : [],
        paMessages: paSessionBundle.activeMessages,
        paSessions: paSessionBundle.sessions,
        activePaSessionId: paSessionBundle.activeId,
        paInput: '',
        paBusy: false,
        paDrawerOpen: saved.paDrawerOpen ?? true,
        paAttachedContext: null,
        paSlashMenuIndex: 0,
        paSlashMenuForced: false,
        inboxFilter: 'all',
        drawerTab: 'inbox',
        artifactArticleId: undefined,
        paAdoptedCollapsed: true,
        actorMode: 'demo',
        serverCapabilities: { ...defaultCapabilities },
        patrolLatestRun: null,
        patrolItems: [],
        startupRefreshedSlugs,
        repoContracts,
        revisionsByArticle,
        appliedRevisionIdByArticle,
        slopReportsByArticle,
        busySlopReview: false,
        publishReviewsByArticle,
        busyPublishReviewArticleId: null,
        crossPostReportsByArticle,
        busyCrossPostArticleId: null,
        draftPrByArticle: {},
        prStatusByNumber: {},
        busyDraftPrArticleId: null,
        busyPrStatusNumber: null,
        prModalArticleId: null,
        prModalTitle: '',
        prModalIncludeLessons: false,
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
          mode: savedPrefs.mode,
          customApiKey: savedPrefs.customApiKey,
          customBaseUrl: savedPrefs.customBaseUrl,
          customModel: savedPrefs.customModel,
          serverAvailable: false,
          serverProvider: 'offline',
          serverProviderLabel: '本地规则引擎',
          serverModel: 'deterministic-engine',
        },
        ownerWriteSecret: sessionCreds.ownerWriteSecret,
        customGithubToken: sessionCreds.customGithubToken,
      };
    }
  }

  const includeDemoDrafts = opts.includeDemoDrafts ?? true;
  const workspaceMode: WorkspaceMode = includeDemoDrafts ? 'demo' : 'live';
  const articles = buildFreshArticlesForMode(includeDemoDrafts);
  const goal: GoalSpec = {
    ...DEFAULT_GOAL_SPEC,
    permissions: DEFAULT_GOAL_SPEC.permissions.map((p) => ({ ...p })),
  };
  const guardrails: GuardrailConfig = parseGuardrailsContractJson(
    repoContracts['GUARDRAILS.json'],
    DEFAULT_GUARDRAILS,
  );
  // 双态边界：仅「纯净主站语料」默认装载仓库 .sitegardener/LESSONS.md 与发布前长期提醒；
  // 「面试演示模式」保持空白初始态，完整保留「从零干预 → 沉淀规则 → 跨周期生效」演示链路。
  const initialLessons: LessonItem[] =
    workspaceMode === 'live' ? parseLessonsMarkdown(repoContracts['LESSONS.md'] ?? '') : [];
  const initialReminders: LongTermReminder[] =
    workspaceMode === 'live' ? buildDefaultLiveReminders() : [];

  const healthBefore = scanSiteHealth(articles, guardrails, initialLessons).score;
  const cycle1 = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails,
    lessons: initialLessons,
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
  const firstArtId = cycle1.proposals[0]?.articleId ?? articles[0]?.id ?? '';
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

  const paSessionBundle = normalizePaSessions(undefined, undefined, []);

  return {
    activeView: 'goal',
    goalSubTab: 'timeline',
    goalRawMode: false,
    workspaceMode,
    includeDemoDrafts,
    disabledPaTools: [],
    cycle: 1,
    currentDay: 0,
    cycleTwoInjected: false,
    draftExpanded: false,
    showAllPublished: false,
    goal,
    guardrails,
    articles,
    proposals: cycle1.proposals,
    lessons: initialLessons,
    memoryLog: [],
    traces: cycle1.traces,
    timeline,
    lastPatrolAt: new Date().toISOString(),
    reminders: initialReminders,
    paMessages: paSessionBundle.activeMessages,
    paSessions: paSessionBundle.sessions,
    activePaSessionId: paSessionBundle.activeId,
    paInput: '',
    paBusy: false,
    paDrawerOpen: true,
    paAttachedContext: null,
    paSlashMenuIndex: 0,
    paSlashMenuForced: false,
    inboxFilter: 'all',
    drawerTab: 'inbox',
    artifactArticleId: undefined,
    paAdoptedCollapsed: true,
    actorMode: 'demo',
    serverCapabilities: { ...defaultCapabilities },
    patrolLatestRun: null,
    patrolItems: [],
    startupRefreshedSlugs: [],
    repoContracts,
    revisionsByArticle,
    appliedRevisionIdByArticle,
    slopReportsByArticle: {},
    busySlopReview: false,
    publishReviewsByArticle: {},
    busyPublishReviewArticleId: null,
    crossPostReportsByArticle: {},
    busyCrossPostArticleId: null,
    draftPrByArticle: {},
    prStatusByNumber: {},
    busyDraftPrArticleId: null,
    busyPrStatusNumber: null,
    prModalArticleId: null,
    prModalTitle: '',
    prModalIncludeLessons: false,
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
      mode: savedPrefs.mode,
      customApiKey: savedPrefs.customApiKey,
      customBaseUrl: savedPrefs.customBaseUrl,
      customModel: savedPrefs.customModel,
      serverAvailable: false,
      serverProvider: 'offline',
      serverProviderLabel: '本地规则引擎',
      serverModel: 'deterministic-engine',
    },
    ownerWriteSecret: sessionCreds.ownerWriteSecret,
    customGithubToken: sessionCreds.customGithubToken,
  };
}

/** 解析当前生效 API Key 对应的真实厂商与模型名称 */
export function resolveActiveModelDisplay(cfg: LlmModeConfig): {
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

/**
 * 持久化调度器：
 * - localStorage 写入调用 saveHarnessCheckpointDetailed，遇配额超限或失败明确 Toast 告知用户；
 * - 完整 revisionsByArticle 仅在 IndexedDB 水合完成后才同步落盘，彻底杜绝启动竞态用空壳 [v0] 覆写历史。
 */
export function createPersistScheduler(
  ctx: Pick<AppRuntimeContext, 'getState' | 'showToast' | 'isIdbHydrated'>,
): () => void {
  let persistTimer: number | undefined;
  let lastQuotaWarnAt = 0;

  return function schedulePersist(): void {
    window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => {
      const state = ctx.getState();
      syncActivePaSession(state);

      // 严格门禁：IDB 水合未完成前禁止回写覆盖 IndexedDB，避免空壳 [v0] 销毁完整历史
      if (ctx.isIdbHydrated()) {
        void saveRevisionsToIdb(state.revisionsByArticle).then((idbRes) => {
          if (!idbRes.ok && idbRes.error !== 'indexedDB unavailable') {
            const now = Date.now();
            if (now - lastQuotaWarnAt > 30_000) {
              lastQuotaWarnAt = now;
              ctx.showToast(`修订历史写入 IndexedDB 失败（${idbRes.error}），建议导出契约包备份。`);
            }
          }
        });
      }

      const res = saveHarnessCheckpointDetailed({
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
        workspaceMode: state.workspaceMode,
        includeDemoDrafts: state.includeDemoDrafts,
        disabledPaTools: state.disabledPaTools,
        paSessions: state.paSessions,
        activePaSessionId: state.activePaSessionId,
        lastPatrolAt: state.lastPatrolAt,
        revisionsStoredInIdb: true,
      });

      if (!res.ok || res.quotaExceeded) {
        const now = Date.now();
        if (now - lastQuotaWarnAt > 30_000) {
          lastQuotaWarnAt = now;
          ctx.showToast(
            res.error ??
              (res.quotaExceeded
                ? '浏览器存储空间已满，修订历史已转存 IndexedDB 并降级保存核心状态。'
                : '本地检查点保存失败，请检查浏览器存储权限或导出契约包。'),
          );
        }
      }
    }, 250);
  };
}

/**
 * 启动时从 IndexedDB 异步补齐完整历史修订记录（例如 localStorage 曾因配额降级剥离修订历史时）：
 * - 受 stateGeneration 守卫：一旦用户重置沙箱或切换模式，在途读取自动作废；
 * - 跳过本次启动已被主站新基准刷新的 startupRefreshedSlugs；
 * - 仅当内存修订链仍为未修改单基线（length === 1 && current[0].source === 'original'）时回填，
 *   绝不覆盖用户启动后刚做的新编辑或巡检已生成的新修订链。
 */
export async function hydrateRevisionsFromIdb(
  ctx: Pick<
    AppRuntimeContext,
    'getState' | 'render' | 'schedulePersist' | 'setIdbHydrated' | 'getStateGeneration'
  >,
): Promise<void> {
  const startGen = ctx.getStateGeneration();
  let hydrated = false;

  try {
    const idbRevs = await loadRevisionsFromIdb();
    if (ctx.getStateGeneration() !== startGen) return;
    if (!idbRevs) return;

    const state = ctx.getState();
    const refreshedSlugSet = new Set(state.startupRefreshedSlugs);

    for (const art of state.articles) {
      if (refreshedSlugSet.has(art.slug)) continue;

      const storedList = idbRevs[art.id];
      if (!Array.isArray(storedList) || storedList.length <= 1) continue;

      const currentList = state.revisionsByArticle[art.id] ?? [];
      const isUntouchedSingleBaseline =
        currentList.length === 1 && currentList[0]?.source === 'original';
      if (!isUntouchedSingleBaseline) continue;

      state.revisionsByArticle[art.id] = storedList;
      if (
        !state.appliedRevisionIdByArticle[art.id] ||
        !storedList.some((r) => r.id === state.appliedRevisionIdByArticle[art.id])
      ) {
        state.appliedRevisionIdByArticle[art.id] = storedList[0].id;
      }
      hydrated = true;
    }

    if (hydrated) {
      const currentRevs = state.revisionsByArticle[state.selectedArticleId] ?? [];
      if (currentRevs.length > 0) {
        const latest = currentRevs.at(-1)!;
        const appliedId =
          state.appliedRevisionIdByArticle[state.selectedArticleId] ?? currentRevs[0].id;
        if (
          !currentRevs.some((r) => r.id === state.diffTargetRevId) ||
          state.diffTargetRevId === currentRevs[0].id
        ) {
          state.diffTargetRevId = latest.id;
        }
        if (!currentRevs.some((r) => r.id === state.diffBaseRevId)) {
          state.diffBaseRevId =
            latest.id !== appliedId
              ? appliedId
              : currentRevs[Math.max(0, currentRevs.length - 2)].id;
        }
        if (!state.editorDirty) {
          const targetRev = currentRevs.find((r) => r.id === state.diffTargetRevId) ?? latest;
          state.editorDraftText = targetRev.markdown;
        }
      }
    }
  } finally {
    if (ctx.getStateGeneration() === startGen) {
      ctx.setIdbHydrated(true);
      if (hydrated) {
        ctx.render();
      } else {
        ctx.schedulePersist();
      }
    }
  }
}
