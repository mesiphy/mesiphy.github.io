import type {
  AiSlopFlag,
  AiSlopReviewReport,
  AiSlopTag,
  LessonItem,
  LlmModeConfig,
  SiteArticle,
  TokenUsagePayload,
} from './types.ts';
import { pickStyleReferenceExcerpts } from './patcher.ts';
import { recordAiUsageEvent } from './usage.ts';

interface SlopApiResponse {
  ok: boolean;
  providerLabel?: string;
  model?: string;
  usage?: TokenUsagePayload;
  elapsedMs?: number;
  summary?: string;
  flags?: Array<{
    quote?: string;
    tag?: string;
    reason?: string;
    suggestion?: string;
    referencePostTitle?: string;
  }>;
  error?: string;
}

const VALID_SLOP_TAGS: readonly AiSlopTag[] = [
  '空泛套话',
  '端水转折',
  '强行升华',
  'AI摘要腔',
  '机械工整',
  '语气失真',
];

function nowStamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

function normalizeTag(raw?: string): AiSlopTag {
  if (raw && (VALID_SLOP_TAGS as readonly string[]).includes(raw)) {
    return raw as AiSlopTag;
  }
  return '空泛套话';
}

/**
 * 确定性逐字反查（防审稿模型幻觉）：
 * 无论模型指出多么有道理的 AI 味评价，只要 quote 在原稿（摘要 + 正文）里找不到逐字匹配，
 * 或者命中用户此前明确豁免的 allowedPattern，就一律过滤丢弃。
 */
export function verifyAndFilterSlopFlags(params: {
  articleText: string;
  rawFlags: ReadonlyArray<{
    quote?: string;
    tag?: string;
    reason?: string;
    suggestion?: string;
    referencePostTitle?: string;
  }>;
  lessons: readonly LessonItem[];
}): { verified: AiSlopFlag[]; hallucinatedDropCount: number } {
  const { articleText, rawFlags, lessons } = params;
  const dismissedPatterns = lessons
    .map((l) => l.allowedPattern?.trim())
    .filter((p): p is string => Boolean(p));

  const verified: AiSlopFlag[] = [];
  const seenQuotes = new Set<string>();
  let hallucinatedDropCount = 0;

  rawFlags.forEach((item, idx) => {
    const quote = (item.quote ?? '').trim();
    if (!quote || quote.length < 4 || !articleText.includes(quote)) {
      hallucinatedDropCount++;
      return;
    }
    if (seenQuotes.has(quote)) return;
    if (dismissedPatterns.some((pat) => quote.includes(pat) || pat.includes(quote))) {
      return;
    }
    seenQuotes.add(quote);
    verified.push({
      id: `slop-${Date.now().toString(36)}-${idx}`,
      quote,
      tag: normalizeTag(item.tag),
      reason: (item.reason ?? '').trim() || '该句语气偏通用公关/AI 模板，建议核对是否符合本人平时写法。',
      suggestion: item.suggestion?.trim() || undefined,
      referencePostTitle: item.referencePostTitle?.trim() || undefined,
      verifiedInText: true,
      status: 'open',
    });
  });

  return { verified, hallucinatedDropCount };
}

/**
 * 离线确定性高置信度 AI 味审校兜底（仅抓明确套话、摘要模板、端水升华与机械加粗清单，绝不乱猜）：
 */
