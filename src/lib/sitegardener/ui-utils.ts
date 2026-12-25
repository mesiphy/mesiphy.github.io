import type {
  ArticleRevision,
  ExecutionAttempt,
  InlineAnnotation,
  Proposal,
  SiteArticle,
  TaskCategory,
} from './types.ts';
import { countVisibleChars, serializeArticleMarkdown } from './guardrails.ts';

export const GOAL_ANCHOR_LABEL: Record<TaskCategory, { goalTag: string }> = {
  'link-integrity': { goalTag: '死链与旧域名' },
  'metadata-schema': { goalTag: '锚点与元数据' },
  'voice-polish': { goalTag: '表达与笔误' },
  'inbox-promotion': { goalTag: '待发布草稿' },
};

/** 统一 1.5px 极细线性 SVG 图标（对齐 AGY 桌面工作台风格，全站零 Emoji） */
export const ICONS = {
  brand:
    '<svg class="sg-ico brand" viewBox="0 0 24 24"><path d="M12 20V10"/><path d="M12 13c-3.5 0-6-2.5-6-6 3.5 0 6 2.5 6 6Z"/><path d="M12 11c3.5 0 6-2.5 6-6-3.5 0-6 2.5-6 6Z"/><path d="M7 20h10"/></svg>',
  plus: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  inbox:
    '<svg class="sg-ico" viewBox="0 0 24 24"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
  pa: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.46 0-2.83-.37-4.03-1.02L3 21l1.52-5.47A8.46 8.46 0 0 1 3.5 12 8.5 8.5 0 1 1 21 12Z"/><path d="M12 8.2 13 10.8 15.6 11.8 13 12.8 12 15.4 11 12.8 8.4 11.8 11 10.8 12 8.2Z"/></svg>',
  panelRight:
    '<svg class="sg-ico sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/></svg>',
  messageDot:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>',
  bell:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  slash:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M15.5 4.5 8.5 19.5"/></svg>',
  close:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  trash:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
  sliders:
    '<svg class="sg-ico" viewBox="0 0 24 24"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
  folder:
    '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  draft:
    '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  shield:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
  sparkle:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>',
  sun: '<svg class="sg-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
  moon: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/></svg>',
  settings:
    '<svg class="sg-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  arrowUp: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M12 19V5"/><path d="m6 11 6-6 6 6"/></svg>',
  arrowRight: '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
  sendArrow: '<svg class="sg-ico" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  refresh: '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  chevronDown: '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  chevronRight: '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  gauge:
    '<svg class="sg-ico" viewBox="0 0 24 24"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0Z"/></svg>',
  check: '<svg class="sg-ico sm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
  download:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/></svg>',
  fileText:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
  copy:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  gitPr:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7"/><path d="M13 6h2.5A2.5 2.5 0 0 1 18 8.5v7"/><path d="m15 4-2 2 2 2"/></svg>',
  stop: '<svg class="sg-ico xs" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/></svg>',
  externalLink:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  edit: '<svg class="sg-ico xs" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  alertCircle:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>',
  terminal:
    '<svg class="sg-ico xs" viewBox="0 0 24 24"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
};

/** 格式化版本名称：初始基线不暴露内部 v0 编号，仅后续修订呈现简洁版次 */
export function formatRevisionTitle(rev: ArticleRevision): string {
  if (rev.versionNumber === 0) return rev.label;
  return `v${rev.versionNumber} · ${rev.label}`;
}

export function formatRevisionShort(rev: ArticleRevision): string {
  if (rev.versionNumber === 0) return rev.label;
  return `v${rev.versionNumber}`;
}

