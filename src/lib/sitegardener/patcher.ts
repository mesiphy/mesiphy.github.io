import type {
  BodyPatchOp,
  ContextBudgetSnapshot,
  InlineAnnotation,
  PatchApplyError,
  PatchApplyResult,
  SiteArticle,
  SiteReferenceEntry,
  StyleReferenceExcerpt,
  TaskCategory,
} from './types.ts';
import { extractH2Headings, findBrokenLinks, findTypos } from './guardrails.ts';

function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length * 2;
}

/**
 * 统计精确子串在文本中的所有起止位置，确保补丁锚定唯一无歧义。
 */
function findOccurrences(haystack: string, needle: string): number[] {
  if (!needle) return [];
  const positions: number[] = [];
  let start = 0;
  while (start <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, start);
    if (idx === -1) break;
    positions.push(idx);
    start = idx + Math.max(1, needle.length);
  }
  return positions;
}

function lineRangeForOffset(text: string, offset: number, length: number): number[] {
  const before = text.slice(0, offset);
  const startLine = before.split('\n').length;
  const spanLines = text.slice(offset, offset + length).split('\n').length;
  const lines: number[] = [];
  for (let i = 0; i < spanLines; i++) {
    lines.push(startLine + i);
  }
  return lines;
}

/**
 * Patch-First 确定性局部补丁应用器：
 * - 每条 edit.find 必须在当前正文中唯一命中 1 次（0 次或多次全部拒绝并返回结构化纠错码）
 * - 逐条顺序应用并记录触达行号，供 SCOPE_DRIFT 护栏精确审计
 */
export function applyStructuredPatch(
  originalBody: string,
  edits: readonly BodyPatchOp[],
): PatchApplyResult {
  let working = originalBody.replace(/\r\n/g, '\n');
  const touched = new Set<number>();
  const errors: PatchApplyError[] = [];
  let appliedOps = 0;

  for (const op of edits) {
    const findStr = op.find.replace(/\r\n/g, '\n');
    const replaceStr = op.replace.replace(/\r\n/g, '\n');

    if (!findStr.trim()) {
      errors.push({
        code: 'PATCH_EMPTY_FIND',
        find: op.find,
        message: '补丁 find 锚点不能为空，必须引用原文中存在的精确片段。',
      });
      continue;
    }

    const hits = findOccurrences(working, findStr);
    if (hits.length === 0) {
      errors.push({
        code: 'PATCH_TARGET_NOT_FOUND',
        find: findStr.slice(0, 60),
        message: `未在原文中找到精确片段「${findStr.slice(0, 48)}」，请逐字复制原文上下文后重试。`,
      });
      continue;
    }

    if (hits.length > 1) {
      errors.push({
        code: 'PATCH_AMBIGUOUS',
        find: findStr.slice(0, 60),
        message: `片段「${findStr.slice(0, 48)}」在原文命中了 ${hits.length} 次，请扩大 find 上下文确保唯一匹配。`,
      });
      continue;
    }

    const pos = hits[0];
    for (const ln of lineRangeForOffset(working, pos, findStr.length)) {
      touched.add(ln);
    }
    working = working.slice(0, pos) + replaceStr + working.slice(pos + findStr.length);
    appliedOps++;
  }

  return {
    ok: errors.length === 0,
    body: working,
    appliedOps,
    touchedLines: [...touched].sort((a, b) => a - b),
    errors,
  };
}

/**
 * 从全站真实已发布文章构建紧凑只读索引（~2KB 替代 ~206KB 全站正文）：
 * 让模型查询真实 slug 与 H2 锚点，从源头根治瞎编站内 404 链接。
 */
export function buildSiteReferenceIndex(articles: readonly SiteArticle[]): SiteReferenceEntry[] {
  return articles
    .filter((a) => a.location === 'published')
    .map((a) => {
      const headingIds = extractH2Headings(a.body).map((h) => h.id);
      const anchors = [...new Set([...a.originalAnchors, ...headingIds])].slice(0, 12);
      return {
        slug: a.slug,
        title: a.frontmatter.title,
        category: a.frontmatter.category,
        anchors,
        tags: a.frontmatter.tags.slice(0, 6),
      };
    });
}

/**
 * 从同栏目真实已发布文章中抽取代表性原文节选，作为独立 AI 味审校器的个人文风参照样本。
 */
export function pickStyleReferenceExcerpts(
  article: SiteArticle,
  allArticles: readonly SiteArticle[],
  maxCount = 2,
): StyleReferenceExcerpt[] {
  const published = allArticles.filter(
    (a) => a.location === 'published' && a.id !== article.id && a.body.length > 300,
  );
  const sameCategory = published.filter((a) => a.frontmatter.category === article.frontmatter.category);
  const pool = sameCategory.length >= maxCount ? sameCategory : [...sameCategory, ...published];

  const picked: StyleReferenceExcerpt[] = [];
  const seen = new Set<string>();
  for (const candidate of pool) {
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);

    const paragraphs = candidate.body
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p && !p.startsWith('#') && !p.startsWith('![') && !p.startsWith('```'));

    // 取开头和中间的典型自然段，总计约 260 字，让审稿人直观感知作者原汁原味的节奏与克制度
    const sampleParas = paragraphs.slice(0, 4).join('\n\n').slice(0, 320);
    picked.push({
      slug: candidate.slug,
      title: candidate.frontmatter.title,
      category: candidate.frontmatter.category,
      description: candidate.frontmatter.description,
      excerpt: sampleParas,
    });
    if (picked.length >= maxCount) break;
  }
  return picked;
}

