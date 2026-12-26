import type {
  AiSlopReviewReport,
  ArticleRevision,
  CrossPostReport,
  CycleTimelineEvent,
  GoalSpec,
  GuardrailConfig,
  LessonItem,
  LongTermReminder,
  MemoryRecord,
  PaChatMessage,
  PaChatSession,
  Proposal,
  PublishReviewReport,
  SiteArticle,
  TraceEvent,
  WorkspaceMode,
} from './types.ts';
import {
  computeTextHash,
  countVisibleChars,
  renderGoalMd,
  renderGuardrailsJson,
  renderLessonsMd,
  renderMemoryLogJson,
  serializeArticleMarkdown,
} from './guardrails.ts';

export const CHECKPOINT_STORAGE_KEY = 'sg_harness_checkpoint_v7';
export const LEGACY_CHECKPOINT_STORAGE_KEY_V6 = 'sg_harness_checkpoint_v6';
export const CHECKPOINT_SCHEMA_VERSION = 7;

const DEMO_ARTICLE_IDS = new Set([
  'goal-engineering-draft',
  'ai-wave-intake-draft',
  'why-we-feel-bored',
]);

export interface HarnessCheckpoint {
  schemaVersion: number;
  savedAt: string;
  cycle: number;
  currentDay: number;
  cycleTwoInjected: boolean;
  draftExpanded: boolean;
  goal: GoalSpec;
  guardrails: GuardrailConfig;
  articles: SiteArticle[];
  proposals: Proposal[];
  lessons: LessonItem[];
  memoryLog: MemoryRecord[];
  traces: TraceEvent[];
  timeline: CycleTimelineEvent[];
  revisionsByArticle: Record<string, ArticleRevision[]>;
  appliedRevisionIdByArticle: Record<string, string>;
  slopReportsByArticle: Record<string, AiSlopReviewReport>;
  publishReviewsByArticle?: Record<string, PublishReviewReport>;
  crossPostReportsByArticle?: Record<string, CrossPostReport>;
  reminders?: LongTermReminder[];
  paMessages?: PaChatMessage[];
  paDrawerOpen?: boolean;
  workspaceMode?: WorkspaceMode;
  includeDemoDrafts?: boolean;
  disabledPaTools?: string[];
  paSessions?: PaChatSession[];
  activePaSessionId?: string;
  lastPatrolAt?: string;
  revisionsStoredInIdb?: boolean;
}

export interface SaveCheckpointResult {
  ok: boolean;
  quotaExceeded: boolean;
  error?: string;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true;
  }
  if (e.code === 22 || e.code === 1014) {
    return true;
  }
  return typeof e.message === 'string' && /quota/i.test(e.message);
}

function formatStorageError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return 'localStorage 写入失败';
}

function trimSessions(
  sessions: PaChatSession[] | undefined,
  maxSessions: number,
  maxMessagesPerSession: number,
): PaChatSession[] | undefined {
  if (!sessions) return undefined;
  return sessions.slice(-maxSessions).map((session) => ({
    ...session,
    messages: session.messages.slice(-maxMessagesPerSession),
  }));
}

/**
 * 持久化工作台检查点并明确返回保存结果与配额状态：
 * - 若遇到浏览器配额超限，自动尝试清理旧版 v6 key 并剥离大体积 revisionsByArticle 后降级保存核心状态，
 *   返回 quotaExceeded: true 供界面给出清晰提示。
 */
export function saveHarnessCheckpointDetailed(
  snapshot: Omit<HarnessCheckpoint, 'schemaVersion' | 'savedAt'>,
): SaveCheckpointResult {
  if (typeof localStorage === 'undefined') {
    return { ok: false, quotaExceeded: false, error: 'localStorage unavailable' };
  }

  const savedAt = new Date().toISOString();
  const payload: HarnessCheckpoint = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    savedAt,
    ...snapshot,
    // 控制 trace 与 PA 对话体积避免超出浏览器配额
    traces: snapshot.traces.slice(-120),
    paMessages: snapshot.paMessages?.slice(-60),
    paSessions: trimSessions(snapshot.paSessions, 20, 80),
  };

  try {
    localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(payload));
    try {
      localStorage.removeItem(LEGACY_CHECKPOINT_STORAGE_KEY_V6);
    } catch {
      // 忽略清理旧版本 key 的非关键异常
    }
    return { ok: true, quotaExceeded: false };
  } catch (err) {
    const quota = isQuotaExceededError(err);
    if (!quota) {
      return { ok: false, quotaExceeded: false, error: formatStorageError(err) };
    }

    // 超配额：先释放旧版 v6 占用，再剥离大体积修订历史降级保存轻量状态
    try {
      localStorage.removeItem(LEGACY_CHECKPOINT_STORAGE_KEY_V6);
    } catch {
      // ignore
    }

    const slimPayload: HarnessCheckpoint = {
      ...payload,
      revisionsByArticle: {},
      traces: snapshot.traces.slice(-40),
      paMessages: snapshot.paMessages?.slice(-30),
      paSessions: trimSessions(snapshot.paSessions, 10, 30),
    };

    try {
      localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(slimPayload));
      return {
        ok: true,
        quotaExceeded: true,
        error: '浏览器存储空间已满，已自动剥离大体积修订历史并以轻量模式保存核心状态。',
      };
    } catch (fallbackErr) {
      return {
        ok: false,
        quotaExceeded: true,
        error: `浏览器存储空间不足，降级保存失败：${formatStorageError(fallbackErr)}`,
      };
    }
  }
}

