// 全站八大资产只读体检引擎：
// 1) 复用与网页端一致的零依赖 Harness 内核扫描 content/posts/*.md（链接、旧域名、Schema、笔误、AI 味回测）
// 2) 扩展 5 项 tzujan.me 真实维护面确定性检查：留声目录、站内本地媒体、首页策展与项目资产、离线字体子集缓存、文档与契约同步
// 支持 CLI 参数：
//   --json    输出纯净结构化 JSON 到 stdout（供 GitHub Actions 巡检解析与上报）
//   --strict  存在 error 级别问题时以退出码 1 结束

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  buildArticlesFromRealCorpus,
  DEFAULT_GUARDRAILS,
} from '../src/lib/sitegardener/sample-site.ts';
import {
  auditPostStyleHints,
  countVisibleChars,
  extractLocalImages,
  findLegacyDomainUrls,
  parseGuardrailsContractJson,
  parseLessonsMarkdown,
  scanSiteHealth,
} from '../src/lib/sitegardener/guardrails.ts';
import { buildSiteReferenceIndex } from '../src/lib/sitegardener/patcher.ts';
import { runDeterministicAiSlopReview } from '../src/lib/sitegardener/ai-slop-reviewer.ts';
import { FEATURED_LEADS, HOME } from '../src/home.config.ts';
import { PROJECTS } from '../src/data/projects.ts';
import { SITE_URL } from '../src/consts.ts';
import { getStaticPaths as getLearnBranchJpgPaths } from '../src/pages/projects/learnbranch/[name].jpg.ts';

const ROOT = process.cwd();
const CLI_ARGS = new Set(process.argv.slice(2));
const JSON_MODE = CLI_ARGS.has('--json');
const STRICT_MODE = CLI_ARGS.has('--strict');

const LOCAL_MEDIA_PREFIXES = ['/posts/', '/music/', '/projects/', '/home/', '/ink/'];
const CORE_FONT_FILES = [
  'Brush.woff2',
  'Editorial.woff2',
  'EditorialBold.woff2',
  'EditorialLatin.woff2',
  'EditorialLatinItalic.woff2',
  'EditorialMedium.woff2',
  'Hand.woff2',
  'Interface.woff2',
  'Latin.woff2',
  'MapHand.woff2',
  'SansLatin.woff2',
];
const CONTRACT_FILES = ['GOAL.md', 'SOUL.md', 'LESSONS.md', 'GUARDRAILS.json', 'HEARTBEAT.md'];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NETEASE_ID_RE = /^[1-9]\d*$/;
const STATIC_ASSET_EXT_RE = /\.(?:webp|png|jpe?g|gif|svg|avif|ico|woff2?|mp3|wav|pdf|md|txt|json)$/i;

function loadGuardrailsContract() {
  const contractPath = join(ROOT, '.sitegardener', 'GUARDRAILS.json');
  if (!existsSync(contractPath)) {
    return { config: DEFAULT_GUARDRAILS, source: 'default' };
  }
  const raw = readFileSync(contractPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.allowedCategories)) {
    throw new Error('.sitegardener/GUARDRAILS.json 结构不合法：缺少 allowedCategories');
  }
  return {
    config: parseGuardrailsContractJson(raw, DEFAULT_GUARDRAILS),
    source: '.sitegardener/GUARDRAILS.json',
  };
}

function loadLessonsContract() {
  const lessonsPath = join(ROOT, '.sitegardener', 'LESSONS.md');
  if (!existsSync(lessonsPath)) {
    return { lessons: [], source: 'none' };
  }
  const raw = readFileSync(lessonsPath, 'utf8');
  return {
    lessons: parseLessonsMarkdown(raw),
    source: '.sitegardener/LESSONS.md',
  };
}

/** 6. 长期品味参考提示（纯 info 级，不扣分、不触发告警，严格遵守 HEARTBEAT_OK） */
function auditStyleContracts(publishedPosts, guardrails) {
  const findings = [];
  for (const post of publishedPosts) {
    for (const hint of auditPostStyleHints(post, guardrails)) {
      findings.push({
        dimension: 'style',
        severity: 'info',
        code: hint.code,
        target: post.filePath,
        message: `《${post.frontmatter.title}》${hint.message}`,
        ...(hint.suggestion ? { suggestion: hint.suggestion } : {}),
      });
    }
  }
  return {
    checkedPosts: publishedPosts.length,
    controlledTagsCount: guardrails.controlledTags?.length ?? 0,
    findings,
  };
}

