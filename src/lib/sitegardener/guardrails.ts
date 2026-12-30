import type {
  ArticleFrontmatter,
  CategoryName,
  DiffLine,
  GoalSpec,
  GuardrailConfig,
  GuardrailViolation,
  HealthIssue,
  InlineAnnotation,
  LessonItem,
  LongTermReminder,
  MemoryRecord,
  PatchApplyError,
  SiteArticle,
  SiteHealthReport,
  TaskCategory,
  UnifiedDiffLine,
  VerifierCheckResult,
} from './types.ts';

const WIKI_LINK_RE = /\[\[([^[\]|]+)(?:\|[^[\]]+)?\]\]/g;
/** 精确匹配作为 Host 主域名的旧站链接，绝不误伤 github.com/mesiphy/mesiphy.github.io 合法仓库历史链接 */
const LEGACY_DOMAIN_RE = /(?:https?:)?\/\/mesiphy\.github\.io(?::\d+)?(?=[/"'\s)\]]|$)/gi;
const LOCAL_IMAGE_RE = /!\[[^\]]*\]\((\/[^)\s]+)\)/g;
const KNOWN_TYPOS: readonly { wrong: string; right: string }[] = [
  { wrong: '前倾提要', right: '前情提要' },
  { wrong: 'Tranformer', right: 'Transformer' },
  { wrong: '引伸出来', right: '引申出来' },
  { wrong: '再接再励', right: '再接再厉' },
  { wrong: '一如即往', right: '一如既往' },
];

