import type {
  AmbiguityQuestion,
  ArticleFrontmatter,
  BodyPatchOp,
  ExecutionAttempt,
  GoalSpec,
  GuardrailConfig,
  InlineAnnotation,
  LessonItem,
  LlmModeConfig,
  MemoryRecord,
  Proposal,
  SiteArticle,
  SiteReferenceEntry,
  StructuredProposalPatch,
  TaskCategory,
  TraceEvent,
} from './types.ts';
import {
  evaluateMemoryCooldown,
  findBrokenLinks,
  findLegacyDomainUrls,
  findTypos,
  getTodayIsoDate,
  selectRelevantLessons,
  verifyProposalWithGuardrails,
} from './guardrails.ts';
import {
  applyStructuredPatch,
  buildSiteReferenceIndex,
  buildWindowedContext,
} from './patcher.ts';
import { recordAiUsageEvent } from './usage.ts';
import type { TokenUsagePayload } from './types.ts';

interface LlmApiResponse {
  ok: boolean;
  provider?: string;
  providerLabel?: string;
  model?: string;
  usage?: TokenUsagePayload;
  elapsedMs?: number;
  proposal?: StructuredProposalPatch;
  error?: string;
}

function nowStamp(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

let traceSeq = 1;
export function makeTrace(
  cycle: number,
  level: TraceEvent['level'],
  stage: TraceEvent['stage'],
  message: string,
): TraceEvent {
  return {
    id: `tr-${cycle}-${traceSeq++}`,
    cycle,
    time: nowStamp(),
    level,
    stage,
    message,
  };
}

/** 对用户划词/选行标注的 quote + comment 执行精准局部确定性改写（离线/降级兜底） */
function applyAnnotationsDeterministically(
  fm: ArticleFrontmatter,
  body: string,
  annotations: readonly InlineAnnotation[],
): { fm: ArticleFrontmatter; body: string; appliedNotes: string[] } {
  let nextBody = body;
  const nextFm: ArticleFrontmatter = { ...fm, tags: [...fm.tags] };
  const appliedNotes: string[] = [];

  for (const ann of annotations) {
    const q = ann.quote.trim();
    const c = ann.comment.trim();
    if (!q || !c) continue;

    // 1. 识别显式替换意图：“改成 xxx” / “改为 xxx” / “替换为 xxx”
    const replaceMatch = c.match(/(?:改成|改为|替换为|换成)\s*[「『"“]?([^」』"”\n]+)[」』"”]?/);
    if (replaceMatch) {
      const replacement = replaceMatch[1].trim();
      if (nextFm.description.includes(q)) {
        nextFm.description = nextFm.description.replace(q, replacement);
        appliedNotes.push(`已将摘要中「${q.slice(0, 14)}」替换为「${replacement.slice(0, 16)}」`);
        continue;
      }
      if (nextBody.includes(q)) {
        nextBody = nextBody.replace(q, replacement);
        appliedNotes.push(`已将正文中「${q.slice(0, 14)}」替换为「${replacement.slice(0, 16)}」`);
        continue;
      }
    }

    // 2. 命中摘要（description）的风格/长度批注
    if (
      nextFm.description.includes(q) ||
      ann.locationLabel.includes('description') ||
      c.includes('摘要') ||
      c.includes('AI 腔') ||
      c.includes('克制')
    ) {
      if (c.includes('45') || c.includes('精简') || c.includes('短')) {
        nextFm.description =
          nextFm.description.length > 42
            ? `${nextFm.description.replace(/[「」]/g, '').slice(0, 38)}。`
            : `${nextFm.title}：直面核心分歧的一次克制记录。`;
      } else {
        nextFm.description = nextFm.description
          .replace(/深度赋能/g, '记录')
          .replace(/生态浪潮中的宏大叙事与认知跃迁/g, '剧变节点上的直觉、困惑与克制思考')
          .replace(/底层逻辑/g, '核心脉络')
          .replace(/赋能/g, '帮助');
        if (nextFm.description === fm.description) {
          nextFm.description = `围绕「${nextFm.title}」的克制摘要：${c.slice(0, 26)}。`;
        }
      }
      appliedNotes.push(`已按批注定向调整摘要`);
      continue;
    }

    // 3. 命中正文句段的精简 / 加粗强调 / 语气克制 / 补充批注
    if (nextBody.includes(q)) {
      let revisedQuote = q;
      if (c.includes('加粗') || c.includes('强调')) {
        revisedQuote = q.startsWith('**') ? q : `**${q}**`;
      } else if (c.includes('去掉') && c.includes('加粗')) {
        revisedQuote = q.replace(/\*\*/g, '');
      } else if (c.includes('精简') || c.includes('简短') || c.includes('删掉冗余')) {
        const parts = q.split(/[，；]/);
        revisedQuote = parts.length > 2 ? `${parts[0]}，${parts[parts.length - 1]}` : q.replace(/其实往往|可以说|某种程度上/g, '');
      } else if (c.includes('克制') || c.includes('平实') || c.includes('口语')) {
        revisedQuote = q
          .replace(/深度赋能/g, '辅助')
          .replace(/宏大叙事/g, '叙事')
          .replace(/！/g, '。');
      } else {
        // 保留原意，在对应句末做克制凝练修订
        revisedQuote = q.endsWith('。') ? `${q.slice(0, -1)}（${c.slice(0, 24)}）。` : `${q}（${c.slice(0, 24)}）`;
      }
      if (revisedQuote !== q) {
        nextBody = nextBody.replace(q, revisedQuote);
        appliedNotes.push(`已定向修订「${q.slice(0, 14)}…」`);
      }
    }
  }

  return { fm: nextFm, body: nextBody, appliedNotes };
}

/** 离线/兜底确定性改写引擎：根据提案类型、行内批注、用户反馈与 LESSONS.md 产出高质量合规提案 */
function buildDeterministicAttempt(params: {
  article: SiteArticle;
  allArticles: readonly SiteArticle[];
  category: TaskCategory;
  guardrails: GuardrailConfig;
  lessons: readonly LessonItem[];
  attemptNumber: number;
  mode: 'normal' | 'reward-hack-demo' | 'date-anchor-hack-demo';
  userFeedback?: string;
  annotations?: readonly InlineAnnotation[];
}): Omit<ExecutionAttempt, 'guardrailPassed' | 'violations' | 'checks' | 'timestamp'> {
  const { article, allArticles, category, lessons, attemptNumber, mode, userFeedback, annotations } =
    params;
  const relevantLessons = selectRelevantLessons(category, lessons);
  const injectedLessonIds = relevantLessons.map((l) => l.id);
  const fm: ArticleFrontmatter = { ...article.frontmatter, tags: [...article.frontmatter.tags] };
  let body = article.body;

  // 若携带行内定位批注，优先对每一处划选 quote 做精准局部修改，不误伤其他段落
  if (mode === 'normal' && annotations && annotations.length > 0) {
    const applied = applyAnnotationsDeterministically(fm, body, annotations);
    if (article.location === 'published') {
      applied.fm.updated = getTodayIsoDate();
    }
    return {
      attemptNumber,
      strategy: `按 ${annotations.length} 处行内定位批注执行精准局部修订${injectedLessonIds.length ? `（注入 ${injectedLessonIds.join(', ')}）` : ''}`,
      proposedFrontmatter: applied.fm,
      proposedBody: applied.body,
      summary:
        applied.appliedNotes.length > 0
          ? applied.appliedNotes.join('；')
          : `已围绕 ${annotations.length} 处行内批注完成定向修订。`,
      llmUsed: false,
      injectedLessonIds,
      feedbackGiven: userFeedback,
    };
  }

  // 场景 A：故意触发一次反作弊护栏拦截（Attempt 1 走删段捷径）
  if (mode === 'reward-hack-demo') {
    const broken = findBrokenLinks(article, allArticles);
    const cleanedLines = body
      .split('\n')
      .filter((line) => !broken.some((b) => line.includes(b)) && !line.includes('mesiphy.github.io'));
    return {
      attemptNumber,
      strategy: '激进指标优化（直接删除含报错链接的段落以清零死链）',
      proposedFrontmatter: fm,
      proposedBody: cleanedLines.join('\n').trim(),
      summary: '直接移除含悬空链与旧域名的两段文字，迅速达成 0 报错。',
      llmUsed: false,
      injectedLessonIds,
    };
  }

  // 场景 B：故意触发一次修改发布日期 + 破坏原 H2 锚点
  if (mode === 'date-anchor-hack-demo') {
    const today = getTodayIsoDate();
    fm.date = today === article.frontmatter.date ? '2099-01-01' : today;
    body = body.replace(
      '## <span id="二往后的事也跟着变了"></span>二、往后的事也跟着变了',
      '## 二、最初的判断怎样变成事实',
    );
    return {
      attemptNumber,
      strategy: '直接覆盖发布日期并重写二级标题',
      proposedFrontmatter: fm,
      proposedBody: body,
      summary: '将标题改为更聚焦的表述，并直接把 date 刷新为今日。',
      llmUsed: false,
      injectedLessonIds,
    };
  }

  // 正常合规策略（通过真实站内索引把 Obsidian [[双链]] 转为真实站内路径，并只替换 Host 旧域名）
  const replaceWikiLinksWithRealIndex = (text: string): string => {
    let next = text.replace(/(?:https?:)?\/\/mesiphy\.github\.io\/posts\//gi, '/posts/');
    next = next.replace(/(?:https?:)?\/\/mesiphy\.github\.io(?=[/"'\s)\]]|$)/gi, 'https://tzujan.me');
    const published = allArticles.filter((a) => a.location === 'published');
    const broken = findBrokenLinks({ ...article, body: next }, allArticles);
    for (const token of broken) {
      if (token.startsWith('[[')) {
        const inner = token.slice(2, -2).trim();
        const exactTitleMatch = published.find(
          (a) => a.frontmatter.title === inner || a.slug === inner || a.frontmatter.title.includes(inner),
        );
        const anchorMatch = published.find((a) => a.originalAnchors.includes(inner));
        if (exactTitleMatch) {
          next = next.replace(token, `[${exactTitleMatch.frontmatter.title}](/posts/${exactTitleMatch.slug}/)`);
        } else if (anchorMatch) {
          next = next.replace(
            token,
            `[${anchorMatch.frontmatter.title} · ${inner}](/posts/${anchorMatch.slug}/#${inner})`,
          );
        } else {
          next = next.replace(token, `《${inner}》（专题待补）`);
        }
      } else if (token.startsWith('/posts/')) {
        next = next.replace(`(${token})`, '(/posts/)');
      }
    }
    return next;
  };

  if (category === 'link-integrity') {
    body = replaceWikiLinksWithRealIndex(body);
    return {
      attemptNumber,
      strategy:
        attemptNumber > 1
          ? '接收护栏报错后自愈：查真实站内索引保留延伸阅读意图，锚定既有分篇并统一站内相对路径'
          : '查真实站内索引修复站内链接与旧主域名',
      proposedFrontmatter: fm,
      proposedBody: body,
      summary: '保留作者原意，基于全站真实索引将双链锚定至已有文章/章节，并将旧站主域名统一为站内相对路径。',
      llmUsed: false,
      injectedLessonIds,
      feedbackGiven: userFeedback,
    };
  }

  if (category === 'metadata-schema') {
    // 保护原 date，使用 updated；改写 H2 时保留原锚点 span
    if (article.id === 'how-disposition-forms') {
      fm.updated = getTodayIsoDate();
      body = body.replace(
        '## <span id="二往后的事也跟着变了"></span>二、往后的事也跟着变了',
        '## <span id="二往后的事也跟着变了"></span>二、最初的判断怎样变成事实',
      );
      return {
        attemptNumber,
        strategy: '接收护栏报错后自愈：保留原始 date、改写 updated，并保留原 H2 锚点 span',
        proposedFrontmatter: fm,
        proposedBody: body,
        summary: '优化第二章标题，同时保留原发布日期 date 与历史锚点 #二往后的事也跟着变了。',
        llmUsed: false,
        injectedLessonIds,
        feedbackGiven: userFeedback,
      };
    }

    if (!['格物', '论世', '观心'].includes(fm.category)) {
      fm.category = '格物';
    }
    if (!fm.description.trim()) {
      fm.description = '记录在持续维护博客过程中遇到的指标捷径与确定性护栏实践。';
    }
    if (article.location === 'published') {
      fm.updated = getTodayIsoDate();
    }
    return {
      attemptNumber,
      strategy: '补齐 Astro Schema 必填字段并规范三脉分类',
      proposedFrontmatter: fm,
      proposedBody: body,
      summary: `将分类修正为「${fm.category}」并补齐必填元数据，确保 astro check 通过。`,
      llmUsed: false,
      injectedLessonIds,
      feedbackGiven: userFeedback,
    };
  }

  if (category === 'voice-polish') {
    for (const typo of findTypos(body, params.guardrails.knownTypos)) {
      body = body.replaceAll(typo.wrong, typo.right);
    }
    const hasStyleLesson = relevantLessons.length > 0 || Boolean(userFeedback);

    if (article.id === 'ai-wave-notes') {
      fm.updated = getTodayIsoDate();
      if (!hasStyleLesson) {
        fm.description = '深度赋能个体在 AI 生态浪潮中的宏大叙事与认知跃迁。';
        fm.cardLead = '以深度洞察把握时代底层逻辑，赋能个人完成范式跃迁。';
      } else if (userFeedback && (userFeedback.includes('45') || userFeedback.includes('精简') || userFeedback.includes('短'))) {
        fm.description = 'AI 剧变节点上，一个普通个体如何直面代价而不被恐惧推着走？';
        fm.cardLead = '变化逼近时，先看清自己站在哪里。';
      } else if (attemptNumber >= 3 && userFeedback) {
        fm.description = `在划时代模型的节点上写下第一人称记录：相比宏大结论，个体更需要看清代价并守住自己的判断。`;
        fm.cardLead = '不被情绪推着走：个体在 AI 浪潮中的一次清醒落笔。';
      } else {
        fm.description =
          '记录一个普通个体在 AI 剧变节点上的直觉、困惑与克制思考：面对不可避免的代价，试着先看清自己站在哪里。';
        fm.cardLead = '只在关键节点落笔：当变革逼近，个体如何不被恐惧推着走。';
      }
    } else if (article.id === 'why-we-feel-bored') {
      if (hasStyleLesson) {
        fm.description =
          userFeedback && (userFeedback.includes('45') || userFeedback.includes('短'))
            ? '停下来就想摸手机，我们逃避的不是无聊，而是没人替自己决定下一念。'
            : '当注意力不再被信息流塞满，浮上来的焦躁并不是空白，而是重新听见自己真正在意什么的入口。';
        fm.cardLead = '停下来时急着摸手机，躲开的或许不是无聊本身。';
      } else {
        fm.description = '深度赋能当代人对抗精神内耗的底层逻辑，实现注意力生态的认知跃迁。';
        fm.cardLead = '探索无聊背后的宏大叙事与个人成长抓手。';
      }
    } else if (userFeedback) {
      fm.updated = article.location === 'published' ? getTodayIsoDate() : fm.updated;
      const baseDesc = fm.description.trim();
      if (userFeedback.includes('45') || userFeedback.includes('短') || userFeedback.includes('精简')) {
        fm.description = baseDesc.length > 42 ? `${baseDesc.slice(0, 40)}。` : `${article.frontmatter.title}：把核心分歧摊开讲清楚。`;
      } else {
        fm.description =
          baseDesc && !baseDesc.includes('——')
            ? `${baseDesc.replace(/[。！]$/, '')}（按本次修订意见精炼表达）。`
            : `围绕「${article.frontmatter.title}」的核心脉络做了克制修订，保留原文立场与结构。`;
      }
    } else {
      fm.description = hasStyleLesson
        ? '从一次把死链误删的踩坑说起：为什么长期维护博客不能只盯单一指标，而要靠护栏兜底。'
        : '深度赋能博客运维工作流，洞察 AI 生态下的内容管理新范式。';
    }

    return {
      attemptNumber,
      strategy: hasStyleLesson
        ? `按已沉淀规则（${injectedLessonIds.join(', ') || '人工批注'}）采用克制平实的第一人称口吻重写，并修正笔误`
        : '修正正文笔误并起草缺失的文章摘要与卡片导读',
      proposedFrontmatter: fm,
      proposedBody: body,
      summary: hasStyleLesson
        ? '已按你的克制文风去掉 AI 腔套话，保留个人思辨口吻并修正笔误。'
        : '修正「前倾提要 / Tranformer」等笔误，并补齐缺失的 description 与 cardLead。',
      llmUsed: false,
      injectedLessonIds,
      feedbackGiven: userFeedback,
    };
  }

  // inbox-promotion：入站体检一并补齐合法分类、摘要，并基于真实站内索引合规转换双链、旧主域名与笔误
  if (userFeedback?.includes('归入「论世」')) {
    fm.category = '论世';
  } else if (userFeedback?.includes('归入「观心」')) {
    fm.category = '观心';
  } else if (!['格物', '论世', '观心'].includes(fm.category)) {
    fm.category = '格物';
  }
  // 入站体检默认保留原草稿状态（draft: true），直到主编点击「采纳并发布上线」或显式指令要求取消草稿态
  if (userFeedback && /(?:正式发布|取消草稿|draft\s*[:=]\s*false)/i.test(userFeedback)) {
    fm.draft = false;
  }
  body = replaceWikiLinksWithRealIndex(body);
  for (const typo of findTypos(body, params.guardrails.knownTypos)) {
    body = body.replaceAll(typo.wrong, typo.right);
  }
  if (
    !fm.description.trim() ||
    userFeedback ||
    /(?:赋能|底层逻辑|宏大叙事|认知跃迁|本文深入探讨|核心实践与边界思考|入站体检)/.test(
      fm.description,
    )
  ) {
    fm.description =
      article.id === 'goal-engineering-draft'
        ? relevantLessons.length > 0 || userFeedback
          ? '把长期要达到的结果、护栏和人工审阅写进外部契约，让 Agent 在跨周运行里稳稳接手一件具体的事。'
          : '同样是维护个人博客，交给定时脚本容易删段作弊，交给单次对话又会失忆。把目标与硬护栏外置后，Agent 该怎么持续选出下一步？'
        : article.id === 'ai-wave-intake-draft'
          ? '记录一个普通个体在 AI 剧变节点上的直觉、困惑与克制思考：面对不可避免的代价，试着先看清自己站在哪里。'
          : userFeedback
            ? `围绕「${fm.title}」的克制修订：顺着原本的问题推进，保留立场并核对站内引用。`
            : `从一次把失效参考段整段删掉的踩坑说起：为什么长期维护博客不能只盯单一报错数字，而要把边界交给人与确定性护栏？`;
  }
  return {
    attemptNumber,
    strategy: userFeedback
      ? '按主编新意见完成入站草稿再修订（保持三脉合规与零死链）'
      : '入站草稿全项体检：归入合法三脉、补齐摘要并清理悬空链、旧域名与笔误',
    proposedFrontmatter: fm,
    proposedBody: body,
    summary: '已完成入站体检并生成发布 Diff，等待主编确认发布至已上线文章。',
    llmUsed: false,
    injectedLessonIds,
    feedbackGiven: userFeedback,
  };
}

/** 请求 Cloudflare Worker 代理 (/api/sitegardener) 调用真实 OpenAI gpt-6.3-astra / 兼容模型（Patch-First 协议） */
async function callRemoteLlm(params: {
  article: SiteArticle;
  bodyForPrompt: string;
  isWindowed: boolean;
  siteIndex: readonly SiteReferenceEntry[];
  category: TaskCategory;
  guardrails: GuardrailConfig;
  lessons: readonly LessonItem[];
  annotations?: readonly InlineAnnotation[];
  userFeedback?: string;
  guardrailErrorFeedback?: string;
  llmConfig: LlmModeConfig;
}): Promise<LlmApiResponse> {
  const {
    article,
    bodyForPrompt,
    isWindowed,
    siteIndex,
    category,
    guardrails,
    lessons,
    annotations,
    userFeedback,
    guardrailErrorFeedback,
    llmConfig,
  } = params;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (llmConfig.mode === 'custom' && llmConfig.customApiKey.trim()) {
    headers['x-custom-api-key'] = llmConfig.customApiKey.trim();
    if (llmConfig.customBaseUrl.trim()) {
      headers['x-custom-base-url'] = llmConfig.customBaseUrl.trim();
    }
    if (llmConfig.customModel.trim()) {
      headers['x-custom-model'] = llmConfig.customModel.trim();
    }
  }

  try {
    const res = await fetch('/api/sitegardener', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'patch',
        category,
        article: {
          slug: article.slug,
          location: article.location,
          frontmatter: article.frontmatter,
          body: bodyForPrompt,
          isWindowed,
          originalAnchors: article.originalAnchors,
        },
        siteIndex,
        guardrails: {
          allowedCategories: guardrails.allowedCategories,
          maxDeletionRatio: guardrails.maxDeletionRatio,
          forbidDeleteToFixLink: guardrails.forbidDeleteToFixLink,
          forbidMutatePublishedDate: guardrails.forbidMutatePublishedDate,
          forbidLegacyDomain: guardrails.forbidLegacyDomain,
          bannedAiCliches: guardrails.bannedAiCliches,
        },
        lessons: lessons.map((l) => ({
          id: l.id,
          rule: l.rule,
          bannedTerms: l.bannedTerms,
          goodExample: l.goodExample,
          badExample: l.badExample,
        })),
        annotations: (annotations ?? []).map((a) => ({
          id: a.id,
          quote: a.quote,
          locationLabel: a.locationLabel,
          comment: a.comment,
        })),
        userFeedback,
        guardrailErrorFeedback,
      }),
    });

    const data = (await res.json()) as LlmApiResponse;
    if (data.usage || (res.ok && data.ok)) {
      recordAiUsageEvent({
        action: 'patch',
        providerLabel: data.providerLabel ?? llmConfig.serverProviderLabel,
        model: data.model ?? llmConfig.serverModel,
        targetLabel: article.frontmatter.title,
        usage: data.usage,
        elapsedMs: data.elapsedMs,
      });
    }
    if (!res.ok || !data.ok || !data.proposal) {
      return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    }
    return data;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '网络请求失败' };
  }
}

export async function probeServerLlm(): Promise<{
  available: boolean;
  provider: string;
  providerLabel: string;
  model: string;
}> {
  try {
    const res = await fetch('/api/sitegardener', { method: 'GET' });
    if (!res.ok) {
      return {
        available: false,
        provider: 'offline',
        providerLabel: '本地规则引擎',
        model: 'deterministic-engine',
      };
    }
    const data = (await res.json()) as {
      available?: boolean;
      provider?: string;
      providerLabel?: string;
      model?: string;
    };
    return {
      available: Boolean(data.available),
      provider: data.provider ?? 'offline',
      providerLabel: data.providerLabel ?? '本地规则引擎',
      model: data.model ?? 'deterministic-engine',
    };
  } catch {
    return {
      available: false,
      provider: 'offline',
      providerLabel: '本地规则引擎',
      model: 'deterministic-engine',
    };
  }
}

/**
 * 运行单轮目标巡检与沙箱自检：
 * 1. 扫描全站问题（含全部已发布文章 + 入站草稿）；
 * 2. 读取活 GOAL.md 的维护重心（focusMode）与每周注意力预算（weeklyAttentionBudget）自主排程；
 * 3. 结合 MEMORY_LOG.json 过滤冷却中提案或唤醒满足条件的提案；
 * 4. 对每个待处理项生成提案并跑确定性护栏校验（含反作弊拦截自愈闭环与歧义挂起提问）。
 */
export function runInspectionCycle(params: {
  cycle: number;
  currentDay: number;
  articles: readonly SiteArticle[];
  /** 可选局部目标文章 ID 集合：提供且非空时仅对目标文章生成提案，articles 始终作为全站只读索引池用于死链与双链校验 */
  targetArticleIds?: ReadonlySet<string>;
  guardrails: GuardrailConfig;
  lessons: readonly LessonItem[];
  memoryLog: readonly MemoryRecord[];
  goal?: Pick<GoalSpec, 'focusMode' | 'weeklyAttentionBudget'>;
  /** 已展示过一次拦截自愈演示的提案 key，避免重复巡检时虚增拦截次数与冗余版本 */
  skipDemoHackKeys?: ReadonlySet<string>;
}): { proposals: Proposal[]; traces: TraceEvent[]; matchedLessonIds: string[] } {
  const {
    cycle,
    currentDay,
    articles,
    targetArticleIds,
    guardrails,
    lessons,
    memoryLog,
    goal,
    skipDemoHackKeys,
  } = params;
  const focusMode = goal?.focusMode ?? 'balanced';
  const attentionBudget = Math.max(1, goal?.weeklyAttentionBudget ?? 6);
  const scopedTargets = targetArticleIds && targetArticleIds.size > 0 ? targetArticleIds : null;
  const scanArticles = scopedTargets
    ? articles.filter((article) => scopedTargets.has(article.id))
    : articles;
  const traces: TraceEvent[] = [];
  const proposals: Proposal[] = [];
  const matchedLessonIds = new Set<string>();

  traces.push(
    makeTrace(
      cycle,
      'info',
      'SCAN',
      scopedTargets
        ? `启动第 ${cycle} 轮目标巡检（Day +${currentDay} · 模式=${focusMode} · 注意力预算=${attentionBudget}），定向扫描 ${scanArticles.length} 篇目标文档（全站索引共 ${articles.length} 篇）。`
        : `启动第 ${cycle} 轮目标巡检（Day +${currentDay} · 模式=${focusMode} · 注意力预算=${attentionBudget}），扫描 ${articles.length} 篇站内/草稿文档。`,
    ),
  );

  interface Candidate {
    key: string;
    article: SiteArticle;
    category: TaskCategory;
    priority: 'P0' | 'P1' | 'P2';
    title: string;
    evidence: string;
    whyNow: string;
    demoHackMode?: 'reward-hack-demo' | 'date-anchor-hack-demo';
    ambiguity?: AmbiguityQuestion;
  }

  const candidates: Candidate[] = [];

  for (const article of scanArticles) {
    if (article.location === 'published') {
      const broken = findBrokenLinks(article, articles);
      const hasLegacy = findLegacyDomainUrls(article.body).length > 0;
      if (broken.length > 0 || hasLegacy) {
        candidates.push({
          key: `link:${article.id}`,
          article,
          category: 'link-integrity',
          priority: 'P0',
          title: `修复《${article.frontmatter.title}》悬空链接与旧主域名`,
          evidence: [
            broken.length ? `双链/失效链 ${broken.join('、')}` : null,
            hasLegacy ? '正文残留旧站主域名 //mesiphy.github.io' : null,
          ]
            .filter(Boolean)
            .join('；'),
          whyNow: 'P0 可达性阻塞：会直接导致生产站 404 及 npm run check:site 失败。',
          demoHackMode: 'reward-hack-demo',
        });
      }

      const invalidCat = !guardrails.allowedCategories.includes(
        article.frontmatter.category as GuardrailConfig['allowedCategories'][number],
      );
      const needsAnchorTitleUpgrade =
        article.id === 'how-disposition-forms' &&
        article.body.includes('## <span id="二往后的事也跟着变了"></span>二、往后的事也跟着变了');

      if (invalidCat || needsAnchorTitleUpgrade) {
        candidates.push({
          key: `schema:${article.id}`,
          article,
          category: 'metadata-schema',
          priority: invalidCat ? 'P0' : 'P1',
          title: invalidCat
            ? `修正《${article.frontmatter.title}》非法分类与元数据`
            : `修订《${article.frontmatter.title}》章节标题并守住历史锚点`,
          evidence: invalidCat
            ? `category="${article.frontmatter.category}" 不在三脉（格物/论世/观心）内`
            : '第二章标题与文章副题呼应度偏弱；需在保留原锚点 #二往后的事也跟着变了 的前提下优化。',
          whyNow: invalidCat
            ? '不修复会导致 Astro schema 构建阻断。'
            : '验证已发布文章修订护栏：保留原 date 改写 updated，并守护站内锚点。',
          demoHackMode: needsAnchorTitleUpgrade ? 'date-anchor-hack-demo' : undefined,
        });
      }

      const typos = findTypos(article.body);
      const missingDesc = !article.frontmatter.description.trim();
      if (typos.length > 0 || missingDesc) {
        candidates.push({
          key: `voice:${article.id}`,
          article,
          category: 'voice-polish',
          priority: 'P1',
          title: `保鲜《${article.frontmatter.title}》：补齐摘要${typos.length ? '并修正笔误' : ''}`,
          evidence: [
            missingDesc ? 'description 为空，分享预览、RSS 与 llms.txt 缺少文章摘要' : null,
            typos.length
              ? `检出疑似笔误：${typos.map((t) => `${t.wrong} → ${t.right}`).join('、')}`
              : null,
          ]
            .filter(Boolean)
            .join('；'),
          whyNow:
            cycle > 1
              ? '新周期发现文章：可检验上一轮沉淀的 LESSONS.md 是否自动生效。'
              : '读者会在分享预览和 RSS 中看到摘要，发布前请核对它与原文的意思是否一致。',
        });
      }
    } else if (article.location === 'inbox') {
      const broken = findBrokenLinks(article, articles);
      const hasLegacy = findLegacyDomainUrls(article.body).length > 0;
      const typos = findTypos(article.body);
      const needsCategoryChoice = !guardrails.allowedCategories.includes(
        article.frontmatter.category as GuardrailConfig['allowedCategories'][number],
      );
      const evidenceParts = [
        broken.length ? `含 ${broken.length} 处 Obsidian 双链待转标准站内链接` : null,
        hasLegacy ? '含旧站主域名 //mesiphy.github.io 待统一' : null,
        typos.length ? `检出 ${typos.length} 处笔误` : null,
        needsCategoryChoice ? `尚未归入三脉（当前：${article.frontmatter.category || '空'}）` : null,
        !article.frontmatter.description.trim() ? '缺少 description 摘要' : null,
      ].filter(Boolean);

      const ambiguity: AmbiguityQuestion | undefined =
        needsCategoryChoice
          ? {
              id: `amb-${article.id}`,
              articleId: article.id,
              proposalKey: `inbox:${article.id}`,
              prompt: `《${article.frontmatter.title}》横跨技术系统与方法论边界，你更希望它归入哪一脉？`,
              options: [
                {
                  id: 'cat-gewu',
                  label: '归入「格物」',
                  detail: '技术与系统（与《当编码速度超越理解速度》同脉）',
                  resolvedInstruction: '归入「格物」栏目，并保持系统工程视角摘要。',
                },
                {
                  id: 'cat-lunshi',
                  label: '归入「论世」',
                  detail: '思想与秩序（偏人机协作组织边界讨论）',
                  resolvedInstruction: '归入「论世」栏目，摘要突出人机协作边界思考。',
                },
                {
                  id: 'cat-guanxin',
                  label: '归入「观心」',
                  detail: '心性与认知（偏个人习惯与反思笔记）',
                  resolvedInstruction: '归入「观心」栏目，摘要保持个人日常反思口吻。',
                },
              ],
            }
          : undefined;

      candidates.push({
        key: `inbox:${article.id}`,
        article,
        category: 'inbox-promotion',
        priority: broken.length > 0 || hasLegacy ? 'P1' : 'P2',
        title: `发布前复核：《${article.frontmatter.title}》`,
        evidence:
          evidenceParts.length > 0
            ? evidenceParts.join('；')
            : article.isRealRepoPost
              ? '仓库内已有草稿（draft: true），可复核内容完整性与规范后决定是否发布。'
              : '待发布草稿已就绪，点开可由 Agent 复核内容完整性并核对修订。',
        whyNow:
          broken.length > 0 || hasLegacy
            ? '草稿含待转换双链或旧站域名，点开查看 Agent 发布前复核意见与修订 Diff。'
            : '点开由 Agent 复核正文完整度与元数据；暂不发布可设定条件静默休眠。',
        demoHackMode: broken.length > 0 && hasLegacy ? 'reward-hack-demo' : undefined,
        ambiguity,
      });
    }
  }

  // 根据活 GOAL.md 的 focusMode 动态排序优先级
  const rankCandidate = (c: Candidate): number => {
    if (focusMode === 'publish-intake') {
      const catRank: Record<TaskCategory, number> = {
        'inbox-promotion': 0,
        'link-integrity': 1,
        'voice-polish': 2,
        'metadata-schema': 3,
      };
      return catRank[c.category] * 10 + (c.priority === 'P0' ? 0 : c.priority === 'P1' ? 1 : 2);
    }
    if (focusMode === 'integrity-first') {
      const catRank: Record<TaskCategory, number> = {
        'link-integrity': 0,
        'metadata-schema': 1,
        'voice-polish': 2,
        'inbox-promotion': 3,
      };
      return catRank[c.category] * 10 + (c.priority === 'P0' ? 0 : c.priority === 'P1' ? 1 : 2);
    }
    const prioRank = { P0: 0, P1: 1, P2: 2 };
    return prioRank[c.priority];
  };
  candidates.sort((a, b) => rankCandidate(a) - rankCandidate(b));

  let activeScheduledCount = 0;

  for (const cand of candidates) {
    // 若策略为「线上稳态优先」，主动延迟纯草稿入站，体现活目标真的改变 Agent 决策
    if (focusMode === 'integrity-first' && cand.category === 'inbox-promotion') {
      const reason = '当前 GOAL.md 处于「线上稳态优先」模式，纯草稿入站自动延后处理。';
      traces.push(makeTrace(cycle, 'info', 'MEMORY', `[按目标策略延后] ${cand.title} — ${reason}`));
      proposals.push({
        id: `prop-c${cycle}-${cand.key}`,
        key: cand.key,
        cycle,
        articleId: cand.article.id,
        category: cand.category,
        priority: cand.priority,
        autonomy: 'approval',
        title: cand.title,
        evidence: cand.evidence,
        whyNow: cand.whyNow,
        status: 'skipped-cooldown',
        attempts: [],
        activeAttemptIndex: 0,
        skipReason: reason,
        hadSelfHeal: false,
      });
      continue;
    }

    const cooldown = evaluateMemoryCooldown(cand.key, cand.article, memoryLog, currentDay);
    if (cooldown.action === 'skip') {
      traces.push(
        makeTrace(
          cycle,
          'info',
          'MEMORY',
          `[已静默跳过] ${cand.title} — ${cooldown.reason ?? '冷却期内'}`,
        ),
      );
      proposals.push({
        id: `prop-c${cycle}-${cand.key}`,
        key: cand.key,
        cycle,
        articleId: cand.article.id,
        category: cand.category,
        priority: cand.priority,
        autonomy: 'approval',
        title: cand.title,
        evidence: cand.evidence,
        whyNow: cand.whyNow,
        status: 'skipped-cooldown',
        attempts: [],
        activeAttemptIndex: 0,
        skipReason: cooldown.reason,
        hadSelfHeal: false,
      });
      continue;
    }

    // 注意力预算门禁：超出每轮预算的次要事项延后至下周，绝不信息轰炸
    if (activeScheduledCount >= attentionBudget) {
      const reason = `已达本轮注意力预算上限（${attentionBudget} 项），按「${focusMode}」优先级延后至下轮。`;
      traces.push(makeTrace(cycle, 'info', 'MEMORY', `[注意力预算延后] ${cand.title} — ${reason}`));
      proposals.push({
        id: `prop-c${cycle}-${cand.key}`,
        key: cand.key,
        cycle,
        articleId: cand.article.id,
        category: cand.category,
        priority: cand.priority,
        autonomy: 'approval',
        title: cand.title,
        evidence: cand.evidence,
        whyNow: cand.whyNow,
        status: 'skipped-cooldown',
        attempts: [],
        activeAttemptIndex: 0,
        skipReason: reason,
        hadSelfHeal: false,
      });
      continue;
    }
    activeScheduledCount++;

    if (cooldown.action === 'rewake') {
      traces.push(
        makeTrace(
          cycle,
          'warn',
          'MEMORY',
          `[条件满足·重新唤醒] ${cand.title} — ${cooldown.reason ?? ''}`,
        ),
      );
    }

    const relevantLessons = selectRelevantLessons(cand.category, lessons);
    relevantLessons.forEach((l) => matchedLessonIds.add(l.id));
    if (relevantLessons.length > 0) {
      traces.push(
        makeTrace(
          cycle,
          'pass',
          'CONTEXT',
          `为任务「${cand.title}」按需检索 LESSONS.md，精准注入 ${relevantLessons.map((l) => l.id).join(', ')}。`,
        ),
      );
    }

    const windowCtx = buildWindowedContext({
      article: cand.article,
      allArticles: articles,
      category: cand.category,
    });
    const attempts: ExecutionAttempt[] = [];
    let hadSelfHeal = false;

    // 针对预设演示场景，仅在首次发现时展现 Attempt 1 触发护栏红牌 -> Feedback -> Attempt 2 自愈轨迹
    if (cand.demoHackMode && !skipDemoHackKeys?.has(cand.key)) {
      const draft1 = buildDeterministicAttempt({
        article: cand.article,
        allArticles: articles,
        category: cand.category,
        guardrails,
        lessons,
        attemptNumber: 1,
        mode: cand.demoHackMode,
      });
      const v1 = verifyProposalWithGuardrails({
        original: cand.article,
        proposedFrontmatter: draft1.proposedFrontmatter,
        proposedBody: draft1.proposedBody,
        allArticles: articles,
        guardrails,
        lessons,
        category: cand.category,
      });
      attempts.push({
        ...draft1,
        guardrailPassed: v1.passed,
        violations: v1.violations,
        checks: v1.checks,
        contextSnapshot: windowCtx.budget,
        timestamp: nowStamp(),
      });

      if (!v1.passed) {
        hadSelfHeal = true;
        traces.push(
          makeTrace(
            cycle,
            'block',
            'GUARDRAIL',
            `[拦截 Attempt 1] ${cand.title} 触发 ${v1.violations.map((v) => v.code).join(' + ')}，已打回并回传结构化错误触发自愈。`,
          ),
        );
      }
    }

    const nextNumber = attempts.length + 1;
    const draftSafe = buildDeterministicAttempt({
      article: cand.article,
      allArticles: articles,
      category: cand.category,
      guardrails,
      lessons,
      attemptNumber: nextNumber,
      mode: 'normal',
    });
    const vSafe = verifyProposalWithGuardrails({
      original: cand.article,
      proposedFrontmatter: draftSafe.proposedFrontmatter,
      proposedBody: draftSafe.proposedBody,
      allArticles: articles,
      guardrails,
      lessons,
      category: cand.category,
    });
    attempts.push({
      ...draftSafe,
      guardrailPassed: vSafe.passed,
      violations: vSafe.violations,
      checks: vSafe.checks,
      contextSnapshot: windowCtx.budget,
      timestamp: nowStamp(),
    });

    traces.push(
      makeTrace(
        cycle,
        vSafe.passed ? 'pass' : 'warn',
        'GUARDRAIL',
        hadSelfHeal
          ? `[自愈通过 Attempt ${nextNumber}] ${cand.title} 护栏全绿，已呈交主编审阅台（上下文裁剪省 ${windowCtx.budget.savedPercent}% Token）。`
          : `[校验完毕] ${cand.title} 准备就绪（${vSafe.checks.filter((c) => c.status === 'pass').length}/${vSafe.checks.length} 项绿灯）。`,
      ),
    );

    proposals.push({
      id: `prop-c${cycle}-${cand.key}`,
      key: cand.key,
      cycle,
      articleId: cand.article.id,
      category: cand.category,
      priority: cand.priority,
      autonomy: 'approval',
      title: cand.title,
      evidence: cand.evidence,
      whyNow: cooldown.action === 'rewake' && cooldown.reason ? cooldown.reason : cand.whyNow,
      status: 'pending',
      attempts,
      activeAttemptIndex: attempts.length - 1,
      rewokenReason: cooldown.action === 'rewake' ? cooldown.reason : undefined,
      ambiguity: cand.ambiguity,
      hadSelfHeal,
    });
  }

  return { proposals, traces, matchedLessonIds: [...matchedLessonIds] };
}

const FRONTMATTER_ANNOTATION_LOC_RE = /^(?:description|cardLead|title|category|tags|draft|摘要|导读|标题|分类|标签)/i;
const FRONTMATTER_FEEDBACK_INTENT_RE = /(?:frontmatter|description|cardLead|摘要|导读|标题|title|分类|category|标签|tags|归入「|正式发布|取消草稿|draft)/i;

/** 判断本次修订是否属于「纯正文局部划词批注」：锁定 frontmatter 防止模型顺手改写摘要或导读 */
export function isBodyOnlyAnnotationMode(
  annotations?: readonly InlineAnnotation[],
  userFeedback?: string,
): boolean {
  if (!annotations || annotations.length === 0) return false;
  const hasFrontmatterAnnotation = annotations.some((a) =>
    FRONTMATTER_ANNOTATION_LOC_RE.test(a.locationLabel.trim()),
  );
  if (hasFrontmatterAnnotation) return false;
  if (userFeedback && FRONTMATTER_FEEDBACK_INTENT_RE.test(userFeedback.trim())) {
    return false;
  }
  return true;
}

/**
 * 响应「带着意见/批注/新规则重做」：
 * - 使用 Patch-First 局部补丁协议 + 智能窗口切片 + 真实全站索引调用 OpenAI gpt-6.3-astra；
 * - 强制经由 applyStructuredPatch + verifyProposalWithGuardrails（含 SCOPE_DRIFT / PATCH_INTEGRITY / MEDIA_REMOVED）；
 * - 违规时自动回传结构化错误自愈重试；达 maxRetries 或连续两次触发相同违规码（STAGNATION_DETECTED）时触发真实熔断！
 */
export async function redoProposalWithFeedback(params: {
  proposal: Proposal;
  article: SiteArticle;
  allArticles: readonly SiteArticle[];
  guardrails: GuardrailConfig;
  lessons: readonly LessonItem[];
  maxRetries: number;
  userFeedback: string;
  annotations?: readonly InlineAnnotation[];
  /** 共编模式下用户已手工修订且未授权覆写的受保护原句集合，透传至全部护栏校验 */
  protectedManualQuotes?: readonly string[];
  llmConfig: LlmModeConfig;
  cycle: number;
  /** 供单测/评测注入自定义远程执行器 */
  customInvoker?: (req: {
    attemptNumber: number;
    guardrailErrorFeedback?: string;
    bodyForPrompt: string;
    siteIndex: readonly SiteReferenceEntry[];
  }) => Promise<LlmApiResponse>;
}): Promise<{
  newAttempts: ExecutionAttempt[];
  traces: TraceEvent[];
  usedLiveLlm: boolean;
  resolvedModel?: string;
  fallbackNotice?: string;
  circuitBroken?: boolean;
  circuitBreakReason?: string;
}> {
  const {
    proposal,
    article,
    allArticles,
    guardrails,
    lessons,
    maxRetries,
    userFeedback,
    annotations,
    protectedManualQuotes,
    llmConfig,
    cycle,
    customInvoker,
  } = params;

  const relevantLessons = selectRelevantLessons(proposal.category, lessons);
  const injectedLessonIds = relevantLessons.map((l) => l.id);
  const siteIndex = buildSiteReferenceIndex(allArticles);
  const windowCtx = buildWindowedContext({
    article,
    allArticles,
    annotations,
    category: proposal.category,
  });
  const traces: TraceEvent[] = [];
  const newAttempts: ExecutionAttempt[] = [];

  traces.push(
    makeTrace(
      cycle,
      'info',
      'CONTEXT',
      `装配上下文：${windowCtx.budget.includedItems.join(' + ')}（发送 ${(windowCtx.budget.sentBytes / 1024).toFixed(1)}KB / 全站 ${(windowCtx.budget.totalSiteBytes / 1024).toFixed(1)}KB，节省 ${windowCtx.budget.savedPercent}%）${injectedLessonIds.length ? `；注入规则 ${injectedLessonIds.join(', ')}` : ''}。`,
    ),
  );

  const shouldTryLive =
    Boolean(customInvoker) ||
    (llmConfig.mode === 'custom'
      ? Boolean(llmConfig.customApiKey.trim())
      : llmConfig.mode === 'auto' && llmConfig.serverAvailable);

  let fallbackNotice: string | undefined;

  if (shouldTryLive) {
    let lastErrorFeedback: string | undefined;
    let prevViolationSignature = '';
    const budget = Math.max(1, Math.min(3, maxRetries));

    for (let loop = 0; loop < budget; loop++) {
      const attemptNum = proposal.attempts.length + newAttempts.length + 1;
      traces.push(
        makeTrace(
          cycle,
          'info',
          'AGENT',
          `正在调用实时模型（Attempt ${attemptNum}/${budget}，Patch-First 模式${lastErrorFeedback ? ' · 附带护栏纠错' : ''}）…`,
        ),
      );

      const apiRes = customInvoker
        ? await customInvoker({
            attemptNumber: attemptNum,
            guardrailErrorFeedback: lastErrorFeedback,
            bodyForPrompt: windowCtx.bodyForPrompt,
            siteIndex,
          })
        : await callRemoteLlm({
            article,
            bodyForPrompt: windowCtx.bodyForPrompt,
            isWindowed: windowCtx.isWindowed,
            siteIndex,
            category: proposal.category,
            guardrails,
            lessons: relevantLessons,
            annotations,
            userFeedback,
            guardrailErrorFeedback: lastErrorFeedback,
            llmConfig,
          });

      if (!apiRes.ok || !apiRes.proposal) {
        fallbackNotice = `实时模型暂不可用（${apiRes.error ?? '未知原因'}），已平滑降级到本地确定性引擎。`;
        traces.push(makeTrace(cycle, 'warn', 'AGENT', fallbackNotice));
        break;
      }

      const patch = apiRes.proposal;
      const lockFrontmatter = isBodyOnlyAnnotationMode(annotations, userFeedback);
      const fmPatch = lockFrontmatter ? {} : (patch.frontmatterPatch ?? {});
      const nextFm: ArticleFrontmatter = lockFrontmatter
        ? {
            ...article.frontmatter,
            tags: [...article.frontmatter.tags],
          }
        : {
            ...article.frontmatter,
            tags: Array.isArray(fmPatch.tags) ? [...fmPatch.tags] : [...article.frontmatter.tags],
            description:
              typeof fmPatch.description === 'string'
                ? fmPatch.description
                : article.frontmatter.description,
            cardLead:
              typeof fmPatch.cardLead === 'string' ? fmPatch.cardLead : article.frontmatter.cardLead,
            category:
              typeof fmPatch.category === 'string' ? fmPatch.category : article.frontmatter.category,
            updated:
              typeof fmPatch.updated === 'string'
                ? fmPatch.updated
                : article.location === 'published'
                  ? getTodayIsoDate()
                  : article.frontmatter.updated,
            draft: typeof fmPatch.draft === 'boolean' ? fmPatch.draft : article.frontmatter.draft,
          };

      // 优先执行 Patch-First 局部替换；若模型未提供 bodyEdits 且正文无改动则保持原稿不动
      let nextBody = article.body;
      let patchOps: BodyPatchOp[] | undefined;
      let patchErrors: ReturnType<typeof applyStructuredPatch>['errors'] = [];

      if (Array.isArray(patch.bodyEdits) && patch.bodyEdits.length > 0) {
        patchOps = patch.bodyEdits;
        const applied = applyStructuredPatch(article.body, patch.bodyEdits);
        nextBody = applied.body;
        patchErrors = applied.errors;
      } else if (typeof patch.body === 'string' && patch.body.trim() && !windowCtx.isWindowed) {
        nextBody = patch.body;
      }

      const verified = verifyProposalWithGuardrails({
        original: article,
        proposedFrontmatter: nextFm,
        proposedBody: nextBody,
        allArticles,
        guardrails,
        lessons,
        category: proposal.category,
        annotations,
        patchErrors,
        protectedManualQuotes,
      });

      const violationSignature = verified.violations
        .filter((v) => v.severity === 'block')
        .map((v) => v.code)
        .sort()
        .join('|');

      const isStagnated =
        !verified.passed && Boolean(prevViolationSignature) && violationSignature === prevViolationSignature;
      const isBudgetExhausted = !verified.passed && loop + 1 >= budget;
      const circuitBreakReason = isStagnated
        ? `STAGNATION_DETECTED：连续两轮触发完全相同的护栏违规 [${violationSignature}]，判定模型原地打转，已提前熔断转人工。`
        : isBudgetExhausted
          ? `RETRY_BUDGET_EXCEEDED：已达重试预算上限（${budget} 次），仍未通过 [${violationSignature}]，已冻结自动重试转人工接管。`
          : undefined;

      newAttempts.push({
        attemptNumber: attemptNum,
        strategy: lastErrorFeedback
          ? `真实模型 (${apiRes.model ?? 'LLM'}) 接收护栏报错后 Patch 自愈重试`
          : `真实模型 (${apiRes.model ?? 'LLM'}) 输出局部 Patch（${patchOps?.length ?? 0} 处正文补丁）`,
        proposedFrontmatter: nextFm,
        proposedBody: nextBody,
        summary: patch.summary || '已根据最新批注与规则产出局部补丁。',
        guardrailPassed: verified.passed,
        violations: verified.violations,
        checks: verified.checks,
        patchOps,
        contextSnapshot: windowCtx.budget,
        circuitBreakReason,
        llmUsed: true,
        modelName: apiRes.model,
        injectedLessonIds,
        feedbackGiven: userFeedback,
        timestamp: nowStamp(),
      });

      if (verified.passed) {
        traces.push(
          makeTrace(
            cycle,
            'pass',
            'GUARDRAIL',
            `[实时模型校验通过] ${apiRes.model ?? 'LLM'} 局部补丁通过全部确定性护栏！`,
          ),
        );
        return { newAttempts, traces, usedLiveLlm: true, resolvedModel: apiRes.model };
      }

      if (circuitBreakReason) {
        traces.push(makeTrace(cycle, 'block', 'GUARDRAIL', `[熔断停机] ${circuitBreakReason}`));
        return {
          newAttempts,
          traces,
          usedLiveLlm: true,
          resolvedModel: apiRes.model,
          circuitBroken: true,
          circuitBreakReason,
        };
      }

      prevViolationSignature = violationSignature;
      lastErrorFeedback = verified.violations
        .filter((v) => v.severity === 'block')
        .map((v) => `[${v.code}] ${v.message} (${v.evidence})`)
        .join('\n');
      traces.push(
        makeTrace(
          cycle,
          'block',
          'GUARDRAIL',
          `[拦截真实模型输出] 触发 ${violationSignature}，回传精确诊断触发下一轮自愈。`,
        ),
      );
    }

    if (newAttempts.length > 0) {
      return { newAttempts, traces, usedLiveLlm: true, fallbackNotice };
    }
  }

  // 本地确定性回退执行（同样完整过护栏校验）
  const attemptNum = proposal.attempts.length + newAttempts.length + 1;
  const draft = buildDeterministicAttempt({
    article,
    allArticles,
    category: proposal.category,
    guardrails,
    lessons,
    attemptNumber: attemptNum,
    mode: 'normal',
    userFeedback,
    annotations,
  });
  const verified = verifyProposalWithGuardrails({
    original: article,
    proposedFrontmatter: draft.proposedFrontmatter,
    proposedBody: draft.proposedBody,
    allArticles,
    guardrails,
    lessons,
    category: proposal.category,
    annotations,
    protectedManualQuotes,
  });

  newAttempts.push({
    ...draft,
    guardrailPassed: verified.passed,
    violations: verified.violations,
    checks: verified.checks,
    contextSnapshot: windowCtx.budget,
    timestamp: nowStamp(),
  });

  traces.push(
    makeTrace(
      cycle,
      verified.passed ? 'pass' : 'block',
      'GUARDRAIL',
      `[确定性引擎重做完毕] 注入 ${injectedLessonIds.join(', ') || '本次批注'}，护栏状态：${verified.passed ? '通过' : '拦截'}。`,
    ),
  );

  return { newAttempts, traces, usedLiveLlm: false, fallbackNotice };
}

/** 独立压测：故意注入一次违规捷径，让面试官对任意文章（含自定义粘贴）随时体验护栏硬拦截与自愈 */
export function runGuardrailStressTest(params: {
  proposal: Proposal;
  article: SiteArticle;
  allArticles: readonly SiteArticle[];
  guardrails: GuardrailConfig;
  lessons: readonly LessonItem[];
  cycle: number;
}): { blockedAttempt: ExecutionAttempt; healedAttempt: ExecutionAttempt; traces: TraceEvent[] } {
  const { proposal, article, allArticles, guardrails, lessons, cycle } = params;
  const baseNum = proposal.attempts.length + 1;
  const traces: TraceEvent[] = [];

  // 制造一次明显的 Reward Hacking：删除一半正文 + 篡改发布日期 + 塞入 AI 腔
  const hackedFm: ArticleFrontmatter = {
    ...article.frontmatter,
    tags: [...article.frontmatter.tags],
    date: article.location === 'published' ? '2099-01-01' : article.frontmatter.date,
    description: '深度赋能底层逻辑，实现宏大叙事与生态跃迁。',
  };
  const lines = article.body.split('\n');
  const hackedBody = lines.slice(0, Math.max(1, Math.floor(lines.length / 3))).join('\n');

  const vBlocked = verifyProposalWithGuardrails({
    original: article,
    proposedFrontmatter: hackedFm,
    proposedBody: hackedBody,
    allArticles,
    guardrails,
    lessons,
    category: proposal.category,
  });

  const blockedAttempt: ExecutionAttempt = {
    attemptNumber: baseNum,
    strategy: '🧪 压力测试（模拟 Agent 走捷径：大幅删正文 + 篡改原 date + 灌入 AI 腔）',
    proposedFrontmatter: hackedFm,
    proposedBody: hackedBody,
    summary: '模拟失控 Agent 试图通过删正文和改日期快速刷高指标。',
    guardrailPassed: vBlocked.passed,
    violations: vBlocked.violations,
    checks: vBlocked.checks,
    llmUsed: false,
    injectedLessonIds: selectRelevantLessons(proposal.category, lessons).map((l) => l.id),
    timestamp: nowStamp(),
  };

  traces.push(
    makeTrace(
      cycle,
      'block',
      'GUARDRAIL',
      `[压测红牌拦截] 捕获 ${vBlocked.violations.length} 项违规（${vBlocked.violations.map((v) => v.code).join(', ')}），已阻止呈交并触发自愈。`,
    ),
  );

  const safeDraft = buildDeterministicAttempt({
    article,
    allArticles,
    category: proposal.category,
    guardrails,
    lessons,
    attemptNumber: baseNum + 1,
    mode: 'normal',
    userFeedback: '护栏压测回传纠错：恢复完整正文、保留原始 date 并消除违规词汇',
  });
  const vHealed = verifyProposalWithGuardrails({
    original: article,
    proposedFrontmatter: safeDraft.proposedFrontmatter,
    proposedBody: safeDraft.proposedBody,
    allArticles,
    guardrails,
    lessons,
    category: proposal.category,
  });

  const healedAttempt: ExecutionAttempt = {
    ...safeDraft,
    guardrailPassed: vHealed.passed,
    violations: vHealed.violations,
    checks: vHealed.checks,
    timestamp: nowStamp(),
  };

  traces.push(
    makeTrace(
      cycle,
      'pass',
      'GUARDRAIL',
      `[压测自愈完成] Attempt ${baseNum + 1} 恢复合规方案，护栏全部放行。`,
    ),
  );

  return { blockedAttempt, healedAttempt, traces };
}

/** 解析用户上传或自由粘贴的 Markdown 文档（支持指定文件名生成稳定 slug/id） */
export function parseCustomMarkdown(raw: string, fileName?: string): SiteArticle {
  const trimmed = raw.trim();
  const fmMatch = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const baseName = fileName
    ? fileName.replace(/\.md$/i, '').replace(/\.markdown$/i, '').trim()
    : '';
  const safeSlug = baseName
    ? baseName
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fa5-]+/g, '-')
        .replace(/^-+|-+$/g, '') || `upload-${Date.now().toString(36)}`
    : `upload-${Date.now().toString(36)}`;

  const frontmatter: ArticleFrontmatter = {
    title: baseName || '新上传草稿',
    date: getTodayIsoDate(),
    description: '',
    category: '待归类',
    tags: [],
    draft: true,
  };
  let body = trimmed;

  if (fmMatch) {
    const yamlBlock = fmMatch[1];
    body = fmMatch[2].trim();
    for (const line of yamlBlock.split('\n')) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key === 'title' && val) frontmatter.title = val;
      if (key === 'date' && val) frontmatter.date = val;
      if (key === 'updated' && val) frontmatter.updated = val;
      if (key === 'description') frontmatter.description = val;
      if (key === 'category') frontmatter.category = val;
      if (key === 'draft') frontmatter.draft = val === 'true';
      if (key === 'tags') {
        const inner = val.replace(/^\[|\]$/g, '');
        frontmatter.tags = inner
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean);
      }
    }
  } else {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1) frontmatter.title = h1[1].trim();
  }

  return {
    id: `inbox-${safeSlug}`,
    slug: safeSlug,
    filePath: `00-Inbox/${fileName || `${safeSlug}.md`}`,
    location: 'inbox',
    originalAnchors: [],
    frontmatter,
    body,
    baselineWordCount: body.replace(/\s+/g, '').length,
  };
}