/** 提取全文 H2/H3 章节结构骨架，防止长文窗口切片丢失全篇主题脉络 */
function extractSectionOutline(body: string): string {
  const headings = body
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^#{2,3}\s+/.test(line))
    .map((line) => line.replace(/<span[^>]*>.*?<\/span>/gi, '').trim());
  if (headings.length === 0) return '';
  return `<!-- [全文章节大纲（供把握整篇主题，请勿修改未命中段落）]\n${headings.join('\n')}\n-->`;
}

/**
 * 读写解耦的上下文组装（Read Full / Outline+Window, Write Patch-First）：
 * - 输出端始终强制 Patch-First 局部补丁，避免长文重吐截断与越界污染；
 * - 输入端按任务性质权衡：
 *   1) 涉及全局语境/主题的任务（如无具体单句批注的 voice-polish / 写全篇摘要）优先给足全文（上限 28KB），防止断章取义改偏主题；
 *   2) 机械局部任务或已划选明确句段的长文修订，附带「全文章节大纲 + 开头 2 段 + 目标段前后窗口」，兼顾全局脉络与低噪声。
 */
export function buildWindowedContext(params: {
  article: SiteArticle;
  allArticles: readonly SiteArticle[];
  annotations?: readonly InlineAnnotation[];
  category?: TaskCategory;
  maxWindowChars?: number;
}): {
  bodyForPrompt: string;
  isWindowed: boolean;
  budget: ContextBudgetSnapshot;
} {
  const { article, allArticles, annotations = [], category, maxWindowChars = 5500 } = params;
  const totalSiteBytes = allArticles.reduce(
    (sum, a) => sum + utf8Bytes(a.body) + utf8Bytes(JSON.stringify(a.frontmatter)),
    0,
  );

  const paragraphs = article.body.replace(/\r\n/g, '\n').split(/\n\s*\n/);
  const broken = findBrokenLinks(article, allArticles);
  const typos = findTypos(article.body);
  const legacyHostRe = /(?:https?:)?\/\/mesiphy\.github\.io(?::\d+)?(?=[/"'\s)\]]|$)/i;

  // 全局语义类任务（未限定具体单句批注时）优先提供全文（至多 28,000 字符），避免为省 Token 丢失全篇主题
  const needsFullRead =
    annotations.length === 0 &&
    (category === 'voice-polish' || category === 'inbox-promotion') &&
    article.body.length <= 28_000;

  if (article.body.length <= maxWindowChars || needsFullRead) {
    const sentBytes = utf8Bytes(article.body) + utf8Bytes(JSON.stringify(article.frontmatter));
    const savedPercent = Math.max(
      0,
      Math.min(99, Math.round((1 - sentBytes / Math.max(1, totalSiteBytes)) * 100)),
    );
    return {
      bodyForPrompt: article.body,
      isWindowed: false,
      budget: {
        totalSiteBytes,
        sentBytes,
        savedPercent,
        includedItems: [
          `目标文稿《${article.frontmatter.title}》全文`,
          `全站 ${allArticles.filter((a) => a.location === 'published').length} 篇紧凑 slug/锚点索引`,
        ],
        excludedSummary: `已裁剪其余 ${Math.max(0, allArticles.length - 1)} 篇无关文章正文`,
      },
    };
  }

  // 长文局部窗口模式：始终保留全文 H2/H3 章节大纲 + 开头 2 段 + 命中段前后 2 段
  const keepIndices = new Set<number>([0, 1]);
  const addWindow = (idx: number) => {
    for (let k = Math.max(0, idx - 2); k <= Math.min(paragraphs.length - 1, idx + 2); k++) {
      keepIndices.add(k);
    }
  };

  paragraphs.forEach((p, idx) => {
    if (annotations.some((a) => a.quote.trim() && p.includes(a.quote.trim()))) {
      addWindow(idx);
    }
    if (broken.some((b) => p.includes(b))) addWindow(idx);
    if (typos.some((t) => p.includes(t.wrong))) addWindow(idx);
    if (legacyHostRe.test(p)) addWindow(idx);
  });

  const sorted = [...keepIndices].sort((a, b) => a - b);
  const chunks: string[] = [];
  const outline = extractSectionOutline(article.body);
  if (outline) chunks.push(outline);
  let prev = -1;
  for (const idx of sorted) {
    if (prev !== -1 && idx > prev + 1) {
      chunks.push(`<!-- [已省略第 ${prev + 2}–${idx} 段未涉及正文] -->`);
    }
    chunks.push(paragraphs[idx]);
    prev = idx;
  }
  if (prev < paragraphs.length - 1) {
    chunks.push(`<!-- [已省略末尾 ${paragraphs.length - 1 - prev} 段未涉及正文] -->`);
  }

  const sliced = chunks.join('\n\n').slice(0, maxWindowChars + 1200);
  const sentBytes = utf8Bytes(sliced) + utf8Bytes(JSON.stringify(article.frontmatter));
  const savedPercent = Math.max(
    0,
    Math.min(99, Math.round((1 - sentBytes / Math.max(1, totalSiteBytes)) * 100)),
  );

  return {
    bodyForPrompt: sliced,
    isWindowed: true,
    budget: {
      totalSiteBytes,
      sentBytes,
      savedPercent,
      includedItems: [
        `长文《${article.frontmatter.title}》局部窗口切片（保留 ${sorted.length}/${paragraphs.length} 段）`,
        `全站 ${allArticles.filter((a) => a.location === 'published').length} 篇紧凑 slug/锚点索引`,
      ],
      excludedSummary: `已裁剪全站其余 ${Math.max(0, allArticles.length - 1)} 篇全文及本文 ${Math.max(0, paragraphs.length - sorted.length)} 个未涉及段落`,
    },
  };
}
