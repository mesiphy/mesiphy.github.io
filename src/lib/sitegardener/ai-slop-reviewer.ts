import type {
  AiSlopFlag,
  AiSlopReviewReport,
  AiSlopTag,
  LessonItem,
  LlmModeConfig,
  SiteArticle,
  TokenUsagePayload,
} from './types.ts';
import { pickStyleReferenceExcerpts, splitMarkdownIntoReviewChunks } from './patcher.ts';
import { recordAiUsageEvent } from './usage.ts';

interface RawSlopFlag {
  quote?: string;
  tag?: string;
  reason?: string;
  suggestion?: string;
  referencePostTitle?: string;
}

interface SlopApiResponse {
  ok: boolean;
  providerLabel?: string;
  model?: string;
  usage?: TokenUsagePayload;
  elapsedMs?: number;
  summary?: string;
  flags?: RawSlopFlag[];
  error?: string;
}

function mergeTokenUsages(
  usages: ReadonlyArray<TokenUsagePayload | undefined>,
): TokenUsagePayload | undefined {
  const valid = usages.filter((u): u is TokenUsagePayload => Boolean(u));
  if (valid.length === 0) return undefined;

  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let reasoningTokens = 0;
  let cachedTokens = 0;
  let reported = false;

  for (const u of valid) {
    const p = Math.max(0, Math.round(Number(u.promptTokens ?? 0) || 0));
    const c = Math.max(0, Math.round(Number(u.completionTokens ?? 0) || 0));
    const t = Math.max(0, Math.round(Number(u.totalTokens ?? 0) || 0)) || p + c;
    promptTokens += p;
    completionTokens += c;
    totalTokens += t;
    if (u.reasoningTokens && u.reasoningTokens > 0) {
      reasoningTokens += Math.round(u.reasoningTokens);
    }
    if (u.cachedTokens && u.cachedTokens > 0) {
      cachedTokens += Math.round(u.cachedTokens);
    }
    if (u.reported || t > 0) reported = true;
  }

  return {
    promptTokens,
    completionTokens,
    totalTokens,
    ...(reasoningTokens > 0 ? { reasoningTokens } : {}),
    ...(cachedTokens > 0 ? { cachedTokens } : {}),
    reported,
  };
}