export function shortTitle(article: SiteArticle): string {
  if (article.frontmatter.cardTitle) return article.frontmatter.cardTitle;
  const t = article.frontmatter.title;
  return t.length > 13 ? `${t.slice(0, 12)}…` : t;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function nowStamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

export function formatCnDate(raw: string): string {
  const m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return raw;
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
}

export function extractTermsFromFeedback(feedback: string): string[] {
  const terms: string[] = [];
  for (const candidate of ['赋能', '生态', '跃迁', '抓手', '宏大叙事', '底层逻辑', '深度洞察', '范式']) {
    if (feedback.includes(candidate)) terms.push(candidate);
  }
  const quoted = feedback.match(/[「『"“]([^」』"”]{2,12})[」』"”]/g) ?? [];
  for (const q of quoted) {
    const clean = q.slice(1, -1);
    for (const part of clean.split(/[、，,/]/)) {
      const trimmed = part.trim();
      if (trimmed.length >= 2 && trimmed.length <= 8) terms.push(trimmed);
    }
  }
  return [...new Set(terms)];
}

export function createOriginalRevision(article: SiteArticle, cycle: number): ArticleRevision {
  const md = serializeArticleMarkdown(article.frontmatter, article.body);
  return {
    id: `${article.id}-v0`,
    versionNumber: 0,
    label: article.location === 'published' ? '线上原稿' : '草稿原稿',
    source: 'original',
    summary: article.location === 'published' ? '当前网站已上线版本基线' : '初始导入草稿版本',
    cycle,
    timestamp: nowStamp(),
    markdown: md,
    frontmatter: { ...article.frontmatter, tags: [...article.frontmatter.tags] },
    body: article.body,
    guardrailPassed: true,
    violations: [],
    checks: [],
    injectedLessonIds: [],
  };
}

export function appendAttemptAsRevision(
  revisions: ArticleRevision[],
  articleId: string,
  attempt: ExecutionAttempt,
  cycle: number,
  isRewrite: boolean,
): ArticleRevision {
  const num = revisions.length;
  const md = serializeArticleMarkdown(attempt.proposedFrontmatter, attempt.proposedBody);
  const source: ArticleRevision['source'] = !attempt.guardrailPassed
    ? 'agent-blocked'
    : isRewrite
      ? 'agent-rewrite'
      : 'agent-proposal';
  const label = !attempt.guardrailPassed
    ? '护栏拦截版'
    : isRewrite
      ? attempt.llmUsed
        ? `模型重写 (${attempt.modelName ?? 'LLM'})`
        : '按意见重写'
      : num >= 2 && revisions[num - 1]?.source === 'agent-blocked'
        ? '护栏自愈版'
        : 'Agent 提案';

  const rev: ArticleRevision = {
    id: `${articleId}-v${num}`,
    versionNumber: num,
    label,
    source,
    summary: attempt.summary,
    cycle,
    timestamp: attempt.timestamp,
    markdown: md,
    frontmatter: {
      ...attempt.proposedFrontmatter,
      tags: [...attempt.proposedFrontmatter.tags],
    },
    body: attempt.proposedBody,
    guardrailPassed: attempt.guardrailPassed,
    violations: attempt.violations,
    checks: attempt.checks,
    injectedLessonIds: attempt.injectedLessonIds,
    patchOps: attempt.patchOps,
    contextSnapshot: attempt.contextSnapshot,
    circuitBreakReason: attempt.circuitBreakReason,
    llmUsed: attempt.llmUsed,
    modelName: attempt.modelName,
    feedbackGiven: attempt.feedbackGiven,
  };
  revisions.push(rev);
  return rev;
}

/** 仅当生成内容相对最新版本有实质差异时才追加版本，防止重复巡检膨胀版本链 */
export function appendAttemptIfChanged(
  revs: ArticleRevision[],
  articleId: string,
  attempt: ExecutionAttempt,
  cycle: number,
): void {
  const md = serializeArticleMarkdown(attempt.proposedFrontmatter, attempt.proposedBody);
  const existsSame = revs.some(
    (r) => r.markdown === md && r.guardrailPassed === attempt.guardrailPassed,
  );
  if (existsSame) return;
  appendAttemptAsRevision(revs, articleId, attempt, cycle, false);
}

export function downloadTextFile(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8',
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 回退到临时 textarea 复制
    }
  }
  if (typeof document === 'undefined') return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    const legacyCopy = Reflect.get(document, 'execCommand') as
      | ((commandId: string) => boolean)
      | undefined;
    ok = typeof legacyCopy === 'function' ? Boolean(legacyCopy.call(document, 'copy')) : false;
  } catch {
    ok = false;
  } finally {
    ta.remove();
  }
  return ok;
}