function parseFrontmatterMarkdown(filePath) {
  const raw = readFileSync(filePath, 'utf8');
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*))?$/);
  if (!match) {
    return { ok: false, error: '缺少合法 YAML frontmatter 分隔符 ---' };
  }
  try {
    const data = parseYaml(match[1]) ?? {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: 'YAML frontmatter 必须为键值对象' };
    }
    return { ok: true, data, body: match[2] ?? '', raw };
  } catch (err) {
    return {
      ok: false,
      error: `YAML 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function normalizeLocalAssetPath(rawPath) {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  const clean = trimmed.split(/[?#]/)[0];
  try {
    return decodeURIComponent(clean);
  } catch {
    return clean;
  }
}

function isTrackedMediaPrefix(assetPath) {
  return LOCAL_MEDIA_PREFIXES.some((prefix) => assetPath.startsWith(prefix));
}

// 构建期由 Astro 端点输出的虚拟媒体路径 → 真实源文件映射（如 /projects/learnbranch/<name>.jpg → public/projects/learnbranch/<name>.png）
const GENERATED_MEDIA_SOURCES = new Map(
  getLearnBranchJpgPaths().map(({ params }) => [
    `/projects/learnbranch/${params.name}.jpg`,
    join(ROOT, 'public', 'projects', 'learnbranch', `${params.name}.png`),
  ]),
);

function publicAssetExists(assetPath) {
  const clean = normalizeLocalAssetPath(assetPath);
  if (!clean || clean.includes('..')) return false;
  const diskPath = join(ROOT, 'public', clean.slice(1));
  if (existsSync(diskPath) && statSync(diskPath).isFile()) return true;
  const generatedSource = GENERATED_MEDIA_SOURCES.get(clean);
  return Boolean(generatedSource && existsSync(generatedSource) && statSync(generatedSource).isFile());
}

function extractBodyLocalAssets(body) {
  const found = new Set();
  for (const m of body.matchAll(/!\[[^\]]*\]\((\/[^)\s]+)\)/g)) {
    const p = normalizeLocalAssetPath(m[1]);
    if (p && isTrackedMediaPrefix(p)) found.add(p);
  }
  for (const m of body.matchAll(/<img\b[^>]*\bsrc=["'](\/[^"'\s]+)["']/gi)) {
    const p = normalizeLocalAssetPath(m[1]);
    if (p && isTrackedMediaPrefix(p)) found.add(p);
  }
  for (const m of body.matchAll(/(?<!!)\[[^\]]*\]\((\/[^)\s]+)\)/g)) {
    const p = normalizeLocalAssetPath(m[1]);
    if (p && isTrackedMediaPrefix(p) && STATIC_ASSET_EXT_RE.test(p)) found.add(p);
  }
  return [...found];
}

function listMarkdownFiles(dirPath) {
  if (!existsSync(dirPath)) return [];
  return readdirSync(dirPath)
    .filter((name) => name.endsWith('.md'))
    .sort();
}

function listWoff2Stems(dirPath) {
  if (!existsSync(dirPath)) return [];
  return readdirSync(dirPath)
    .filter((name) => name.endsWith('.woff2'))
    .sort()
    .map((name) => name.slice(0, -'.woff2'.length));
}

function stripFencedCodeBlocks(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    if (!fenceChar) {
      const openMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        continue;
      }
      out.push(line);
    } else {
      const closeRe = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }
  return out.join('\n');
}

/** 1. 留声（专辑与单曲）确定性检查 */
function auditMusicAssets() {
  const findings = [];
  const albumsDir = join(ROOT, 'content', 'albums');
  const musicDir = join(ROOT, 'content', 'music');
  const albumFiles = listMarkdownFiles(albumsDir);
  const trackFiles = listMarkdownFiles(musicDir);

  const albumMap = new Map();
  let publishedAlbums = 0;
  let publishedTracks = 0;

  for (const fileName of albumFiles) {
    const id = fileName.slice(0, -3);
    const relPath = `content/albums/${fileName}`;
    if (!SLUG_RE.test(id)) {
      findings.push({
        dimension: 'music',
        severity: 'error',
        code: 'ALBUM_INVALID_SLUG',
        target: relPath,
        message: `专辑标识「${id}」必须使用小写英文、数字和连字符`,
      });
    }
    const parsed = parseFrontmatterMarkdown(join(albumsDir, fileName));
    if (!parsed.ok) {
      findings.push({
        dimension: 'music',
        severity: 'error',
        code: 'ALBUM_FRONTMATTER_INVALID',
        target: relPath,
        message: parsed.error,
      });
      continue;
    }
    const { data, body } = parsed;
    const draft = Boolean(data.draft);
    if (!draft) publishedAlbums++;
    albumMap.set(id, { id, relPath, draft, data, body });

    if (data.neteaseId !== undefined) {
      if (typeof data.neteaseId !== 'string' || !NETEASE_ID_RE.test(data.neteaseId)) {
        findings.push({
          dimension: 'music',
          severity: 'error',
          code: 'ALBUM_INVALID_NETEASE_ID',
          target: relPath,
          message: `专辑 neteaseId 须为引号包围的纯数字字符串（当前值：${JSON.stringify(data.neteaseId)}）`,
        });
      }
    }
  }

  const seenTrackNumbers = new Map();

  for (const fileName of trackFiles) {
    const id = fileName.slice(0, -3);
    const relPath = `content/music/${fileName}`;
    if (!SLUG_RE.test(id) || id === 'albums') {
      findings.push({
        dimension: 'music',
        severity: 'error',
        code: 'MUSIC_INVALID_SLUG',
        target: relPath,
        message:
          id === 'albums'
            ? '单曲标识不能使用保留路径名 albums'
            : `单曲标识「${id}」必须使用小写英文、数字和连字符`,
      });
    }
    const parsed = parseFrontmatterMarkdown(join(musicDir, fileName));
    if (!parsed.ok) {
      findings.push({
        dimension: 'music',
        severity: 'error',
        code: 'MUSIC_FRONTMATTER_INVALID',
        target: relPath,
        message: parsed.error,
      });
      continue;
    }
    const { data } = parsed;
    const draft = Boolean(data.draft);
    if (!draft) publishedTracks++;

    if (typeof data.neteaseId !== 'string' || !NETEASE_ID_RE.test(data.neteaseId)) {
      findings.push({
        dimension: 'music',
        severity: 'error',
        code: 'MUSIC_INVALID_NETEASE_ID',
        target: relPath,
        message: `单曲 neteaseId 须为引号包围的纯数字字符串（当前值：${JSON.stringify(data.neteaseId)}）`,
      });
    }

    const albumId = typeof data.album === 'string' ? data.album.trim() : '';
    const albumEntry = albumId ? albumMap.get(albumId) : undefined;
    if (!albumId || !albumEntry) {
      findings.push({
        dimension: 'music',
        severity: 'error',
        code: 'MUSIC_MISSING_ALBUM',
        target: relPath,
        message: `单曲指向的专辑「${albumId || '空'}」不存在于 content/albums/`,
      });
    } else if (!draft && albumEntry.draft) {
      findings.push({
        dimension: 'music',
        severity: 'error',
        code: 'MUSIC_PUBLISHED_IN_DRAFT_ALBUM',
        target: relPath,
        message: `已发布单曲指向草稿专辑「${albumId}」，生产构建会隐藏该曲目；请同步发布专辑或将单曲标为草稿`,
      });
    }

    const trackNumber = data.trackNumber;
    if (typeof trackNumber !== 'number' || !Number.isInteger(trackNumber) || trackNumber <= 0) {
      findings.push({
        dimension: 'music',
        severity: 'error',
        code: 'MUSIC_INVALID_TRACK_NUMBER',
        target: relPath,
        message: `单曲 trackNumber 必须为正整数（当前值：${JSON.stringify(trackNumber)}）`,
      });
    } else if (albumId) {
      const key = `${albumId}:${trackNumber}`;
      const existing = seenTrackNumbers.get(key);
      if (existing) {
        findings.push({
          dimension: 'music',
          severity: 'error',
          code: 'MUSIC_DUPLICATE_TRACK_NUMBER',
          target: relPath,
          message: `专辑「${albumId}」内 trackNumber=${trackNumber} 重复（与 ${existing} 冲突）`,
        });
      } else {
        seenTrackNumbers.set(key, relPath);
      }
    }

    if (data.embed === true && !draft) {
      findings.push({
        dimension: 'music',
        severity: 'info',
        code: 'MUSIC_EMBED_ENABLED_REMINDER',
        target: relPath,
        message: `单曲「${data.title ?? id}」已启用 embed: true，建议定期在真实浏览器确认网易云官方外链播放器可正常加载`,
      });
    }
  }

  return {
    checkedAlbums: albumFiles.length,
    publishedAlbums,
    checkedTracks: trackFiles.length,
    publishedTracks,
    findings,
  };
}

/** 2. 站内本地媒体存在性检查 */
function auditLocalMediaAssets(realPosts) {
  const findings = [];
  const references = [];

  for (const post of realPosts) {
    const isDraft = post.location !== 'published';
    const fmImage = normalizeLocalAssetPath(post.frontmatter.image);
    if (fmImage && isTrackedMediaPrefix(fmImage)) {
      references.push({ source: post.filePath, assetPath: fmImage, isDraft });
    }
    for (const assetPath of extractBodyLocalAssets(post.body)) {
      references.push({ source: post.filePath, assetPath, isDraft });
    }
  }

  for (const dirName of ['albums', 'music']) {
    const dir = join(ROOT, 'content', dirName);
    for (const fileName of listMarkdownFiles(dir)) {
      const relPath = `content/${dirName}/${fileName}`;
      const parsed = parseFrontmatterMarkdown(join(dir, fileName));
      if (!parsed.ok) continue;
      const isDraft = Boolean(parsed.data.draft);
      const coverPath = normalizeLocalAssetPath(parsed.data.cover);
      if (coverPath && isTrackedMediaPrefix(coverPath)) {
        references.push({ source: relPath, assetPath: coverPath, isDraft });
      }
      for (const assetPath of extractBodyLocalAssets(parsed.body)) {
        references.push({ source: relPath, assetPath, isDraft });
      }
    }
  }

  for (const [key, value] of Object.entries(HOME)) {
    if (key === 'featured' || key === 'recommended') continue;
    const assetPath = normalizeLocalAssetPath(value);
    if (assetPath && isTrackedMediaPrefix(assetPath)) {
      references.push({ source: `src/home.config.ts#${key}`, assetPath, isDraft: false });
    }
  }

  for (const project of PROJECTS) {
    const projectAssets = [
      ['coverLight', project.coverLight],
      ['coverDark', project.coverDark],
      ...project.views.map((view, idx) => [`views[${idx}].src`, view.src]),
    ];
    for (const [field, rawPath] of projectAssets) {
      const assetPath = normalizeLocalAssetPath(rawPath);
      if (assetPath) {
        references.push({
          source: `src/data/projects.ts#${project.slug}.${field}`,
          assetPath,
          isDraft: false,
        });
      }
    }
  }

  const byAssetPath = new Map();
  for (const ref of references) {
    const bucket = byAssetPath.get(ref.assetPath) ?? { sources: [], hasPublishedRef: false };
    bucket.sources.push(ref.source);
    if (!ref.isDraft) bucket.hasPublishedRef = true;
    byAssetPath.set(ref.assetPath, bucket);
  }

  let missingCount = 0;
  for (const [assetPath, meta] of byAssetPath.entries()) {
    if (!publicAssetExists(assetPath)) {
      missingCount++;
      findings.push({
        dimension: 'media',
        severity: meta.hasPublishedRef ? 'error' : 'warn',
        code: meta.hasPublishedRef ? 'MEDIA_MISSING' : 'DRAFT_MEDIA_MISSING',
        target: meta.sources.join(', '),
        message: `引用的站内媒体文件缺失：public${assetPath}`,
      });
    }
  }

  return {
    checkedReferences: references.length,
    uniqueAssets: byAssetPath.size,
    missingCount,
    findings,
  };
}

