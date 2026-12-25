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
  Proposal,
  PublishReviewReport,
  SiteArticle,
  TraceEvent,
} from './types.ts';
import {
  renderGoalMd,
  renderGuardrailsJson,
  renderLessonsMd,
  renderMemoryLogJson,
} from './guardrails.ts';

export const CHECKPOINT_STORAGE_KEY = 'sg_harness_checkpoint_v6';
export const CHECKPOINT_SCHEMA_VERSION = 6;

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
}

export function saveHarnessCheckpoint(snapshot: Omit<HarnessCheckpoint, 'schemaVersion' | 'savedAt'>): boolean {
  try {
    const payload: HarnessCheckpoint = {
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      ...snapshot,
      // 控制 trace 与 PA 对话体积避免超出浏览器配额
      traces: snapshot.traces.slice(-120),
      paMessages: snapshot.paMessages?.slice(-60),
    };
    localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadHarnessCheckpoint(): HarnessCheckpoint | null {
  try {
    const raw = localStorage.getItem(CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HarnessCheckpoint>;
    if (
      parsed.schemaVersion !== CHECKPOINT_SCHEMA_VERSION ||
      !Array.isArray(parsed.articles) ||
      !Array.isArray(parsed.proposals) ||
      !parsed.goal ||
      !parsed.guardrails
    ) {
      return null;
    }
    return parsed as HarnessCheckpoint;
  } catch {
    return null;
  }
}

export function clearHarnessCheckpoint(): void {
  try {
    localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
  } catch {
    // ignore
  }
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