export function saveHarnessCheckpoint(
  snapshot: Omit<HarnessCheckpoint, 'schemaVersion' | 'savedAt'>,
): boolean {
  return saveHarnessCheckpointDetailed(snapshot).ok;
}

function parseCheckpointRaw(raw: string | null): HarnessCheckpoint | null {
  if (!raw) return null;
  const parsed = JSON.parse(raw) as Partial<HarnessCheckpoint>;
  const validVersion = parsed.schemaVersion === CHECKPOINT_SCHEMA_VERSION || parsed.schemaVersion === 6;
  if (
    !validVersion ||
    !Array.isArray(parsed.articles) ||
    !Array.isArray(parsed.proposals) ||
    !parsed.goal ||
    !parsed.guardrails
  ) {
    return null;
  }
  return {
    ...(parsed as HarnessCheckpoint),
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    revisionsByArticle: parsed.revisionsByArticle ?? {},
    appliedRevisionIdByArticle: parsed.appliedRevisionIdByArticle ?? {},
    slopReportsByArticle: parsed.slopReportsByArticle ?? {},
  };
}

/** 优先读取 v7 检查点；若不存在则自动兼容读取 v6 旧快照并平滑升级 */
export function loadHarnessCheckpoint(): HarnessCheckpoint | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const v7 = parseCheckpointRaw(localStorage.getItem(CHECKPOINT_STORAGE_KEY));
    if (v7) return v7;
    return parseCheckpointRaw(localStorage.getItem(LEGACY_CHECKPOINT_STORAGE_KEY_V6));
  } catch {
    return null;
  }
}

export function clearHarnessCheckpoint(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
    localStorage.removeItem(LEGACY_CHECKPOINT_STORAGE_KEY_V6);
  } catch {
    // ignore
  }
}

function isDemoArticle(article: SiteArticle): boolean {
  if (article.isRealRepoPost === true) return false;
  if (article.location === 'published') return false;
  return DEMO_ARTICLE_IDS.has(article.id);
}

/**
 * 将构建期最新真实主站文章与本地持久化快照做增量合并：
 * 1. 主站新增的 slug 自动合入并记入 addedSlugs；
 * 2. 旧缓存中未手工改稿且 baseHash 变化的真实文章（或无 baseHash 且正文与旧基准无人工改动但内容已更新）自动刷新，记入 refreshedSlugs；
 * 3. 标记 userModified: true 的本地改稿完好保留，仅更新 baseHash 参考，记入 preservedLocalSlugs；
 * 4. 保留用户自行导入的非示范 inbox 草稿；
 * 5. 按 options.includeDemoDrafts 决定保留或剔除示范草稿。
 */
