import type {
  AiSlopReviewReport,
  CrossPostReport,
  DraftPrResult,
  GoalSpec,
  GuardrailConfig,
  LessonItem,
  LlmModeConfig,
  LongTermReminder,
  MemoryRecord,
  PaActionCard,
  PaChatMessage,
  PaContextAttachment,
  Proposal,
  PublishReviewReport,
  SiteArticle,
  TaskCategory,
  TokenUsagePayload,
} from './types.ts';
import { countVisibleChars, extractH2Headings, scanSiteHealth } from './guardrails.ts';
import { detectProactiveCrossPostHints, runCrossPostCheck } from './cross-post.ts';
import { runAiSlopReview } from './ai-slop-reviewer.ts';
import { runPublishReview } from './publish-reviewer.ts';
import { runRuleGoldenRegression } from './rule-regression.ts';
import { recordAiUsageEvent } from './usage.ts';
import { normalizeDisabledTools } from './pa-tools-registry.ts';

export type PaSlashCommandName = '/learn' | '/remind' | '/snooze' | '/inspect' | '/brief';

export interface PaSlashCommandSpec {
  command: PaSlashCommandName;
  title: string;
  description: string;
  placeholder: string;
  requiresArg: boolean;
}

export const PA_SLASH_COMMANDS: readonly PaSlashCommandSpec[] = [
  {
    command: '/learn',
    title: '沉淀偏好与规则',
    description: '沉淀写作风格、禁用词或审校规则，经旧文回归检验后写入 LESSONS.md',
    placeholder: '/learn 避免在摘要里使用「赋能」「底层逻辑」这类空话',
    requiresArg: true,
  },
  {
    command: '/remind',
    title: '新增长期提醒',
    description: '记录长期关注事项或发文前核对清单，同步置入右侧悬浮提醒列表',
    placeholder: '/remind 每次发长文前检查是否补齐配图与 description 摘要',
    requiresArg: true,
  },
  {
    command: '/snooze',
    title: '暂缓巡检建议',
    description: '为某条巡检建议设置冷却期或唤醒条件，写入暂缓记忆避免重复打扰',
    placeholder: '/snooze 两周后再看《目标工程》草稿，先补充实战案例',
    requiresArg: true,
  },
  {
    command: '/inspect',
    title: '立即全站巡检',
    description: '按当前策略与护栏重新扫描全部线上文章与草稿，并汇报最新发现',
    placeholder: '/inspect',
    requiresArg: false,
  },
  {
    command: '/brief',
    title: '汇总站点现状',
    description: '梳理当前全站健康度、优先待决建议、跨篇呼应与未完成的长期提醒',
    placeholder: '/brief',
    requiresArg: false,
  },
] as const;

export interface ParsedPaCommand {
  command: PaSlashCommandName | null;
  arg: string;
  raw: string;
}

export function parsePaSlashCommand(rawInput: string): ParsedPaCommand {
  const trimmed = rawInput.trim();
  const match = trimmed.match(/^(\/[a-zA-Z]+)(?:\s+([\s\S]*))?$/);
  if (!match) {
    return { command: null, arg: trimmed, raw: trimmed };
  }
  const cmd = match[1].toLowerCase() as PaSlashCommandName;
  const known = PA_SLASH_COMMANDS.find((c) => c.command === cmd);
  if (!known) {
    return { command: null, arg: trimmed, raw: trimmed };
  }
  return {
    command: known.command,
    arg: (match[2] ?? '').trim(),
    raw: trimmed,
  };
}

/** 输入框以 "/" 开头且尚未敲空格时，返回匹配的斜杠命令列表用于 AGY 风格命令菜单 */
export function filterPaSlashCommands(rawInput: string): PaSlashCommandSpec[] {
  const trimmedStart = rawInput.trimStart();
  if (!trimmedStart.startsWith('/')) return [];
  if (/\s/.test(trimmedStart)) return [];
  const q = trimmedStart.toLowerCase();
  return PA_SLASH_COMMANDS.filter(
    (c) => c.command.startsWith(q) || c.title.includes(q.slice(1)),
  );
}

export function inferReminderCadence(text: string): string {
  if (/每次发布|发文前|上线前|发长文前|发布前/.test(text)) return '每次发文前';
  if (/每周|下周|周末|礼拜/.test(text)) return '每周巡检';
  if (/下个月|下月|每月|月底|月初/.test(text)) return '月度复盘';
  if (/草稿|补完|写完|扩写/.test(text)) return '稿件更新后';
  if (/下次巡检|巡检时/.test(text)) return '巡检提醒';
  return '长期关注';
}

export function matchArticleFromText(
  text: string,
  articles: readonly SiteArticle[],
): SiteArticle | undefined {
  const normalized = text.trim();
  if (!normalized) return undefined;
  // 优先匹配《书名号》内的精确或前缀标题
  const bookMatch = normalized.match(/《([^》]{2,40})》/);
  if (bookMatch) {
    const q = bookMatch[1].trim();
    const byBook = articles.find(
      (a) =>
        a.frontmatter.title.includes(q) ||
        q.includes(a.frontmatter.title) ||
        (a.frontmatter.cardTitle && a.frontmatter.cardTitle.includes(q)),
    );
    if (byBook) return byBook;
  }
  // 次选直接包含标题、cardTitle 或 slug
  return articles.find((a) => {
    const t = a.frontmatter.title;
    const card = a.frontmatter.cardTitle;
    return (
      normalized.includes(t) ||
      (card && card.length >= 3 && normalized.includes(card)) ||
      normalized.toLowerCase().includes(a.slug.toLowerCase())
    );
  });
}

function canUseLiveLlm(cfg: LlmModeConfig): boolean {
  if (cfg.mode === 'offline') return false;
  if (cfg.mode === 'custom') return Boolean(cfg.customApiKey.trim());
  return cfg.serverAvailable;
}

export interface PaChatParams {
  message: string;
  command: PaSlashCommandName | null;
  referenced?: PaContextAttachment;
  history: readonly PaChatMessage[];
  cycle: number;
  currentDay: number;
  goal: GoalSpec;
  guardrails: GuardrailConfig;
  articles: readonly SiteArticle[];
  proposals: readonly Proposal[];
  lessons: readonly LessonItem[];
  memoryLog: readonly MemoryRecord[];
  reminders: readonly LongTermReminder[];
  crossPostReports: Readonly<Record<string, CrossPostReport>>;
  llmConfig: LlmModeConfig;
  disabledTools?: readonly string[];
}

export interface PaChatResult {
  reply: string;
  actions: PaActionCard[];
  modelName: string;
  usedLiveLlm: boolean;
  fallbackNotice?: string;
}

export function buildPaSiteSnapshot(params: {
  cycle: number;
  currentDay: number;
  goal: GoalSpec;
  guardrails: GuardrailConfig;
  articles: readonly SiteArticle[];
  proposals: readonly Proposal[];
  lessons: readonly LessonItem[];
  memoryLog: readonly MemoryRecord[];
  reminders: readonly LongTermReminder[];
  crossPostReports: Readonly<Record<string, CrossPostReport>>;
}): Record<string, unknown> {
  const health = scanSiteHealth(params.articles, params.guardrails, params.lessons);
  const proactiveHints = detectProactiveCrossPostHints({
    articles: params.articles,
    memoryLog: params.memoryLog,
    cachedReports: params.crossPostReports,
  });

  return {
    cycle: params.cycle,
    currentDay: params.currentDay,
    healthScore: health.score,
    focusMode: params.goal.focusMode,
    weeklyAttentionBudget: params.goal.weeklyAttentionBudget,
    counts: {
      published: params.articles.filter((a) => a.location === 'published').length,
      inbox: params.articles.filter((a) => a.location === 'inbox').length,
      pendingProposals: params.proposals.filter(
        (p) => p.status === 'pending' || p.status === 'circuit-broken',
      ).length,
      activeReminders: params.reminders.filter((r) => r.status === 'active').length,
      confirmedLessons: params.lessons.filter((l) => l.status === 'confirmed').length,
    },
    articles: params.articles.map((a) => ({
      id: a.id,
      slug: a.slug,
      title: a.frontmatter.title,
      location: a.location,
      category: a.frontmatter.category,
      date: a.frontmatter.date,
      words: countVisibleChars(a.body),
      hasDescription: Boolean(a.frontmatter.description.trim()),
      tags: a.frontmatter.tags.slice(0, 5),
    })),
    proposals: params.proposals.slice(0, 12).map((p) => ({
      id: p.id,
      articleId: p.articleId,
      category: p.category,
      priority: p.priority,
      status: p.status,
      title: p.title,
      evidence: p.evidence,
      hadSelfHeal: p.hadSelfHeal,
    })),
    crossPostHints: proactiveHints.slice(0, 6).map((h) => ({
      articleId: h.articleId,
      articleTitle: h.articleTitle,
      relatedTitles: h.relatedTitles,
      sharedTopics: h.sharedTopics,
    })),
    lessons: params.lessons.slice(0, 16).map((l) => ({
      id: l.id,
      status: l.status,
      scope: l.scope,
      rule: l.rule,
      bannedTerms: l.bannedTerms,
    })),
    reminders: params.reminders.slice(0, 20).map((r) => ({
      id: r.id,
      title: r.title,
      cadence: r.cadence,
      status: r.status,
      articleId: r.articleId,
      articleTitle: r.articleTitle,
    })),
    snoozedMemory: params.memoryLog.slice(-10).map((m) => ({
      articleId: m.articleId,
      title: m.title,
      decision: m.decision,
      condition: m.recheckCondition?.label ?? '',
      reason: m.reason,
    })),
  };
}

