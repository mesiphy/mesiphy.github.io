import type {
  CrossPostCandidateSection,
  CrossPostInsight,
  CrossPostRelation,
  CrossPostReport,
  GuardrailConfig,
  LessonItem,
  LlmModeConfig,
  MemoryRecord,
  SiteArticle,
  TokenUsagePayload,
} from './types.ts';
import { extractH2Headings, getTodayIsoDate, verifyProposalWithGuardrails } from './guardrails.ts';
import { splitMarkdownIntoReviewChunks } from './patcher.ts';
import { recordAiUsageEvent } from './usage.ts';

interface RawCrossPostInsight {
  relation?: string;
  draftQuote?: string;
  pastSlug?: string;
  pastAnchor?: string;
  pastQuote?: string;
  analysis?: string;
  forwardNote?: string;
  backwardNote?: string;
}

interface CrossPostApiResponse {
  ok: boolean;
  providerLabel?: string;
  model?: string;
  usage?: TokenUsagePayload;
  elapsedMs?: number;
  summary?: string;
  insights?: RawCrossPostInsight[];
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

function dedupeRawCrossPostInsights(
  rawInsights: readonly RawCrossPostInsight[],
): RawCrossPostInsight[] {
  const deduped: RawCrossPostInsight[] = [];
  const seenKeys = new Set<string>();
  for (const item of rawInsights) {
    const draftQuote = (item.draftQuote ?? '').replace(/\r\n/g, '\n').trim();
    const pastSlug = (item.pastSlug ?? '').trim();
    if (draftQuote && pastSlug) {
      const key = `${draftQuote}::${pastSlug}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
    }
    deduped.push(item);
  }
  return deduped;
}

const STOP_WORDS = new Set([
  '我们', '他们', '自己', '一个', '一种', '这个', '那个', '什么', '为什么', '因为', '所以',
  '如果', '但是', '不过', '已经', '可以', '应该', '可能', '或者', '还是', '就是', '不是',
  '没有', '不会', '不能', '时候', '事情', '问题', '方式', '过程', '结果', '本文', '文章',
]);

function nowStamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

/** 轻量中英文概念词抽取（零依赖，供跨篇章节召回打分） */
function extractConceptTokens(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, ' ');

  // 英文技术/核心词
  for (const m of clean.matchAll(/\b[A-Za-z][A-Za-z0-9_-]{2,18}\b/g)) {
    const token = m[0].toLowerCase();
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  // 中文 2~3 字实词 bigram（过滤常见停用词）
  for (const seg of clean.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const run = seg[0];
    for (let i = 0; i <= run.length - 2; i++) {
      const bi = run.slice(i, i + 2);
      if (!STOP_WORDS.has(bi)) {
        counts.set(bi, (counts.get(bi) ?? 0) + 1);
      }
    }
  }
  return counts;
}

/** 将一篇文章按 H2 切分为章节片段（保留真实锚点与章节正文，跳过围栏代码块内的 ## 注释行） */
function splitArticleByH2(article: SiteArticle): Array<{ heading: string; anchor: string; text: string }> {
  const headings = extractH2Headings(article.body);
  const lines = article.body.replace(/\r\n/g, '\n').split('\n');
  if (headings.length === 0) {
    return [{ heading: article.frontmatter.title, anchor: '', text: article.body.trim() }];
  }

  const sections: Array<{ heading: string; anchor: string; text: string }> = [];
  let currentIdx = -1;
  let buffer: string[] = [];
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (fenceChar) {
      const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      if (currentIdx >= 0) buffer.push(line);
      continue;
    }

    const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (openMatch) {
      const ch = openMatch[1][0] as '`' | '~';
      const info = trimmed.slice(openMatch[1].length);
      if (ch === '~' || !info.includes('`')) {
        fenceChar = ch;
        fenceLen = openMatch[1].length;
        if (currentIdx >= 0) buffer.push(line);
        continue;
      }
    }

    if (/^##\s+/.test(line)) {
      if (currentIdx >= 0) {
        sections.push({
          heading: headings[currentIdx]?.text ?? '',
          anchor: headings[currentIdx]?.id ?? '',
          text: buffer.join('\n').trim(),
        });
      }
      currentIdx++;
      buffer = [];
    } else if (currentIdx >= 0) {
      buffer.push(line);
    }
  }
  if (currentIdx >= 0) {
    sections.push({
      heading: headings[currentIdx]?.text ?? '',
      anchor: headings[currentIdx]?.id ?? '',
      text: buffer.join('\n').trim(),
    });
  }
  return sections.filter((s) => s.text.length >= 40);
}

/**
 * 确定性跨篇候选章节召回器：
 * 结合共享标签、同栏目、概念词重叠，从全站已发布文章中精准召回 Top N 最相关历史章节，
 * 避免向模型盲塞 200KB 全站正文。
 */
export function retrieveRelatedPostSections(params: {
  article: SiteArticle;
  allArticles: readonly SiteArticle[];
  maxMatches?: number;
}): CrossPostCandidateSection[] {
  const { article, allArticles, maxMatches = 4 } = params;
  const published = allArticles.filter(
    (a) => a.location === 'published' && a.id !== article.id && a.slug !== article.slug,
  );
  if (published.length === 0) return [];

  const draftTokens = extractConceptTokens(
    `${article.frontmatter.title} ${article.frontmatter.description} ${article.body}`,
  );
  const topDraftTerms = [...draftTokens.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60)
    .map(([t]) => t);

  const bestPerArticle: CrossPostCandidateSection[] = [];

  for (const past of published) {
    const sharedTags = article.frontmatter.tags.filter((t) => past.frontmatter.tags.includes(t));
    const catBonus = article.frontmatter.category === past.frontmatter.category ? 2 : 0;
    const tagBonus = sharedTags.length * 6;

    const sections = splitArticleByH2(past);
    let bestSec: CrossPostCandidateSection | null = null;

    for (const sec of sections) {
      const secText = `${past.frontmatter.title} ${sec.heading} ${sec.text}`;
      let overlap = 0;
      for (const term of topDraftTerms) {
        if (secText.includes(term)) {
          overlap += term.length >= 3 ? 2 : 1;
        }
      }
      const score = tagBonus + catBonus + overlap;
      if (!bestSec || score > bestSec.score) {
        bestSec = {
          articleId: past.id,
          slug: past.slug,
          title: past.frontmatter.title,
          date: past.frontmatter.date,
          category: past.frontmatter.category,
          anchor: sec.anchor,
          sectionHeading: sec.heading,
          excerpt: sec.text.slice(0, 750),
          sharedTags,
          score,
        };
      }
    }

    if (bestSec && bestSec.score >= 8) {
      bestPerArticle.push(bestSec);
    }
  }

  return bestPerArticle.sort((a, b) => b.score - a.score).slice(0, maxMatches);
}

export interface ProactiveCrossPostHint {
  articleId: string;
  articleTitle: string;
  relatedTitles: string[];
  sharedTopics: string[];
  topScore: number;
  cachedInsightCount?: number;
}

/**
 * PA 主动提醒候选提取：
 * 为待发布草稿提供零延迟跨篇关联线索（若该稿已全部标为已知差异/处理完毕则静默不打扰）。
 */
export function detectProactiveCrossPostHints(params: {
  articles: readonly SiteArticle[];
  memoryLog: readonly MemoryRecord[];
  cachedReports: Record<string, CrossPostReport>;
}): ProactiveCrossPostHint[] {
  const { articles, memoryLog, cachedReports } = params;
  const drafts = articles.filter((a) => a.location === 'inbox');
  const hints: ProactiveCrossPostHint[] = [];

  for (const draft of drafts) {
    const dismissedAll = memoryLog.some(
      (m) => m.proposalKey === `crosspost:${draft.id}` && m.decision === 'dismissed',
    );
    if (dismissedAll) continue;

    const cached = cachedReports[draft.id];
    if (cached) {
      const openInsights = cached.insights.filter((i) => i.status === 'open');
      if (openInsights.length === 0) continue;
      hints.push({
        articleId: draft.id,
        articleTitle: draft.frontmatter.title,
        relatedTitles: [...new Set(openInsights.map((i) => i.pastTitle))].slice(0, 2),
        sharedTopics: [...new Set(openInsights.map((i) => relationLabel(i.relation)))],
        topScore: 99,
        cachedInsightCount: openInsights.length,
      });
      continue;
    }

    const candidates = retrieveRelatedPostSections({
      article: draft,
      allArticles: articles,
      maxMatches: 3,
    });
    if (candidates.length === 0 || candidates[0].score < 12) continue;

    const sharedTags = [...new Set(candidates.flatMap((c) => c.sharedTags))].slice(0, 2);
    hints.push({
      articleId: draft.id,
      articleTitle: draft.frontmatter.title,
      relatedTitles: candidates.slice(0, 2).map((c) => c.title),
      sharedTopics: sharedTags.length > 0 ? sharedTags : [draft.frontmatter.category || '历史旧文'],
      topScore: candidates[0].score,
    });
  }

  return hints.sort((a, b) => b.topScore - a.topScore).slice(0, 2);
}

export function relationLabel(rel: CrossPostRelation): string {
  if (rel === 'evolution') return '观点演进';
  if (rel === 'tension') return '观点张力';
  return '双向关联';
}

function normalizeRelation(raw?: string): CrossPostRelation {
  if (raw === 'evolution' || raw === 'tension' || raw === 'backlink') return raw;
  return 'evolution';
}

/**
 * 双端原句与锚点硬校验（Attribution by Construction）：
 * 强制校验新稿原句、旧文 slug、旧文原句、旧文锚点全部真实存在，杜绝幻觉碰瓷矛盾。
 */
export function verifyCrossPostInsights(params: {
  article: SiteArticle;
  allArticles: readonly SiteArticle[];
  rawInsights: ReadonlyArray<{
    relation?: string;
    draftQuote?: string;
    pastSlug?: string;
    pastAnchor?: string;
    pastQuote?: string;
    analysis?: string;
    forwardNote?: string;
    backwardNote?: string;
  }>;
  memoryLog: readonly MemoryRecord[];
}): { verified: CrossPostInsight[]; hallucinatedDropCount: number } {
  const { article, allArticles, rawInsights, memoryLog } = params;
  const normalizeEol = (text: string) => text.replace(/\r\n/g, '\n');
  const draftFull = normalizeEol(`${article.frontmatter.description}\n${article.body}`);
  const published = allArticles.filter((a) => a.location === 'published');
  const verified: CrossPostInsight[] = [];
  const seen = new Set<string>();
  let hallucinatedDropCount = 0;

  rawInsights.forEach((item, idx) => {
    const draftQuote = normalizeEol(item.draftQuote ?? '').trim();
    const pastQuote = normalizeEol(item.pastQuote ?? '').trim();
    const pastSlug = (item.pastSlug ?? '').trim();
    if (draftQuote.length < 6 || pastQuote.length < 6 || !pastSlug) {
      hallucinatedDropCount++;
      return;
    }
    const past = published.find((a) => a.slug === pastSlug || a.id === pastSlug);
    if (!past) {
      hallucinatedDropCount++;
      return;
    }
    const pastFull = normalizeEol(`${past.frontmatter.description}\n${past.body}`);
    if (!draftFull.includes(draftQuote) || !pastFull.includes(pastQuote)) {
      hallucinatedDropCount++;
      return;
    }

    const rawAnchor = (item.pastAnchor ?? '').replace(/^#/, '').trim();
    const validAnchor =
      rawAnchor && past.originalAnchors.includes(rawAnchor)
        ? rawAnchor
        : past.originalAnchors[0] || undefined;

    const pairKey = `${past.id}::${draftQuote.slice(0, 24)}`;
    if (seen.has(pairKey)) return;
    seen.add(pairKey);

    const dismissedPair = memoryLog.some(
      (m) => m.proposalKey === `crosspost-pair:${article.id}:${past.id}` && m.decision === 'dismissed',
    );
    if (dismissedPair) return;

    verified.push({
      id: `cp-${Date.now().toString(36)}-${idx}`,
      relation: normalizeRelation(item.relation),
      draftQuote,
      pastArticleId: past.id,
      pastSlug: past.slug,
      pastTitle: past.frontmatter.title,
      pastDate: past.frontmatter.date,
      pastAnchor: validAnchor,
      pastQuote,
      analysis: (item.analysis ?? '').trim() || '两篇文章在同一问题上存在前后呼应，可评估是否建立关联。',
      forwardNote: item.forwardNote?.trim() || undefined,
      backwardNote: item.backwardNote?.trim() || undefined,
      status: 'open',
    });
  });

  return { verified, hallucinatedDropCount };
}

/** 离线或模型不可用时的跨篇对照确定性兜底 */
export function buildDeterministicCrossPostReport(params: {
  article: SiteArticle;
  revisionId: string;
  allArticles: readonly SiteArticle[];
  memoryLog: readonly MemoryRecord[];
}): CrossPostReport {
  const { article, revisionId, allArticles, memoryLog } = params;
  const candidates = retrieveRelatedPostSections({ article, allArticles, maxMatches: 3 });

  const draftParas = article.body
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 20 && !p.startsWith('#') && !p.startsWith('!['));
  const draftSample = draftParas[0]?.split(/(?<=[。！？])/)[0]?.trim() || article.frontmatter.title;

  const rawInsights = candidates.slice(0, 2).map((cand) => {
    const pastSentence =
      cand.excerpt
        .split(/(?<=[。！？])/)
        .map((s) => s.trim())
        .find((s) => s.length >= 12 && !s.startsWith('#')) ?? cand.excerpt.slice(0, 80);
    return {
      relation: cand.sharedTags.length >= 2 ? 'evolution' : 'backlink',
      draftQuote: draftSample,
      pastSlug: cand.slug,
      pastAnchor: cand.anchor,
      pastQuote: pastSentence,
      analysis: `本文与你此前发布的《${cand.title}》（${cand.date}）共享「${cand.sharedTags.join('、') || cand.category}」脉络，可对照「${cand.sectionHeading}」评估是否呼应演进或互挂延伸链接。`,
      forwardNote: `可结合早先的思考见[${cand.title} · ${cand.sectionHeading}](/posts/${cand.slug}/${cand.anchor ? `#${cand.anchor}` : ''})。`,
      backwardNote: `延伸思考见新篇[${article.frontmatter.title}](/posts/${article.slug}/)。`,
    };
  });

  const { verified, hallucinatedDropCount } = verifyCrossPostInsights({
    article,
    allArticles,
    rawInsights,
    memoryLog,
  });

  return {
    articleId: article.id,
    revisionId,
    checkedPastTitles: candidates.map((c) => c.title),
    insights: verified,
    hallucinatedDropCount,
    summary:
      verified.length === 0
        ? '在已发布旧文中未发现需要特别呼应的显著观点张力或断链。'
        : `对照已发布旧文定位到 ${verified.length} 处高相关跨篇脉络，可一键生成新旧文章双向呼应补丁或标记已知差异。`,
    modelName: 'deterministic-crosspost-matcher',
    usedLiveLlm: false,
    timestamp: nowStamp(),
  };
}

/**
 * 跨文章「观点演进 / 张力 / 双向关联」对照引擎：
 * 阶段 1 确定性召回 Top 4 相关真实旧文章节 → 阶段 2 Agent 对抗式研判 → 阶段 3 双端原句与锚点逐字反查防幻觉。
 */
export async function runCrossPostCheck(params: {
  article: SiteArticle;
  revisionId: string;
  allArticles: readonly SiteArticle[];
  memoryLog: readonly MemoryRecord[];
  llmConfig: LlmModeConfig;
}): Promise<CrossPostReport> {
  const { article, revisionId, allArticles, memoryLog, llmConfig } = params;
  const candidates = retrieveRelatedPostSections({ article, allArticles, maxMatches: 4 });

  if (candidates.length === 0) {
    return {
      articleId: article.id,
      revisionId,
      checkedPastTitles: [],
      insights: [],
      hallucinatedDropCount: 0,
      summary: '在当前已发布文章中未检索到强相关的历史章节。',
      modelName: llmConfig.serverModel || 'deterministic-crosspost-matcher',
      usedLiveLlm: false,
      timestamp: nowStamp(),
    };
  }

  const shouldTryLive =
    (llmConfig.mode === 'auto' && llmConfig.serverAvailable) ||
    (llmConfig.mode === 'custom' && llmConfig.customApiKey.trim().length > 0);

  if (!shouldTryLive) {
    return buildDeterministicCrossPostReport({ article, revisionId, allArticles, memoryLog });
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

  const serializedCandidates = candidates.map((c) => ({
    slug: c.slug,
    title: c.title,
    date: c.date,
    category: c.category,
    anchor: c.anchor,
    sectionHeading: c.sectionHeading,
    excerpt: c.excerpt,
    sharedTags: c.sharedTags,
  }));

  const requestChunk = async (
    bodyText: string,
    includeDescription: boolean,
  ): Promise<{ resOk: boolean; data: CrossPostApiResponse | null }> => {
    try {
      const res = await fetch('/api/sitegardener', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'cross-post-check',
          article: {
            slug: article.slug,
            title: article.frontmatter.title,
            date: article.frontmatter.date,
            category: article.frontmatter.category,
            tags: article.frontmatter.tags,
            description: includeDescription ? article.frontmatter.description : '',
            body: bodyText,
          },
          candidates: serializedCandidates,
        }),
      });
      const data = (await res.json()) as CrossPostApiResponse;
      return { resOk: res.ok, data };
    } catch {
      return { resOk: false, data: null };
    }
  };

  try {
    const chunks =
      article.body.length > 12_000
        ? splitMarkdownIntoReviewChunks(article.body, 10_000, 3)
        : [
            {
              index: 0,
              heading: '全文',
              startOffset: 0,
              endOffset: article.body.length,
              text: article.body,
            },
          ];

    // 单片路径：<= 12,000 字保持原有行为
    if (chunks.length <= 1) {
      const { resOk, data } = await requestChunk(chunks[0]?.text ?? article.body, true);
      if (data && (data.usage || (resOk && data.ok))) {
        recordAiUsageEvent({
          action: 'cross-post-check',
          providerLabel: data.providerLabel ?? llmConfig.serverProviderLabel,
          model: data.model ?? llmConfig.serverModel,
          targetLabel: article.frontmatter.title,
          usage: data.usage,
          elapsedMs: data.elapsedMs,
        });
      }
      if (!resOk || !data?.ok || !Array.isArray(data.insights)) {
        return buildDeterministicCrossPostReport({ article, revisionId, allArticles, memoryLog });
      }

      const { verified, hallucinatedDropCount } = verifyCrossPostInsights({
        article,
        allArticles,
        rawInsights: data.insights,
        memoryLog,
      });

      return {
        articleId: article.id,
        revisionId,
        checkedPastTitles: candidates.map((c) => c.title),
        insights: verified,
        hallucinatedDropCount,
        summary:
          data.summary?.trim() ||
          (verified.length === 0
            ? '对照相关历史文章未发现明显的观点冲突或遗漏关联。'
            : `对照 ${candidates.length} 篇相关旧文识别出 ${verified.length} 处真实跨篇演进与关联线索（双端原句已核验）。`),
        modelName: data.model ?? llmConfig.serverModel,
        usedLiveLlm: true,
        timestamp: nowStamp(),
      };
    }

    // 多片并发路径（最多 3 片）：长文按 H2 自然边界分片并发对照，不截断后半段
    const startedAt = Date.now();
    const settled = await Promise.all(
      chunks.map((chunk, idx) => requestChunk(chunk.text, idx === 0)),
    );

    const mergedUsage = mergeTokenUsages(settled.map((r) => r.data?.usage));
    const succeeded: CrossPostApiResponse[] = [];
    let resolvedProviderLabel: string | undefined;
    let resolvedModel: string | undefined;
    let maxElapsedMs = 0;

    for (const item of settled) {
      if (item.data?.providerLabel && !resolvedProviderLabel) {
        resolvedProviderLabel = item.data.providerLabel;
      }
      if (item.data?.model && !resolvedModel) {
        resolvedModel = item.data.model;
      }
      if (typeof item.data?.elapsedMs === 'number' && item.data.elapsedMs > maxElapsedMs) {
        maxElapsedMs = item.data.elapsedMs;
      }
      if (item.resOk && item.data?.ok && Array.isArray(item.data.insights)) {
        succeeded.push(item.data);
      }
    }

    if (mergedUsage || succeeded.length > 0) {
      recordAiUsageEvent({
        action: 'cross-post-check',
        providerLabel: resolvedProviderLabel ?? llmConfig.serverProviderLabel,
        model: resolvedModel ?? llmConfig.serverModel,
        targetLabel: article.frontmatter.title,
        usage: mergedUsage,
        elapsedMs: maxElapsedMs > 0 ? maxElapsedMs : Date.now() - startedAt,
      });
    }

    if (succeeded.length === 0) {
      return buildDeterministicCrossPostReport({ article, revisionId, allArticles, memoryLog });
    }

    const mergedRawInsights = dedupeRawCrossPostInsights(
      succeeded.flatMap((res) => res.insights ?? []),
    );

    const { verified, hallucinatedDropCount } = verifyCrossPostInsights({
      article,
      allArticles,
      rawInsights: mergedRawInsights,
      memoryLog,
    });

    const coverageTag =
      succeeded.length === chunks.length
        ? `已分段全覆盖对照（共 ${chunks.length} 段）`
        : `已分段对照（完成 ${succeeded.length}/${chunks.length} 段）`;

    const summary =
      verified.length === 0
        ? `${coverageTag}，对照 ${candidates.length} 篇相关旧文未发现明显的观点冲突或遗漏关联。`
        : `${coverageTag}，对照 ${candidates.length} 篇相关旧文识别出 ${verified.length} 处真实跨篇演进与关联线索（双端原句已核验）。`;

    return {
      articleId: article.id,
      revisionId,
      checkedPastTitles: candidates.map((c) => c.title),
      insights: verified,
      hallucinatedDropCount,
      summary,
      modelName: resolvedModel ?? llmConfig.serverModel,
      usedLiveLlm: true,
      timestamp: nowStamp(),
    };
  } catch {
    return buildDeterministicCrossPostReport({ article, revisionId, allArticles, memoryLog });
  }
}