/** 3. 首页策展与项目资产一致性检查 */
function auditCurationAndProjects(publishedSlugSet, draftSlugSet) {
  const findings = [];
  const { featured: featuredSlug, recommended: recommendedSlug } = HOME;

  for (const [key, label] of [['featured', '卷首'], ['recommended', '推荐']]) {
    const slug = HOME[key];
    if (publishedSlugSet.has(slug)) continue;
    const inDraft = draftSlugSet.has(slug);
    findings.push({
      dimension: 'curation',
      severity: 'error',
      code: `CURATION_${key.toUpperCase()}_${inDraft ? 'IS_DRAFT' : 'MISSING'}`,
      target: 'src/home.config.ts#' + key,
      message: `首页${label}「${slug}」${inDraft ? '仍为草稿' : '不存在'}，请选择已发布的文章`,
    });
  }
  if (featuredSlug === recommendedSlug) {
    findings.push({
      dimension: 'curation', severity: 'error', code: 'CURATION_DUPLICATE_PICK',
      target: 'src/home.config.ts#recommended', message: '首页卷首与推荐重复，推荐行将无法显示',
    });
  }

  for (const slug of Object.keys(FEATURED_LEADS)) {
    if (!publishedSlugSet.has(slug)) {
      findings.push({
        dimension: 'curation',
        severity: 'warn',
        code: 'CURATION_LEAD_SLUG_UNPUBLISHED',
        target: `src/home.config.ts#FEATURED_LEADS.${slug}`,
        message: `首页导读配置了未发布或不存在的文章 slug「${slug}」`,
      });
    }
  }

  let checkedProjectAssets = 0;
  for (const project of PROJECTS) {
    const pageFlat = join(ROOT, 'src', 'pages', 'projects', `${project.slug}.astro`);
    const pageNested = join(ROOT, 'src', 'pages', 'projects', project.slug, 'index.astro');
    if (!existsSync(pageFlat) && !existsSync(pageNested)) {
      findings.push({
        dimension: 'curation',
        severity: 'error',
        code: 'PROJECT_PAGE_MISSING',
        target: `src/data/projects.ts#${project.slug}`,
        message: `项目「${project.name}」缺少案例详情页（期望 src/pages/projects/${project.slug}.astro）`,
      });
    }

    // 项目图片文件存在性由 media 维度统一去重核验，此处仅校验路径声明合法性，避免同项缺失双倍扣分
    const mediaFields = [
      ['coverLight', project.coverLight],
      ['coverDark', project.coverDark],
      ...project.views.map((view, idx) => [`views[${idx}].src`, view.src]),
    ];
    for (const [field, rawPath] of mediaFields) {
      checkedProjectAssets++;
      const clean = normalizeLocalAssetPath(rawPath);
      if (!clean) {
        findings.push({
          dimension: 'curation',
          severity: 'error',
          code: 'PROJECT_ASSET_INVALID_PATH',
          target: `src/data/projects.ts#${project.slug}.${field}`,
          message: `项目「${project.name}」封面或场景截图路径格式无效：${JSON.stringify(rawPath)}`,
        });
      }
    }
  }

  return {
    featuredSlug,
    recommendedSlug,
    projectsCount: PROJECTS.length,
    checkedProjectAssets,
    findings,
  };
}