function makeActionId(idx: number): string {
  return `pa-act-${Date.now()}-${idx}`;
}

export function buildOfflinePaResponse(params: PaChatParams): PaChatResult {
  const raw = buildOfflinePaResponseCore(params);
  const disabledSet = new Set(normalizeDisabledTools(params.disabledTools));
  if (disabledSet.size === 0 || raw.actions.length === 0) return raw;
  const kept = raw.actions.filter((act) => !disabledSet.has(act.kind));
  const blockedCount = raw.actions.length - kept.length;
  return {
    ...raw,
    actions: kept,
    reply:
      blockedCount > 0
        ? `${raw.reply}\n\n（注：有 ${blockedCount} 项操作因对应工具已在「演进与规则 → 工具与权限」中禁用而未生成审批卡。）`
        : raw.reply,
  };
}

function buildOfflinePaResponseCore(params: PaChatParams): PaChatResult {
  const { message, command, referenced, articles, proposals, lessons, reminders, crossPostReports } =
    params;
  const health = scanSiteHealth(articles, params.guardrails, lessons);
  const pendingProps = proposals.filter(
    (p) => p.status === 'pending' || p.status === 'circuit-broken',
  );
  const activeReminders = reminders.filter((r) => r.status === 'active');
  const proactiveHints = detectProactiveCrossPostHints({
    articles,
    memoryLog: params.memoryLog,
    cachedReports: crossPostReports,
  });

  const cleanText = message.trim();
  const matchedArt =
    (referenced?.articleId
      ? articles.find((a) => a.id === referenced.articleId)
      : undefined) ?? matchArticleFromText(cleanText, articles);

  // 1. 明确要求站点现状 / 简报
  if (
    command === '/brief' ||
    /简报|现状|概览|总结|健康|优先|先做什么|还有什么|待办/.test(cleanText)
  ) {
    const lines: string[] = [
      `当前为第 ${params.cycle} 周（站点健康度 **${health.score} 分**），共有 ${articles.filter((a) => a.location === 'published').length} 篇已上线文章、${articles.filter((a) => a.location === 'inbox').length} 篇待发布草稿。`,
    ];
    if (pendingProps.length > 0) {
      lines.push(
        `\n**优先待决建议（${pendingProps.length} 项）**：\n` +
          pendingProps
            .slice(0, 4)
            .map((p, i) => `${i + 1}. **${p.title}** — ${p.evidence}`)
            .join('\n'),
      );
    } else {
      lines.push('\n当前巡检队列已清空，暂无待处理的文章提案。');
    }
    if (activeReminders.length > 0) {
      lines.push(
        `\n**进行中的长期提醒（${activeReminders.length} 条）**：\n` +
          activeReminders
            .slice(0, 4)
            .map((r) => `- ${r.title}${r.cadence ? `（${r.cadence}）` : ''}`)
            .join('\n'),
      );
    }
    if (proactiveHints.length > 0) {
      lines.push(
        `\n此外检测到 **${proactiveHints.length}** 处跨篇脉络呼应（如《${proactiveHints[0].articleTitle}》↔《${proactiveHints[0].relatedTitles[0] ?? '旧文'}》），可在右侧浮窗随时点开对照。`,
      );
    }

    const actions: PaActionCard[] = [];
    const topProp = pendingProps[0];
    if (topProp) {
      const topArt = articles.find((a) => a.id === topProp.articleId);
      const cleanName = (
        topArt?.frontmatter.cardTitle ||
        topArt?.frontmatter.title ||
        topProp.title.replace(/^(?:发布前复核|保鲜|修复|修订)[：:\s]*/, '').replace(/[《》]/g, '')
      ).slice(0, 14);
      actions.push({
        id: makeActionId(1),
        kind: 'open_article',
        label: `处理《${cleanName}》`,
        detail: topProp.evidence.slice(0, 60),
        status: 'pending',
        payload: { articleId: topProp.articleId, articleTab: 'diff' },
      });
    }
    return {
      reply: lines.join('\n'),
      actions,
      modelName: 'deterministic-pa',
      usedLiveLlm: false,
    };
  }

  // 2. 暂缓巡检建议
  if (command === '/snooze' || /暂缓|先放一放|过两周|下周再看|别提醒/.test(cleanText)) {
    const targetProp =
      (matchedArt ? proposals.find((p) => p.articleId === matchedArt.id) : undefined) ??
      pendingProps[0];
    if (targetProp) {
      const days = /下周|7\s*天|一周/.test(cleanText) ? 7 : 14;
      return {
        reply: `明白，可以先把 **${targetProp.title}** 移入暂缓冷却记忆（${days} 天后再唤醒，或在草稿明显扩写时自动浮现），期间巡检不会重复打扰你。确认后点击下方按钮立即生效：`,
        actions: [
          {
            id: makeActionId(1),
            kind: 'snooze_proposal',
            label: `暂缓 ${days} 天`,
            detail: `${targetProp.title} · 写入 MEMORY_LOG.json`,
            status: 'pending',
            payload: {
              proposalArticleId: targetProp.articleId,
              snoozeDays: days,
              snoozeReason: cleanText.replace(/^\/snooze\s*/i, '').trim() || '通过站点 PA 暂缓处理',
            },
          },
        ],
        modelName: 'deterministic-pa',
        usedLiveLlm: false,
      };
    }
    return {
      reply: '当前巡检队列里没有待暂缓的提案。你可以直接点击右侧浮窗里的某条建议，再告诉我需要暂缓多久。',
      actions: [],
      modelName: 'deterministic-pa',
      usedLiveLlm: false,
    };
  }

  // 3. 识别长期提醒意图（自然语言）
  if (/(?:提醒我|记得|别忘了|长期提醒|待办|每周.*检查|发文前.*检查|发布前.*检查)/.test(cleanText)) {
    const cleanedTitle = cleanText
      .replace(/^(?:请|帮我|以后|之后)?(?:记住|提醒我|设置一个长期提醒|加一条提醒|记一下)[：:，,\s]*/, '')
      .trim();
    const title = cleanedTitle || cleanText;
    const cadence = inferReminderCadence(title);
    return {
      reply: `收到，我可以把这条整理为长期提醒放到右侧浮窗里持续追踪${matchedArt ? `（已关联《${matchedArt.frontmatter.title}》）` : ''}。你也可以下次直接用 \`/remind ${title.slice(0, 18)}\` 一步录入。`,
      actions: [
        {
          id: makeActionId(1),
          kind: 'add_reminder',
          label: '加入长期提醒',
          detail: `${title} · ${cadence}`,
          status: 'pending',
          payload: {
            reminderTitle: title,
            reminderCadence: cadence,
            articleId: matchedArt?.id,
          },
        },
      ],
      modelName: 'deterministic-pa',
      usedLiveLlm: false,
    };
  }

  // 4. 识别写作偏好 / 规则沉淀意图（自然语言）
  if (/(?:不要用|别用|禁用|避开|以后.*风格|记住偏好|沉淀规则|写作偏好|规则)/.test(cleanText)) {
    const candidate = cleanText
      .replace(/^(?:请|帮我)?(?:记住|沉淀一条规则|加一条规则|以后)[：:，,\s]*/, '')
      .trim();
    return {
      reply: `这条偏好适合写入 \`LESSONS.md\` 作为长期约束。为避免规则过宽误伤你已经写好的旧文，点击下方按钮将先运行 **黄金回归校验**，确认无误伤后再正式固化（以后也可用 \`/learn <规则>\` 直接触发）：`,
      actions: [
        {
          id: makeActionId(1),
          kind: 'propose_lesson',
          label: '回归校验并沉淀规则',
          detail: candidate || cleanText,
          status: 'pending',
          payload: {
            lessonRule: candidate || cleanText,
            lessonScope: 'global',
          },
        },
      ],
      modelName: 'deterministic-pa',
      usedLiveLlm: false,
    };
  }

  // 5. 识别完成已有提醒
  if (/(?:完成了|做好了|搞定了|勾掉|已处理)/.test(cleanText) && activeReminders.length > 0) {
    const hit =
      activeReminders.find(
        (r) =>
          (referenced?.kind === 'reminder' && r.id === referenced.id) ||
          cleanText.includes(r.title.slice(0, 6)),
      ) ?? (referenced?.kind === 'reminder' ? activeReminders.find((r) => r.id === referenced.id) : undefined);
    if (hit) {
      return {
        reply: `好的，可以把提醒「${hit.title}」标记为已完成。`,
        actions: [
          {
            id: makeActionId(1),
            kind: 'complete_reminder',
            label: '标记提醒已完成',
            detail: hit.title,
            status: 'pending',
            payload: { reminderId: hit.id },
          },
        ],
        modelName: 'deterministic-pa',
        usedLiveLlm: false,
      };
    }
  }

  // 6. 带右侧浮窗「聊这条」引用上下文的针对性回应
  if (referenced) {
    const actions: PaActionCard[] = [];
    if (referenced.articleId) {
      actions.push({
        id: makeActionId(1),
        kind: 'open_article',
        label: referenced.kind === 'crosspost' ? '打开跨篇对照' : '打开文章工作区',
        detail: referenced.title,
        status: 'pending',
        payload: {
          articleId: referenced.articleId,
          articleTab: referenced.kind === 'crosspost' ? 'crosspost' : 'diff',
        },
      });
    }
    if (referenced.kind === 'proposal' && referenced.articleId) {
      actions.push({
        id: makeActionId(2),
        kind: 'snooze_proposal',
        label: '暂缓两周再看',
        detail: '写入暂缓冷却记忆，条件满足时再唤醒',
        status: 'pending',
        payload: {
          proposalArticleId: referenced.articleId,
          snoozeDays: 14,
          snoozeReason: '在站点 PA 中决定暂缓',
        },
      });
    }
    if (referenced.kind === 'reminder') {
      actions.push({
        id: makeActionId(3),
        kind: 'complete_reminder',
        label: '标为已完成',
        detail: referenced.title,
        status: 'pending',
        payload: { reminderId: referenced.id },
      });
    }
    return {
      reply: `关于 **${referenced.title}**（${referenced.summary}）：\n\n当前处于本地确定性引擎模式，我已调出这条事项的关联状态。你可以直接点下方快捷动作进入文章审阅或调整状态；若希望我就具体内容展开深入讨论，可在左下角模型菜单切回在线 API Key。`,
      actions,
      modelName: 'deterministic-pa',
      usedLiveLlm: false,
    };
  }

  // 7. 提到某篇具体文章
  if (matchedArt) {
    const prop = proposals.find((p) => p.articleId === matchedArt.id);
    const words = countVisibleChars(matchedArt.body);
    return {
      reply: `查到《${matchedArt.frontmatter.title}》（${matchedArt.location === 'published' ? '已上线' : '待发布草稿'} · ${matchedArt.frontmatter.category || '未归类'} · 约 ${words} 字）。\n\n${prop ? `当前有一条巡检建议：${prop.evidence}` : '当前该文在全站巡检中无待决异常。'}你可以直接打开工作区查看 Diff/预览，或告诉我需要记录什么长期提醒。`,
      actions: [
        {
          id: makeActionId(1),
          kind: 'open_article',
          label: `打开《${matchedArt.frontmatter.cardTitle ?? matchedArt.frontmatter.title.slice(0, 10)}》`,
          detail: prop ? '前往查看修订 Diff 与复核意见' : '前往发布预览或 AI 痕迹检测',
          status: 'pending',
          payload: { articleId: matchedArt.id, articleTab: prop ? 'diff' : 'preview' },
        },
      ],
      modelName: 'deterministic-pa',
      usedLiveLlm: false,
    };
  }

  // 8. 通用引导回复
  return {
    reply: `收到。我目前以本地规则引擎运行，已同步全站 ${articles.length} 篇文章、${pendingProps.length} 条巡检建议和 ${activeReminders.length} 条长期提醒。\n\n你可以直接输入斜杠命令来高效协作：\n- \`/learn <偏好或规则>\`：经旧文回归检验后沉淀进 \`LESSONS.md\`\n- \`/remind <长期提醒>\`：加入右侧悬浮提醒清单\n- \`/snooze <建议>\`：暂缓巡检提醒\n- \`/brief\` 或 \`/inspect\`：汇总现状或重新扫描全站`,
    actions: [],
    modelName: 'deterministic-pa',
    usedLiveLlm: false,
  };
}

