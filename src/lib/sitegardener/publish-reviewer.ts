import type {
  GuardrailConfig,
  LlmModeConfig,
  PublishCheckFacts,
  PublishReadiness,
  PublishReviewReport,
  PublishSectionStat,
  SiteArticle,
  TokenUsagePayload,
} from './types.ts';
import {
  countVisibleChars,
  findBrokenLinks,
  findLegacyDomainUrls,
  findTypos,
} from './guardrails.ts';
import { recordAiUsageEvent } from './usage.ts';

interface PublishReviewApiResponse {
  ok: boolean;
  providerLabel?: string;
  model?: string;
  usage?: TokenUsagePayload;
  elapsedMs?: number;
  review?: {
    readiness?: string;
    headline?: string;
    summary?: string;
    completenessNotes?: string[];
    technicalNotes?: string[];
  };
  error?: string;
}

const PLACEHOLDER_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:TODO|TBD|FIXME|WIP)\b/gi, label: '未完成标记 (TODO/TBD)' },
  { re: /(?:待补充|待补|待完善|待写|待续|未完待续)/g, label: '「待补/待写」占位' },
  { re: /[（(【\[]\s*(?:略|占位|此处待补|后续补充)\s*[）)】\]]/g, label: '括号占位说明' },
  { re: /^\s*(?:\.{3,}|…{2,})\s*$/gm, label: '独立省略号占位行' },
];

function nowStamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

/** 去除代码块内容，避免把代码注释误判成正文章节或占位符 */
function stripCodeFences(body: string): string {
  return body.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '');
}

