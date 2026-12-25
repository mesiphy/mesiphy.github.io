import type {
  CrossPostReport,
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
  SiteArticle,
  TokenUsagePayload,
} from './types.ts';
import { countVisibleChars, scanSiteHealth } from './guardrails.ts';
import { detectProactiveCrossPostHints } from './cross-post.ts';
import { recordAiUsageEvent } from './usage.ts';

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
      actions.push({
        id: makeActionId(1),
        kind: 'open_article',
        label: `处理《${articles.find((a) => a.id === topProp.articleId)?.frontmatter.cardTitle ?? topProp.title.slice(0, 10)}》`,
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
        const err = (await resp.json()) as { error?: string };
        if (err.error) detail = err.error;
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