export async function runPaChat(params: PaChatParams): Promise<PaChatResult> {
  if (!canUseLiveLlm(params.llmConfig)) {
    return buildOfflinePaResponse(params);
  }

  const snapshot = buildPaSiteSnapshot({
    cycle: params.cycle,
    currentDay: params.currentDay,
    goal: params.goal,
    guardrails: params.guardrails,
    articles: params.articles,
    proposals: params.proposals,
    lessons: params.lessons,
    memoryLog: params.memoryLog,
    reminders: params.reminders,
    crossPostReports: params.crossPostReports,
  });

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.llmConfig.mode === 'custom' && params.llmConfig.customApiKey.trim()) {
    headers['x-custom-api-key'] = params.llmConfig.customApiKey.trim();
    headers['x-custom-base-url'] = params.llmConfig.customBaseUrl.trim();
    headers['x-custom-model'] = params.llmConfig.customModel.trim();
  }

  try {
    const resp = await fetch('/api/sitegardener', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'pa-chat',
        message: params.message,
        command: params.command ?? '',
        referenced: params.referenced,
        history: params.history.slice(-8).map((m) => ({
          role: m.role,
          content: m.content.slice(0, 600),
        })),
        siteSnapshot: snapshot,
      }),
    });

    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const err = (await resp.json()) as {
          error?: string;
          usage?: TokenUsagePayload;
          model?: string;
          providerLabel?: string;
          elapsedMs?: number;
        };
        if (err.error) detail = err.error;
        if (err.usage) {
          recordAiUsageEvent({
            action: 'pa-chat',
            providerLabel: err.providerLabel ?? params.llmConfig.serverProviderLabel,
            model: err.model ?? params.llmConfig.serverModel,
            targetLabel: params.referenced?.title ?? (params.command || '站点对话'),
            usage: err.usage,
            elapsedMs: err.elapsedMs,
          });
        }
      } catch {
        // ignore
      }
      const fallback = buildOfflinePaResponse(params);
      return {
        ...fallback,
        fallbackNotice: `在线 PA 暂不可用（${detail}），已自动回退本地规则引擎。`,
      };
    }

    const data = (await resp.json()) as {
      ok?: boolean;
      reply?: string;
      actions?: PaActionCard[];
      model?: string;
      providerLabel?: string;
      usage?: TokenUsagePayload;
      elapsedMs?: number;
      error?: string;
    };

    if (data.usage || data.ok) {
      recordAiUsageEvent({
        action: 'pa-chat',
        providerLabel: data.providerLabel ?? params.llmConfig.serverProviderLabel,
        model: data.model ?? params.llmConfig.serverModel,
        targetLabel: params.referenced?.title ?? (params.command || '站点对话'),
        usage: data.usage,
        elapsedMs: data.elapsedMs,
      });
    }

    if (!data.ok || !data.reply) {
      const fallback = buildOfflinePaResponse(params);
      return {
        ...fallback,
        fallbackNotice: data.error
          ? `在线 PA 返回异常（${data.error}），已回退本地规则引擎。`
          : undefined,
      };
    }

    return {
      reply: data.reply,
      actions: Array.isArray(data.actions) ? data.actions : [],
      modelName: data.model || params.llmConfig.serverModel,
      usedLiveLlm: true,
    };
  } catch (err) {
    const fallback = buildOfflinePaResponse(params);
    return {
      ...fallback,
      fallbackNotice: `网络请求失败（${err instanceof Error ? err.message : '未知错误'}），已回退本地规则引擎。`,
    };
  }
}

// ============================================================================
// M2–M3：极简站点快照、SSE 流式 PA 客户端、本地 L0/L1 工具执行器、Draft PR & Patrol 客户端
// ============================================================================

