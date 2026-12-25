import type {
  AiUsageAction,
  AiUsageBucket,
  AiUsageModelGroup,
  AiUsageRecord,
  AiUsageSummary,
  TokenUsagePayload,
} from './types.ts';

export const USAGE_STORAGE_KEY = 'sg_ai_usage_log_v1';
const MAX_STORED_RECORDS = 300;

export interface AiUsageStore {
  version: 1;
  archived: AiUsageBucket;
  archivedByModel: Record<string, AiUsageModelGroup>;
  records: AiUsageRecord[];
}

function emptyBucket(): AiUsageBucket {
  return {
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
  };
}

export function createEmptyUsageStore(): AiUsageStore {
  return {
    version: 1,
    archived: emptyBucket(),
    archivedByModel: {},
    records: [],
  };
}

function addToBucket(
  bucket: AiUsageBucket,
  rec: Pick<AiUsageRecord, 'promptTokens' | 'completionTokens' | 'totalTokens' | 'reasoningTokens'>,
  calls = 1,
): void {
  bucket.calls += calls;
  bucket.promptTokens += rec.promptTokens;
  bucket.completionTokens += rec.completionTokens;
  bucket.totalTokens += rec.totalTokens;
  bucket.reasoningTokens += rec.reasoningTokens ?? 0;
}

export function usageActionLabel(action: AiUsageAction): string {
  switch (action) {
    case 'pa-chat':
      return '站点 PA';
    case 'patch':
      return '局部修订';
    case 'publish-review':
      return '发布复核';
    case 'review-ai-slop':
      return 'AI 痕迹检测';
    case 'cross-post-check':
      return '跨篇对照';
    case 'rule-regression':
      return '规则回归';
  }
}

export function formatTokenCount(tokens: number): string {
  const n = Math.max(0, Math.round(tokens));
  if (n >= 1_000_000) {
    const val = n >= 10_000_000 ? Math.round(n / 100_000) / 10 : Math.round(n / 10_000) / 100;
    return `${val}M`;
  }
  if (n >= 1_000) {
    const val = n >= 100_000 ? Math.round(n / 1_000) : Math.round(n / 100) / 10;
    return `${val}K`;
  }
  return n.toLocaleString('en-US');
}

export function formatUsageClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export function loadAiUsageStore(): AiUsageStore {
  if (typeof localStorage === 'undefined') return createEmptyUsageStore();
  try {
    const raw = localStorage.getItem(USAGE_STORAGE_KEY);
    if (!raw) return createEmptyUsageStore();
    const parsed = JSON.parse(raw) as Partial<AiUsageStore>;
    if (parsed.version !== 1 || !Array.isArray(parsed.records)) {
      return createEmptyUsageStore();
    }
    return {
      version: 1,
      archived: parsed.archived ? { ...emptyBucket(), ...parsed.archived } : emptyBucket(),
      archivedByModel: parsed.archivedByModel ?? {},
      records: parsed.records.filter(
        (r): r is AiUsageRecord => Boolean(r && typeof r === 'object' && typeof r.timestamp === 'string'),
      ),
    };
  } catch {
    return createEmptyUsageStore();
  }
}