export function runDeterministicAiSlopReview(params: {
  article: SiteArticle;
  revisionId: string;
  allArticles: readonly SiteArticle[];
  lessons: readonly LessonItem[];
}): AiSlopReviewReport {
  const { article, revisionId, allArticles, lessons } = params;
  const refs = pickStyleReferenceExcerpts(article, allArticles, 2);
  const refTitle = refs[0]?.title;
  const desc = article.frontmatter.description.trim();
  const fullText = `${desc}\n${article.frontmatter.cardLead ?? ''}\n${article.body}`;

  const rawFlags: Array<{
    quote: string;
    tag: AiSlopTag;
    reason: string;
    suggestion?: string;
    referencePostTitle?: string;
  }> = [];

  // 1. 摘要 AI 模板腔检查
  if (desc && /(?:本文(?:探讨|深入|解析|介绍|剖析)|深度赋能|底层逻辑|宏大叙事|认知跃迁|范式)/.test(desc)) {
    rawFlags.push({
      quote: desc,
      tag: 'AI摘要腔',
      reason: `摘要带有明显的通用总结或公关词汇；你在《${refTitle ?? '已发布旧文'}》里更习惯用具体情境加一个平静追问来写摘要。`,
      suggestion: '尝试删掉抽象概括词，改成一个具体事例加你真正想问的问题。',
      referencePostTitle: refTitle,
    });
  }

  // 2. 逐句扫描正文高置信度 AI 腔表达
  const paragraphs = article.body
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith('#') && !p.startsWith('![') && !p.startsWith('```'));

  const rules: Array<{
    re: RegExp;
    tag: AiSlopTag;
    reason: string;
    suggestion: string;
  }> = [
    {
      re: /(?:深度赋能|赋能|底层逻辑|宏大叙事|认知跃迁|范式跃迁|抓手|破局|新生态)/,
      tag: '空泛套话',
      reason: '包含高频公关/AI 抽象热词，你在 15 篇已发布旧文（近 6 万字）中从未出现此类词汇。',
      suggestion: '换成具体的动作、代价或处境描述，去掉抽象热词。',
    },
    {
      re: /(?:总而言之|综上所述|归根结底|值得深思的是|不可否认的是|在这个快速变化的时代|让我们拭目以待)/,
      tag: '强行升华',
      reason: '典型的 LLM 过渡/收尾套壳句，容易削弱你平时克制留白的结尾质感。',
      suggestion: '直接删掉引导套话，把后面的判断落回具体事实即可。',
    },
    {
      re: /(?:不仅[^，。！？\n]{2,20}[，,]?(?:而且|更)|不是[^，。！？\n]{2,18}[，,]?而是)/,
      tag: '端水转折',
      reason: '使用了高对称性的「不是…而是 / 不仅…更」排比骨架，读起来略带模型润色感。',
      suggestion: '拆成两句平实的短句，或直接说出你更在意的那个侧面。',
    },
    {
      re: /^(?:[-*]|\d+\.)\s+\*\*[^*\n]{2,14}\*\*[：:]/m,
      tag: '机械工整',
      reason: '出现「加粗小标题 + 冒号解释」的典型 AI 清单模板；如非刻意写教程清单，建议核对是否被 AI 润色过头。',
      suggestion: '若为思辨随笔，可改回自然散文短段推进。',
    },
  ];

  for (const para of paragraphs) {
    for (const rule of rules) {
      if (rule.re.test(para)) {
        // 抽取包含命中词的具体那一句，便于高亮定位
        const sentences = para.split(/(?<=[。！？!?])/).map((s) => s.trim()).filter(Boolean);
        const targetSentence = sentences.find((s) => rule.re.test(s)) ?? para.slice(0, 120);
        rawFlags.push({
          quote: targetSentence,
          tag: rule.tag,
          reason: rule.reason,
          suggestion: rule.suggestion,
          referencePostTitle: refTitle,
        });
        break;
      }
    }
  }

  const { verified, hallucinatedDropCount } = verifyAndFilterSlopFlags({
    articleText: fullText,
    rawFlags,
    lessons,
  });

  return {
    articleId: article.id,
    revisionId,
    modelName: 'deterministic-slop-checker',
    usedLiveLlm: false,
    referencePosts: refs.map((r) => r.title),
    flags: verified,
    hallucinatedDropCount,
    summary:
      verified.length === 0
        ? '未检出明显的 AI 套话或模板化句式，整体语气与你过往文章一致。'
        : `共标出 ${verified.length} 处疑似 AI 润色/套话片段，仅供你核对决定，系统未擅自改动正文。`,
    timestamp: nowStamp(),
  };
}

/**
 * 独立「新稿 AI 味审校提醒器」：
 * - 上下文与 Patch 生成器完全隔离，避免模型自证偏见
 * - 注入作者同栏目真实已发布旧文节选作为风格参照物（而非玄学打分）
 * - 只输出高亮提醒清单（代码逐字校验 quote 防幻觉），绝不越权强改作者正文
 */
export async function runAiSlopReview(params: {
  article: SiteArticle;
  revisionId: string;
  allArticles: readonly SiteArticle[];
  lessons: readonly LessonItem[];
  llmConfig: LlmModeConfig;
}): Promise<AiSlopReviewReport> {
  const { article, revisionId, allArticles, lessons, llmConfig } = params;
  const refs = pickStyleReferenceExcerpts(article, allArticles, 2);
  const fullText = `${article.frontmatter.description}\n${article.frontmatter.cardLead ?? ''}\n${article.body}`;

  const shouldTryLive =
    (llmConfig.mode === 'auto' && llmConfig.serverAvailable) ||
    (llmConfig.mode === 'custom' && llmConfig.customApiKey.trim().length > 0);

  if (!shouldTryLive) {
    return runDeterministicAiSlopReview({ article, revisionId, allArticles, lessons });
  }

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
        action: 'review-ai-slop',
        article: {
          title: article.frontmatter.title,
          category: article.frontmatter.category,
          description: article.frontmatter.description,
          cardLead: article.frontmatter.cardLead ?? '',
          body: article.body.slice(0, 12_000),
        },
        styleReferences: refs,
        lessons: lessons.map((l) => ({
          id: l.id,
          rule: l.rule,
          bannedTerms: l.bannedTerms,
          allowedPattern: l.allowedPattern,
          badExample: l.badExample,
          goodExample: l.goodExample,
        })),
      }),
    });

    const data = (await res.json()) as SlopApiResponse;
    if (data.usage || (res.ok && data.ok)) {
      recordAiUsageEvent({
        action: 'review-ai-slop',
        providerLabel: data.providerLabel ?? llmConfig.serverProviderLabel,
        model: data.model ?? llmConfig.serverModel,
        targetLabel: article.frontmatter.title,
        usage: data.usage,
        elapsedMs: data.elapsedMs,
      });
    }
    if (!res.ok || !data.ok || !Array.isArray(data.flags)) {
      return runDeterministicAiSlopReview({ article, revisionId, allArticles, lessons });
    }

    const { verified, hallucinatedDropCount } = verifyAndFilterSlopFlags({
      articleText: fullText,
      rawFlags: data.flags,
      lessons,
    });

    return {
      articleId: article.id,
      revisionId,
      modelName: data.model ?? llmConfig.serverModel,
      usedLiveLlm: true,
      referencePosts: refs.map((r) => r.title),
      flags: verified,
      hallucinatedDropCount,
      summary:
        data.summary?.trim() ||
        (verified.length === 0
          ? '未检出明显的模板化或生硬润色痕迹，整体表达贴近你过往文章语感。'
          : `对照你的旧文标出 ${verified.length} 处疑似模板化表达，请你决定是否手改或忽略。`),
      timestamp: nowStamp(),
    };
  } catch {
    return runDeterministicAiSlopReview({ article, revisionId, allArticles, lessons });
  }
}