export interface PaStreamToolCallInput {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface PaStreamMessageInput {
  role: 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: PaStreamToolCallInput[];
}

export interface PaStreamToolCallPayload {
  id: string;
  name: string;
  tier: 'L0' | 'L1';
  label: string;
  arguments: Record<string, unknown>;
  rawArguments: string;
}

export interface PaStreamMetaEvent {
  provider: string;
  providerLabel: string;
  model: string;
  toolRound: number;
}

export interface PaStreamUsageEvent {
  usage: TokenUsagePayload;
  model: string;
  provider: string;
  providerLabel: string;
  elapsedMs: number;
}

export interface PaStreamDoneEvent {
  finishReason: string;
  model: string;
  elapsedMs: number;
  hasToolCalls: boolean;
  hasActionCards: boolean;
}

export interface ServerCapabilitiesInfo {
  available: boolean;
  provider: string;
  providerLabel: string;
  model: string;
  actorMode: 'demo' | 'owner';
  capabilities: {
    stream: boolean;
    draftPrLive: boolean;
    d1: boolean;
    patrol: boolean;
    authEnabled: boolean;
  };
}

export interface DraftPrCheckRunInfo {
  name: string;
  status: string;
  conclusion: string | null;
  detailsUrl?: string;
}

export interface DraftPrStatusInfo {
  number: number;
  title: string;
  url: string;
  state: string;
  draft: boolean;
  merged: boolean;
  headBranch: string;
  baseBranch: string;
  headSha: string;
  updatedAt: string;
  checksConclusion: 'success' | 'failure' | 'pending' | 'neutral';
  checks: DraftPrCheckRunInfo[];
  previewUrl?: string;
}

export interface PatrolRunSummary {
  id: string;
  source: string;
  commitSha?: string;
  branch?: string;
  healthScore: number;
  articleCount: number;
  issueCount: number;
  summary: string;
  createdAt: string;
}

export interface PatrolInboxItem {
  id: string;
  runId: string;
  proposalKey: string;
  articleId: string;
  articleTitle: string;
  category: string;
  priority: string;
  status: string;
  title: string;
  evidence: string;
  whyNow: string;
  createdAt: string;
  updatedAt: string;
}

export interface PatrolSnapshotResponse {
  available: boolean;
  latestRun: PatrolRunSummary | null;
  items: PatrolInboxItem[];
}

const SLIM_SNAPSHOT_MAX_BYTES = 7800;
const SLIM_SNAPSHOT_HARD_MAX_BYTES = 8192;
const utf8Encoder = new TextEncoder();

function measureUtf8JsonBytes(value: unknown): number {
  return utf8Encoder.encode(JSON.stringify(value)).byteLength;
}

/**
 * 极简站点目录快照（严格 <= 8KB）：
 * 仅携带健康计数、文章路由索引与活跃提案/提醒摘要，正文细节按需由模型调 L0 工具读取；
 * 按 UTF-8 实际字节数逐级裁剪，确保任何极端全中文长标题场景下最终 byteLength <= 8192。
 */
export function buildSlimPaSiteSnapshot(params: {
  cycle: number;
  currentDay: number;
  goal: GoalSpec;
  guardrails: GuardrailConfig;
  articles: readonly SiteArticle[];
  proposals: readonly Proposal[];
  lessons: readonly LessonItem[];
  reminders: readonly LongTermReminder[];
  sessionSummary?: string;
}): Record<string, unknown> {
  const health = scanSiteHealth(params.articles, params.guardrails, params.lessons);
  const activeProposals = params.proposals.filter(
    (p) => p.status === 'pending' || p.status === 'circuit-broken',
  );
  const activeReminders = params.reminders.filter((r) => r.status === 'active');
  const confirmedLessons = params.lessons.filter((l) => l.status === 'confirmed');
  const rawSummary = params.sessionSummary?.trim() ?? '';

  const formatArticles = (limit: number, titleMax: number, tagMax: number, compact = false) =>
    params.articles.slice(0, limit).map((a) =>
      compact
        ? {
            id: a.id.slice(0, 48),
            slug: a.slug.slice(0, 32),
            title: a.frontmatter.title.slice(0, titleMax),
            location: a.location,
          }
        : {
            id: a.id,
            slug: a.slug,
            title: a.frontmatter.title.slice(0, titleMax),
            location: a.location,
            category: a.frontmatter.category,
            words: countVisibleChars(a.body),
            tags: a.frontmatter.tags.slice(0, tagMax),
          },
    );

  const formatProposals = (limit: number, titleMax: number) =>
    activeProposals.slice(0, limit).map((p) => ({
      id: p.id,
      articleId: p.articleId,
      category: p.category,
      priority: p.priority,
      status: p.status,
      title: p.title.slice(0, titleMax),
    }));

  const formatReminders = (limit: number, titleMax: number) =>
    activeReminders.slice(0, limit).map((r) => ({
      id: r.id,
      title: r.title.slice(0, titleMax),
      cadence: r.cadence,
      articleId: r.articleId,
    }));

  const formatLessons = (limit: number, ruleMax: number) =>
    confirmedLessons.slice(0, limit).map((l) => ({
      id: l.id,
      scope: l.scope,
      rule: l.rule.slice(0, ruleMax),
    }));

  const snapshot: Record<string, unknown> = {
    cycle: params.cycle,
    currentDay: params.currentDay,
    healthScore: health.score,
    focusMode: params.goal.focusMode,
    weeklyAttentionBudget: params.goal.weeklyAttentionBudget,
    counts: {
      published: params.articles.filter((a) => a.location === 'published').length,
      inbox: params.articles.filter((a) => a.location === 'inbox').length,
      pendingProposals: activeProposals.length,
      activeReminders: activeReminders.length,
      confirmedLessons: confirmedLessons.length,
      brokenLinks: health.brokenLinkCount,
      legacyDomains: health.legacyDomainCount,
      schemaErrors: health.schemaErrorCount,
      typos: health.typoCount,
    },
    articles: formatArticles(params.articles.length, 48, 3),
    activeProposals: formatProposals(10, 48),
    activeReminders: formatReminders(10, 56),
    confirmedLessons: formatLessons(10, 64),
    ...(params.guardrails.controlledTags?.length
      ? { controlledTags: [...params.guardrails.controlledTags] }
      : {}),
    ...(rawSummary ? { sessionSummary: rawSummary.slice(0, 700) } : {}),
  };

  // 多维逐级裁剪：严格以 UTF-8 byteLength <= 7800 为目标
  // 阶段 1：收紧 sessionSummary 与受控标签表
  if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES && 'controlledTags' in snapshot) {
    delete snapshot.controlledTags;
  }
  if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES && 'sessionSummary' in snapshot) {
    snapshot.sessionSummary = rawSummary.slice(0, 320);
    if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
      snapshot.sessionSummary = rawSummary.slice(0, 120);
    }
    if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
      delete snapshot.sessionSummary;
    }
  }

  // 阶段 2：收紧 activeProposals
  if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
    snapshot.activeProposals = formatProposals(6, 32);
    if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
      snapshot.activeProposals = formatProposals(3, 20);
    }
    if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
      snapshot.activeProposals = [];
    }
  }

  // 阶段 3：收紧 activeReminders 与 confirmedLessons
  if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
    snapshot.activeReminders = formatReminders(6, 32);
    snapshot.confirmedLessons = formatLessons(6, 40);
    if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
      snapshot.activeReminders = formatReminders(3, 20);
      snapshot.confirmedLessons = formatLessons(3, 24);
    }
    if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
      snapshot.activeReminders = [];
      snapshot.confirmedLessons = [];
    }
  }

  // 阶段 4：循环缩减 articles 数量与单篇字段，保证极端中文长标题下也绝不超 8KB
  if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES) {
    let articleLimit = Math.min(params.articles.length, 30);
    snapshot.articles = formatArticles(articleLimit, 32, 2);

    while (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_MAX_BYTES && articleLimit > 0) {
      snapshot.articles = formatArticles(articleLimit, 20, 0, true);
      if (measureUtf8JsonBytes(snapshot) <= SLIM_SNAPSHOT_MAX_BYTES) break;
      articleLimit = Math.max(0, Math.min(articleLimit - 4, Math.floor(articleLimit * 0.75)));
      snapshot.articles = formatArticles(articleLimit, 16, 0, true);
    }
  }

  // 终极硬上限兜底：确保任何输入下序列化结果 byteLength <= 8192
  if (measureUtf8JsonBytes(snapshot) > SLIM_SNAPSHOT_HARD_MAX_BYTES) {
    delete snapshot.sessionSummary;
    snapshot.activeProposals = [];
    snapshot.activeReminders = [];
    snapshot.confirmedLessons = [];
    snapshot.articles = [];
  }

  return snapshot;
}

function buildLlmRequestHeaders(cfg: LlmModeConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.mode === 'custom' && cfg.customApiKey.trim()) {
    headers['x-custom-api-key'] = cfg.customApiKey.trim();
    headers['x-custom-base-url'] = cfg.customBaseUrl.trim();
    headers['x-custom-model'] = cfg.customModel.trim();
  }
  return headers;
}