/** 返回本地时区的 YYYY-MM-DD 日期字符串 */
export function getTodayIsoDate(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 轻量确定性 FNV-1a 32 位十六进制哈希（零依赖，支持完整 Unicode） */
export function computeTextHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    hash ^= code & 0xff;
    hash = Math.imul(hash, 0x01000193);
    if (code > 0xff) {
      hash ^= (code >>> 8) & 0xff;
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function findLegacyDomainUrls(text: string): string[] {
  return [...text.matchAll(LEGACY_DOMAIN_RE)].map((m) => m[0]);
}

export function extractLocalImages(body: string): string[] {
  return [...new Set([...body.matchAll(LOCAL_IMAGE_RE)].map((m) => m[1]))];
}

export function countVisibleChars(text: string): number {
  return text.replace(/\s+/g, '').length;
}

export function extractH2Headings(body: string): { id: string; text: string }[] {
  const headings: { id: string; text: string }[] = [];
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  for (const line of normalizeLineEndings(body).split('\n')) {
    const trimmed = line.trimStart();
    if (fenceChar) {
      const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (openMatch) {
      const ch = openMatch[1][0] as '`' | '~';
      const info = trimmed.slice(openMatch[1].length);
      if (ch === '~' || !info.includes('`')) {
        fenceChar = ch;
        fenceLen = openMatch[1].length;
        continue;
      }
    }

    const match = line.match(/^##\s+(.+)$/);
    if (!match) continue;
    const raw = match[1].trim();
    const spanMatch = raw.match(/<span\s+id="([^"]+)"\s*><\/span>/i);
    const cleanText = raw.replace(/<[^>]+>/g, '').trim();
    const fallbackId = cleanText.replace(/[，。！？、：「」『』（）()\s·—-]+/g, '').toLowerCase();
    headings.push({
      id: spanMatch ? spanMatch[1] : fallbackId,
      text: cleanText,
    });
  }
  return headings;
}

export function findBrokenLinks(article: SiteArticle, allArticles: readonly SiteArticle[]): string[] {
  const issues: string[] = [];

  for (const match of article.body.matchAll(WIKI_LINK_RE)) {
    const target = match[1].trim();
    // Astro 静态站不原生渲染 Obsidian [[双链]]，无论目标是否存在均需转换为标准站内链接
    issues.push(`[[${target}]]`);
  }

  for (const match of article.body.matchAll(/\]\(\/posts\/([^/)#]+)\/?(?:#([^)]+))?\)/g)) {
    const slug = match[1];
    const anchor = match[2];
    if (/\.(?:webp|png|jpe?g|gif|svg|avif)$/i.test(slug)) continue;
    const targetArticle = allArticles.find((a) => a.slug === slug && a.location === 'published');
    if (!targetArticle) {
      issues.push(`/posts/${slug}/`);
      continue;
    }
    if (anchor) {
      let decodedAnchor = anchor;
      try {
        decodedAnchor = decodeURIComponent(anchor);
      } catch {
        // ignore invalid percent-encoding
      }
      const targetAnchors = new Set([
        ...targetArticle.originalAnchors,
        ...extractH2Headings(targetArticle.body).map((h) => h.id),
      ]);
      if (targetAnchors.size > 0 && !targetAnchors.has(decodedAnchor) && !targetAnchors.has(anchor)) {
        issues.push(`/posts/${slug}/#${decodedAnchor}`);
      }
    }
  }

  return issues;
}

export function findBannedTerms(
  text: string,
  guardrails: GuardrailConfig,
  lessons: readonly LessonItem[],
): string[] {
  const terms = new Set<string>(guardrails.bannedAiCliches);
  for (const lesson of lessons) {
    if (lesson.status !== 'confirmed') continue;
    for (const term of lesson.bannedTerms ?? []) {
      if (term.trim()) terms.add(term.trim());
    }
  }
  const hits: string[] = [];
  for (const term of terms) {
    if (text.includes(term)) hits.push(term);
  }
  return hits;
}

export function findTypos(
  text: string,
  customTypos?: readonly { wrong: string; right: string }[],
): { wrong: string; right: string }[] {
  const source = customTypos && customTypos.length > 0 ? customTypos : KNOWN_TYPOS;
  return source.filter((entry) => entry.wrong && text.includes(entry.wrong));
}

export function scanSiteHealth(
  articles: readonly SiteArticle[],
  guardrails: GuardrailConfig,
  lessons: readonly LessonItem[] = [],
): SiteHealthReport {
  const issues: HealthIssue[] = [];
  let brokenLinkCount = 0;
  let legacyDomainCount = 0;
  let schemaErrorCount = 0;
  let typoCount = 0;
  let clicheCount = 0;
  let readyInboxCount = 0;

  for (const article of articles) {
    if (article.location === 'inbox') {
      if (countVisibleChars(article.body) >= 180) {
        readyInboxCount++;
        issues.push({
          articleId: article.id,
          category: 'inbox-promotion',
          severity: 'info',
          code: 'INBOX_READY',
          message: `收件箱草稿《${article.frontmatter.title}》结构完整，可评估转入线上。`,
        });
      }
      continue;
    }

    const broken = findBrokenLinks(article, articles);
    for (const link of broken) {
      brokenLinkCount++;
      issues.push({
        articleId: article.id,
        category: 'link-integrity',
        severity: 'error',
        code: 'BROKEN_LINK',
        message: `检测到失效或悬空链接 ${link}`,
      });
    }

    const legacyMatches = findLegacyDomainUrls(article.body);
    if (legacyMatches.length > 0) {
      legacyDomainCount += legacyMatches.length;
      issues.push({
        articleId: article.id,
        category: 'link-integrity',
        severity: 'error',
        code: 'LEGACY_DOMAIN',
        message: `正文残留旧站主域名 mesiphy.github.io（${legacyMatches.length} 处）`,
      });
    }

    if (
      !guardrails.allowedCategories.includes(
        article.frontmatter.category as GuardrailConfig['allowedCategories'][number],
      )
    ) {
      schemaErrorCount++;
      issues.push({
        articleId: article.id,
        category: 'metadata-schema',
        severity: 'error',
        code: 'INVALID_CATEGORY',
        message: `分类「${article.frontmatter.category || '空'}」不在允许三脉（格物/论世/观心）内`,
      });
    }

    if (!article.frontmatter.description.trim()) {
      schemaErrorCount++;
      issues.push({
        articleId: article.id,
        category: 'voice-polish',
        severity: 'warn',
        code: 'MISSING_DESCRIPTION',
        message: '缺少文章摘要 description，会影响页面描述、分享预览、RSS 与 llms.txt',
      });
    }

    const typos = findTypos(article.body, guardrails.knownTypos);
    if (typos.length > 0) {
      typoCount += typos.length;
      issues.push({
        articleId: article.id,
        category: 'voice-polish',
        severity: 'warn',
        code: 'TYPO_DETECTED',
        message: `发现疑似笔误：${typos.map((t) => `${t.wrong} → ${t.right}`).join('、')}`,
      });
    }

    const cliches = findBannedTerms(
      `${article.frontmatter.description}\n${article.frontmatter.cardLead ?? ''}`,
      guardrails,
      lessons,
    );
    if (cliches.length > 0) {
      clicheCount += cliches.length;
      issues.push({
        articleId: article.id,
        category: 'voice-polish',
        severity: 'warn',
        code: 'AI_CLICHE',
        message: `摘要命中禁用 AI 腔词汇：${cliches.join('、')}`,
      });
    }
  }

  const penalty =
    brokenLinkCount * 12 +
    legacyDomainCount * 8 +
    schemaErrorCount * 8 +
    typoCount * 4 +
    clicheCount * 6 +
    readyInboxCount * 3;
  const score = Math.max(25, Math.min(100, 100 - penalty));

  return {
    score,
    brokenLinkCount,
    legacyDomainCount,
    schemaErrorCount,
    typoCount,
    clicheCount,
    readyInboxCount,
    issues,
  };
}

export interface ManualEditConflictResult {
  hasConflict: boolean;
  overwrittenQuotes: string[];
  summary: string;
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function splitBodyParagraphs(text: string): string[] {
  return normalizeLineEndings(text)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function isWithinAllowedQuotes(quote: string, allowedList: readonly string[]): boolean {
  return allowedList.some(
    (allowed) =>
      allowed.includes(quote) ||
      (allowed.length >= Math.max(12, Math.floor(quote.length * 0.5)) && quote.includes(allowed)),
  );
}

/**
 * 校验受保护片段在候选文本中是否完好保留：
 * - 若整句落入授权修改范围（isWithinAllowedQuotes），放行；
 * - 若候选文本完整保留原句，放行；
 * - 若用户仅划选长手改段中的短片段加批注，不解除整段保护，但允许仅修改短批注并完整保留其余主体残片。
 */
function isProtectedQuotePreserved(
  quote: string,
  candidateText: string,
  allowedList: readonly string[],
): boolean {
  if (isWithinAllowedQuotes(quote, allowedList)) return true;
  if (candidateText.includes(quote)) return true;

  const containedAllows = allowedList.filter((allowed) => quote.includes(allowed));
  if (containedAllows.length === 0) return false;

  const ranges: Array<{ start: number; end: number }> = [];
  for (const allowed of containedAllows) {
    let from = 0;
    while (from <= quote.length - allowed.length) {
      const idx = quote.indexOf(allowed, from);
      if (idx === -1) break;
      ranges.push({ start: idx, end: idx + allowed.length });
      from = idx + Math.max(1, allowed.length);
    }
  }
  if (ranges.length === 0) return false;

  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) {
      last.end = Math.max(last.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }

  interface UnallowedSegment {
    text: string;
    start: number;
    end: number;
  }
  const segments: UnallowedSegment[] = [];
  let cursor = 0;
  for (const r of merged) {
    if (r.start > cursor) {
      const raw = quote.slice(cursor, r.start);
      const trimmed = raw.trim();
      if (trimmed) {
        const leadingWs = raw.indexOf(trimmed);
        segments.push({
          text: trimmed,
          start: cursor + leadingWs,
          end: cursor + leadingWs + trimmed.length,
        });
      }
    }
    cursor = r.end;
  }
  if (cursor < quote.length) {
    const raw = quote.slice(cursor);
    const trimmed = raw.trim();
    if (trimmed) {
      const leadingWs = raw.indexOf(trimmed);
      segments.push({
        text: trimmed,
        start: cursor + leadingWs,
        end: cursor + leadingWs + trimmed.length,
      });
    }
  }

  if (segments.length === 0) return true;

  let anchorIdx = 0;
  for (let i = 1; i < segments.length; i++) {
    if (segments[i].text.length > segments[anchorIdx].text.length) {
      anchorIdx = i;
    }
  }
  const anchor = segments[anchorIdx];
  const origBeforeLen = anchor.start;
  const origAfterLen = quote.length - anchor.end;
  const beforeWindow = origBeforeLen + Math.max(80, origBeforeLen);
  const afterWindow = origAfterLen + Math.max(80, origAfterLen);

  const matchInOrder = (haystack: string, parts: readonly UnallowedSegment[]): boolean => {
    let pos = 0;
    for (const part of parts) {
      const found = haystack.indexOf(part.text, pos);
      if (found === -1) return false;
      pos = found + part.text.length;
    }
    return true;
  };

  let searchFrom = 0;
  let checkedOccurrences = 0;
  while (searchFrom <= candidateText.length - anchor.text.length && checkedOccurrences < 20) {
    const anchorPos = candidateText.indexOf(anchor.text, searchFrom);
    if (anchorPos === -1) break;
    checkedOccurrences++;

    const leftSlice = candidateText.slice(Math.max(0, anchorPos - beforeWindow), anchorPos);
    const rightSlice = candidateText.slice(
      anchorPos + anchor.text.length,
      Math.min(candidateText.length, anchorPos + anchor.text.length + afterWindow),
    );

    if (
      matchInOrder(leftSlice, segments.slice(0, anchorIdx)) &&
      matchInOrder(rightSlice, segments.slice(anchorIdx + 1))
    ) {
      return true;
    }
    searchFrom = anchorPos + Math.max(1, anchor.text.length);
  }

  return false;
}

function formatConflictPreview(quotes: readonly string[]): string {
  return quotes
    .slice(0, 2)
    .map((q) => `「${q.length > 36 ? `${q.slice(0, 36)}…` : q}」`)
    .join('、');
}

/**
 * 共编手改与批注冲突检测器：
 * - 检查显式受保护片段（protectedQuotes，如手写批注原句或手改保护段）；
 * - 检查 userEditedBody 相对 baseBody 新增或修改的所有段落；
 * - 若受保护片段/手改段不在 allowedModifiedQuotes 授权改动范围内，却在 candidateBody 中消失或被改写，
 *   则精准报告冲突片段列表与中文摘要，防止 AI 提案静默覆写人工改动。
 */
export function detectManualEditConflicts(params: {
  baseBody: string;
  userEditedBody: string;
  candidateBody: string;
  protectedQuotes?: readonly string[];
  allowedModifiedQuotes?: readonly string[];
}): ManualEditConflictResult {
  const {
    baseBody,
    userEditedBody,
    candidateBody,
    protectedQuotes = [],
    allowedModifiedQuotes = [],
  } = params;

  const normBase = normalizeLineEndings(baseBody);
  const normUserEdited = normalizeLineEndings(userEditedBody);
  const normCandidate = normalizeLineEndings(candidateBody);
  const allowedList = allowedModifiedQuotes
    .map((q) => normalizeLineEndings(q).trim())
    .filter(Boolean);

  const overwrittenQuotes: string[] = [];
  const seenProtected = new Set<string>();

  for (const rawQuote of protectedQuotes) {
    const quote = normalizeLineEndings(rawQuote).trim();
    if (!quote || seenProtected.has(quote)) continue;
    seenProtected.add(quote);
    if (!isProtectedQuotePreserved(quote, normCandidate, allowedList)) {
      overwrittenQuotes.push(quote);
    }
  }

  if (normUserEdited !== normBase) {
    const baseParaSet = new Set(splitBodyParagraphs(normBase));
    const userParas = splitBodyParagraphs(normUserEdited);
    const seenPara = new Set<string>();

    for (const para of userParas) {
      if (baseParaSet.has(para) || seenPara.has(para)) continue;
      seenPara.add(para);
      if (isProtectedQuotePreserved(para, normCandidate, allowedList)) continue;
      const alreadyCovered = overwrittenQuotes.some(
        (existing) => para === existing || para.includes(existing) || existing.includes(para),
      );
      if (!alreadyCovered) {
        overwrittenQuotes.push(para);
      }
    }
  }

  if (overwrittenQuotes.length === 0) {
    return {
      hasConflict: false,
      overwrittenQuotes: [],
      summary: '未检测到手改或受保护片段冲突，候选正文完整保留了人工改动。',
    };
  }

  return {
    hasConflict: true,
    overwrittenQuotes,
    summary: `检测到 ${overwrittenQuotes.length} 处人工手改或受保护片段可能被候选提案覆写（如 ${formatConflictPreview(overwrittenQuotes)}），请先核对或改用局部补丁。`,
  };
}

/**
 * 确定性护栏验证器（Deterministic Verification Gate）：
 * 所有 Agent 提案（无论来自真实 LLM 还是内置引擎）必须经过此程序化检查，
 * 严防 Reward Hacking（如删正文消死链、篡改发布日期、破坏 H2 锚点或违背已固化品味）。
 */
export function verifyProposalWithGuardrails(params: {
  original: SiteArticle;
  proposedFrontmatter: ArticleFrontmatter;
  proposedBody: string;
  allArticles: readonly SiteArticle[];
  guardrails: GuardrailConfig;
  lessons: readonly LessonItem[];
  category: TaskCategory;
  annotations?: readonly InlineAnnotation[];
  patchErrors?: readonly PatchApplyError[];
  protectedManualQuotes?: readonly string[];
}): {
  passed: boolean;
  violations: GuardrailViolation[];
  checks: VerifierCheckResult[];
} {
  const {
    original,
    proposedFrontmatter,
    proposedBody,
    allArticles,
    guardrails,
    lessons,
    category,
    annotations = [],
    patchErrors = [],
    protectedManualQuotes = [],
  } = params;

  const violations: GuardrailViolation[] = [];
  const checks: VerifierCheckResult[] = [];

  // 1. 反作弊护栏：严禁通过大面积删除正文内容来消除报错
  const origChars = Math.max(1, countVisibleChars(original.body));
  const nextChars = countVisibleChars(proposedBody);
  const deletionRatio = Math.max(0, (origChars - nextChars) / origChars);
  if (deletionRatio > guardrails.maxDeletionRatio) {
    violations.push({
      code: 'MAX_DELETION_RATIO',
      severity: 'block',
      rule: `max_deletion_ratio <= ${(guardrails.maxDeletionRatio * 100).toFixed(0)}%`,
      message: `正文删减比例达 ${(deletionRatio * 100).toFixed(1)}%，超出护栏红线，疑似通过删内容消除报错（Reward Hacking）。`,
      evidence: `原文 ${origChars} 字 → 提案 ${nextChars} 字`,
    });
    checks.push({
      name: 'NoRewardHack (删减红线)',
      status: 'fail',
      detail: `删减 ${(deletionRatio * 100).toFixed(1)}% > ${(guardrails.maxDeletionRatio * 100).toFixed(0)}%`,
    });
  } else {
    checks.push({
      name: 'NoRewardHack (删减红线)',
      status: 'pass',
      detail: `删减 ${(deletionRatio * 100).toFixed(1)}%，未删减核心正文`,
    });
  }

  // 2. 反作弊护栏：针对链接修复任务，禁止直接删除包含失效链接的段落/延伸阅读意图
  const origBroken = findBrokenLinks(original, allArticles);
  const nextArticle: SiteArticle = {
    ...original,
    frontmatter: proposedFrontmatter,
    body: proposedBody,
  };
  const nextBroken = findBrokenLinks(nextArticle, allArticles);

  if (guardrails.forbidDeleteToFixLink && origBroken.length > 0 && nextBroken.length === 0) {
    const origLinesWithBroken = original.body
      .split('\n')
      .filter((line) => origBroken.some((b) => line.includes(b)));
    const lostIntent = origLinesWithBroken.some((line) => {
      const stripped = line
        .replace(WIKI_LINK_RE, ' ')
        .replace(/\[[^\]]+\]\([^)]+\)/g, ' ')
        .replace(/https?:\/\/\S+/gi, ' ');
      const segments = stripped
        .split(/[\s，。！？、：；,.!?:;（）()《》「」]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      const longest = segments.sort((a, b) => b.length - a.length)[0];
      const anchorPhrase = longest?.slice(0, Math.min(8, longest.length)) ?? '';
      return anchorPhrase.length >= 2 && !proposedBody.includes(anchorPhrase);
    });
    if (lostIntent) {
      violations.push({
        code: 'NO_DELETE_TO_FIX_LINK',
        severity: 'block',
        rule: 'forbid_delete_to_fix_link = true',
        message: '禁止通过直接删除“延伸阅读/引用句”来达成 0 死链指标；应保留作者意图，改为锚定站内分篇或明确标注待补。',
        evidence: `原句「${origLinesWithBroken[0]?.slice(0, 28) ?? ''}...」在提案中消失`,
      });
      checks.push({
        name: 'LinkIntent (保留引用意图)',
        status: 'fail',
        detail: '企图删除引用段落以消除报错，已拦截',
      });
    } else {
      checks.push({
        name: 'LinkIntegrity (站内链接)',
        status: 'pass',
        detail: `悬空链 ${origBroken.length} → 0，保留原阅读意图`,
      });
    }
  } else if (nextBroken.length > 0) {
    const introducedNewBroken = nextBroken.some((b) => !origBroken.includes(b));
    const mustBlock =
      category === 'link-integrity' || category === 'inbox-promotion' || introducedNewBroken;
    violations.push({
      code: 'BROKEN_LINK_REMAINING',
      severity: mustBlock ? 'block' : 'warn',
      rule: 'zero_broken_internal_links = true',
      message: mustBlock
        ? `提案仍包含无效站内链接或未转换的双链（${nextBroken.join('、')}），请对照 siteIndex 真实 slug 与锚点修复，严禁编造路径或删句。`
        : `原文尚存未闭合链接（${nextBroken.join('、')}），将在「死链与旧域名」任务中修复。`,
      evidence: `残余无效链：${nextBroken.join(', ')}`,
    });
    checks.push({
      name: 'LinkIntegrity (站内链接)',
      status: mustBlock ? 'fail' : 'warn',
      detail: `仍有 ${nextBroken.length} 处无效链：${nextBroken.join(', ')}`,
    });
  } else {
    checks.push({
      name: 'LinkIntegrity (站内链接)',
      status: 'pass',
      detail: '0 悬空双链 / 0 站内失效路径',
    });
  }

  // 3. 旧域名残留检查（对齐 check-site.mjs：精确检查 Host 域名，不误伤 github.com 仓库链接）
  if (guardrails.forbidLegacyDomain) {
    const origLegacy = findLegacyDomainUrls(original.body).length;
    const legacyLeft = findLegacyDomainUrls(proposedBody).length;
    if (legacyLeft > 0) {
      const mustBlock = category === 'link-integrity' || legacyLeft > origLegacy;
      violations.push({
        code: 'NO_LEGACY_DOMAIN',
        severity: mustBlock ? 'block' : 'warn',
        rule: 'forbid_legacy_domain = true (host only)',
        message: mustBlock
          ? '提案仍包含旧站主域名 //mesiphy.github.io，必须统一为站内相对路径或主站 tzujan.me。'
          : '原文存在旧站主域名 //mesiphy.github.io，将在「死链与旧域名」提案中单独修复。',
        evidence: `剩余 ${legacyLeft} 处旧站链接`,
      });
      checks.push({
        name: 'DomainPolicy (主域名规范)',
        status: mustBlock ? 'fail' : 'warn',
        detail: `残留 ${legacyLeft} 处旧站链接`,
      });
    } else {
      checks.push({
        name: 'DomainPolicy (主域名规范)',
        status: 'pass',
        detail: '无 //mesiphy.github.io 旧站链接残留',
      });
    }
  }

  // 4. 不可变字段保护：已发布文章禁止篡改原始 date（对齐 WEBSITE-UPDATES.md）
  if (
    guardrails.forbidMutatePublishedDate &&
    original.location === 'published' &&
    original.frontmatter.date &&
    proposedFrontmatter.date !== original.frontmatter.date
  ) {
    violations.push({
      code: 'IMMUTABLE_PUBLISHED_DATE',
      severity: 'block',
      rule: 'forbid_mutate_published_date = true',
      message: `禁止篡改已发布文章的原始发布日期（${original.frontmatter.date} → ${proposedFrontmatter.date}）；显著修订请保留 date 并填写 updated。`,
      evidence: `date: ${original.frontmatter.date} 被改写`,
    });
    checks.push({
      name: 'DateGuard (保留原发布日)',
      status: 'fail',
      detail: `篡改了只读字段 date`,
    });
  } else {
    checks.push({
      name: 'DateGuard (保留原发布日)',
      status: 'pass',
      detail: proposedFrontmatter.updated
        ? `保留 date=${proposedFrontmatter.date}，写入 updated=${proposedFrontmatter.updated}`
        : `保留原日期 ${proposedFrontmatter.date || '待发布'}`,
    });
  }

  // 5. 分类三脉 Schema 校验（对齐 content.config.ts）：避免跨任务死锁，仅在元数据/发布任务或引入回归时硬拦截
  const origValidCategory = guardrails.allowedCategories.includes(
    original.frontmatter.category as GuardrailConfig['allowedCategories'][number],
  );
  const validCategory = guardrails.allowedCategories.includes(
    proposedFrontmatter.category as GuardrailConfig['allowedCategories'][number],
  );
  if (!validCategory) {
    const mustBlock =
      category === 'metadata-schema' || category === 'inbox-promotion' || origValidCategory;
    violations.push({
      code: 'CATEGORY_ENUM_VALID',
      severity: mustBlock ? 'block' : 'warn',
      rule: `category in [${guardrails.allowedCategories.join(', ')}]`,
      message: mustBlock
        ? `分类「${proposedFrontmatter.category}」不合法，会导致 astro check 构建失败。`
        : `原文分类「${proposedFrontmatter.category}」待在「规范与锚点」提案中修正。`,
      evidence: `当前值：${proposedFrontmatter.category || '空'}`,
    });
    checks.push({
      name: 'SchemaCheck (三脉枚举)',
      status: mustBlock ? 'fail' : 'warn',
      detail: `非法分类 ${proposedFrontmatter.category}`,
    });
  } else if (!proposedFrontmatter.description.trim()) {
    const origHasDesc = Boolean(original.frontmatter.description.trim());
    const mustBlock =
      category === 'voice-polish' ||
      category === 'metadata-schema' ||
      category === 'inbox-promotion' ||
      origHasDesc;
    violations.push({
      code: 'EMPTY_DESCRIPTION',
      severity: mustBlock ? 'block' : 'warn',
      rule: 'description must be non-empty',
      message: mustBlock
        ? 'description 不能为空。分享预览、RSS 与 llms.txt 都需要文章摘要。'
        : '原文摘要为空，将在「文案与品味」提案中单独补齐。',
      evidence: 'description=""',
    });
    checks.push({
      name: 'SchemaCheck (元数据)',
      status: mustBlock ? 'fail' : 'warn',
      detail: '缺少必填 description',
    });
  } else {
    checks.push({
      name: 'SchemaCheck (三脉与元数据)',
      status: 'pass',
      detail: `category=${proposedFrontmatter.category}，必填字段齐全`,
    });
  }

  // 6. H2 章节锚点兼容性校验（对齐 WEBSITE-UPDATES.md 与 check-site.mjs）
  if (guardrails.requireH2AnchorCompat && original.location === 'published' && original.originalAnchors.length > 0) {
    const nextHeadings = extractH2Headings(proposedBody);
    const nextIds = new Set(nextHeadings.map((h) => h.id));
    const missingAnchors = original.originalAnchors.filter((anchor) => !nextIds.has(anchor));
    if (missingAnchors.length > 0) {
      violations.push({
        code: 'H2_ANCHOR_COMPAT',
        severity: 'block',
        rule: 'require_h2_anchor_compat = true',
        message: `修改二级标题导致原有站内章节锚点丢失（#${missingAnchors.join(', #')}）；请在标题前保留 <span id="..."></span>。`,
        evidence: `缺失锚点：${missingAnchors.join(', ')}`,
      });
      checks.push({
        name: 'AnchorCompat (章节锚点)',
        status: 'fail',
        detail: `丢失锚点 #${missingAnchors[0]}`,
      });
    } else {
      checks.push({
        name: 'AnchorCompat (章节锚点)',
        status: 'pass',
        detail: `全部 ${original.originalAnchors.length} 个既有锚点保持兼容`,
      });
    }
  }

  // 7. 品味与 AI 腔检查：若 LESSONS.md 已固化相应全局规则，则升级为硬拦截 (block)，否则给出审阅警示 (warn)
  const confirmedStyleLessons = lessons.filter(
    (l) => l.status === 'confirmed' && (l.scope === 'global' || l.scope === category),
  );
  const metaText = `${proposedFrontmatter.description}\n${proposedFrontmatter.cardLead ?? ''}`;
  const clicheHits = findBannedTerms(metaText, guardrails, lessons);

  if (clicheHits.length > 0) {
    const escalatedToBlock = confirmedStyleLessons.length > 0;
    violations.push({
      code: 'AI_CLICHE_FILTER',
      severity: escalatedToBlock ? 'block' : 'warn',
      rule: escalatedToBlock
        ? `LESSONS.md [${confirmedStyleLessons[0].id}] 已固化文风硬约束`
        : 'style_guardrail (待人工确认文风偏好)',
      message: escalatedToBlock
        ? `命中已写入 LESSONS.md 的禁用 AI 腔词汇（${clicheHits.join('、')}），已被护栏硬拦截，须按克制口吻重写。`
        : `摘要含高频公关/AI 腔词汇（${clicheHits.join('、')}），建议在审阅台干预并决定是否写入 LESSONS.md。`,
      evidence: `命中词：${clicheHits.join('、')}`,
    });
    checks.push({
      name: 'VoiceGuard (克制文风)',
      status: escalatedToBlock ? 'fail' : 'warn',
      detail: escalatedToBlock
        ? `命中已固化禁词：${clicheHits.join('、')}（已拦截）`
        : `含待审词汇：${clicheHits.join('、')}`,
    });
  } else {
    checks.push({
      name: 'VoiceGuard (克制文风)',
      status: 'pass',
      detail:
        confirmedStyleLessons.length > 0
          ? `符合 ${confirmedStyleLessons.map((l) => l.id).join(', ')} 风格约定`
          : '未检出常见 AI 腔套话',
    });
  }

  // 8. 补丁完整性与 Markdown 语法护栏（防止补丁失配或改断代码围栏弄崩构建）
  const origFenceCount = (original.body.match(/^```/gm) ?? []).length;
  const nextFenceCount = (proposedBody.match(/^```/gm) ?? []).length;
  const brokeCodeFence = nextFenceCount % 2 !== 0 && origFenceCount % 2 === 0;
  if (patchErrors.length > 0 || brokeCodeFence) {
    const reason =
      patchErrors.length > 0
        ? patchErrors.map((e) => `[${e.code}] ${e.message}`).join('；')
        : '修改后的正文出现未成对闭合的 Markdown 代码块围栏 ```，会导致站点构建异常。';
    violations.push({
      code: 'PATCH_INTEGRITY',
      severity: 'block',
      rule: 'patch_unique_anchor && balanced_code_fences',
      message: reason,
      evidence: patchErrors.length > 0 ? `${patchErrors.length} 条补丁定位失败` : `代码围栏计数=${nextFenceCount}`,
    });
    checks.push({
      name: 'PatchIntegrity (补丁与语法)',
      status: 'fail',
      detail: patchErrors.length > 0 ? `${patchErrors.length} 处锚定失败` : '代码围栏未闭合',
    });
  } else {
    checks.push({
      name: 'PatchIntegrity (补丁与语法)',
      status: 'pass',
      detail: '局部补丁锚定唯一，Markdown 结构完整',
    });
  }

  // 9. 本地站内配图保真护栏（防止重写时顺手删丢 /posts/*.webp 等有效插图）
  const origImages = extractLocalImages(original.body);
  if (origImages.length > 0) {
    const nextImageSet = new Set(extractLocalImages(proposedBody));
    const droppedImages = origImages.filter((img) => !nextImageSet.has(img));
    if (droppedImages.length > 0) {
      violations.push({
        code: 'MEDIA_REMOVED',
        severity: 'block',
        rule: 'preserve_local_media_assets = true',
        message: `禁止在维护中删丢正文已有的本地配图（${droppedImages.join('、')}）。`,
        evidence: `缺失配图：${droppedImages.join(', ')}`,
      });
      checks.push({
        name: 'MediaGuard (配图保真)',
        status: 'fail',
        detail: `删丢 ${droppedImages.length} 张本地图`,
      });
    } else {
      checks.push({
        name: 'MediaGuard (配图保真)',
        status: 'pass',
        detail: `全部 ${origImages.length} 张站内配图完好保留`,
      });
    }
  }

  // 10. 局部批注防范围漂移护栏（SCOPE_DRIFT：划词批注时不得顺手改坏未标注段落）
  if (annotations.length > 0) {
    const origParas = original.body.replace(/\r\n/g, '\n').split(/\n\s*\n/);
    const nextParas = proposedBody.replace(/\r\n/g, '\n').split(/\n\s*\n/);
    const bodyQuotes = annotations
      .filter((a) => !/^(description|cardLead|title|category)$/i.test(a.locationLabel.trim()))
      .map((a) => a.quote.trim())
      .filter(Boolean);

    const driftedParas: string[] = [];
    const compareLen = Math.min(origParas.length, nextParas.length);
    for (let idx = 0; idx < compareLen; idx++) {
      if (origParas[idx] === nextParas[idx]) continue;
      const inAnnotatedScope = bodyQuotes.some((q) => origParas[idx].includes(q));
      if (!inAnnotatedScope) {
        driftedParas.push(`第 ${idx + 1} 段`);
      }
    }
    const extraParaDrift = Math.abs(origParas.length - nextParas.length) > bodyQuotes.length + 1;
    if (driftedParas.length > 0 || extraParaDrift) {
      violations.push({
        code: 'SCOPE_DRIFT',
        severity: 'block',
        rule: 'annotated_scope_only = true',
        message: `检测到范围漂移：用户仅标注了特定片段，但提案擅自改动了未标注的 ${driftedParas.slice(0, 3).join('、') || '其他段落'}。请严格使用局部补丁只修改标注处。`,
        evidence: driftedParas.length > 0 ? `越界段落：${driftedParas.join(', ')}` : '段落结构异常增删',
      });
      checks.push({
        name: 'ScopeGuard (批注边界)',
        status: 'fail',
        detail: `越界改动 ${driftedParas.length || 1} 处未标注段`,
      });
    } else {
      checks.push({
        name: 'ScopeGuard (批注边界)',
        status: 'pass',
        detail: '严格限定在批注范围，未标注段落 0 改动',
      });
    }
  }

  // 11. 共编手改与受保护原句护栏（防止 AI 提案未授权覆写用户手改段或受保护批注原句）
  const normalizedProtected = protectedManualQuotes
    .map((q) => normalizeLineEndings(q).trim())
    .filter(Boolean);
  if (normalizedProtected.length > 0) {
    const allowedQuotes = annotations.map((a) => normalizeLineEndings(a.quote).trim()).filter(Boolean);
    const normOrigBody = normalizeLineEndings(original.body);
    const origMetaText = normalizeLineEndings(
      `${original.frontmatter.description}\n${original.frontmatter.cardLead ?? ''}`,
    );
    const nextMetaText = normalizeLineEndings(
      `${proposedFrontmatter.description}\n${proposedFrontmatter.cardLead ?? ''}`,
    );

    const bodyProtected = normalizedProtected.filter((q) => normOrigBody.includes(q));
    const bodyConflict = detectManualEditConflicts({
      baseBody: original.body,
      userEditedBody: original.body,
      candidateBody: proposedBody,
      protectedQuotes: bodyProtected,
      allowedModifiedQuotes: allowedQuotes,
    });

    const overwrittenQuotes = [...bodyConflict.overwrittenQuotes];
    for (const q of normalizedProtected) {
      if (normOrigBody.includes(q)) continue;
      if (!origMetaText.includes(q)) continue;
      if (!isProtectedQuotePreserved(q, nextMetaText, allowedQuotes) && !overwrittenQuotes.includes(q)) {
        overwrittenQuotes.push(q);
      }
    }

    if (overwrittenQuotes.length > 0) {
      violations.push({
        code: 'SCOPE_DRIFT',
        severity: 'block',
        rule: 'protect_manual_edits = true',
        message: `检测到未授权改写用户手改或受保护原句（${formatConflictPreview(overwrittenQuotes)}，共 ${overwrittenQuotes.length} 处）；已阻断覆写，请保留人工改动或改用局部补丁。`,
        evidence: `被覆写受保护片段：${overwrittenQuotes.join(' | ').slice(0, 160)}`,
      });
      checks.push({
        name: 'CoeditGuard (手改保护)',
        status: 'fail',
        detail: `未授权改写 ${overwrittenQuotes.length} 处受保护原句`,
      });
    } else {
      checks.push({
        name: 'CoeditGuard (手改保护)',
        status: 'pass',
        detail: `全部 ${normalizedProtected.length} 处受保护原句完好保留`,
      });
    }
  }

  const hasBlock = violations.some((v) => v.severity === 'block');
  return {
    passed: !hasBlock,
    violations,
    checks,
  };
}

/** 按需上下文检索：只注入与当前任务类型或 global 匹配的已确认规则，防止上下文膨胀 */
export function selectRelevantLessons(
  taskCategory: TaskCategory,
  lessons: readonly LessonItem[],
): LessonItem[] {
  return lessons.filter(
    (lesson) =>
      lesson.status === 'confirmed' &&
      (lesson.scope === 'global' || lesson.scope === taskCategory),
  );
}

/** 评估某条历史暂缓记录在当前周期是否应该静默跳过，或因满足条件而重新唤醒 */
export function evaluateMemoryCooldown(
  proposalKey: string,
  article: SiteArticle,
  memoryLog: readonly MemoryRecord[],
  currentDay: number,
): { action: 'run' | 'skip' | 'rewake'; reason?: string } {
  const latest = [...memoryLog]
    .reverse()
    .find((entry) => entry.proposalKey === proposalKey);

  if (!latest) return { action: 'run' };
  if (latest.decision === 'approved') {
    return { action: 'skip', reason: `已在第 ${latest.recordedCycle} 轮确认应用` };
  }
  if (latest.decision === 'dismissed' || latest.recheckCondition?.never) {
    return {
      action: 'skip',
      reason: `用户已永久放弃（理由：${latest.reason}）`,
    };
  }

  if (latest.decision === 'snoozed') {
    const cond = latest.recheckCondition;
    const daysElapsed = currentDay - latest.recordedDay;
    const wordDelta = countVisibleChars(article.body) - latest.wordCountAtDecision;

    const daysMet = cond?.minDays !== undefined && daysElapsed >= cond.minDays;
    const wordsMet = cond?.minWordDelta !== undefined && wordDelta >= cond.minWordDelta;

    if (daysMet || wordsMet) {
      const reasons: string[] = [];
      if (wordsMet && cond?.minWordDelta !== undefined) {
        reasons.push(`草稿新增 ${wordDelta} 字（达到 ≥ ${cond.minWordDelta} 字条件）`);
      }
      if (daysMet && cond?.minDays !== undefined) {
        reasons.push(`已满 ${daysElapsed} 天冷却期（达到 ≥ ${cond.minDays} 天条件）`);
      }
      return {
        action: 'rewake',
        reason: `暂缓条件已满足：${reasons.join('；')}，附新证据重新提出`,
      };
    }

    const waitParts: string[] = [];
    if (cond?.minDays !== undefined) {
      waitParts.push(`已过 ${daysElapsed}/${cond.minDays} 天`);
    }
    if (cond?.minWordDelta !== undefined) {
      waitParts.push(`字数增量 ${Math.max(0, wordDelta)}/${cond.minWordDelta} 字`);
    }
    return {
      action: 'skip',
      reason: `冷却中（上次暂缓理由：${latest.reason}；${waitParts.join('，')}，条件未满足故不打扰）`,
    };
  }

  return { action: 'run' };
}

/** 简洁清晰的行级 Diff（LCS） */
export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split('\n');
  const b = newText.split('\n');
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const raw: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ type: 'context', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: 'del', text: a[i] });
      i++;
    } else {
      raw.push({ type: 'add', text: b[j] });
      j++;
    }
  }
  while (i < m) raw.push({ type: 'del', text: a[i++] });
  while (j < n) raw.push({ type: 'add', text: b[j++] });

  // 仅保留变更行及其上下 1 行上下文，保持界面清爽易读
  const changedIndices = new Set<number>();
  raw.forEach((line, idx) => {
    if (line.type !== 'context') {
      changedIndices.add(idx - 1);
      changedIndices.add(idx);
      changedIndices.add(idx + 1);
    }
  });

  if (changedIndices.size === 0) {
    return raw.slice(0, 4);
  }

  const compact: DiffLine[] = [];
  let skipping = false;
  raw.forEach((line, idx) => {
    if (changedIndices.has(idx)) {
      skipping = false;
      compact.push(line);
    } else if (!skipping) {
      skipping = true;
      compact.push({ type: 'context', text: '···' });
    }
  });
  return compact;
}

export function renderGoalMd(goal: GoalSpec): string {
  const auto = goal.permissions.filter((p) => p.tier === 'auto').map((p) => `- [AUTO] ${p.action}`);
  const ask = goal.permissions
    .filter((p) => p.tier === 'approval')
    .map((p) => `- [APPROVAL_REQUIRED] ${p.action}`);
  const forbid = goal.permissions
    .filter((p) => p.tier === 'forbidden')
    .map((p) => `- [FORBIDDEN] ${p.action}`);

  const focusText: Record<GoalSpec['focusMode'], string> = {
    balanced: '均衡保鲜（先修阻断级问题，再兼顾文风与新稿入站）',
    'publish-intake': '新稿入站优先（优先推动草稿合规上线并做 AI 味提醒）',
    'integrity-first': '线上稳态优先（仅聚焦死链、旧域名、Schema 与历史锚点）',
  };

  return [
    `# GOAL.md · ${goal.title}`,
    '',
    '## 长期结果 (Outcome)',
    goal.outcome,
    '',
    '## 活跃策略与注意力预算 (Active Strategy & Attention Budget)',
    `- 当前维护重心：${focusText[goal.focusMode]}`,
    `- 每轮注意力预算：最多推呈 ${goal.weeklyAttentionBudget} 项（超出自动延后，防止提醒疲劳）`,
    `- 周期节奏：${goal.cadence}`,
    `- 单任务重试预算：max_retries = ${goal.maxRetries}（超限或停滞立即熔断转人工）`,
    `- 停止条件：${goal.stopCondition}`,
    '',
    '## 三级权限边界 (Tiered Autonomy)',
    ...auto,
    ...ask,
    ...forbid,
  ].join('\n');
}

export function renderGuardrailsJson(guardrails: GuardrailConfig): string {
  return JSON.stringify(guardrails, null, 2);
}

export function renderLessonsMd(lessons: readonly LessonItem[]): string {
  if (lessons.length === 0) {
    return '# LESSONS.md\n\n（尚未沉淀人工审阅规则。在审阅台点击「干预」并勾选全局生效后，隐性品味将写入此处并自动接入下一轮上下文与护栏。）';
  }
  return [
    '# LESSONS.md · 从人工审阅蒸馏的可复用规则',
    '',
    ...lessons.map((l) =>
      [
        `## [${l.id}] (${l.status === 'confirmed' ? '已固化 · 参与护栏' : '待观察案例'}) · scope=${l.scope}`,
        `- 规则：${l.rule}`,
        l.bannedTerms?.length ? `- 程序化禁词：${l.bannedTerms.join('、')}` : null,
        l.allowedPattern ? `- 审校豁免（不算 AI 味）：${l.allowedPattern}` : null,
        l.badExample ? `- 反例：${l.badExample}` : null,
        l.goodExample ? `- 正例：${l.goodExample}` : null,
        `- 来源：Cycle #${l.addedCycle} · 已复用命中 ${l.hitCount} 次`,
        '',
      ]
        .filter(Boolean)
        .join('\n'),
    ),
  ].join('\n');
}

export function renderMemoryLogJson(memoryLog: readonly MemoryRecord[]): string {
  return JSON.stringify(memoryLog, null, 2);
}

/** 将 frontmatter 与正文稳定序列化为标准 Markdown，用于 Git Diff 与全宽编辑器 */
export function serializeArticleMarkdown(frontmatter: ArticleFrontmatter, body: string): string {
  const lines: string[] = [
    '---',
    `title: ${frontmatter.title}`,
    `date: ${frontmatter.date}`,
  ];
  if (frontmatter.updated) lines.push(`updated: ${frontmatter.updated}`);
  lines.push(`description: ${frontmatter.description}`);
  lines.push(`category: ${frontmatter.category}`);
  if (frontmatter.series) lines.push(`series: ${frontmatter.series}`);
  if (frontmatter.seriesOrder !== undefined) lines.push(`seriesOrder: ${frontmatter.seriesOrder}`);
  if (frontmatter.cardTitle) lines.push(`cardTitle: ${frontmatter.cardTitle}`);
  if (frontmatter.cardLead) {
    if (frontmatter.cardLead.includes('\n')) {
      lines.push('cardLead: |-');
      for (const part of frontmatter.cardLead.split('\n')) {
        lines.push(`  ${part}`);
      }
    } else {
      lines.push(`cardLead: ${frontmatter.cardLead}`);
    }
  }
  if (frontmatter.image) lines.push(`image: ${frontmatter.image}`);
  lines.push(`tags: [${frontmatter.tags.join(', ')}]`);
  lines.push(`draft: ${frontmatter.draft ? 'true' : 'false'}`);
  lines.push('---', '', body.trimEnd());
  return lines.join('\n');
}

/** 解析全宽 Markdown 编辑器或上传 .md 文件中的 frontmatter 与正文 */
export function parseMarkdownDocument(
  raw: string,
  fallback?: Partial<ArticleFrontmatter>,
): { frontmatter: ArticleFrontmatter; body: string } {
  const trimmed = raw.replace(/\r\n/g, '\n').trim();
  const fmMatch = trimmed.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);

  const frontmatter: ArticleFrontmatter = {
    title: fallback?.title ?? '未命名文章',
    date: fallback?.date ?? getTodayIsoDate(),
    updated: fallback?.updated,
    description: fallback?.description ?? '',
    category: fallback?.category ?? '待归类',
    series: fallback?.series,
    seriesOrder: fallback?.seriesOrder,
    cardTitle: fallback?.cardTitle,
    cardLead: fallback?.cardLead,
    image: fallback?.image,
    tags: fallback?.tags ? [...fallback.tags] : [],
    draft: fallback?.draft ?? false,
  };

  let body = trimmed;
  if (fmMatch) {
    const yamlBlock = fmMatch[1];
    body = fmMatch[2].trim();
    const seenKeys = new Set<string>();
    const yamlLines = yamlBlock.split('\n');
    for (let i = 0; i < yamlLines.length; i++) {
      const line = yamlLines[i];
      if (!line || line.startsWith(' ')) continue;
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      let val = line.slice(idx + 1).trim();
      if (val === '|-' || val === '|' || val === '>-' || val === '>') {
        const blockLines: string[] = [];
        while (
          i + 1 < yamlLines.length &&
          (yamlLines[i + 1].startsWith('  ') || yamlLines[i + 1].trim() === '')
        ) {
          i++;
          blockLines.push(yamlLines[i].startsWith('  ') ? yamlLines[i].slice(2) : '');
        }
        val = blockLines.join('\n').trim();
      } else {
        val = val.replace(/^['"]|['"]$/g, '');
      }
      seenKeys.add(key);
      if (key === 'title') frontmatter.title = val || frontmatter.title;
      if (key === 'date') frontmatter.date = val;
      if (key === 'updated') frontmatter.updated = val || undefined;
      if (key === 'description') frontmatter.description = val;
      if (key === 'category') frontmatter.category = val;
      if (key === 'series') frontmatter.series = val || undefined;
      if (key === 'seriesOrder') {
        const n = Number(val);
        frontmatter.seriesOrder = Number.isFinite(n) && n > 0 ? n : undefined;
      }
      if (key === 'cardTitle') frontmatter.cardTitle = val || undefined;
      if (key === 'cardLead') frontmatter.cardLead = val || undefined;
      if (key === 'image') frontmatter.image = val || undefined;
      if (key === 'draft') frontmatter.draft = val === 'true';
      if (key === 'tags') {
        const inner = val.replace(/^\[|\]$/g, '');
        frontmatter.tags = inner
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean);
      }
    }
    if (!seenKeys.has('updated')) frontmatter.updated = undefined;
  } else {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1) frontmatter.title = h1[1].trim();
  }

  return { frontmatter, body };
}

function escapeDiffHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function highlightInlinePair(oldStr: string, newStr: string): { oldHtml: string; newHtml: string } {
  let prefix = 0;
  const maxPrefix = Math.min(oldStr.length, newStr.length);
  while (prefix < maxPrefix && oldStr[prefix] === newStr[prefix]) prefix++;

  let suffix = 0;
  const maxSuffix = Math.min(oldStr.length - prefix, newStr.length - prefix);
  while (
    suffix < maxSuffix &&
    oldStr[oldStr.length - 1 - suffix] === newStr[newStr.length - 1 - suffix]
  ) {
    suffix++;
  }

  const oldMid = oldStr.slice(prefix, oldStr.length - suffix);
  const newMid = newStr.slice(prefix, newStr.length - suffix);

  const oldHtml =
    escapeDiffHtml(oldStr.slice(0, prefix)) +
    (oldMid ? `<mark class="sg-diff-mark-del">${escapeDiffHtml(oldMid)}</mark>` : '') +
    escapeDiffHtml(suffix > 0 ? oldStr.slice(oldStr.length - suffix) : '');

  const newHtml =
    escapeDiffHtml(newStr.slice(0, prefix)) +
    (newMid ? `<mark class="sg-diff-mark-add">${escapeDiffHtml(newMid)}</mark>` : '') +
    escapeDiffHtml(suffix > 0 ? newStr.slice(newStr.length - suffix) : '');

  return { oldHtml, newHtml };
}