/** Linear 风格定宽状态图标（14px 线性圆环） */
export function renderStatusIcon(p: Proposal): string {
  if (p.status === 'approved') {
    return '<span class="sg-status-icon" style="color:var(--sg-jade);" title="已采纳"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 8.2 7.2 10 10.8 6.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
  }
  if (p.status === 'skipped-cooldown' || p.status === 'snoozed') {
    return '<span class="sg-status-icon" style="color:var(--sg-text-muted);" title="暂缓/休眠"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2.4 2.2"/></svg></span>';
  }
  if (p.priority === 'P0') {
    return '<span class="sg-status-icon" style="color:var(--sg-cinnabar);" title="高优先级待决"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/></svg></span>';
  }
  return '<span class="sg-status-icon" style="color:var(--sg-amber);" title="待审阅"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.2A5.8 5.8 0 0 1 13.8 8H8V2.2Z" fill="currentColor" opacity="0.45"/></svg></span>';
}

/** 严格校验外部 HTTPS URL 白名单，阻断 javascript:/data:/http:/协议相对等危险协议与属性逃逸字符 */
export function sanitizeExternalHttpsUrl(raw?: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return /^https:\/\/[^\s<>"'`]+$/i.test(trimmed) ? trimmed : null;
}

function sanitizePaLinkHref(rawHref: string): { href: string; external: boolean } | null {
  const trimmed = rawHref.trim();
  if (!trimmed || /[\s<>"'`]/.test(trimmed)) return null;
  // 仅放行站内相对路径（排除 // 协议相对地址）与严格 https:// 外链
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return { href: trimmed, external: false };
  }
  const safeExternal = sanitizeExternalHttpsUrl(trimmed);
  if (safeExternal) {
    return { href: safeExternal, external: true };
  }
  return null;
}

function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length >= 2 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

/** 安全的 PA 对话 Markdown 渲染器（支持代码块、表格、引用块、标题、分割线、列表与安全链接，全量转义零 XSS） */
export function renderPaMarkdown(raw: string): string {
  const inlineFmt = (s: string): string => {
    const placeholders: string[] = [];
    const stash = (html: string): string => {
      const key = `\u0000SGTOKEN${placeholders.length}\u0000`;
      placeholders.push(html);
      return key;
    };
    const restoreTokens = (text: string): string =>
      text.replace(/\u0000SGTOKEN(\d+)\u0000/g, (_m, idx: string) => {
        return placeholders[Number(idx)] ?? '';
      });

    // 0. 清除输入中的 NUL 控制字符，确保内部占位符绝不可被外部伪造
    let work = s.replace(/\u0000/g, '');

    // 1. 先抽取行内代码并严格转义，避免后续正则误处理代码内字符
    work = work.replace(/`([^`\n]+)`/g, (_m, code: string) =>
      stash(`<code>${escapeHtml(code)}</code>`),
    );

    // 2. 抽取 Markdown 链接并校验协议白名单（仅放行站内 / 与 https://）
    //    - 非法链接直接返回原始 label，交由后续统一 escapeHtml 避免双重转义，同时保留内嵌行内代码占位符；
    //    - 合法链接先转义 label 再立即展开其中嵌套的行内代码占位符，避免单层还原漏掉内嵌 token。
    work = work.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
      const safe = sanitizePaLinkHref(url);
      if (!safe) return label;
      const safeLabelHtml = restoreTokens(escapeHtml(label));
      const attrs = safe.external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return stash(`<a href="${escapeHtml(safe.href)}"${attrs}>${safeLabelHtml}</a>`);
    });

    // 3. 转义其余文本后再应用轻量行内排版
    work = escapeHtml(work);
    work = work.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    work = work.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    // 4. 还原受保护的 code / a 节点
    return restoreTokens(work);
  };

  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let paraBuf: string[] = [];
  let quoteBuf: string[] = [];
  let inCodeFence = false;
  let codeBuf: string[] = [];

  const flushPara = (): void => {
    if (paraBuf.length === 0) return;
    out.push(`<p>${paraBuf.map((l) => inlineFmt(l)).join('<br />')}</p>`);
    paraBuf = [];
  };

  const flushQuote = (): void => {
    if (quoteBuf.length === 0) return;
    out.push(`<blockquote><p>${quoteBuf.map((l) => inlineFmt(l)).join('<br />')}</p></blockquote>`);
    quoteBuf = [];
  };

  const closeList = (): void => {
    if (!listType) return;
    out.push(`</${listType}>`);
    listType = null;
  };

  const flushCode = (): void => {
    out.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
    codeBuf = [];
    inCodeFence = false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (inCodeFence) {
      if (/^```/.test(trimmed)) {
        flushCode();
      } else {
        codeBuf.push(line);
      }
      continue;
    }

    if (/^```/.test(trimmed)) {
      flushPara();
      flushQuote();
      closeList();
      inCodeFence = true;
      codeBuf = [];
      continue;
    }

    if (!trimmed) {
      flushPara();
      flushQuote();
      closeList();
      continue;
    }

    // Markdown 表格识别（当前行为表头 + 下一行为分隔线）
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isMarkdownTableSeparator(lines[i + 1])
    ) {
      flushPara();
      flushQuote();
      closeList();
      const headerCells = splitMarkdownTableRow(trimmed);
      const bodyRows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i].trim();
        if (!rowLine || !rowLine.includes('|')) {
          i -= 1;
          break;
        }
        bodyRows.push(splitMarkdownTableRow(rowLine));
        i += 1;
      }
      const colCount = headerCells.length;
      const theadHtml = `<thead><tr>${headerCells
        .map((c) => `<th>${inlineFmt(c)}</th>`)
        .join('')}</tr></thead>`;
      const tbodyHtml =
        bodyRows.length > 0
          ? `<tbody>${bodyRows
              .map(
                (row) =>
                  `<tr>${Array.from({ length: colCount }, (_v, idx) => `<td>${inlineFmt(row[idx] ?? '')}</td>`).join('')}</tr>`,
              )
              .join('')}</tbody>`
          : '';
      out.push(`<div class="sg-pa-table-wrap"><table>${theadHtml}${tbodyHtml}</table></div>`);
      continue;
    }

    // 水平分割线
    if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
      flushPara();
      flushQuote();
      closeList();
      out.push('<hr />');
      continue;
    }

    // 标题 h1-h4
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      flushQuote();
      closeList();
      const level = headingMatch[1].length;
      out.push(`<h${level}>${inlineFmt(headingMatch[2].trim())}</h${level}>`);
      continue;
    }

    // 引用块
    const quoteMatch = trimmed.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushPara();
      closeList();
      quoteBuf.push(quoteMatch[1]);
      continue;
    }
    flushQuote();

    // 无序列表
    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      flushPara();
      if (listType !== 'ul') {
        closeList();
        out.push('<ul>');
        listType = 'ul';
      }
      out.push(`<li>${inlineFmt(ulMatch[1])}</li>`);
      continue;
    }

    // 有序列表
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushPara();
      if (listType !== 'ol') {
        closeList();
        out.push('<ol>');
        listType = 'ol';
      }
      out.push(`<li>${inlineFmt(olMatch[1])}</li>`);
      continue;
    }

    closeList();
    paraBuf.push(trimmed);
  }

  if (inCodeFence) {
    flushCode();
  }
  flushPara();
  flushQuote();
  closeList();
  return out.join('') || (raw ? `<p>${escapeHtml(raw)}</p>` : '');
}

export function formatHuhuangInline(text: string): string {
  let html = escapeHtml(text);
  // 行内代码
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Markdown 链接
  html = html.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    '<a href="javascript:void(0)" title="$2">$1</a>',
  );
  // 加粗（对应惚恍水墨荧光底划线）
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // 斜体
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return html;
}

export function renderPreviewProse(
  body: string,
  activeAnnotations: readonly InlineAnnotation[],
): string {
  const normalized = body.replace(/\r\n/g, '\n').trim();
  const segments = normalized.split(/(```[\s\S]*?```)/g);
  const out: string[] = [];
  let blockIndex = 0;

  const wrapAnnotatable = (innerHtml: string, rawText: string, label: string): string => {
    const cleanQuote = rawText.replace(/<[^>]+>/g, '').replace(/^#+\s*/, '').trim();
    const hasAnn = activeAnnotations.some(
      (a) => cleanQuote.includes(a.quote) || a.quote.includes(cleanQuote.slice(0, 16)),
    );
    return `<div class="sg-hh-annotatable ${hasAnn ? 'has-ann' : ''}" data-ann-block-label="${escapeHtml(label)}">${innerHtml}<button type="button" class="sg-para-add-btn" data-quick-ann-quote="${escapeHtml(cleanQuote.slice(0, 180))}" data-quick-ann-loc="${escapeHtml(label)}">+ 批注</button></div>`;
  };

  for (const seg of segments) {
    const trimmedSeg = seg.trim();
    if (!trimmedSeg) continue;

    if (trimmedSeg.startsWith('```') && trimmedSeg.endsWith('```')) {
      const codeBody = trimmedSeg.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '');
      out.push(`<pre><code>${escapeHtml(codeBody)}</code></pre>`);
      continue;
    }

    const blocks = trimmedSeg
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);

    for (const block of blocks) {
      blockIndex += 1;
      if (/^---+$/.test(block)) {
        out.push('<hr />');
        continue;
      }
      if (block.startsWith('## ')) {
        const raw = block.slice(3).trim();
        const spanId = raw.match(/<span\s+id="([^"]+)"\s*><\/span>/i)?.[1];
        const clean = raw.replace(/<[^>]+>/g, '').trim();
        const headingId =
          spanId ?? clean.replace(/[，。！？、：「」『』（）()\s·—-]+/g, '').toLowerCase();
        out.push(
          wrapAnnotatable(
            `<h2 id="hh-sec-${escapeHtml(headingId)}">${formatHuhuangInline(clean)}</h2>`,
            clean,
            `章节标题 · ${clean.slice(0, 12)}`,
          ),
        );
        continue;
      }
      if (block.startsWith('### ')) {
        const clean = block.slice(4).trim();
        out.push(
          wrapAnnotatable(
            `<h3>${formatHuhuangInline(clean)}</h3>`,
            clean,
            `小节 · ${clean.slice(0, 12)}`,
          ),
        );
        continue;
      }
      const imgMatch = block.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (imgMatch) {
        const [, alt, src] = imgMatch;
        const trimmedSrc = src.trim();
        const safeSrc =
          trimmedSrc.startsWith('/') &&
          !trimmedSrc.startsWith('//') &&
          !/[\s<>"'`]/.test(trimmedSrc)
            ? trimmedSrc
            : (sanitizeExternalHttpsUrl(trimmedSrc) ?? '');
        if (safeSrc) {
          out.push(
            `<figure><img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(alt)}" loading="lazy" />${alt ? `<figcaption>${escapeHtml(alt)}</figcaption>` : ''}</figure>`,
          );
          continue;
        }
      }
      if (block.startsWith('>')) {
        const quoteLines = block
          .split('\n')
          .map((l) => l.replace(/^>\s?/, '').trim())
          .filter(Boolean);
        out.push(
          wrapAnnotatable(
            `<blockquote>${quoteLines.map((l) => `<p>${formatHuhuangInline(l)}</p>`).join('')}</blockquote>`,
            quoteLines.join(' '),
            `引用段 #${blockIndex}`,
          ),
        );
        continue;
      }
      const lines = block.split('\n');
      if (lines.every((l) => /^[-*]\s+/.test(l.trim()))) {
        out.push(
          `<ul>${lines.map((l) => `<li>${formatHuhuangInline(l.trim().replace(/^[-*]\s+/, ''))}</li>`).join('')}</ul>`,
        );
        continue;
      }
      if (lines.every((l) => /^\d+\.\s+/.test(l.trim()))) {
        out.push(
          `<ol>${lines.map((l) => `<li>${formatHuhuangInline(l.trim().replace(/^\d+\.\s+/, ''))}</li>`).join('')}</ol>`,
        );
        continue;
      }
      const cleanPara = block.replace(/\n/g, ' ');
      out.push(
        wrapAnnotatable(
          `<p>${formatHuhuangInline(cleanPara)}</p>`,
          cleanPara,
          `正文第 ${blockIndex} 段`,
        ),
      );
    }
  }

  return out.join('');
}