export interface RunPaChatStreamParams {
  message?: string;
  command?: PaSlashCommandName | null;
  referenced?: PaContextAttachment;
  history?: readonly PaChatMessage[];
  messages?: readonly PaStreamMessageInput[];
  siteSnapshot: Record<string, unknown>;
  toolRound?: number;
  effort?: 'low' | 'medium' | 'high';
  disabledTools?: readonly string[];
  llmConfig: LlmModeConfig;
  signal?: AbortSignal;
  /** 若首轮在线流不可用/报错时，平滑回退所需上下文 */
  fallbackContext?: PaChatParams;
  onMeta?: (meta: PaStreamMetaEvent) => void;
  onThinking?: (text: string) => void;
  onDelta?: (text: string) => void;
  onToolCalls?: (calls: PaStreamToolCallPayload[]) => void;
  onActionCards?: (cards: PaActionCard[]) => void;
  onUsage?: (usage: PaStreamUsageEvent) => void;
  onDone?: (done: PaStreamDoneEvent) => void;
  onError?: (error: { message: string; code?: string }) => void;
}

export interface RunPaChatStreamResult {
  ok: boolean;
  aborted: boolean;
  usedLiveLlm: boolean;
  modelName: string;
  content: string;
  thinking: string;
  toolCalls: PaStreamToolCallPayload[];
  actionCards: PaActionCard[];
  finishReason: string;
  fallbackNotice?: string;
  error?: string;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string };
  return e.name === 'AbortError';
}

function normalizeStreamActionCards(rawCards: unknown): PaActionCard[] {
  if (!Array.isArray(rawCards)) return [];
  const cards: PaActionCard[] = [];
  for (let i = 0; i < rawCards.length; i += 1) {
    const raw = rawCards[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<PaActionCard>;
    if (typeof item.kind !== 'string' || typeof item.label !== 'string') continue;
    cards.push({
      id: typeof item.id === 'string' && item.id ? item.id : makeActionId(i + 1),
      kind: item.kind as PaActionCard['kind'],
      label: item.label,
      detail: typeof item.detail === 'string' ? item.detail : '',
      status: 'pending',
      payload: item.payload && typeof item.payload === 'object' ? item.payload : {},
    });
  }
  return cards;
}

/**
 * 原生 ReadableStream + TextDecoder SSE 客户端：
 * - 逐帧解析 Worker 输出的 meta/thinking/delta/tool_calls/action_cards/usage/done 事件；
 * - 收到 usage 时自动通过 recordAiUsageEvent 落账；
 * - 若离线或首轮流式失败，平滑回退到 runPaChat / 本地规则引擎，绝不白屏。
 */
export async function runPaChatStream(
  params: RunPaChatStreamParams,
): Promise<RunPaChatStreamResult> {
  const {
    llmConfig,
    signal,
    toolRound = 0,
    fallbackContext,
    onMeta,
    onThinking,
    onDelta,
    onToolCalls,
    onActionCards,
    onUsage,
    onDone,
    onError,
  } = params;

  const fallbackNow = async (reason?: string): Promise<RunPaChatStreamResult> => {
    if (!fallbackContext) {
      return {
        ok: false,
        aborted: false,
        usedLiveLlm: false,
        modelName: 'deterministic-pa',
        content: '',
        thinking: '',
        toolCalls: [],
        actionCards: [],
        finishReason: 'error',
        error: reason ?? '流式通道暂不可用',
      };
    }
    const res = canUseLiveLlm(llmConfig)
      ? await runPaChat(fallbackContext)
      : buildOfflinePaResponse(fallbackContext);
    if (res.reply) onDelta?.(res.reply);
    if (res.actions.length > 0) onActionCards?.(res.actions);
    const donePayload: PaStreamDoneEvent = {
      finishReason: 'stop',
      model: res.modelName,
      elapsedMs: 0,
      hasToolCalls: false,
      hasActionCards: res.actions.length > 0,
    };
    onDone?.(donePayload);
    return {
      ok: true,
      aborted: false,
      usedLiveLlm: res.usedLiveLlm,
      modelName: res.modelName,
      content: res.reply,
      thinking: '',
      toolCalls: [],
      actionCards: res.actions,
      finishReason: 'stop',
      fallbackNotice:
        res.fallbackNotice ??
        (reason ? `流式通道已平滑回退（${reason}）。` : undefined),
    };
  };

  if (!canUseLiveLlm(llmConfig)) {
    return fallbackNow();
  }

  const normalizedDisabledTools = normalizeDisabledTools(params.disabledTools);
  const bodyPayload: Record<string, unknown> = {
    action: 'pa-chat-stream',
    siteSnapshot: params.siteSnapshot,
    toolRound,
    ...(params.effort ? { effort: params.effort } : {}),
    ...(normalizedDisabledTools.length > 0 ? { disabledTools: normalizedDisabledTools } : {}),
  };

  if (params.messages && params.messages.length > 0) {
    bodyPayload.messages = params.messages;
  } else {
    bodyPayload.message = params.message ?? '';
    bodyPayload.command = params.command ?? '';
    bodyPayload.referenced = params.referenced;
    bodyPayload.history = (params.history ?? []).slice(-12).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 1600),
    }));
  }

  let resp: Response;
  try {
    resp = await fetch('/api/sitegardener', {
      method: 'POST',
      headers: buildLlmRequestHeaders(llmConfig),
      body: JSON.stringify(bodyPayload),
      signal,
    });
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return {
        ok: true,
        aborted: true,
        usedLiveLlm: true,
        modelName: llmConfig.serverModel,
        content: '',
        thinking: '',
        toolCalls: [],
        actionCards: [],
        finishReason: 'aborted',
      };
    }
    const msg = err instanceof Error ? err.message : '网络请求失败';
    if (toolRound === 0) return fallbackNow(msg);
    return {
      ok: false,
      aborted: false,
      usedLiveLlm: true,
      modelName: llmConfig.serverModel,
      content: '',
      thinking: '',
      toolCalls: [],
      actionCards: [],
      finishReason: 'error',
      error: msg,
    };
  }

  const contentType = resp.headers.get('content-type') ?? '';
  if (!resp.ok || !resp.body || !contentType.includes('text/event-stream')) {
    let detail = `HTTP ${resp.status}`;
    try {
      const errJson = (await resp.json()) as { error?: string };
      if (errJson.error) detail = errJson.error;
    } catch {
      // ignore non-json error body
    }
    if (toolRound === 0) return fallbackNow(detail);
    return {
      ok: false,
      aborted: false,
      usedLiveLlm: true,
      modelName: llmConfig.serverModel,
      content: '',
      thinking: '',
      toolCalls: [],
      actionCards: [],
      finishReason: 'error',
      error: detail,
    };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let resolvedModel =
    llmConfig.mode === 'custom' && llmConfig.customModel.trim()
      ? llmConfig.customModel.trim()
      : llmConfig.serverModel;
  let content = '';
  let thinking = '';
  let finishReason = 'stop';
  let toolCalls: PaStreamToolCallPayload[] = [];
  let actionCards: PaActionCard[] = [];
  let usageRecorded = false;
  let streamErrorMessage: string | undefined;

  const dispatchFrame = (rawFrame: string): void => {
    const trimmedFrame = rawFrame.trim();
    if (!trimmedFrame) return;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of rawFrame.split('\n')) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n').trim();
    if (!rawData || rawData === '[DONE]') return;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    switch (eventName) {
      case 'meta': {
        const meta: PaStreamMetaEvent = {
          provider: String(parsed.provider ?? llmConfig.serverProvider),
          providerLabel: String(parsed.providerLabel ?? llmConfig.serverProviderLabel),
          model: String(parsed.model ?? resolvedModel),
          toolRound: typeof parsed.toolRound === 'number' ? parsed.toolRound : toolRound,
        };
        resolvedModel = meta.model;
        onMeta?.(meta);
        break;
      }
      case 'thinking': {
        const text = typeof parsed.text === 'string' ? parsed.text : '';
        if (text) {
          thinking += text;
          onThinking?.(text);
        }
        break;
      }
      case 'delta': {
        const text = typeof parsed.text === 'string' ? parsed.text : '';
        if (text) {
          content += text;
          onDelta?.(text);
        }
        break;
      }
      case 'tool_calls': {
        const calls = Array.isArray(parsed.calls)
          ? (parsed.calls as PaStreamToolCallPayload[])
          : [];
        if (calls.length > 0) {
          toolCalls = calls;
          onToolCalls?.(calls);
        }
        break;
      }
      case 'action_cards': {
        const cards = normalizeStreamActionCards(parsed.cards);
        if (cards.length > 0) {
          actionCards = cards;
          onActionCards?.(cards);
        }
        break;
      }
      case 'usage': {
        const usage = parsed.usage as TokenUsagePayload | undefined;
        const model = String(parsed.model ?? resolvedModel);
        const provider = String(parsed.provider ?? llmConfig.serverProvider);
        const providerLabel = String(parsed.providerLabel ?? llmConfig.serverProviderLabel);
        const elapsedMs = typeof parsed.elapsedMs === 'number' ? parsed.elapsedMs : 0;
        resolvedModel = model;
        if (usage && !usageRecorded) {
          usageRecorded = true;
          recordAiUsageEvent({
            action: 'pa-chat',
            providerLabel,
            model,
            targetLabel: params.referenced?.title ?? (params.command || '站点流式对话'),
            usage,
            elapsedMs,
          });
        }
        if (usage) {
          onUsage?.({ usage, model, provider, providerLabel, elapsedMs });
        }
        break;
      }
      case 'done': {
        if (typeof parsed.model === 'string' && parsed.model) {
          resolvedModel = parsed.model;
        }
        if (typeof parsed.finishReason === 'string' && parsed.finishReason) {
          finishReason = parsed.finishReason;
        }
        onDone?.({
          finishReason,
          model: resolvedModel,
          elapsedMs: typeof parsed.elapsedMs === 'number' ? parsed.elapsedMs : 0,
          hasToolCalls: Boolean(parsed.hasToolCalls ?? toolCalls.length > 0),
          hasActionCards: Boolean(parsed.hasActionCards ?? actionCards.length > 0),
        });
        break;
      }
      case 'error': {
        const message =
          typeof parsed.message === 'string' && parsed.message.trim()
            ? parsed.message.trim()
            : typeof parsed.error === 'string' && parsed.error.trim()
              ? parsed.error.trim()
              : '服务端流式响应返回错误';
        const code =
          typeof parsed.code === 'string' && parsed.code.trim() ? parsed.code.trim() : undefined;
        streamErrorMessage = message;
        finishReason = 'error';
        onError?.({ message, code });
        break;
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const normalized = buffer.replace(/\r\n/g, '\n');
      const frames = normalized.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        dispatchFrame(frame);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const frame of buffer.replace(/\r\n/g, '\n').split('\n\n')) {
        dispatchFrame(frame);
      }
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return {
        ok: true,
        aborted: true,
        usedLiveLlm: true,
        modelName: resolvedModel,
        content,
        thinking,
        toolCalls,
        actionCards,
        finishReason: 'aborted',
      };
    }
    const msg = err instanceof Error ? err.message : '流式读取中断';
    if (toolRound === 0 && !content.trim() && toolCalls.length === 0) {
      return fallbackNow(msg);
    }
    return {
      ok: content.trim().length > 0 || toolCalls.length > 0,
      aborted: false,
      usedLiveLlm: true,
      modelName: resolvedModel,
      content,
      thinking,
      toolCalls,
      actionCards,
      finishReason: 'error',
      error: msg,
    };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  if (streamErrorMessage) {
    if (
      toolRound === 0 &&
      !content.trim() &&
      toolCalls.length === 0 &&
      actionCards.length === 0 &&
      !signal?.aborted
    ) {
      return fallbackNow(streamErrorMessage);
    }
    return {
      ok: false,
      aborted: Boolean(signal?.aborted),
      usedLiveLlm: true,
      modelName: resolvedModel,
      content,
      thinking,
      toolCalls,
      actionCards,
      finishReason: 'error',
      error: streamErrorMessage,
    };
  }

  if (
    toolRound === 0 &&
    !content.trim() &&
    toolCalls.length === 0 &&
    actionCards.length === 0 &&
    !signal?.aborted
  ) {
    return fallbackNow('流式响应为空');
  }

  return {
    ok: true,
    aborted: Boolean(signal?.aborted),
    usedLiveLlm: true,
    modelName: resolvedModel,
    content,
    thinking,
    toolCalls,
    actionCards,
    finishReason,
  };
}