/** 4. 离线字体子集缓存健康检查 */
function auditFontCaches(publishedPosts) {
  const findings = [];
  const fontsDir = join(ROOT, 'src', 'assets', 'fonts');
  const articleFontsDir = join(fontsDir, 'articles');
  const quoteFontsDir = join(fontsDir, 'quotes');

  for (const file of CORE_FONT_FILES) {
    if (!existsSync(join(fontsDir, file))) {
      findings.push({
        dimension: 'fonts',
        severity: 'warn',
        code: 'FONT_CORE_SUBSET_MISSING',
        target: `src/assets/fonts/${file}`,
        message: `缺少站点共享字体子集缓存 ${file}`,
        suggestion: "构建后按需运行 uv run --with 'fonttools[woff]==4.69.1' scripts/prepare-fonts.py",
      });
    }
  }

  const publishedSlugSet = new Set(publishedPosts.map((p) => p.slug));
  const articleFontStems = new Set(listWoff2Stems(articleFontsDir));
  const quoteFontStems = new Set(listWoff2Stems(quoteFontsDir));

  for (const post of publishedPosts) {
    if (!articleFontStems.has(post.slug)) {
      findings.push({
        dimension: 'fonts',
        severity: 'warn',
        code: 'FONT_ARTICLE_SUBSET_MISSING',
        target: `src/assets/fonts/articles/${post.slug}.woff2`,
        message: `已发布文章《${post.frontmatter.title}》缺少标题字体子集缓存`,
        suggestion: "可按需运行 uv run --with 'fonttools[woff]==4.69.1' scripts/prepare-fonts.py 刷新缓存",
      });
    }
    const hasBlockquote = /^>\s+/m.test(stripFencedCodeBlocks(post.body));
    if (hasBlockquote && !quoteFontStems.has(post.slug)) {
      findings.push({
        dimension: 'fonts',
        severity: 'warn',
        code: 'FONT_QUOTE_SUBSET_MISSING',
        target: `src/assets/fonts/quotes/${post.slug}.woff2`,
        message: `已发布文章《${post.frontmatter.title}》包含引文段落但缺少引文字体子集缓存`,
        suggestion: "可按需运行 uv run --with 'fonttools[woff]==4.69.1' scripts/prepare-fonts.py 刷新缓存",
      });
    }
  }

  let orphanFontFiles = 0;
  for (const stem of articleFontStems) {
    if (!publishedSlugSet.has(stem)) {
      orphanFontFiles++;
      findings.push({
        dimension: 'fonts',
        severity: 'warn',
        code: 'FONT_ORPHAN_CACHE',
        target: `src/assets/fonts/articles/${stem}.woff2`,
        message: `发现已删或草稿文章残留的标题字体子集缓存（${stem}.woff2）`,
        suggestion: '移除该残留文件并在需要时重新运行 scripts/prepare-fonts.py',
      });
    }
  }
  for (const stem of quoteFontStems) {
    if (!publishedSlugSet.has(stem)) {
      orphanFontFiles++;
      findings.push({
        dimension: 'fonts',
        severity: 'warn',
        code: 'FONT_ORPHAN_CACHE',
        target: `src/assets/fonts/quotes/${stem}.woff2`,
        message: `发现已删或草稿文章残留的引文字体子集缓存（${stem}.woff2）`,
        suggestion: '移除该残留文件并在需要时重新运行 scripts/prepare-fonts.py',
      });
    }
  }

  return {
    publishedPosts: publishedPosts.length,
    articleFontFiles: articleFontStems.size,
    quoteFontFiles: quoteFontStems.size,
    orphanFontFiles,
    findings,
  };
}