export function saveAiUsageStore(store: AiUsageStore): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function clearAiUsageStore(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(USAGE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function appendUsageRecordToStore(
  store: AiUsageStore,
  input: {
    action: AiUsageAction;
    providerLabel?: string;
    model?: string;
    targetLabel?: string;
    usage?: TokenUsagePayload;
    elapsedMs?: number;
    now?: Date;
  },
): AiUsageRecord {
  const promptTokens = Math.max(0, Math.round(Number(input.usage?.promptTokens ?? 0) || 0));
  const completionTokens = Math.max(0, Math.round(Number(input.usage?.completionTokens ?? 0) || 0));
  const totalTokens =
    Math.max(0, Math.round(Number(input.usage?.totalTokens ?? 0) || 0)) ||
    promptTokens + completionTokens;
  const reasoningTokens =
    input.usage?.reasoningTokens && input.usage.reasoningTokens > 0
      ? Math.round(input.usage.reasoningTokens)
      : undefined;
  const cachedTokens =
    input.usage?.cachedTokens && input.usage.cachedTokens > 0
      ? Math.round(input.usage.cachedTokens)
      : undefined;
  const reported =
    input.usage?.reported ?? Boolean(promptTokens > 0 || completionTokens > 0 || totalTokens > 0);
  const timestamp = (input.now ?? new Date()).toISOString();

  const record: AiUsageRecord = {
    id: `use-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp,
    action: input.action,
    providerLabel: input.providerLabel?.trim() || 'API',
    model: input.model?.trim() || 'unknown-model',
    targetLabel: input.targetLabel?.trim() || undefined,
    promptTokens,
    completionTokens,
    totalTokens,
    reasoningTokens,
    cachedTokens,
    reported,
    elapsedMs: input.elapsedMs,
  };

  store.records.push(record);

  // 超出保留窗口的旧明细自动折算进 archived，保证累计总账永久准确
  while (store.records.length > MAX_STORED_RECORDS) {
    const oldest = store.records.shift();
    if (!oldest) break;
    addToBucket(store.archived, oldest, 1);
    const key = `${oldest.providerLabel}::${oldest.model}`;
    const existing = store.archivedByModel[key] ?? {
      key,
      providerLabel: oldest.providerLabel,
      model: oldest.model,
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      reasoningTokens: 0,
      lastUsedAt: oldest.timestamp,
    };
    existing.calls += 1;
    existing.promptTokens += oldest.promptTokens;
    existing.completionTokens += oldest.completionTokens;
    existing.totalTokens += oldest.totalTokens;
    existing.reasoningTokens += oldest.reasoningTokens ?? 0;
    if (oldest.timestamp > existing.lastUsedAt) existing.lastUsedAt = oldest.timestamp;
    store.archivedByModel[key] = existing;
  }

  return record;
}

/** 记录一次真实在线 AI API 消耗至本地 localStorage，并触发轻量 DOM 事件通知界面实时刷新 */
export function recordAiUsageEvent(input: {
  action: AiUsageAction;
  providerLabel?: string;
  model?: string;
  targetLabel?: string;
  usage?: TokenUsagePayload;
  elapsedMs?: number;
}): AiUsageRecord | null {
  if (typeof localStorage === 'undefined') return null;
  const store = loadAiUsageStore();
  const rec = appendUsageRecordToStore(store, input);
  saveAiUsageStore(store);
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent('sg-usage-updated', { detail: rec }));
  }
  return rec;
}

export function summarizeAiUsage(store: AiUsageStore, now = new Date()): AiUsageSummary {
  const today = emptyBucket();
  const last7Days = emptyBucket();
  const allTime: AiUsageBucket = { ...store.archived };

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const sevenDaysAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;

  const modelMap = new Map<string, AiUsageModelGroup>();
  for (const [key, grp] of Object.entries(store.archivedByModel)) {
    modelMap.set(key, { ...grp });
  }

  for (const rec of store.records) {
    const ts = Date.parse(rec.timestamp);
    addToBucket(allTime, rec, 1);
    if (!Number.isNaN(ts)) {
      if (ts >= startOfToday) addToBucket(today, rec, 1);
      if (ts >= sevenDaysAgo) addToBucket(last7Days, rec, 1);
    }

    const key = `${rec.providerLabel}::${rec.model}`;
    const grp = modelMap.get(key) ?? {
      key,
      providerLabel: rec.providerLabel,
      model: rec.model,
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      reasoningTokens: 0,
      lastUsedAt: rec.timestamp,
    };
    grp.calls += 1;
    grp.promptTokens += rec.promptTokens;
    grp.completionTokens += rec.completionTokens;
    grp.totalTokens += rec.totalTokens;
    grp.reasoningTokens += rec.reasoningTokens ?? 0;
    if (rec.timestamp > grp.lastUsedAt) grp.lastUsedAt = rec.timestamp;
    modelMap.set(key, grp);
  }

  const byModel = [...modelMap.values()].sort(
    (a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls || b.lastUsedAt.localeCompare(a.lastUsedAt),
  );
  const recent = [...store.records].reverse().slice(0, 5);

  return {
    today,
    last7Days,
    allTime,
    byModel,
    recent,
  };
}