// ============================================================================
// 本地 L0 只读检索 + L1 专项分析工具执行器（9 个工具全实现）
// ============================================================================

export interface PaClientToolRuntimeDeps {
  articles: readonly SiteArticle[];
  proposals: readonly Proposal[];
  lessons: readonly LessonItem[];
  guardrails: GuardrailConfig;
  memoryLog: readonly MemoryRecord[];
  llmConfig: LlmModeConfig;
  slopReportsByArticle: Record<string, AiSlopReviewReport>;
  publishReviewsByArticle: Record<string, PublishReviewReport>;
  crossPostReportsByArticle: Record<string, CrossPostReport>;
  getWorkingArticle?: (articleId: string) => { article: SiteArticle; revisionId: string } | null;
  onReportUpdated?: () => void;
}

export interface PaClientToolExecutionResult {
  ok: boolean;
  traceSummary: string;
  data: Record<string, unknown>;
}

function findArticleByArgs(
  articles: readonly SiteArticle[],
  args: Record<string, unknown>,
): SiteArticle | undefined {
  const idRaw = typeof args.articleId === 'string' ? args.articleId.trim() : '';
  const slugRaw = typeof args.slug === 'string' ? args.slug.trim() : '';
  if (idRaw) {
    const exactId = articles.find((a) => a.id === idRaw);
    if (exactId) return exactId;
    const bySlug = articles.find((a) => a.slug === idRaw);
    if (bySlug) return bySlug;
    const byTitle = articles.find(
      (a) => a.frontmatter.title.includes(idRaw) || idRaw.includes(a.frontmatter.title),
    );
    if (byTitle) return byTitle;
  }
  if (slugRaw) {
    const bySlug = articles.find(
      (a) => a.slug === slugRaw || a.slug.toLowerCase() === slugRaw.toLowerCase(),
    );
    if (bySlug) return bySlug;
    const byId = articles.find((a) => a.id === slugRaw);
    if (byId) return byId;
  }
  return undefined;
}