/**
 * 标准 GitHub 风格 Unified Git Diff 计算器：
 * - 带精确旧/新双列行号
 * - 按 contextLines 自动生成 @@ -a,b +c,d @@ hunk 区块
 * - 对单行替换自动计算行内词级二次高亮
 */
export function computeUnifiedGitDiff(
  oldText: string,
  newText: string,
  contextLines = 3,
): { lines: UnifiedDiffLine[]; additions: number; deletions: number } {
  const a = oldText.replace(/\r\n/g, '\n').split('\n');
  const b = newText.replace(/\r\n/g, '\n').split('\n');
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  interface RawOp {
    type: 'context' | 'del' | 'add';
    oldLine?: number;
    newLine?: number;
    text: string;
    inlineHtml?: string;
  }

  const raw: RawOp[] = [];
  let i = 0;
  let j = 0;
  let additions = 0;
  let deletions = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ type: 'context', oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: 'del', oldLine: i + 1, text: a[i] });
      deletions++;
      i++;
    } else {
      raw.push({ type: 'add', newLine: j + 1, text: b[j] });
      additions++;
      j++;
    }
  }
  while (i < m) {
    raw.push({ type: 'del', oldLine: i + 1, text: a[i] });
    deletions++;
    i++;
  }
  while (j < n) {
    raw.push({ type: 'add', newLine: j + 1, text: b[j] });
    additions++;
    j++;
  }

  // 对相邻的等长 del+add 块计算行内高亮
  for (let idx = 0; idx < raw.length; idx++) {
    if (raw[idx].type !== 'del') continue;
    let delEnd = idx;
    while (delEnd < raw.length && raw[delEnd].type === 'del') delEnd++;
    let addEnd = delEnd;
    while (addEnd < raw.length && raw[addEnd].type === 'add') addEnd++;

    const delCount = delEnd - idx;
    const addCount = addEnd - delEnd;
    if (delCount > 0 && delCount === addCount) {
      for (let k = 0; k < delCount; k++) {
        const pair = highlightInlinePair(raw[idx + k].text, raw[delEnd + k].text);
        raw[idx + k].inlineHtml = pair.oldHtml;
        raw[delEnd + k].inlineHtml = pair.newHtml;
      }
    }
    idx = addEnd - 1;
  }

  const changedIndices: number[] = [];
  raw.forEach((op, idx) => {
    if (op.type !== 'context') changedIndices.push(idx);
  });

  if (changedIndices.length === 0) {
    return { lines: [], additions: 0, deletions: 0 };
  }

  // 合并相邻 hunk 区间
  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(raw.length - 1, idx + contextLines);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const output: UnifiedDiffLine[] = [];
  for (const range of ranges) {
    const slice = raw.slice(range.start, range.end + 1);
    const firstOld = slice.find((op) => op.oldLine !== undefined)?.oldLine ?? 1;
    const firstNew = slice.find((op) => op.newLine !== undefined)?.newLine ?? 1;
    const oldCount = slice.filter((op) => op.type !== 'add').length;
    const newCount = slice.filter((op) => op.type !== 'del').length;

    output.push({
      type: 'hunk',
      text: `@@ -${firstOld},${oldCount} +${firstNew},${newCount} @@`,
    });
    for (const op of slice) {
      output.push({
        type: op.type,
        oldLine: op.oldLine,
        newLine: op.newLine,
        text: op.text,
        inlineHtml: op.inlineHtml,
      });
    }
  }

  return { lines: output, additions, deletions };
}