export function mergeRealCorpusWithSaved(
  realArticles: readonly SiteArticle[],
  savedArticles: readonly SiteArticle[],
  options: { includeDemoDrafts: boolean },
): {
  articles: SiteArticle[];
  addedSlugs: string[];
  refreshedSlugs: string[];
  preservedLocalSlugs: string[];
} {
  const realRepoArticles = realArticles.filter((a) => !isDemoArticle(a));
  const demoDefaults = realArticles.filter((a) => isDemoArticle(a));

  const savedBySlug = new Map<string, SiteArticle>();
  const savedById = new Map<string, SiteArticle>();
  const savedDemos: SiteArticle[] = [];

  for (const art of savedArticles) {
    if (isDemoArticle(art)) {
      savedDemos.push(art);
    } else {
      savedBySlug.set(art.slug, art);
      savedById.set(art.id, art);
    }
  }

  const merged: SiteArticle[] = [];
  const addedSlugs: string[] = [];
  const refreshedSlugs: string[] = [];
  const preservedLocalSlugs: string[] = [];
  const consumedSavedIds = new Set<string>();

  for (const fresh of realRepoArticles) {
    const freshHash =
      fresh.baseHash ?? computeTextHash(serializeArticleMarkdown(fresh.frontmatter, fresh.body));
    const saved = savedBySlug.get(fresh.slug) ?? savedById.get(fresh.id);

    if (!saved) {
      merged.push({
        ...fresh,
        baseHash: freshHash,
        userModified: false,
      });
      addedSlugs.push(fresh.slug);
      continue;
    }

    consumedSavedIds.add(saved.id);

    if (saved.userModified === true) {
      merged.push({
        ...saved,
        baseHash: freshHash,
        userModified: true,
      });
      preservedLocalSlugs.push(fresh.slug);
      continue;
    }

    if (saved.baseHash) {
      if (saved.baseHash !== freshHash) {
        merged.push({
          ...fresh,
          baseHash: freshHash,
          userModified: false,
        });
        refreshedSlugs.push(fresh.slug);
      } else {
        merged.push({
          ...saved,
          baseHash: freshHash,
          userModified: false,
        });
      }
      continue;
    }

    // 兼容无 baseHash 的 v6 旧快照：通过字数基线探测是否有本地手改正文
    const legacyLikelyModified = countVisibleChars(saved.body) !== saved.baselineWordCount;
    if (legacyLikelyModified) {
      merged.push({
        ...saved,
        baseHash: freshHash,
        userModified: true,
      });
      preservedLocalSlugs.push(fresh.slug);
      continue;
    }

    const sameContent =
      serializeArticleMarkdown(saved.frontmatter, saved.body) ===
      serializeArticleMarkdown(fresh.frontmatter, fresh.body);
    merged.push({
      ...fresh,
      baseHash: freshHash,
      userModified: false,
    });
    if (!sameContent) {
      refreshedSlugs.push(fresh.slug);
    }
  }

  // 保留用户自己导入的非示范草稿，以及已手改但主站已下线的文章
  const mergedIds = new Set(merged.map((a) => a.id));
  const mergedSlugs = new Set(merged.map((a) => a.slug));

  for (const saved of savedArticles) {
    if (isDemoArticle(saved) || consumedSavedIds.has(saved.id)) continue;
    if (mergedIds.has(saved.id) || mergedSlugs.has(saved.slug)) continue;

    if (!saved.isRealRepoPost) {
      merged.push(saved);
      mergedIds.add(saved.id);
      mergedSlugs.add(saved.slug);
    } else if (saved.userModified === true) {
      merged.push(saved);
      mergedIds.add(saved.id);
      mergedSlugs.add(saved.slug);
      preservedLocalSlugs.push(saved.slug);
    }
  }

  // 按 includeDemoDrafts 决定保留/补齐或彻底剔除示范草稿（仅按 id 判重，避免草稿与主站真文章撞 slug 被吞）
  if (options.includeDemoDrafts) {
    for (const demo of savedDemos) {
      if (mergedIds.has(demo.id)) continue;
      merged.push(demo);
      mergedIds.add(demo.id);
    }
    for (const demo of demoDefaults) {
      if (mergedIds.has(demo.id)) continue;
      merged.push({ ...demo, userModified: demo.userModified ?? false });
      mergedIds.add(demo.id);
    }
  }

  return {
    articles: merged,
    addedSlugs,
    refreshedSlugs,
    preservedLocalSlugs,
  };
}

/**
 * 导出标准外部状态契约包（可直接落盘至仓库 .sitegardener/ 目录）
 */
export function buildContractExportBundle(params: {
  goal: GoalSpec;
  guardrails: GuardrailConfig;
  lessons: readonly LessonItem[];
  memoryLog: readonly MemoryRecord[];
  reminders?: readonly LongTermReminder[];
  cycle: number;
  currentDay: number;
}): string {
  const { goal, guardrails, lessons, memoryLog, reminders = [], cycle, currentDay } = params;
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      cycle,
      currentDay,
      files: {
        'GOAL.md': renderGoalMd(goal),
        'GUARDRAILS.json': renderGuardrailsJson(guardrails),
        'LESSONS.md': renderLessonsMd(lessons),
        'MEMORY_LOG.json': renderMemoryLogJson(memoryLog),
        'REMINDERS.json': JSON.stringify(reminders, null, 2),
      },
      structured: {
        goal,
        guardrails,
        lessons,
        memoryLog,
        reminders,
      },
    },
    null,
    2,
  );
}