function extractHeadingSection(
  body: string,
  headingQuery: string,
): { matchedHeading: string; text: string } | null {
  const q = headingQuery.trim().toLowerCase();
  if (!q) return null;
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let startIdx = -1;
  let startLevel = 2;
  let matchedHeading = '';

  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(#{2,4})\s+(.+)$/);
    if (!m) continue;
    const clean = m[2].replace(/<[^>]+>/g, '').trim();
    if (clean.toLowerCase().includes(q) || lines[i].toLowerCase().includes(q)) {
      startIdx = i;
      startLevel = m[1].length;
      matchedHeading = clean;
      break;
    }
  }

  if (startIdx === -1) return null;

  const collected: string[] = [lines[startIdx]];
  for (let j = startIdx + 1; j < lines.length; j += 1) {
    const nextHeading = lines[j].match(/^(#{2,4})\s+/);
    if (nextHeading && nextHeading[1].length <= startLevel) {
      break;
    }
    collected.push(lines[j]);
  }
  return { matchedHeading, text: collected.join('\n').trim() };
}

function resolveWorkingTarget(
  article: SiteArticle,
  deps: PaClientToolRuntimeDeps,
): { article: SiteArticle; revisionId: string } {
  const working = deps.getWorkingArticle?.(article.id);
  if (working) return working;
  return { article, revisionId: `${article.id}-v0` };
}

/** 执行前端本地 L0（只读检索）与 L1（专项审校）工具，并按需回写报告缓存 */
export async function executePaClientTool(
  call: Pick<PaStreamToolCallPayload, 'name' | 'arguments'>,
  deps: PaClientToolRuntimeDeps,
): Promise<PaClientToolExecutionResult> {
  const args = call.arguments ?? {};

  switch (call.name) {
    case 'read_article_section': {
      const found = findArticleByArgs(deps.articles, args);
      if (!found) {
        return {
          ok: false,
          traceSummary: '未找到指定文章',
          data: {
            ok: false,
            error: '未找到指定文章，请对照目录中的真实 articleId 或 slug',
            available: deps.articles.slice(0, 15).map((a) => ({
              id: a.id,
              slug: a.slug,
              title: a.frontmatter.title,
            })),
          },
        };
      }
      const { article } = resolveWorkingTarget(found, deps);
      const headingQuery = typeof args.heading === 'string' ? args.heading.trim() : '';
      const rawMax = Number(args.maxChars);
      const maxChars =
        Number.isFinite(rawMax) && rawMax >= 200 ? Math.min(4000, Math.round(rawMax)) : 1800;
      const headings = extractH2Headings(article.body).map((h) => h.text);

      let sourceText = article.body;
      let matchedHeading: string | undefined;
      if (headingQuery) {
        const sec = extractHeadingSection(article.body, headingQuery);
        if (sec) {
          sourceText = sec.text;
          matchedHeading = sec.matchedHeading;
        }
      }

      const truncated = sourceText.length > maxChars;
      const excerpt = truncated ? `${sourceText.slice(0, maxChars)}\n…(已截断)` : sourceText;
      return {
        ok: true,
        traceSummary: matchedHeading
          ? `已读取《${article.frontmatter.title}》「${matchedHeading.slice(0, 14)}」`
          : `已读取《${article.frontmatter.title}》（${excerpt.length} 字）`,
        data: {
          ok: true,
          articleId: article.id,
          slug: article.slug,
          title: article.frontmatter.title,
          location: article.location,
          category: article.frontmatter.category,
          date: article.frontmatter.date,
          updated: article.frontmatter.updated ?? null,
          description: article.frontmatter.description,
          tags: article.frontmatter.tags,
          totalWords: countVisibleChars(article.body),
          headings,
          matchedHeading: matchedHeading ?? null,
          truncated,
          excerpt,
        },
      };
    }

    case 'search_site_posts': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      const category = typeof args.category === 'string' ? args.category.trim() : '';
      const location = typeof args.location === 'string' ? args.location.trim() : 'all';
      const rawLimit = Number(args.limit);
      const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(10, Math.round(rawLimit)) : 6;
      const tokens = query
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 1);

      const scored: Array<{
        article: SiteArticle;
        score: number;
        snippet: string;
        matchedHeading?: string;
      }> = [];

      for (const art of deps.articles) {
        if (category && art.frontmatter.category !== category) continue;
        if (location === 'published' && art.location !== 'published') continue;
        if (location === 'inbox' && art.location !== 'inbox') continue;

        const titleLow = art.frontmatter.title.toLowerCase();
        const descLow = art.frontmatter.description.toLowerCase();
        const tagsLow = art.frontmatter.tags.join(' ').toLowerCase();
        const bodyLow = art.body.toLowerCase();

        let score = 0;
        let hitPos = -1;
        if (tokens.length === 0) {
          score = 1;
        } else {
          for (const tok of tokens) {
            if (titleLow.includes(tok)) score += 6;
            if (tagsLow.includes(tok)) score += 4;
            if (descLow.includes(tok)) score += 3;
            const idx = bodyLow.indexOf(tok);
            if (idx !== -1) {
              score += 2;
              if (hitPos === -1) hitPos = idx;
            }
          }
        }
        if (score <= 0) continue;

        let snippet = art.frontmatter.description.trim();
        let matchedHeading: string | undefined;
        if (hitPos >= 0) {
          const before = art.body.slice(0, hitPos);
          const headingMatches = [...before.matchAll(/^##\s+(.+)$/gm)];
          const lastHeading = headingMatches.at(-1)?.[1]?.replace(/<[^>]+>/g, '').trim();
          if (lastHeading) matchedHeading = lastHeading;
          const start = Math.max(0, hitPos - 60);
          const end = Math.min(art.body.length, hitPos + 160);
          snippet = art.body.slice(start, end).replace(/\s+/g, ' ').trim();
        } else if (!snippet) {
          snippet = art.body.slice(0, 140).replace(/\s+/g, ' ').trim();
        }

        scored.push({ article: art, score, snippet, matchedHeading });
      }

      scored.sort((a, b) => b.score - a.score);
      const hits = scored.slice(0, limit);
      return {
        ok: true,
        traceSummary: `检索「${query || '全站'}」命中 ${hits.length} 篇`,
        data: {
          ok: true,
          query,
          totalMatches: scored.length,
          results: hits.map((h) => ({
            articleId: h.article.id,
            slug: h.article.slug,
            title: h.article.frontmatter.title,
            location: h.article.location,
            category: h.article.frontmatter.category,
            date: h.article.frontmatter.date,
            words: countVisibleChars(h.article.body),
            matchedHeading: h.matchedHeading ?? null,
            snippet: h.snippet,
          })),
        },
      };
    }

    case 'get_site_health': {
      const includeIssues = args.includeIssues !== false;
      const report = scanSiteHealth(deps.articles, deps.guardrails, deps.lessons);
      return {
        ok: true,
        traceSummary: `站点健康度 ${report.score} 分 · ${report.issues.length} 项发现`,
        data: {
          ok: true,
          score: report.score,
          brokenLinkCount: report.brokenLinkCount,
          legacyDomainCount: report.legacyDomainCount,
          schemaErrorCount: report.schemaErrorCount,
          typoCount: report.typoCount,
          clicheCount: report.clicheCount,
          readyInboxCount: report.readyInboxCount,
          ...(includeIssues ? { issues: report.issues.slice(0, 20) } : {}),
        },
      };
    }

    case 'list_proposals': {
      const statusFilter = typeof args.status === 'string' ? args.status.trim() : 'pending';
      const articleIdFilter = typeof args.articleId === 'string' ? args.articleId.trim() : '';
      const filtered = deps.proposals.filter((p) => {
        if (articleIdFilter && p.articleId !== articleIdFilter) return false;
        if (statusFilter && statusFilter !== 'all') {
          if (statusFilter === 'pending') {
            return p.status === 'pending' || p.status === 'circuit-broken';
          }
          return p.status === statusFilter;
        }
        return true;
      });
      return {
        ok: true,
        traceSummary: `查询到 ${filtered.length} 条提案（${statusFilter}）`,
        data: {
          ok: true,
          status: statusFilter,
          total: filtered.length,
          proposals: filtered.slice(0, 15).map((p) => ({
            id: p.id,
            articleId: p.articleId,
            category: p.category,
            priority: p.priority,
            status: p.status,
            title: p.title,
            evidence: p.evidence,
            whyNow: p.whyNow,
            hadSelfHeal: p.hadSelfHeal,
            skipReason: p.skipReason ?? null,
          })),
        },
      };
    }

    case 'get_article_reports': {
      const found = findArticleByArgs(deps.articles, args);
      if (!found) {
        return {
          ok: false,
          traceSummary: '未找到指定文章',
          data: { ok: false, error: '未找到指定文章，无法读取报告缓存' },
        };
      }
      const reportType = typeof args.reportType === 'string' ? args.reportType : 'all';
      const publish = deps.publishReviewsByArticle[found.id];
      const slop = deps.slopReportsByArticle[found.id];
      const crosspost = deps.crossPostReportsByArticle[found.id];

      const result: Record<string, unknown> = {
        ok: true,
        articleId: found.id,
        title: found.frontmatter.title,
      };
      if (reportType === 'all' || reportType === 'publish') {
        result.publishReview = publish
          ? {
              readiness: publish.readiness,
              headline: publish.headline,
              summary: publish.summary,
              completenessNotes: publish.completenessNotes,
              technicalNotes: publish.technicalNotes,
              timestamp: publish.timestamp,
            }
          : null;
      }
      if (reportType === 'all' || reportType === 'slop') {
        result.slopReview = slop
          ? {
              summary: slop.summary,
              flagCount: slop.flags.length,
              flags: slop.flags.slice(0, 8).map((f) => ({
                quote: f.quote,
                tag: f.tag,
                reason: f.reason,
                suggestion: f.suggestion,
                status: f.status,
              })),
              timestamp: slop.timestamp,
            }
          : null;
      }
      if (reportType === 'all' || reportType === 'crosspost') {
        result.crossPostReview = crosspost
          ? {
              summary: crosspost.summary,
              checkedPastTitles: crosspost.checkedPastTitles,
              insightCount: crosspost.insights.length,
              insights: crosspost.insights.slice(0, 6).map((i) => ({
                relation: i.relation,
                pastTitle: i.pastTitle,
                draftQuote: i.draftQuote,
                pastQuote: i.pastQuote,
                analysis: i.analysis,
                status: i.status,
              })),
              timestamp: crosspost.timestamp,
            }
          : null;
      }

      const cachedCount = [publish, slop, crosspost].filter(Boolean).length;
      return {
        ok: true,
        traceSummary: `读取《${found.frontmatter.title}》报告缓存（已有 ${cachedCount}/3 份）`,
        data: result,
      };
    }

    case 'run_ai_slop_review': {
      const found = findArticleByArgs(deps.articles, args);
      if (!found) {
        return {
          ok: false,
          traceSummary: '未找到待检文章',
          data: { ok: false, error: '未找到待检文章，请确认 articleId' },
        };
      }
      const { article, revisionId } = resolveWorkingTarget(found, deps);
      const report = await runAiSlopReview({
        article,
        revisionId,
        allArticles: deps.articles,
        lessons: deps.lessons,
        llmConfig: deps.llmConfig,
      });
      deps.slopReportsByArticle[found.id] = report;
      deps.onReportUpdated?.();
      return {
        ok: true,
        traceSummary: `AI 痕迹检测完成：标出 ${report.flags.length} 处表达`,
        data: {
          ok: true,
          articleId: found.id,
          title: found.frontmatter.title,
          modelName: report.modelName,
          usedLiveLlm: report.usedLiveLlm,
          referencePosts: report.referencePosts,
          summary: report.summary,
          flagCount: report.flags.length,
          flags: report.flags.slice(0, 8).map((f) => ({
            quote: f.quote,
            tag: f.tag,
            reason: f.reason,
            suggestion: f.suggestion ?? null,
          })),
        },
      };
    }

    case 'run_publish_review': {
      const found = findArticleByArgs(deps.articles, args);
      if (!found) {
        return {
          ok: false,
          traceSummary: '未找到待复核文章',
          data: { ok: false, error: '未找到待复核文章，请确认 articleId' },
        };
      }
      const { article, revisionId } = resolveWorkingTarget(found, deps);
      const report = await runPublishReview({
        article,
        revisionId,
        allArticles: deps.articles,
        guardrails: deps.guardrails,
        llmConfig: deps.llmConfig,
      });
      deps.publishReviewsByArticle[found.id] = report;
      deps.onReportUpdated?.();
      return {
        ok: true,
        traceSummary: `发布前复核完成：${report.headline}`,
        data: {
          ok: true,
          articleId: found.id,
          title: found.frontmatter.title,
          readiness: report.readiness,
          headline: report.headline,
          summary: report.summary,
          completenessNotes: report.completenessNotes,
          technicalNotes: report.technicalNotes,
          modelName: report.modelName,
        },
      };
    }

    case 'run_cross_post_check': {
      const found = findArticleByArgs(deps.articles, args);
      if (!found) {
        return {
          ok: false,
          traceSummary: '未找到待对照文章',
          data: { ok: false, error: '未找到待对照文章，请确认 articleId' },
        };
      }
      const { article, revisionId } = resolveWorkingTarget(found, deps);
      const report = await runCrossPostCheck({
        article,
        revisionId,
        allArticles: deps.articles,
        memoryLog: deps.memoryLog,
        llmConfig: deps.llmConfig,
      });
      deps.crossPostReportsByArticle[found.id] = report;
      deps.onReportUpdated?.();
      return {
        ok: true,
        traceSummary: `跨篇对照完成：识别 ${report.insights.length} 处脉络线索`,
        data: {
          ok: true,
          articleId: found.id,
          title: found.frontmatter.title,
          checkedPastTitles: report.checkedPastTitles,
          summary: report.summary,
          insightCount: report.insights.length,
          insights: report.insights.slice(0, 6).map((i) => ({
            relation: i.relation,
            pastArticleId: i.pastArticleId,
            pastTitle: i.pastTitle,
            pastDate: i.pastDate,
            draftQuote: i.draftQuote,
            pastQuote: i.pastQuote,
            analysis: i.analysis,
          })),
        },
      };
    }

    case 'run_rule_regression': {
      const candidateRule = typeof args.candidateRule === 'string' ? args.candidateRule.trim() : '';
      if (!candidateRule) {
        return {
          ok: false,
          traceSummary: '缺少候选规则文本',
          data: { ok: false, error: 'candidateRule 不能为空' },
        };
      }
      const rawScope = typeof args.scope === 'string' ? args.scope.trim() : 'global';
      const validScopes: readonly (TaskCategory | 'global')[] = [
        'global',
        'voice-polish',
        'link-integrity',
        'metadata-schema',
        'inbox-promotion',
      ];
      const scope = validScopes.includes(rawScope as TaskCategory | 'global')
        ? (rawScope as TaskCategory | 'global')
        : 'global';
      const report = await runRuleGoldenRegression({
        candidateRule,
        scope,
        existingLessons: deps.lessons,
        publishedArticles: deps.articles,
        llmConfig: deps.llmConfig,
      });
      return {
        ok: true,
        traceSummary: `规则回归判定 ${report.verdict}（${report.falsePositiveHits.length} 处误伤）`,
        data: {
          ok: true,
          candidateRule: report.candidateRule,
          scope: report.scope,
          verdict: report.verdict,
          summary: report.summary,
          goldenSampleCount: report.goldenSampleCount,
          conflictWithLessonIds: report.conflictWithLessonIds,
          conflictReason: report.conflictReason ?? null,
          falsePositiveHits: report.falsePositiveHits.slice(0, 5),
          narrowedRuleSuggestion: report.narrowedRuleSuggestion ?? null,
          narrowedScopeSuggestion: report.narrowedScopeSuggestion ?? null,
        },
      };
    }

    default:
      return {
        ok: false,
        traceSummary: `未知工具：${call.name}`,
        data: { ok: false, error: `未知的客户端工具：${call.name}` },
      };
  }
}

// ============================================================================
// Draft PR、PR 状态查询、Patrol 巡检与服务端能力客户端
// ============================================================================

export interface SubmitDraftPrParams {
  title: string;
  slug?: string;
  summary?: string;
  baseBranch?: string;
  commitMessage?: string;
  guardrailSummary?: string;
  files: Array<{ path: string; content: string; summary?: string }>;
  ownerWriteSecret?: string;
  customGithubToken?: string;
}

export async function submitDraftPrRequest(
  params: SubmitDraftPrParams,
): Promise<{ ok: true; pr: DraftPrResult } | { ok: false; error: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.ownerWriteSecret?.trim()) {
    headers['x-sitegardener-secret'] = params.ownerWriteSecret.trim();
  }
  if (params.customGithubToken?.trim()) {
    headers['x-github-token'] = params.customGithubToken.trim();
  }

  try {
    const resp = await fetch('/api/sitegardener', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'create-draft-pr',
        title: params.title,
        slug: params.slug,
        summary: params.summary,
        baseBranch: params.baseBranch,
        commitMessage: params.commitMessage,
        guardrailSummary: params.guardrailSummary,
        files: params.files,
      }),
    });

    const data = (await resp.json()) as {
      ok?: boolean;
      pr?: DraftPrResult;
      error?: string;
    };

    if (!resp.ok || !data.ok || !data.pr) {
      return {
        ok: false,
        error: data.error || `Draft PR 请求失败（HTTP ${resp.status}）`,
      };
    }
    return { ok: true, pr: data.pr };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '网络请求失败，无法提交 Draft PR',
    };
  }
}