export function renderHuhuangOfficialPreview(
  article: SiteArticle,
  rev: ArticleRevision | undefined,
  previewTheme: 'mist' | 'dusk',
  activeAnnotations: readonly InlineAnnotation[],
): string {
  const fm = rev?.frontmatter ?? article.frontmatter;
  const body = rev?.body ?? article.body;
  const words = countVisibleChars(body);
  const minutes = Math.max(1, Math.round(words / 400));
  const wordsLabel = words >= 1000 ? `约 ${(words / 1000).toFixed(1)} 千字` : `约 ${words} 字`;
  const titleParts = fm.title.split(
    fm.title.includes('：') ? /(?<=：)/u : /(?<=——)|(?<=，)/u,
  );

  return `
    <div class="sg-hh-paper" data-hh-theme="${previewTheme}">
      <article class="sg-hh-article">
        <header class="sg-hh-heading">
          <h1>${titleParts.map((part) => `<span>${escapeHtml(part)}</span>`).join('')}</h1>
          <p class="sg-hh-meta">
            <span class="sg-hh-meta-cat">${escapeHtml(fm.category || '待归类')}</span>
            <time datetime="${escapeHtml(fm.date)}">${escapeHtml(formatCnDate(fm.date))}</time>
            <span>约 ${minutes} 分钟</span>
            ${fm.series ? `<span style="color:var(--hh-lake);">连载 · ${escapeHtml(fm.series)}</span>` : ''}
            ${fm.draft ? '<span class="sg-hh-draft-stamp">草稿</span>' : ''}
          </p>
        </header>

        <div class="sg-hh-prose">
          ${renderPreviewProse(body, activeAnnotations)}
        </div>

        <aside class="sg-hh-post-end" aria-label="文末信息">
          <svg class="sg-hh-page-end" aria-hidden="true" focusable="false" viewBox="0 0 74 24">
            <g fill="var(--hh-water)">
              <path opacity=".48" d="M14 7.8Q24 6 41 7.3L53 7.9Q34 8.9 14 7.8Z" />
              <path opacity=".79" d="M0 12.4Q23 10.8 42 11.2L55 11.9L74 11.7L48 13L28 12.6Z" />
              <path opacity=".6" d="M26 16.3Q42 14.8 60 16L41 16.8Z" />
            </g>
            <path d="M27 11.7L43 11L49 12L32 12.9ZM17 15.6L25 15.1L28 16L19 16.7ZM33 19L40 18.4L44 19.3Z" fill="var(--hh-reflection)" />
          </svg>
          <div class="sg-hh-post-details">
            ${fm.tags.map((tag) => `<span class="hh-tag">#${escapeHtml(tag)}</span>`).join('')}
            <span>${wordsLabel}</span>
            ${fm.updated ? `<span>修订于 ${escapeHtml(formatCnDate(fm.updated))}</span>` : ''}
          </div>
        </aside>
      </article>
    </div>
  `;
}