/** 5. 文档与契约同步提示（仅输出 info，不报 error/warn） */
function auditDocsAndContractsSync() {
  const findings = [];
  const docFiles = ['WEBSITE-UPDATES.md', 'README.md'];
  const expectedTopics = [
    { key: 'sitegardener', label: 'SiteGardener 维护工作台与只读审计', pattern: /sitegardener/i },
    { key: 'llms-txt', label: '/llms.txt Agentic Web 索引', pattern: /llms\.txt/i },
    { key: 'contracts', label: '.sitegardener/ 透明契约目录', pattern: /\.sitegardener\//i },
  ];

  for (const file of docFiles) {
    const absPath = join(ROOT, file);
    if (!existsSync(absPath)) {
      findings.push({
        dimension: 'docs',
        severity: 'info',
        code: 'DOC_FILE_MISSING',
        target: file,
        message: `未找到站点文档 ${file}`,
      });
      continue;
    }
    const content = readFileSync(absPath, 'utf8');
    const missingTopics = expectedTopics.filter((topic) => !topic.pattern.test(content));
    if (missingTopics.length > 0) {
      findings.push({
        dimension: 'docs',
        severity: 'info',
        code: 'DOC_SYNC_SUGGESTION',
        target: file,
        message: `${file} 尚未补充最新模块说明：${missingTopics.map((t) => t.label).join('、')}`,
        suggestion: '可在下次文档整理时按需同步，不影响站点构建与发布',
      });
    }
  }

  const missingContracts = CONTRACT_FILES.filter(
    (name) => !existsSync(join(ROOT, '.sitegardener', name)),
  );
  if (missingContracts.length > 0) {
    findings.push({
      dimension: 'docs',
      severity: 'info',
      code: 'CONTRACT_FILE_MISSING',
      target: '.sitegardener/',
      message: `透明契约目录缺少文件：${missingContracts.join('、')}`,
    });
  }

  return {
    checkedFiles: docFiles,
    checkedContracts: CONTRACT_FILES.length - missingContracts.length,
    findings,
  };
}

function main() {
  const { config: guardrails, source: contractSource } = loadGuardrailsContract();
  const { lessons: repoLessons, source: lessonsSource } = loadLessonsContract();
  const confirmedLessonsCount = repoLessons.filter((l) => l.status === 'confirmed').length;

  const postsDir = join(ROOT, 'content', 'posts');
  const rawPosts = listMarkdownFiles(postsDir).map((fileName) => ({
    fileName,
    rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
  }));

  const realOnly = buildArticlesFromRealCorpus(rawPosts, { includeDemoDrafts: false });
  const published = realOnly.filter((a) => a.location === 'published');
  const drafts = realOnly.filter((a) => a.location === 'inbox');
  const publishedSlugSet = new Set(published.map((a) => a.slug));
  const draftSlugSet = new Set(drafts.map((a) => a.slug));

  const health = scanSiteHealth(realOnly, guardrails, repoLessons);
  const siteIndex = buildSiteReferenceIndex(realOnly);

  const totalVisibleChars = published.reduce((sum, a) => sum + countVisibleChars(a.body), 0);
  const totalImages = published.reduce((sum, a) => sum + extractLocalImages(a.body).length, 0);
  const indexedAnchors = siteIndex.reduce((sum, entry) => sum + entry.anchors.length, 0);
  const githubRepoHistoryLinksAllowed = published.reduce(
    (sum, a) => sum + (a.body.match(/github\.com\/mesiphy\/mesiphy\.github\.io/gi) ?? []).length,
    0,
  );
  const legacyHostHits = published.reduce((sum, a) => sum + findLegacyDomainUrls(a.body).length, 0);

  let slopFlagsOnPublished = 0;
  for (const art of published) {
    const report = runDeterministicAiSlopReview({
      article: art,
      revisionId: 'live',
      allArticles: realOnly,
      lessons: repoLessons,
    });
    slopFlagsOnPublished += report.flags.length;
  }

  const music = auditMusicAssets();
  const media = auditLocalMediaAssets(realOnly);
  const curation = auditCurationAndProjects(publishedSlugSet, draftSlugSet);
  const fonts = auditFontCaches(published);
  const docs = auditDocsAndContractsSync();
  const style = auditStyleContracts(published, guardrails);

  const allAssetFindings = [
    ...music.findings,
    ...media.findings,
    ...curation.findings,
    ...fonts.findings,
    ...docs.findings,
    ...style.findings,
  ];

  const postErrors = health.issues.filter((i) => i.severity === 'error').length;
  const postWarnings = health.issues.filter((i) => i.severity === 'warn').length;
  const postInfos = health.issues.filter((i) => i.severity === 'info').length;

  const assetErrors = allAssetFindings.filter((f) => f.severity === 'error').length;
  const assetWarnings = allAssetFindings.filter((f) => f.severity === 'warn').length;
  const assetInfos = allAssetFindings.filter((f) => f.severity === 'info').length;

  const errors = postErrors + assetErrors;
  const warnings = postWarnings + assetWarnings;
  const infos = postInfos + assetInfos;
  const healthScore = Math.max(0, Math.min(100, health.score - assetErrors * 10 - assetWarnings * 3));

  const report = {
    generatedAt: new Date().toISOString(),
    site: SITE_URL,
    contractSource,
    lessonsSource,
    lessonsLoaded: confirmedLessonsCount,
    summary: {
      healthScore,
      errors,
      warnings,
      infos,
      hasActionableChanges: errors > 0 || warnings > 0,
    },
    posts: {
      total: realOnly.length,
      published: published.length,
      drafts: drafts.length,
      totalVisibleChars,
      indexedSlugs: siteIndex.length,
      indexedAnchors,
      localImages: totalImages,
      githubRepoHistoryLinksAllowed,
      legacyHostHits,
      slopFlagsOnPublished,
      healthScore: health.score,
      counts: {
        brokenLinks: health.brokenLinkCount,
        legacyDomains: health.legacyDomainCount,
        schemaErrors: health.schemaErrorCount,
        typos: health.typoCount,
        cliches: health.clicheCount,
        readyInbox: health.readyInboxCount,
      },
      issues: health.issues,
    },
    assets: {
      music,
      media,
      curation,
      fonts,
      docs,
      style,
    },
  };

  if (STRICT_MODE && errors > 0) {
    process.exitCode = 1;
  }

  if (JSON_MODE) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log('=== SiteGardener 全站八大资产只读体检报告（tzujan.me） ===');
  console.log(
    `契约来源：${contractSource} + ${lessonsSource}（已加载 ${confirmedLessonsCount} 条已固化长期规则 · 纯只读，零修改）`,
  );
  console.log(
    `总览评分：${report.summary.healthScore} / 100（ERROR ${errors} · WARN ${warnings} · INFO ${infos} · 待处理变更：${report.summary.hasActionableChanges ? '是' : '否'}）`,
  );
  console.log(
    `文章基线：共 ${realOnly.length} 篇（已发布 ${published.length} 篇 / 草稿 ${drafts.length} 篇），已发布正文 ${totalVisibleChars.toLocaleString()} 字`,
  );
  console.log(
    `站内索引：${siteIndex.length} 篇真实 slug，${indexedAnchors} 个 H2 锚点，${totalImages} 张正文本地配图，${githubRepoHistoryLinksAllowed} 处 GitHub 仓库历史链接已精准放行（旧站 Host ${legacyHostHits}）`,
  );
  console.log(
    `AI 味回测：${published.length} 篇真实已发布文章离线审校命中 ${slopFlagsOnPublished} 处`,
  );
  console.log(
    `留声目录：专辑 ${music.checkedAlbums} 张（公开 ${music.publishedAlbums}），单曲 ${music.checkedTracks} 首（公开 ${music.publishedTracks}），发现 ${music.findings.length} 项`,
  );
  console.log(
    `本地媒体：核验 ${media.checkedReferences} 处站内资源引用（去重 ${media.uniqueAssets} 个文件），缺失 ${media.missingCount} 个`,
  );
  console.log(
    `首页与项目：卷首 ${curation.featuredSlug}，推荐 ${curation.recommendedSlug}，有物项目 ${curation.projectsCount} 件（核验 ${curation.checkedProjectAssets} 处素材），发现 ${curation.findings.length} 项`,
  );
  console.log(
    `离线字体：标题子集 ${fonts.articleFontFiles}/${fonts.publishedPosts}，引文字集 ${fonts.quoteFontFiles}/${fonts.publishedPosts}，孤儿缓存 ${fonts.orphanFontFiles} 个`,
  );
  console.log(
    `品味提示：核验 ${style.checkedPosts} 篇公开文章（受控母题 ${style.controlledTagsCount} 个、摘要区间与标点品味），参考提示 ${style.findings.length} 项`,
  );
  console.log(
    `文档契约：已核验 ${docs.checkedFiles.join('、')} 及 .sitegardener/（${docs.checkedContracts}/${CONTRACT_FILES.length}），同步提示 ${docs.findings.length} 项`,
  );

  if (health.issues.length > 0) {
    console.log('\n文章检出事项：');
    for (const issue of health.issues) {
      console.log(`- [${issue.severity.toUpperCase()}] (${issue.articleId}) ${issue.code}: ${issue.message}`);
    }
  }

  if (allAssetFindings.length > 0) {
    console.log('\n全站资产检出事项：');
    for (const finding of allAssetFindings) {
      const hint = finding.suggestion ? `（建议：${finding.suggestion}）` : '';
      console.log(
        `- [${finding.severity.toUpperCase()}] [${finding.dimension}] (${finding.target}) ${finding.code}: ${finding.message}${hint}`,
      );
    }
  }
}

main();