export async function fetchDraftPrStatus(params: {
  prNumber: number;
  ownerWriteSecret?: string;
  customGithubToken?: string;
}): Promise<{ ok: true; status: DraftPrStatusInfo } | { ok: false; error: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.ownerWriteSecret?.trim()) {
    headers['x-sitegardener-secret'] = params.ownerWriteSecret.trim();
  }
  if (params.customGithubToken?.trim()) {
    headers['x-github-token'] = params.customGithubToken.trim();
  }

  try {
    const resp = await fetch('/api/sitegardener', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'get-pr-status',
        prNumber: params.prNumber,
      }),
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      status?: DraftPrStatusInfo;
      error?: string;
    };
    if (!resp.ok || !data.ok || !data.status) {
      return {
        ok: false,
        error: data.error || `查询 PR 状态失败（HTTP ${resp.status}）`,
      };
    }
    return { ok: true, status: data.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '网络请求失败，无法查询 PR 状态',
    };
  }
}

export async function fetchLatestPatrolSnapshot(): Promise<PatrolSnapshotResponse> {
  try {
    const resp = await fetch('/api/sitegardener/patrol', { method: 'GET' });
    if (!resp.ok) {
      return { available: false, latestRun: null, items: [] };
    }
    const data = (await resp.json()) as {
      ok?: boolean;
      available?: boolean;
      latestRun?: PatrolRunSummary | null;
      items?: PatrolInboxItem[];
    };
    if (!data.ok || !data.available) {
      return { available: false, latestRun: null, items: [] };
    }
    return {
      available: true,
      latestRun: data.latestRun ?? null,
      items: Array.isArray(data.items) ? data.items : [],
    };
  } catch {
    return { available: false, latestRun: null, items: [] };
  }
}

export async function fetchServerCapabilities(
  ownerWriteSecret?: string,
): Promise<ServerCapabilitiesInfo> {
  const fallback: ServerCapabilitiesInfo = {
    available: false,
    provider: 'offline',
    providerLabel: '本地规则引擎',
    model: 'deterministic-engine',
    actorMode: 'demo',
    capabilities: {
      stream: false,
      draftPrLive: false,
      d1: false,
      patrol: false,
      authEnabled: false,
    },
  };

  try {
    const headers: Record<string, string> = {};
    if (ownerWriteSecret?.trim()) {
      headers['x-sitegardener-secret'] = ownerWriteSecret.trim();
    }
    const resp = await fetch('/api/sitegardener', { method: 'GET', headers });
    if (!resp.ok) return fallback;
    const data = (await resp.json()) as Partial<ServerCapabilitiesInfo>;
    return {
      available: Boolean(data.available),
      provider: data.provider ?? 'offline',
      providerLabel: data.providerLabel ?? '本地规则引擎',
      model: data.model ?? 'deterministic-engine',
      actorMode: data.actorMode === 'owner' ? 'owner' : 'demo',
      capabilities: {
        stream: Boolean(data.capabilities?.stream ?? data.available),
        draftPrLive: Boolean(data.capabilities?.draftPrLive),
        d1: Boolean(data.capabilities?.d1),
        patrol: Boolean(data.capabilities?.patrol),
        authEnabled: Boolean(data.capabilities?.authEnabled),
      },
    };
  } catch {
    return fallback;
  }
}