/** 拆解文章各章节（## / ###）及对应正文可见字数 */
function analyzeSections(body: string): PublishSectionStat[] {
  const clean = stripCodeFences(body).replace(/\r\n/g, '\n');
  const lines = clean.split('\n');
  const sections: PublishSectionStat[] = [];
  let current: { heading: string; level: number; lines: string[] } | null = null;

  for (const line of lines) {
    const m = line.match(/^(#{2,3})\s+(.+)$/);
    if (m) {
      if (current) {
        sections.push({
          heading: current.heading,
          level: current.level,
          wordCount: countVisibleChars(current.lines.join('\n')),
        });
      }
      const cleanHeading = m[2].replace(/<span[^>]*>.*?<\/span>/gi, '').trim();
      current = { heading: cleanHeading, level: m[1].length, lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }

  if (current) {
    sections.push({
      heading: current.heading,
      level: current.level,
      wordCount: countVisibleChars(current.lines.join('\n')),
    });
  }

  return sections;
}

/** 检测末尾是否呈现未写完的悬停/截断特征 */
function detectAbruptEnding(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed) return true;
  const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
  const lastLine = lines.at(-1) ?? '';
  if (/^#{1,6}\s+/.test(lastLine)) return true;
  if (/[：:，,、\-—…]$/.test(lastLine)) return true;
  if (/(?:如下|如下所述|接下来|例如|比如)[：:。]?$/.test(lastLine)) return true;
  return false;
}

/**
 * 阶段 1 · 确定性程序检测：
 * 收集工程规范事实（双链、旧域名、笔误、元数据、语法）与内容完整性结构信号（占位符、残缺章节、篇幅、收尾），
 * 作为结构化输入交给 Agent 做综合研判和自然语言组织。
 */
export function collectPublishCheckFacts(params: {
  article: SiteArticle;
  allArticles: readonly SiteArticle[];
  guardrails: GuardrailConfig;
}): PublishCheckFacts {
  const { article, allArticles, guardrails } = params;
  const body = article.body ?? '';
  const bodyNoCode = stripCodeFences(body);

  const wordCount = countVisibleChars(body);
  const paragraphs = bodyNoCode
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith('#') && !p.startsWith('!['));

  const sections = analyzeSections(body);
  const emptyOrThinSections = sections
    .filter((s) => s.wordCount < 50)
    .map((s) => ({ heading: s.heading, wordCount: s.wordCount }));

  const placeholders: string[] = [];
  for (const pat of PLACEHOLDER_PATTERNS) {
    const matches = bodyNoCode.match(pat.re);
    if (matches && matches.length > 0) {
      const sample = matches[0].trim();
      placeholders.push(`${pat.label}（「${sample}」等 ${matches.length} 处）`);
    }
  }

  const fenceCount = (body.match(/^```/gm) ?? []).length;
  const unclosedCodeFence = fenceCount % 2 !== 0;

  const emptyLinks = [...bodyNoCode.matchAll(/!?\[[^\]]*\]\(\s*\)/g)].map((m) => m[0]);

  const brokenLinks = findBrokenLinks(article, allArticles);
  const legacyDomains = findLegacyDomainUrls(body);
  const typos = findTypos(body).map((t) => ({ wrong: t.wrong, right: t.right }));

  const missingDescription = !article.frontmatter.description.trim();
  const cat = article.frontmatter.category.trim();
  const invalidCategory = guardrails.allowedCategories.includes(
    cat as GuardrailConfig['allowedCategories'][number],
  )
    ? null
    : cat || '未填写';
  const emptyTags = article.frontmatter.tags.length === 0;

  const shortArticleWarning = wordCount < 400;
  const abruptEndingSignal = detectAbruptEnding(body);

  let tailSectionDropSignal = false;
  if (sections.length >= 2) {
    const prevAvg =
      sections.slice(0, -1).reduce((sum, s) => sum + s.wordCount, 0) / (sections.length - 1);
    const lastSec = sections[sections.length - 1];
    if (prevAvg >= 200 && lastSec.wordCount < 80) {
      tailSectionDropSignal = true;
    }
  }

  return {
    wordCount,
    paragraphCount: paragraphs.length,
    sections,
    placeholders,
    emptyOrThinSections,
    shortArticleWarning,
    abruptEndingSignal,
    tailSectionDropSignal,
    brokenLinks,
    legacyDomains,
    typos,
    missingDescription,
    invalidCategory,
    emptyTags,
    unclosedCodeFence,
    emptyLinks,
  };
}

function normalizeReadiness(raw?: string): PublishReadiness {
  if (raw === 'ready' || raw === 'needs-work' || raw === 'incomplete') {
    return raw;
  }
  return 'needs-work';
}

/** 离线或模型不可用时的自然语言本地组织兜底（同样结合程序事实与内容完整性信号） */
export function buildDeterministicPublishReview(params: {
  article: SiteArticle;
  revisionId: string;
  facts: PublishCheckFacts;
  hasAutoFixPatch?: boolean;
}): PublishReviewReport {
  const { article, revisionId, facts, hasAutoFixPatch } = params;
  const completenessNotes: string[] = [];
  const technicalNotes: string[] = [];

  if (facts.placeholders.length > 0) {
    completenessNotes.push(`正文仍留有未写完的占位痕迹：${facts.placeholders.join('、')}，建议补齐后再发布。`);
  }
  if (facts.emptyOrThinSections.length > 0) {
    const names = facts.emptyOrThinSections
      .map((s) => `「${s.heading}」（约 ${s.wordCount} 字）`)
      .join('、');
    completenessNotes.push(`章节 ${names} 过于单薄或为空，建议补充展开或合并到相邻段落。`);
  }
  if (facts.tailSectionDropSignal && facts.sections.length > 0) {
    const last = facts.sections[facts.sections.length - 1];
    completenessNotes.push(`末节「${last.heading}」篇幅明显短于前文各节，读起来略有戛然而止之感。`);
  }
  if (facts.abruptEndingSignal) {
    completenessNotes.push('文章末尾停在未收束的标点或孤立标题处，疑似尚未写完收尾段。');
  }
  if (facts.shortArticleWarning && facts.placeholders.length === 0 && facts.emptyOrThinSections.length === 0) {
    completenessNotes.push(`当前正文约 ${facts.wordCount} 字，更接近提纲或随手笔记，建议视需要补充具体例子与展开。`);
  }

  if (facts.brokenLinks.length > 0 || facts.legacyDomains.length > 0) {
    const parts = [
      facts.brokenLinks.length > 0 ? `${facts.brokenLinks.length} 处待转双链/站内链接` : '',
      facts.legacyDomains.length > 0 ? `${facts.legacyDomains.length} 处旧站域名链接` : '',
    ].filter(Boolean);
    technicalNotes.push(
      hasAutoFixPatch
        ? `发现 ${parts.join('和')}，已为你生成合规替换补丁，可在左侧 Git Diff 核对。`
        : `发现 ${parts.join('和')}，发布前需替换为有效站内路径。`,
    );
  }
  if (facts.typos.length > 0) {
    technicalNotes.push(
      `检出 ${facts.typos.length} 处常见笔误（如「${facts.typos[0].wrong}」→「${facts.typos[0].right}」）。`,
    );
  }
  if (facts.invalidCategory || facts.missingDescription) {
    const metaParts = [
      facts.invalidCategory ? `栏目尚未归入格物/论世/观心（当前：${facts.invalidCategory}）` : '',
      facts.missingDescription ? '缺少文章摘要' : '',
    ].filter(Boolean);
    technicalNotes.push(`${metaParts.join('，')}，需要你确认或补齐。`);
  }
  if (facts.unclosedCodeFence || facts.emptyLinks.length > 0) {
    technicalNotes.push('检测到未闭合的代码块或空链接语法，发布前请先修正以免破坏页面排版。');
  }

  const hasSevereIncomplete =
    facts.placeholders.length > 0 ||
    facts.emptyOrThinSections.length > 0 ||
    facts.abruptEndingSignal ||
    facts.wordCount < 250;
  const hasAnyIssue = completenessNotes.length > 0 || technicalNotes.length > 0;

  const readiness: PublishReadiness = hasSevereIncomplete
    ? 'incomplete'
    : hasAnyIssue
      ? 'needs-work'
      : 'ready';

  const headline =
    readiness === 'ready'
      ? '内容与规范均已就绪，可以发布'
      : readiness === 'incomplete'
        ? '内容尚有明显缺口，建议补齐后再发'
        : completenessNotes.length > 0 && technicalNotes.length > 0
          ? '正文偏短且有少量规范项待确认'
          : completenessNotes.length > 0
            ? '规范已通过，建议再检查内容完整度'
            : '正文较完整，处理少量链接与元数据即可发布';

  const summary =
    readiness === 'ready'
      ? `《${article.frontmatter.title}》全篇约 ${facts.wordCount} 字，结构完整、收尾自然，链接与文章元数据也没有发现异常，随时可以转正上线。`
      : readiness === 'incomplete'
        ? `全篇目前约 ${facts.wordCount} 字，存在未写完的段落或篇幅缺口${technicalNotes.length > 0 ? '，同时还有几处链接或元数据待处理' : ''}，建议先补齐正文再决定发布。`
        : `全篇约 ${facts.wordCount} 字，主体表达清晰${completenessNotes.length > 0 ? '，局部篇幅还可再丰满一些' : ''}；左侧 Diff 已就绪，核对下方几处待确认项后即可上线。`;

  return {
    articleId: article.id,
    revisionId,
    readiness,
    headline,
    summary,
    completenessNotes,
    technicalNotes,
    modelName: 'local-editorial-brief',
    usedLiveLlm: false,
    timestamp: nowStamp(),
  };
}

interface PublishExcerptIssueSpan {
  start: number;
  end: number;
  label: string;
  text: string;
}

/** 定位全文中命中的空/薄章节及占位符段落（跳过代码块内部），用于长文摘录补齐中段问题上下文 */
function locateMiddleIssueSpans(
  body: string,
  facts: PublishCheckFacts,
): PublishExcerptIssueSpan[] {
  const rawSpans: PublishExcerptIssueSpan[] = [];
  const thinHeadingSet = new Set(facts.emptyOrThinSections.map((s) => s.heading));

  // 1. 扫描所有 H2/H3 章节位置，抽取命中的空/薄章节完整文本
  if (thinHeadingSet.size > 0) {
    const sections: Array<{ heading: string; start: number; end: number }> = [];
    let fenceChar: '`' | '~' | null = null;
    let fenceLen = 0;
    let offset = 0;
    let current: { heading: string; start: number } | null = null;

    while (offset < body.length) {
      const nlIdx = body.indexOf('\n', offset);
      const nextOffset = nlIdx === -1 ? body.length : nlIdx + 1;
      const line = body.slice(offset, nlIdx === -1 ? body.length : nlIdx).replace(/\r$/, '');
      const trimmed = line.trimStart();

      if (fenceChar) {
        const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
        if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
          fenceChar = null;
          fenceLen = 0;
        }
      } else {
        const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
        const ch = openMatch ? (openMatch[1][0] as '`' | '~') : null;
        const info = openMatch ? trimmed.slice(openMatch[1].length) : '';
        if (openMatch && ch && (ch === '~' || !info.includes('`'))) {
          fenceChar = ch;
          fenceLen = openMatch[1].length;
        } else {
          const m = line.match(/^(#{2,3})\s+(.+)$/);
          if (m) {
            if (current) {
              sections.push({ heading: current.heading, start: current.start, end: offset });
            }
            const cleanHeading = m[2].replace(/<span[^>]*>.*?<\/span>/gi, '').trim();
            current = { heading: cleanHeading, start: offset };
          }
        }
      }
      offset = nextOffset;
    }
    if (current) {
      sections.push({ heading: current.heading, start: current.start, end: body.length });
    }

    for (const sec of sections) {
      if (!thinHeadingSet.has(sec.heading)) continue;
      const rawText = body.slice(sec.start, sec.end).trim();
      const bodyOnlyNoCode = stripCodeFences(rawText.replace(/^#{2,3}\s+[^\n]*\n?/, ''));
      // 同名章节仅抽取实际偏薄的那一节（先剥离围栏代码块，与 analyzeSections 保持同一字数口径）
      if (countVisibleChars(bodyOnlyNoCode) < 50) {
        rawSpans.push({
          start: sec.start,
          end: sec.end,
          label: `空/薄章节「${sec.heading}」`,
          text: rawText.slice(0, 420),
        });
      }
    }
  }

  // 2. 扫描自然段，抽取命中占位符（TODO/TBD/待补充/括号占位/独立省略号）的非代码段落
  if (facts.placeholders.length > 0) {
    const nonGlobalPatterns = PLACEHOLDER_PATTERNS.map((p) => ({
      re: new RegExp(p.re.source, p.re.flags.replace('g', '')),
      label: p.label,
    }));

    // 先标记所有代码块区间，避免把代码注释里的 TODO 误抽为正文占位符
    const codeRanges: Array<{ start: number; end: number }> = [];
    for (const m of body.matchAll(/```[\s\S]*?```|~~~[\s\S]*?~~~/g)) {
      const start = m.index ?? 0;
      codeRanges.push({ start, end: start + m[0].length });
    }
    const isInsideCode = (pos: number) => codeRanges.some((r) => pos >= r.start && pos < r.end);

    const paraBreakRe = /\r?\n[ \t]*\r?\n+/g;
    let cursor = 0;
    const paraBounds: Array<{ start: number; end: number }> = [];
    for (const m of body.matchAll(paraBreakRe)) {
      const end = m.index ?? 0;
      if (end > cursor) paraBounds.push({ start: cursor, end });
      cursor = end + m[0].length;
    }
    if (cursor < body.length) paraBounds.push({ start: cursor, end: body.length });

    for (const bound of paraBounds) {
      if (isInsideCode(bound.start)) continue;
      const rawPara = body.slice(bound.start, bound.end);
      const cleanPara = stripCodeFences(rawPara);
      for (const pat of nonGlobalPatterns) {
        const match = pat.re.exec(cleanPara);
        if (!match) continue;
        let excerpt = rawPara.trim();
        if (excerpt.length > 420) {
          const hitPos = Math.max(0, rawPara.indexOf(match[0]));
          const sliceStart = Math.max(0, hitPos - 160);
          const sliceEnd = Math.min(rawPara.length, hitPos + match[0].length + 180);
          excerpt = `${sliceStart > 0 ? '…' : ''}${rawPara.slice(sliceStart, sliceEnd).trim()}${sliceEnd < rawPara.length ? '…' : ''}`;
        }
        rawSpans.push({
          start: bound.start,
          end: bound.end,
          label: pat.label,
          text: excerpt,
        });
        break;
      }
    }
  }

  // 按原文偏移排序并合并重叠区间，避免同一问题既在薄章节又在占位符中被重复收录
  rawSpans.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: PublishExcerptIssueSpan[] = [];
  for (const span of rawSpans) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end);
      if (!last.label.includes(span.label)) {
        last.label = `${last.label}、${span.label}`;
      }
      if (!last.text.includes(span.text)) {
        last.text = body.slice(last.start, last.end).trim().slice(0, 480);
      }
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

function snapHeadEndToLine(body: string, budget: number): number {
  const clamped = Math.max(0, Math.min(body.length, budget));
  const searchStart = Math.max(0, clamped - 320);
  const nlIdx = body.lastIndexOf('\n', clamped);
  if (nlIdx >= searchStart) return nlIdx;
  return clamped;
}

function snapTailStartToLine(body: string, budget: number): number {
  const rawStart = Math.max(0, body.length - budget);
  const searchEnd = Math.min(body.length, rawStart + 320);
  const nlIdx = body.indexOf('\n', rawStart);
  if (nlIdx !== -1 && nlIdx <= searchEnd && nlIdx + 1 < body.length) {
    return nlIdx + 1;
  }
  return rawStart;
}

/**
 * 构建发布前复核用的结构化全覆盖摘录：
 * - 正文 <= 14,000 字时原样返回全文；
 * - 超出时保留首部 ~6,500 字 + 任何中段命中的空/薄章节或占位符段落 + 完整末尾 ~6,500 字，
 *   确保万字长文的收尾、留白与中段占位符 100% 可见，且总长严格控制在 <= maxChars（默认 14,500 字）。
 */
export function buildPublishReviewBodyExcerpt(
  body: string,
  facts: PublishCheckFacts,
  maxChars = 14_500,
): string {
  const safeMaxChars = Math.max(1_000, Math.floor(maxChars));
  if (body.length <= Math.min(14_000, safeMaxChars)) {
    return body;
  }

  const allIssues = locateMiddleIssueSpans(body, facts);
  const headerNote = `<!-- [长文结构化全覆盖摘录：全文共 ${body.length} 字符（${facts.sections.length} 个章节，全量章节字数见 facts.sections）；以下保留首部、中段问题片段与完整末尾] -->`;

  let headBudget = Math.min(6_500, Math.floor(safeMaxChars * 0.45));
  let tailBudget = Math.min(6_500, Math.floor(safeMaxChars * 0.45));

  let headEnd = snapHeadEndToLine(body, headBudget);
  let tailStart = snapTailStartToLine(body, tailBudget);
  if (headEnd >= tailStart) {
    const half = Math.floor((safeMaxChars - headerNote.length - 160) / 2);
    headEnd = snapHeadEndToLine(body, half);
    tailStart = snapTailStartToLine(body, half);
  }

  const filterMidIssues = (hEnd: number, tStart: number) =>
    allIssues.filter((item) => item.end > hEnd && item.start < tStart);

  let midIssues = filterMidIssues(headEnd, tailStart);
  const markerOverhead = headerNote.length + 220;
  const formatIssueItem = (item: PublishExcerptIssueSpan) =>
    `<!-- [中段命中：${item.label}] -->\n${item.text}`;

  const rawIssuesLen = midIssues.reduce((sum, item) => sum + formatIssueItem(item).length + 2, 0);
  const naturalIssueBudget = Math.max(0, safeMaxChars - headEnd - (body.length - tailStart) - markerOverhead);

  // 若中段问题段落较多，适度从首尾各让出最多 1,000 字空间（保底各 ~5,500 字）以确保中段问题完整呈现
  if (rawIssuesLen > naturalIssueBudget && midIssues.length > 0) {
    const needExtra = rawIssuesLen - naturalIssueBudget;
    const perSideTrim = Math.min(1_000, Math.ceil(needExtra / 2));
    headBudget = Math.max(Math.floor(safeMaxChars * 0.35), headBudget - perSideTrim);
    tailBudget = Math.max(Math.floor(safeMaxChars * 0.35), tailBudget - perSideTrim);
    headEnd = snapHeadEndToLine(body, headBudget);
    tailStart = snapTailStartToLine(body, tailBudget);
    midIssues = filterMidIssues(headEnd, tailStart);
  }

  let headText = body.slice(0, headEnd).trimEnd();
  const tailText = body.slice(tailStart).trimStart();
  const omittedChars = Math.max(0, tailStart - headEnd);

  let midSection = '';
  if (midIssues.length > 0) {
    const availableForIssues = Math.max(
      240,
      safeMaxChars - headerNote.length - headText.length - tailText.length - 180,
    );
    const chosenBlocks: string[] = [];
    let used = 0;
    for (const item of midIssues) {
      const formatted = formatIssueItem(item);
      const cost = formatted.length + (chosenBlocks.length > 0 ? 2 : 0);
      if (used + cost <= availableForIssues) {
        chosenBlocks.push(formatted);
        used += cost;
      } else if (chosenBlocks.length === 0) {
        chosenBlocks.push(formatted.slice(0, Math.max(80, availableForIssues - 20)));
        break;
      } else {
        break;
      }
    }
    const skippedCount = midIssues.length - chosenBlocks.length;
    const skippedSuffix = skippedCount > 0 ? `（另有 ${skippedCount} 处见 facts）` : '';
    midSection = [
      `<!-- [中段已省略约 ${omittedChars} 字符，以下完整收录中段命中的问题片段 ${chosenBlocks.length} 处${skippedSuffix}] -->`,
      chosenBlocks.join('\n\n'),
      '<!-- [以下为文章完整末尾，供核查收尾与留白] -->',
    ].join('\n\n');
  } else {
    midSection = `<!-- [中段已省略约 ${omittedChars} 字符，中段未检出空章节或占位符；以下为文章完整末尾] -->`;
  }

  let assembled = `${headerNote}\n\n${headText}\n\n${midSection}\n\n${tailText}`;
  if (assembled.length > safeMaxChars) {
    // 严格确保不超限且绝不截断 tailText 的文章真正结尾
    const excess = assembled.length - safeMaxChars;
    headText = headText.slice(0, Math.max(0, headText.length - excess)).trimEnd();
    assembled = `${headerNote}\n\n${headText}\n\n${midSection}\n\n${tailText}`;
  }
  return assembled;
}

/**
 * 阶段 2 · 发布前复核入口：
 * 先执行确定性程序检测（规范 + 内容完整性信号），再将结构化事实与正文交给 Agent 综合判断并用自然语言向作者汇报。
 */
export async function runPublishReview(params: {
  article: SiteArticle;
  revisionId: string;
  allArticles: readonly SiteArticle[];
  guardrails: GuardrailConfig;
  llmConfig: LlmModeConfig;
  hasAutoFixPatch?: boolean;
}): Promise<PublishReviewReport> {
  const { article, revisionId, allArticles, guardrails, llmConfig, hasAutoFixPatch } = params;
  const facts = collectPublishCheckFacts({ article, allArticles, guardrails });

  const shouldTryLive =
    (llmConfig.mode === 'auto' && llmConfig.serverAvailable) ||
    (llmConfig.mode === 'custom' && llmConfig.customApiKey.trim().length > 0);

  if (!shouldTryLive) {
    return buildDeterministicPublishReview({ article, revisionId, facts, hasAutoFixPatch });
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

  const bodyForReview =
    article.body.length > 14_000
      ? buildPublishReviewBodyExcerpt(article.body, facts, 14_500)
      : article.body;

  try {
    const res = await fetch('/api/sitegardener', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'publish-review',
        article: {
          title: article.frontmatter.title,
          category: article.frontmatter.category,
          description: article.frontmatter.description,
          tags: article.frontmatter.tags,
          location: article.location,
          body: bodyForReview,
        },
        facts,
        hasAutoFixPatch: Boolean(hasAutoFixPatch),
      }),
    });

    const data = (await res.json()) as PublishReviewApiResponse;
    if (data.usage || (res.ok && data.ok)) {
      recordAiUsageEvent({
        action: 'publish-review',
        providerLabel: data.providerLabel ?? llmConfig.serverProviderLabel,
        model: data.model ?? llmConfig.serverModel,
        targetLabel: article.frontmatter.title,
        usage: data.usage,
        elapsedMs: data.elapsedMs,
      });
    }
    if (!res.ok || !data.ok || !data.review?.summary) {
      return buildDeterministicPublishReview({ article, revisionId, facts, hasAutoFixPatch });
    }

    const completenessNotes = Array.isArray(data.review.completenessNotes)
      ? data.review.completenessNotes.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
      : [];
    const technicalNotes = Array.isArray(data.review.technicalNotes)
      ? data.review.technicalNotes.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
      : [];

    return {
      articleId: article.id,
      revisionId,
      readiness: normalizeReadiness(data.review.readiness),
      headline: data.review.headline?.trim() || '发布前复核完成',
      summary: data.review.summary.trim(),
      completenessNotes,
      technicalNotes,
      modelName: data.model ?? llmConfig.serverModel,
      usedLiveLlm: true,
      timestamp: nowStamp(),
    };
  } catch {
    return buildDeterministicPublishReview({ article, revisionId, facts, hasAutoFixPatch });
  }
}