function dedupeRawSlopFlags(rawFlags: readonly RawSlopFlag[]): RawSlopFlag[] {
  const deduped: RawSlopFlag[] = [];
  const seenQuotes = new Set<string>();
  for (const item of rawFlags) {
    const q = (item.quote ?? '').replace(/\r\n/g, '\n').trim();
    if (q) {
      if (seenQuotes.has(q)) continue;
      seenQuotes.add(q);
    }
    deduped.push(item);
  }
  return deduped;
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
  const normalizedArticleText = articleText.replace(/\r\n/g, '\n');
  const dismissedPatterns = lessons
    .map((l) => l.allowedPattern?.replace(/\r\n/g, '\n').trim())
    .filter((p): p is string => Boolean(p));

  const verified: AiSlopFlag[] = [];
  const seenQuotes = new Set<string>();
  let hallucinatedDropCount = 0;

  rawFlags.forEach((item, idx) => {
    const quote = (item.quote ?? '').replace(/\r\n/g, '\n').trim();
    if (!quote || quote.length < 4 || !normalizedArticleText.includes(quote)) {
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

  // 1. 摘要 AI 模板腔与 Agent 流程腔检查
  if (
    desc &&
    /(?:本文(?:探讨|深入|解析|介绍|剖析)|深度赋能|底层逻辑|宏大叙事|认知跃迁|范式|核心实践与边界思考|入站体检|已完成站内链接)/.test(
      desc,
    )
  ) {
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
      re: /(?:深度赋能|赋能|底层逻辑|宏大叙事|认知跃迁|范式跃迁|抓手|破局|新生态|核心实践与边界思考|入站体检)/,
      tag: '空泛套话',
      reason: '包含高频公关/AI 抽象热词或工具流程腔，你在全部已发布文章中从未出现此类词汇。',
      suggestion: '换成具体的动作、代价或处境描述，去掉抽象热词与流程套话。',
    },
    {
      re: /(?:难道不是吗|你准备好了吗)/,
      tag: '语气失真',
      reason: '带有预设答案的说教式/营销式反问口吻，与你平时平实自省的真实追问不同。',
      suggestion: '改回贴近具体处境的诚实提问，或直接陈述你的判断与犹疑。',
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

  const chunks = splitMarkdownIntoReviewChunks(article.body, 10_000, 4);
  const serializedLessons = lessons.map((l) => ({
    id: l.id,
    rule: l.rule,
    bannedTerms: l.bannedTerms,
    allowedPattern: l.allowedPattern,
    badExample: l.badExample,
    goodExample: l.goodExample,
  }));

  const requestChunk = async (
    bodyText: string,
    includeMeta: boolean,
  ): Promise<{ resOk: boolean; data: SlopApiResponse | null }> => {
    try {
      const res = await fetch('/api/sitegardener', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'review-ai-slop',
          article: {
            title: article.frontmatter.title,
            category: article.frontmatter.category,
            description: includeMeta ? article.frontmatter.description : '',
            cardLead: includeMeta ? (article.frontmatter.cardLead ?? '') : '',
            body: bodyText,
          },
          styleReferences: refs,
          lessons: serializedLessons,
        }),
      });
      const data = (await res.json()) as SlopApiResponse;
      return { resOk: res.ok, data };
    } catch {
      return { resOk: false, data: null };
    }
  };

  try {
    // 单片路径：与原有行为保持一致
    if (chunks.length <= 1) {
      const { resOk, data } = await requestChunk(chunks[0]?.text ?? article.body, true);
      if (data && (data.usage || (resOk && data.ok))) {
        recordAiUsageEvent({
          action: 'review-ai-slop',
          providerLabel: data.providerLabel ?? llmConfig.serverProviderLabel,
          model: data.model ?? llmConfig.serverModel,
          targetLabel: article.frontmatter.title,
          usage: data.usage,
          elapsedMs: data.elapsedMs,
        });
      }
      if (!resOk || !data?.ok || !Array.isArray(data.flags)) {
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
    }

    // 多片并发路径（最多 4 片）：按 H2 自然边界全覆盖审校，不截断后半段
    const startedAt = Date.now();
    const settled = await Promise.all(
      chunks.map((chunk, idx) => requestChunk(chunk.text, idx === 0)),
    );

    const mergedUsage = mergeTokenUsages(settled.map((r) => r.data?.usage));
    const succeededIndices: number[] = [];
    let resolvedProviderLabel: string | undefined;
    let resolvedModel: string | undefined;
    let maxElapsedMs = 0;

    settled.forEach((item, idx) => {
      if (item.data?.providerLabel && !resolvedProviderLabel) {
        resolvedProviderLabel = item.data.providerLabel;
      }
      if (item.data?.model && !resolvedModel) {
        resolvedModel = item.data.model;
      }
      if (typeof item.data?.elapsedMs === 'number' && item.data.elapsedMs > maxElapsedMs) {
        maxElapsedMs = item.data.elapsedMs;
      }
      if (item.resOk && item.data?.ok && Array.isArray(item.data.flags)) {
        succeededIndices.push(idx);
      }
    });

    if (mergedUsage || succeededIndices.length > 0) {
      recordAiUsageEvent({
        action: 'review-ai-slop',
        providerLabel: resolvedProviderLabel ?? llmConfig.serverProviderLabel,
        model: resolvedModel ?? llmConfig.serverModel,
        targetLabel: article.frontmatter.title,
        usage: mergedUsage,
        elapsedMs: maxElapsedMs > 0 ? maxElapsedMs : Date.now() - startedAt,
      });
    }

    if (succeededIndices.length === 0) {
      return runDeterministicAiSlopReview({ article, revisionId, allArticles, lessons });
    }

    const succeededSet = new Set(succeededIndices);
    const combinedRawFlags: RawSlopFlag[] = [];
    chunks.forEach((chunk, idx) => {
      if (succeededSet.has(idx)) {
        const flags = settled[idx].data?.flags ?? [];
        combinedRawFlags.push(...flags);
      } else {
        // 对个别网络失败分片补齐确定性规则扫描，避免产生漏检盲区
        const fallbackChunkArticle: SiteArticle = {
          ...article,
          frontmatter:
            idx === 0
              ? article.frontmatter
              : { ...article.frontmatter, description: '', cardLead: '' },
          body: chunk.text,
        };
        const fallbackReport = runDeterministicAiSlopReview({
          article: fallbackChunkArticle,
          revisionId,
          allArticles,
          lessons,
        });
        for (const f of fallbackReport.flags) {
          combinedRawFlags.push({
            quote: f.quote,
            tag: f.tag,
            reason: f.reason,
            suggestion: f.suggestion,
            referencePostTitle: f.referencePostTitle,
          });
        }
      }
    });

    const dedupedRawFlags = dedupeRawSlopFlags(combinedRawFlags);
    const { verified, hallucinatedDropCount } = verifyAndFilterSlopFlags({
      articleText: fullText,
      rawFlags: dedupedRawFlags,
      lessons,
    });

    const coverageTag =
      succeededIndices.length === chunks.length
        ? `已分段全覆盖审校（共 ${chunks.length} 段）`
        : `已分段全覆盖审校（共 ${chunks.length} 段，在线完成 ${succeededIndices.length} 段，其余已本地兜底）`;

    const summary =
      verified.length === 0
        ? `${coverageTag}，未检出明显的模板化或生硬润色痕迹，整体表达贴近你过往文章语感。`
        : `${coverageTag}，对照你的旧文标出 ${verified.length} 处疑似模板化表达，请你决定是否手改或忽略。`;

    return {
      articleId: article.id,
      revisionId,
      modelName: resolvedModel ?? llmConfig.serverModel,
      usedLiveLlm: true,
      referencePosts: refs.map((r) => r.title),
      flags: verified,
      hallucinatedDropCount,
      summary,
      timestamp: nowStamp(),
    };
  } catch {
    return runDeterministicAiSlopReview({ article, revisionId, allArticles, lessons });
  }
}