/**
 * 双向联动补丁生成器（Bidirectional Patch with Guardrail Verification）：
 * - 在当前新稿的 draftQuote 所在段尾补充对旧文精确 #锚点 的呼应链接；
 * - 若 mode === 'both'，同步在对应历史旧文的 pastQuote 所在段尾追加克制的反向延伸注记；
 * - 旧文补丁严格遵守不可变发布日期（保 date、写 updated）与 H2 锚点护栏校验！
 */
export function buildCrossPostLinkPatches(params: {
  draftArticle: SiteArticle;
  pastArticle: SiteArticle;
  insight: CrossPostInsight;
  mode: 'both' | 'forward-only';
  allArticles: readonly SiteArticle[];
  guardrails: GuardrailConfig;
  lessons: readonly LessonItem[];
}): {
  draftResult: {
    body: string;
    frontmatter: SiteArticle['frontmatter'];
    passed: boolean;
    checks: ReturnType<typeof verifyProposalWithGuardrails>['checks'];
    violations: ReturnType<typeof verifyProposalWithGuardrails>['violations'];
  };
  pastResult?: {
    body: string;
    frontmatter: SiteArticle['frontmatter'];
    passed: boolean;
    checks: ReturnType<typeof verifyProposalWithGuardrails>['checks'];
    violations: ReturnType<typeof verifyProposalWithGuardrails>['violations'];
  };
} {
  const { draftArticle, pastArticle, insight, mode, allArticles, guardrails, lessons } = params;
  const pastHref = `/posts/${pastArticle.slug}/${insight.pastAnchor ? `#${insight.pastAnchor}` : ''}`;
  const draftHref = `/posts/${draftArticle.slug}/`;

  const appendNoteAfterQuote = (body: string, quote: string, note: string): string => {
    const normQuote = quote.replace(/\r\n/g, '\n');
    const paras = body.replace(/\r\n/g, '\n').split(/\n\s*\n/);
    const idx = paras.findIndex((p) => p.includes(normQuote));
    if (idx === -1) return `${body.trimEnd()}\n\n${note}`;
    if (paras[idx].includes(note)) return body;
    paras[idx] = `${paras[idx].trimEnd()}\n\n> ${note}`;
    return paras.join('\n\n');
  };

  const forwardLine =
    insight.forwardNote && insight.forwardNote.includes(`/posts/${pastArticle.slug}`)
      ? insight.forwardNote
      : `${insight.forwardNote ? `${insight.forwardNote.replace(/[。.]$/, '')}，` : ''}前文对照见[${pastArticle.frontmatter.title}](${pastHref})。`;

  const nextDraftBody = appendNoteAfterQuote(draftArticle.body, insight.draftQuote, forwardLine);
  const nextDraftFm = { ...draftArticle.frontmatter, tags: [...draftArticle.frontmatter.tags] };
  const draftCheck = verifyProposalWithGuardrails({
    original: draftArticle,
    proposedFrontmatter: nextDraftFm,
    proposedBody: nextDraftBody,
    allArticles,
    guardrails,
    lessons,
    category: draftArticle.location === 'inbox' ? 'inbox-promotion' : 'link-integrity',
  });

  if (mode === 'forward-only') {
    return {
      draftResult: {
        body: nextDraftBody,
        frontmatter: nextDraftFm,
        passed: draftCheck.passed,
        checks: draftCheck.checks,
        violations: draftCheck.violations,
      },
    };
  }

  const backwardLine =
    insight.backwardNote && insight.backwardNote.includes(`/posts/${draftArticle.slug}`)
      ? insight.backwardNote
      : `${insight.backwardNote ? `${insight.backwardNote.replace(/[。.]$/, '')}，` : ''}后续演进见[${draftArticle.frontmatter.title}](${draftHref})。`;

  const nextPastBody = appendNoteAfterQuote(pastArticle.body, insight.pastQuote, backwardLine);
  // 严格保护已发布旧文原 date，仅更新 updated
  const nextPastFm = {
    ...pastArticle.frontmatter,
    tags: [...pastArticle.frontmatter.tags],
    updated: getTodayIsoDate(),
  };
  // 允许指向即将发布的新稿 slug（将新稿视为已规划路径参与校验）
  const virtualPublishedAll = allArticles.map((a) =>
    a.id === draftArticle.id ? { ...a, location: 'published' as const } : a,
  );
  const pastCheck = verifyProposalWithGuardrails({
    original: pastArticle,
    proposedFrontmatter: nextPastFm,
    proposedBody: nextPastBody,
    allArticles: virtualPublishedAll,
    guardrails,
    lessons,
    category: 'link-integrity',
  });

  return {
    draftResult: {
      body: nextDraftBody,
      frontmatter: nextDraftFm,
      passed: draftCheck.passed,
      checks: draftCheck.checks,
      violations: draftCheck.violations,
    },
    pastResult: {
      body: nextPastBody,
      frontmatter: nextPastFm,
      passed: pastCheck.passed,
      checks: pastCheck.checks,
      violations: pastCheck.violations,
    },
  };
}