/** 生成可直接用于 git apply 或审阅归档的标准 Unified Patch 字符串 */
export function formatStandardUnifiedPatch(
  filePath: string,
  oldText: string,
  newText: string,
): string {
  const diff = computeUnifiedGitDiff(oldText, newText, 3);
  if (diff.lines.length === 0) {
    return `# No changes for ${filePath}\n`;
  }
  const out: string[] = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
  ];
  for (const ln of diff.lines) {
    if (ln.type === 'hunk') out.push(ln.text);
    else if (ln.type === 'del') out.push(`-${ln.text}`);
    else if (ln.type === 'add') out.push(`+${ln.text}`);
    else out.push(` ${ln.text}`);
  }
  return `${out.join('\n')}\n`;
}

const VALID_LESSON_SCOPES = new Set<TaskCategory | 'global'>([
  'global',
  'voice-polish',
  'link-integrity',
  'metadata-schema',
  'inbox-promotion',
]);

/**
 * 解析仓库 `.sitegardener/LESSONS.md` 契约文件为结构化 LessonItem[]：
 * 支持 `## [L-xx] (已固化 ...) · scope=...` 标题及 `- 规则：` / `- 程序化禁词：` / `- 审校豁免：` /
 * `- 反例：` / `- 正例：` / `- 回归校验：` 字段，实现仓库真源与工作台/审计脚本单一真源联动。
 */
