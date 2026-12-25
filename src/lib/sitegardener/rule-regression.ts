import type {
  LessonItem,
  LlmModeConfig,
  RuleRegressionHit,
  RuleRegressionReport,
  RuleRegressionVerdict,
  SiteArticle,
  TaskCategory,
  TokenUsagePayload,
} from './types.ts';
import { recordAiUsageEvent } from './usage.ts';

interface RuleRegressionApiResponse {
  ok: boolean;
  providerLabel?: string;
  model?: string;
  usage?: TokenUsagePayload;
  elapsedMs?: number;
  report?: {
    verdict?: string;
    summary?: string;
    conflictWithLessonIds?: string[];
    conflictReason?: string;
    falsePositiveHits?: Array<{
      articleId?: string;
      articleTitle?: string;
      location?: string;
      quote?: string;
      reason?: string;
    }>;
    narrowedRuleSuggestion?: string;
    narrowedScopeSuggestion?: string;
    narrowedBannedTerms?: string[];
  };
  error?: string;
}

function nowStamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

/** 从自然语言规则中提取用户显式提到的禁用词/引号短语 */
export function extractCandidateTermsFromRule(rule: string): string[] {
  const terms: string[] = [];
  const quoted = rule.match(/[「『"“‘]([^」』"”’]{1,18})[」』"”’]/g) ?? [];
  for (const q of quoted) {
    const inner = q.slice(1, -1);
    // 仅按顿号/逗号/斜杠切分枚举项，不按空格拆碎「随着 AI 发展」等中英文完整短语
    for (const part of inner.split(/[、，,/]+/)) {
      const clean = part.trim();
      if (clean.length >= 2 && clean.length <= 16) terms.push(clean);
    }
  }
  const verbMatch = rule.match(/(?:禁用|不要用|别用|避免使用|去掉)\s*([^\s，。；！？]{2,14})/g) ?? [];
  for (const seg of verbMatch) {
    const tail = seg
      .replace(/^(?:禁用|不要用|别用|避免使用|去掉)\s*/, '')
      .replace(/(?:等词|这类词|一词|这个词|之类的|等表达).*$/, '')
      .trim();
    for (const part of tail.split(/[、，,/和与]+/)) {
      const clean = part.replace(/[「」『』"“”]/g, '').trim();
      if (clean.length >= 2 && clean.length <= 10 && !/^(?:反问句|长句|短段|黑话|套话|公关腔)$/.test(clean)) {
        terms.push(clean);
      }
    }
  }
  return [...new Set(terms)];
}

/** 提取包含目标词的完整自然句，用于精确展示误伤上下文 */
function extractSentenceContaining(text: string, needle: string): string {
  const sentences = text
    .replace(/\r\n/g, '\n')
    .split(/(?<=[。！？!?\n])/)
    .map((s) => s.trim())
    .filter(Boolean);
  const found = sentences.find((s) => s.includes(needle));
  if (found) return found.slice(0, 140);
  const idx = text.indexOf(needle);
  if (idx === -1) return needle;
  const start = Math.max(0, idx - 24);
  const end = Math.min(text.length, idx + needle.length + 40);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

export interface DeterministicRuleScanResult {
  goldenCount: number;
  extractedTerms: string[];
  descriptionHits: RuleRegressionHit[];
  bodyHits: RuleRegressionHit[];
  structuralHints: RuleRegressionHit[];
}

/**
 * 阶段 1 · 确定性黄金集预筛：
 * 以作者已发布的真实线上文章（如 15 篇近 7 万字真文章）为零成本 Golden Set，
 * 毫秒级扫出显式词项命中（区分摘要与正文）及常见句式特征命中，作为硬事实喂给阶段 2 的 Agent 试跑回测。
 */
export function scanRuleAgainstGoldenCorpus(params: {
  candidateRule: string;
  explicitTerms?: readonly string[];
  publishedArticles: readonly SiteArticle[];
}): DeterministicRuleScanResult {
  const { candidateRule, explicitTerms = [], publishedArticles } = params;
  const golden = publishedArticles.filter((a) => a.location === 'published');
  const extractedTerms = [
    ...new Set([...explicitTerms.map((t) => t.trim()).filter(Boolean), ...extractCandidateTermsFromRule(candidateRule)]),
  ];

  const descriptionHits: RuleRegressionHit[] = [];
  const bodyHits: RuleRegressionHit[] = [];
  const structuralHints: RuleRegressionHit[] = [];

  for (const art of golden) {
    const desc = art.frontmatter.description.trim();
    const cleanBody = art.body.replace(/```[\s\S]*?```/g, '');

    for (const term of extractedTerms) {
      if (desc && desc.includes(term)) {
        descriptionHits.push({
          articleId: art.id,
          articleTitle: art.frontmatter.title,
          location: 'description',
          quote: extractSentenceContaining(desc, term),
          reason: `已发布文章摘要自然使用了「${term}」`,
          verifiedInText: true,
        });
      }
      if (cleanBody.includes(term)) {
        bodyHits.push({
          articleId: art.id,
          articleTitle: art.frontmatter.title,
          location: 'body',
          quote: extractSentenceContaining(cleanBody, term),
          reason: `已发布文章正文自然使用了「${term}」`,
          verifiedInText: true,
        });
      }
    }

    // 针对一刀切禁用问句类规则提前抽取真实旧文反例供 Agent 研判（若规则明确允许/保留真实追问则不误触发）
    const bansQuestionsBroadly =
      /(?:禁用|禁止|不要用|别用|避免使用|少用|去掉)[^，。；\n]{0,12}(?:反问|问句|疑问句)/.test(
        candidateRule,
      ) && !/(?:允许|保留|豁免)[^，。；\n]{0,24}(?:追问|问句|自省)/.test(candidateRule);
    if (bansQuestionsBroadly) {
      const qSentence = cleanBody
        .split(/(?<=[？?])/)
        .map((s) => s.replace(/^[\s\S]*\n/, '').trim())
        .find((s) => s.endsWith('？') && s.length >= 8 && s.length <= 90 && !s.startsWith('#'));
      if (qSentence && structuralHints.length < 4) {
        structuralHints.push({
          articleId: art.id,
          articleTitle: art.frontmatter.title,
          location: 'body',
          quote: qSentence,
          reason: '作者在已发布文章中自然使用了设问/追问推进思考',
          verifiedInText: true,
        });
      }
    }
  }

  return {
    goldenCount: golden.length,
    extractedTerms,
    descriptionHits,
    bodyHits,
    structuralHints,
  };
}

/** 从 15 篇真旧文中挑选 4 篇最具代表性的黄金样本给 Agent 亲自试跑回测 */
function pickGoldenReplaySamples(
  publishedArticles: readonly SiteArticle[],
  scan: DeterministicRuleScanResult,
): Array<{
  articleId: string;
  title: string;
  category: string;
  description: string;
  excerpt: string;
}> {
  const golden = publishedArticles.filter((a) => a.location === 'published');
  const hitIds = new Set([
    ...scan.descriptionHits.map((h) => h.articleId),
    ...scan.bodyHits.map((h) => h.articleId),
    ...scan.structuralHints.map((h) => h.articleId),
  ]);

  const prioritized = [
    ...golden.filter((a) => hitIds.has(a.id)),
    ...golden.filter((a) => !hitIds.has(a.id)),
  ];

  // 尽量覆盖 格物 / 论世 / 观心 三脉，共选 4 篇（总长可控、响应快）
  const selected: SiteArticle[] = [];
  const usedCats = new Set<string>();
  for (const art of prioritized) {
    if (selected.length >= 4) break;
    if (selected.length < 3 && !usedCats.has(art.frontmatter.category)) {
      selected.push(art);
      usedCats.add(art.frontmatter.category);
    }
  }
  for (const art of prioritized) {
    if (selected.length >= 4) break;
    if (!selected.includes(art)) selected.push(art);
  }

  return selected.map((art) => {
    const paras = art.body
      .replace(/\r\n/g, '\n')
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p && !p.startsWith('#') && !p.startsWith('![') && !p.startsWith('```'));
    const excerpt = [paras[0], paras[1], paras[Math.floor(paras.length / 2)], paras.at(-1)]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 700);
    return {
      articleId: art.id,
      title: art.frontmatter.title,
      category: art.frontmatter.category,
      description: art.frontmatter.description,
      excerpt,
    };
  });
}

/** 确定性逐字核验：Agent 举出的每一句「会误伤的旧文原句」必须真实存在于该文章原文 */
export function verifyRuleRegressionHits(params: {
  rawHits: ReadonlyArray<{
    articleId?: string;
    articleTitle?: string;
    location?: string;
    quote?: string;
    reason?: string;
  }>;
  publishedArticles: readonly SiteArticle[];
}): { verified: RuleRegressionHit[]; hallucinatedDropCount: number } {
  const { rawHits, publishedArticles } = params;
  const verified: RuleRegressionHit[] = [];
  const seen = new Set<string>();
  let hallucinatedDropCount = 0;

  for (const item of rawHits) {
    const quote = (item.quote ?? '').trim();
    if (!quote || quote.length < 4) {
      hallucinatedDropCount++;
      continue;
    }
    const target = publishedArticles.find(
      (a) =>
        a.location === 'published' &&
        (a.id === item.articleId ||
          a.frontmatter.title === item.articleTitle ||
          a.frontmatter.description.includes(quote) ||
          a.body.includes(quote)),
    );
    if (!target) {
      hallucinatedDropCount++;
      continue;
    }
    const inDesc = target.frontmatter.description.includes(quote);
    const inBody = target.body.includes(quote);
    if (!inDesc && !inBody) {
      hallucinatedDropCount++;
      continue;
    }
    const key = `${target.id}::${quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    verified.push({
      articleId: target.id,
      articleTitle: target.frontmatter.title,
      location: inDesc ? 'description' : 'body',
      quote,
      reason: (item.reason ?? '').trim() || '若严格执行该新规则，可能误判作者原有自然表达。',
      verifiedInText: true,
    });
  }

  return { verified, hallucinatedDropCount };
}

function normalizeVerdict(raw?: string): RuleRegressionVerdict {
  if (raw === 'pass' || raw === 'narrow' || raw === 'conflict') return raw;
  return 'narrow';
}

function normalizeScope(raw?: string): TaskCategory | 'global' | undefined {
  if (
    raw === 'global' ||
    raw === 'voice-polish' ||
    raw === 'link-integrity' ||
    raw === 'metadata-schema' ||
    raw === 'inbox-promotion'
  ) {
    return raw;
  }
  return undefined;
}

/** 离线或模型不可用时的规则回归兜底报告 */
export function buildDeterministicRuleRegression(params: {
  candidateRule: string;
  scope: TaskCategory | 'global';
  explicitTerms?: readonly string[];
  existingLessons: readonly LessonItem[];
  publishedArticles: readonly SiteArticle[];
}): RuleRegressionReport {
  const { candidateRule, scope, explicitTerms, existingLessons, publishedArticles } = params;
  const scan = scanRuleAgainstGoldenCorpus({ candidateRule, explicitTerms, publishedArticles });

  // 检查是否与已有豁免（allowedPattern）直接冲突
  const conflictingLessons = existingLessons.filter(
    (l) =>
      l.allowedPattern &&
      scan.extractedTerms.some((t) => l.allowedPattern!.includes(t) || t.includes(l.allowedPattern!)),
  );

  const allHits = [...scan.descriptionHits, ...scan.bodyHits, ...scan.structuralHints];
  const dedupHits: RuleRegressionHit[] = [];
  const seen = new Set<string>();
  for (const h of allHits) {
    const k = `${h.articleId}:${h.quote}`;
    if (!seen.has(k)) {
      seen.add(k);
      dedupHits.push(h);
    }
  }

  if (conflictingLessons.length > 0) {
    return {
      candidateRule,
      scope,
      verdict: 'conflict',
      summary: `新规则与已有记忆 ${conflictingLessons.map((l) => l.id).join('、')} 的豁免范围存在冲突，直接写入会导致规则打架。`,
      conflictWithLessonIds: conflictingLessons.map((l) => l.id),
      conflictReason: `已有规则 ${conflictingLessons[0].id} 明确放行「${conflictingLessons[0].allowedPattern}」。`,
      falsePositiveHits: dedupHits.slice(0, 4),
      goldenSampleCount: scan.goldenCount,
      hallucinatedDropCount: 0,
      narrowedRuleSuggestion: `仅在摘要中避免生硬套话，同时保留 ${conflictingLessons[0].id} 已确认放行的表达。`,
      narrowedScopeSuggestion: 'voice-polish',
      narrowedBannedTerms: [],
      modelName: 'deterministic-golden-gate',
      usedLiveLlm: false,
      timestamp: nowStamp(),
    };
  }

  if (dedupHits.length === 0) {
    return {
      candidateRule,
      scope,
      verdict: 'pass',
      summary: `经 ${scan.goldenCount} 篇已发布真实文章回归检验，0 误伤且与现有记忆无冲突，可安全固化生效。`,
      conflictWithLessonIds: [],
      falsePositiveHits: [],
      goldenSampleCount: scan.goldenCount,
      hallucinatedDropCount: 0,
      modelName: 'deterministic-golden-gate',
      usedLiveLlm: false,
      timestamp: nowStamp(),
    };
  }

  const onlyBodyHit = scan.descriptionHits.length === 0 && scan.bodyHits.length > 0;
  return {
    candidateRule,
    scope,
    verdict: 'narrow',
    summary: `在 ${scan.goldenCount} 篇已发布真文章上检出 ${dedupHits.length} 处误伤，直接作为全局硬规则会过度干预你的正常行文，建议收窄适用语境。`,
    conflictWithLessonIds: [],
    falsePositiveHits: dedupHits.slice(0, 4),
    goldenSampleCount: scan.goldenCount,
    hallucinatedDropCount: 0,
    narrowedRuleSuggestion: onlyBodyHit
      ? `仅在文章摘要（description）中避免抽象套话「${scan.extractedTerms.join('、')}」，正文正常论述不拦截。`
      : `缩小为针对空泛公关套话的场景约束，避免把你在已发布文章中自然使用的表达一刀切禁用。`,
    narrowedScopeSuggestion: 'voice-polish',
    narrowedBannedTerms: onlyBodyHit ? scan.extractedTerms : [],
    modelName: 'deterministic-golden-gate',
    usedLiveLlm: false,
    timestamp: nowStamp(),
  };
}

/**
 * 两阶段「写时黄金回归门禁」（Code Pre-Scan + Agent-in-the-Loop Golden Replay）：
 * - 阶段 1：确定性扫描 15 篇真旧文，抽取词项/句式硬命中并选取代表性黄金样本；
 * - 阶段 2：把新规则 + 已有 LESSONS.md + 黄金样本交给将来真正消费这套记忆的 Agent（gpt-6.3-astra）亲自试跑回测，
 *   判断规则是否与旧记忆打架、严格执行后会不会误伤作者原本写得很好的真旧文，并给出精准收窄建议；
 * - 阶段 3：代码逐字反查 Agent 举出的误伤原句，杜绝幻觉，再合并展示给作者拍板。
 */
export async function runRuleGoldenRegression(params: {
  candidateRule: string;
  scope: TaskCategory | 'global';
  explicitTerms?: readonly string[];
  existingLessons: readonly LessonItem[];
  publishedArticles: readonly SiteArticle[];
  llmConfig: LlmModeConfig;
}): Promise<RuleRegressionReport> {
  const { candidateRule, scope, explicitTerms, existingLessons, publishedArticles, llmConfig } = params;
  const scan = scanRuleAgainstGoldenCorpus({ candidateRule, explicitTerms, publishedArticles });
  const goldenSamples = pickGoldenReplaySamples(publishedArticles, scan);

  const shouldTryLive =
    (llmConfig.mode === 'auto' && llmConfig.serverAvailable) ||
    (llmConfig.mode === 'custom' && llmConfig.customApiKey.trim().length > 0);

  if (!shouldTryLive) {
    return buildDeterministicRuleRegression({
      candidateRule,
      scope,
      explicitTerms,
      existingLessons,
      publishedArticles,
    });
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
        action: 'rule-regression',
        candidateRule,
        scope,
        extractedTerms: scan.extractedTerms,
        existingLessons: existingLessons.map((l) => ({
          id: l.id,
          scope: l.scope,
          status: l.status,
          rule: l.rule,
          bannedTerms: l.bannedTerms,
          allowedPattern: l.allowedPattern,
        })),
        deterministicScan: {
          goldenArticleCount: scan.goldenCount,
          descriptionHitCount: scan.descriptionHits.length,
          bodyHitCount: scan.bodyHits.length,
          sampleHits: [...scan.descriptionHits, ...scan.bodyHits, ...scan.structuralHints]
            .slice(0, 6)
            .map((h) => ({
              articleId: h.articleId,
              articleTitle: h.articleTitle,
              location: h.location,
              quote: h.quote,
            })),
        },
        goldenSamples,
      }),
    });

    const data = (await res.json()) as RuleRegressionApiResponse;
    if (data.usage || (res.ok && data.ok)) {
      recordAiUsageEvent({
        action: 'rule-regression',
        providerLabel: data.providerLabel ?? llmConfig.serverProviderLabel,
        model: data.model ?? llmConfig.serverModel,
        targetLabel: candidateRule.slice(0, 28),
        usage: data.usage,
        elapsedMs: data.elapsedMs,
      });
    }
    if (!res.ok || !data.ok || !data.report?.summary) {
      return buildDeterministicRuleRegression({
        candidateRule,
        scope,
        explicitTerms,
        existingLessons,
        publishedArticles,
      });
    }

    const { verified, hallucinatedDropCount } = verifyRuleRegressionHits({
      rawHits: Array.isArray(data.report.falsePositiveHits) ? data.report.falsePositiveHits : [],
      publishedArticles,
    });

    // 合并确定性词项命中的真实原句（确保硬事实不丢失）
    const mergedHits = [...verified];
    const seen = new Set(mergedHits.map((h) => `${h.articleId}::${h.quote}`));
    for (const h of [...scan.descriptionHits, ...scan.bodyHits]) {
      if (mergedHits.length >= 4) break;
      const k = `${h.articleId}::${h.quote}`;
      if (!seen.has(k)) {
        seen.add(k);
        mergedHits.push(h);
      }
    }

    let verdict = normalizeVerdict(data.report.verdict);
    if (verdict === 'pass' && (scan.descriptionHits.length > 0 || scan.bodyHits.length > 0)) {
      verdict = 'narrow';
    }

    return {
      candidateRule,
      scope,
      verdict,
      summary: data.report.summary.trim(),
      conflictWithLessonIds: Array.isArray(data.report.conflictWithLessonIds)
        ? data.report.conflictWithLessonIds.map((id) => String(id).trim()).filter(Boolean)
        : [],
      conflictReason: data.report.conflictReason?.trim() || undefined,
      falsePositiveHits: mergedHits.slice(0, 4),
      goldenSampleCount: scan.goldenCount,
      hallucinatedDropCount,
      narrowedRuleSuggestion: data.report.narrowedRuleSuggestion?.trim() || undefined,
      narrowedScopeSuggestion: normalizeScope(data.report.narrowedScopeSuggestion),
      narrowedBannedTerms: Array.isArray(data.report.narrowedBannedTerms)
        ? data.report.narrowedBannedTerms.map((t) => String(t).trim()).filter(Boolean)
        : undefined,
      modelName: data.model ?? llmConfig.serverModel,
      usedLiveLlm: true,
      timestamp: nowStamp(),
    };
  } catch {
    return buildDeterministicRuleRegression({
      candidateRule,
      scope,
      explicitTerms,
      existingLessons,
      publishedArticles,
    });
  }
}