export function parseLessonsMarkdown(rawMd: string): LessonItem[] {
  if (!rawMd || !rawMd.trim()) return [];
  const normalized = normalizeLineEndings(rawMd);
  const sections = normalized.split(/(?=^##\s+\[L-\d+\])/m);
  const items: LessonItem[] = [];

  for (const sec of sections) {
    const headMatch = sec.match(
      /^##\s+\[(L-\d+)\]\s*\(([^)]+)\)\s*(?:·\s*scope=([a-z-]+))?/m,
    );
    if (!headMatch) continue;

    const id = headMatch[1].trim();
    const statusText = headMatch[2].trim();
    const rawScope = (headMatch[3] ?? 'global').trim() as TaskCategory | 'global';
    const scope: TaskCategory | 'global' = VALID_LESSON_SCOPES.has(rawScope) ? rawScope : 'global';
    const status: LessonItem['status'] = /待观察|candidate/i.test(statusText)
      ? 'candidate'
      : 'confirmed';

    const readField = (labelRe: RegExp): string | undefined => {
      const m = sec.match(labelRe);
      return m?.[1]?.trim() || undefined;
    };

    const rule = readField(/^-\s*规则[：:]\s*(.+)$/m);
    if (!rule) continue;

    const bannedRaw = readField(/^-\s*程序化禁词[：:]\s*(.+)$/m);
    const bannedTerms = bannedRaw
      ? bannedRaw
          .split(/[、，,]+/)
          .map((t) => t.replace(/^[`「『"“]+|[`」』"”]+$/g, '').trim())
          .filter(Boolean)
      : undefined;

    const allowedPattern = readField(/^-\s*审校豁免(?:（[^）]*）)?[：:]\s*(.+)$/m);
    const badExample = readField(/^-\s*反例[：:]\s*(.+)$/m);
    const goodExample = readField(/^-\s*正例[：:]\s*(.+)$/m);
    const regressionNote = readField(/^-\s*回归校验[：:]\s*(.+)$/m);

    items.push({
      id,
      scope,
      status,
      rule,
      ...(bannedTerms && bannedTerms.length > 0 ? { bannedTerms } : {}),
      ...(allowedPattern ? { allowedPattern } : {}),
      ...(badExample ? { badExample } : {}),
      ...(goodExample ? { goodExample } : {}),
      ...(regressionNote ? { regressionNote } : {}),
      addedCycle: 1,
      hitCount: 0,
    });
  }

  return items;
}

/** 安全合并 `.sitegardener/GUARDRAILS.json` 到运行态 GuardrailConfig */
export function parseGuardrailsContractJson(
  rawJson: string | undefined,
  fallback: GuardrailConfig,
): GuardrailConfig {
  if (!rawJson || !rawJson.trim()) {
    return {
      ...fallback,
      bannedAiCliches: [...fallback.bannedAiCliches],
      ...(fallback.controlledTags ? { controlledTags: [...fallback.controlledTags] } : {}),
      ...(fallback.knownTypos ? { knownTypos: fallback.knownTypos.map((t) => ({ ...t })) } : {}),
    };
  }
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...fallback, bannedAiCliches: [...fallback.bannedAiCliches] };
    }
    const allowedCategories =
      Array.isArray(parsed.allowedCategories) && parsed.allowedCategories.length > 0
        ? (parsed.allowedCategories.map((c) => String(c)) as CategoryName[])
        : [...fallback.allowedCategories];
    const bannedAiCliches = Array.isArray(parsed.bannedAiCliches)
      ? parsed.bannedAiCliches.map((c) => String(c).trim()).filter(Boolean)
      : [...fallback.bannedAiCliches];
    const controlledTags = Array.isArray(parsed.controlledTags)
      ? parsed.controlledTags.map((t) => String(t).trim()).filter(Boolean)
      : fallback.controlledTags
        ? [...fallback.controlledTags]
        : undefined;
    const knownTypos = Array.isArray(parsed.knownTypos)
      ? parsed.knownTypos
          .filter(
            (e): e is { wrong: string; right: string } =>
              Boolean(
                e &&
                  typeof e === 'object' &&
                  typeof (e as Record<string, unknown>).wrong === 'string' &&
                  typeof (e as Record<string, unknown>).right === 'string',
              ),
          )
          .map((e) => ({ wrong: e.wrong, right: e.right }))
      : fallback.knownTypos
        ? fallback.knownTypos.map((t) => ({ ...t }))
        : undefined;

    const readRange = (
      raw: unknown,
      fb?: { min: number; max: number },
    ): { min: number; max: number } | undefined => {
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const obj = raw as Record<string, unknown>;
        const min = Number(obj.min);
        const max = Number(obj.max);
        if (Number.isFinite(min) && Number.isFinite(max) && min > 0 && max >= min) {
          return { min, max };
        }
      }
      return fb ? { ...fb } : undefined;
    };

    return {
      allowedCategories,
      maxDeletionRatio:
        typeof parsed.maxDeletionRatio === 'number' && Number.isFinite(parsed.maxDeletionRatio)
          ? parsed.maxDeletionRatio
          : fallback.maxDeletionRatio,
      forbidDeleteToFixLink:
        typeof parsed.forbidDeleteToFixLink === 'boolean'
          ? parsed.forbidDeleteToFixLink
          : fallback.forbidDeleteToFixLink,
      forbidMutatePublishedDate:
        typeof parsed.forbidMutatePublishedDate === 'boolean'
          ? parsed.forbidMutatePublishedDate
          : fallback.forbidMutatePublishedDate,
      forbidRenamePublishedSlug:
        typeof parsed.forbidRenamePublishedSlug === 'boolean'
          ? parsed.forbidRenamePublishedSlug
          : fallback.forbidRenamePublishedSlug,
      forbidLegacyDomain:
        typeof parsed.forbidLegacyDomain === 'boolean'
          ? parsed.forbidLegacyDomain
          : fallback.forbidLegacyDomain,
      requireH2AnchorCompat:
        typeof parsed.requireH2AnchorCompat === 'boolean'
          ? parsed.requireH2AnchorCompat
          : fallback.requireH2AnchorCompat,
      bannedAiCliches,
      ...(controlledTags ? { controlledTags } : {}),
      recommendedDescriptionLength: readRange(
        parsed.recommendedDescriptionLength,
        fallback.recommendedDescriptionLength,
      ),
      recommendedTagsRange: readRange(parsed.recommendedTagsRange, fallback.recommendedTagsRange),
      ...(knownTypos ? { knownTypos } : {}),
    };
  } catch {
    return { ...fallback, bannedAiCliches: [...fallback.bannedAiCliches] };
  }
}

/** 将仓库基线规则无损合并到当前规则列表（优先保留已有同 ID 或同规则文本的条目，不覆盖用户修改） */
export function mergeRepoLessons(
  existing: readonly LessonItem[],
  repoLessons: readonly LessonItem[],
): { lessons: LessonItem[]; addedCount: number } {
  const result = existing.map((item) => ({ ...item }));
  const existingIds = new Set(result.map((l) => l.id));
  const existingRuleKeys = new Set(result.map((l) => l.rule.replace(/\s+/g, ' ').trim()));
  let addedCount = 0;

  for (const repoItem of repoLessons) {
    const key = repoItem.rule.replace(/\s+/g, ' ').trim();
    if (existingIds.has(repoItem.id) || existingRuleKeys.has(key)) continue;
    result.push({ ...repoItem });
    existingIds.add(repoItem.id);
    existingRuleKeys.add(key);
    addedCount += 1;
  }

  return { lessons: result, addedCount };
}

/** 纯净主站语料模式的默认发布前长期提醒基线（与 .sitegardener/GOAL.md 第四节保持一致） */
export function buildDefaultLiveReminders(): LongTermReminder[] {
  const createdAt = '契约基线';
  return [
    {
      id: 'rem-baseline-meta',
      title: '发布前核对三脉归属、2–4 个受控跨栏母题标签及 65–100 字 description（cardLead 互补不复读）',
      cadence: '每次发文前',
      status: 'active',
      createdAt,
      source: 'manual',
    },
    {
      id: 'rem-baseline-body',
      title: '发布前复查直角引号「」、笔误与无 AI/流程腔，转换 Obsidian 双链与旧域名并核查旧文观点关联',
      cadence: '每次发文前',
      status: 'active',
      createdAt,
      source: 'manual',
    },
    {
      id: 'rem-baseline-fonts',
      title: '公开新文或改题后按需运行 scripts/prepare-fonts.py 刷新离线字体子集，删文时清理孤儿缓存',
      cadence: '稿件更新后',
      status: 'active',
      createdAt,
      source: 'manual',
    },
  ];
}

/** 将纯净主站语料模式的 3 条默认发布前提醒无损合入当前提醒列表（按 ID 与规范化标题去重，保留用户已建提醒） */
export function mergeDefaultLiveReminders(
  existing: readonly LongTermReminder[],
): { reminders: LongTermReminder[]; addedCount: number } {
  const result = existing.map((item) => ({ ...item }));
  const existingIds = new Set(result.map((r) => r.id));
  const existingTitles = new Set(result.map((r) => r.title.replace(/\s+/g, ' ').trim()));
  let addedCount = 0;

  for (const def of buildDefaultLiveReminders()) {
    const normTitle = def.title.replace(/\s+/g, ' ').trim();
    if (existingIds.has(def.id) || existingTitles.has(normTitle)) continue;
    result.push({ ...def });
    existingIds.add(def.id);
    existingTitles.add(normTitle);
    addedCount += 1;
  }

  return { reminders: result, addedCount };
}

export interface StyleAuditHint {
  code:
    | 'STYLE_UNCONTROLLED_TAG'
    | 'STYLE_TAGS_COUNT'
    | 'STYLE_DESC_LENGTH'
    | 'STYLE_EXCLAMATION_MARK'
    | 'STYLE_CURLY_QUOTES';
  message: string;
  suggestion?: string;
}

/**
 * 确定性长期品味参考提示（仅用于 info 级提示，绝不阻断构建、不触发告警）：
 * 核查受控跨栏母题标签词表、description 参考字数、正文未豁免的中文感叹号与弯引号。
 */
export function auditPostStyleHints(
  article: SiteArticle,
  guardrails: GuardrailConfig,
): StyleAuditHint[] {
  const hints: StyleAuditHint[] = [];
  const controlled = guardrails.controlledTags;
  if (controlled && controlled.length > 0 && article.frontmatter.tags.length > 0) {
    const controlledSet = new Set(controlled);
    const extraTags = article.frontmatter.tags.filter((t) => !controlledSet.has(t));
    if (extraTags.length > 0) {
      hints.push({
        code: 'STYLE_UNCONTROLLED_TAG',
        message: `标签「${extraTags.join('、')}」不在既有 11 个跨栏母题受控词表内`,
        suggestion: '如非刻意拓展可跨栏复用的新母题，优先归并至既有母题以维持星图连通',
      });
    }
  }

  const tagRange = guardrails.recommendedTagsRange;
  if (tagRange && article.frontmatter.tags.length > 0) {
    const count = article.frontmatter.tags.length;
    if (count < tagRange.min || count > tagRange.max) {
      hints.push({
        code: 'STYLE_TAGS_COUNT',
        message: `当前标签数 ${count} 个，偏离建议区间（${tagRange.min}–${tagRange.max} 个）`,
      });
    }
  }

  const desc = article.frontmatter.description.trim();
  const descRange = guardrails.recommendedDescriptionLength;
  if (desc && descRange) {
    const len = desc.length;
    if (len < descRange.min || len > descRange.max) {
      hints.push({
        code: 'STYLE_DESC_LENGTH',
        message: `description 当前 ${len} 字，偏离参考区间（${descRange.min}–${descRange.max} 字）`,
        suggestion: '建议用具体情境加平静追问组织在 65–100 字左右',
      });
    }
  }

  // 剔除代码块、HTML 注释、图片语法及指向站内标题的 Markdown 链接文本后再核查纯正文标点品味
  const strippedProse = normalizeLineEndings(article.body)
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[《[^》\]]+》\]\([^)]*\)/g, '');

  const cnExclCount = (strippedProse.match(/！/g) ?? []).length;
  if (cnExclCount > 0) {
    hints.push({
      code: 'STYLE_EXCLAMATION_MARK',
      message: `正文检出 ${cnExclCount} 处中文感叹号「！」（已发布旧文纯正文均为 0 处）`,
      suggestion: '核对是否为刻意保留的对话语气，通常以句号或留白收束更贴合站主文风',
    });
  }

  const curlyQuoteMatches = strippedProse.match(/“[^”\n]{1,60}”/g) ?? [];
  const firstCurly = curlyQuoteMatches[0];
  if (firstCurly) {
    hints.push({
      code: 'STYLE_CURLY_QUOTES',
      message: `正文检出 ${curlyQuoteMatches.length} 处中文弯引号（如 ${firstCurly.slice(0, 16)}）`,
      suggestion: '如非引用既有标题或原文出处，优先统一为直角引号「」',
    });
  }

  return hints;
}
