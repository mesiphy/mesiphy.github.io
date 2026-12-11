import fs from 'node:fs';
import path from 'node:path';
import type { ImageMetadata } from 'astro';
import { CATEGORIES, GRAPH, graphAlt } from '../consts';
import { groupByCategory, type Post } from './posts';

/**
 * 思想脉络图的解析。图片是外部生成后丢进 src/assets/graph/ 的，
 * 这里负责在构建时把它们找出来，顺带读出「更新于」日期。
 *
 * 只在构建期（SSG）跑，所以可以直接用 node:fs。
 * 注意：这个模块不能被 client:* 组件引入，否则打包会报解析不到 node:fs。
 */

/**
 * glob 的模式必须是字面量（构建时静态分析），没法按 slug 拼，
 * 所以一次捞出所有分类的图，再在下面按 slug 分派。
 * 扩展名放开是为了换图时直接覆盖文件，不用回来改代码。
 */
const matches = import.meta.glob<{ default: ImageMetadata }>(
  '../assets/graph/knowledge-graph-*.{png,jpg,jpeg,webp,avif,svg}',
  { eager: true },
);

/** 同名多扩展名同时存在时的取用顺序，保证构建输出稳定而不是看文件系统心情 */
const EXT_PRIORITY = ['avif', 'webp', 'png', 'jpg', 'jpeg', 'svg'];

function extRank(p: string): number {
  const ext = p.split('.').pop()?.toLowerCase() ?? '';
  const i = EXT_PRIORITY.indexOf(ext);
  return i === -1 ? EXT_PRIORITY.length : i;
}

/** 从路径里取出 slug：.../knowledge-graph-ai.png → ai */
function slugOf(globPath: string): string {
  const filename = globPath.split('/').pop() ?? '';
  return filename.slice(`${GRAPH.prefix}-`.length).replace(/\.[^.]+$/, '');
}

/**
 * 文件的最后修改时间，当作脉络图的更新日期。读不到就不显示日期。
 *
 * 从项目根目录拼路径，而不是用 import.meta.url 去相对定位 ——
 * SSR 打包后 import.meta.url 指向 chunk 的位置，相对解析会落空。
 * 构建始终在项目根执行，所以 cwd 是可靠的基准。
 */
function mtimeOf(globPath: string): Date | undefined {
  const filename = globPath.split('/').pop();
  if (!filename) return undefined;
  try {
    return fs.statSync(path.join(process.cwd(), GRAPH.dir, filename)).mtime;
  } catch {
    return undefined;
  }
}

export interface GraphImage {
  src: ImageMetadata;
  /** SVG 走原生 img，不进 Astro 的位图压缩管线 */
  isVector: boolean;
  updated?: Date;
}

export interface CategoryGraph {
  category: (typeof CATEGORIES)[number];
  alt: string;
  /** 该分类的文章篇数，即节点数 */
  count: number;
  /** 仅在栏目已有外部图片时提供 */
  image?: GraphImage;
}

/** slug → 图片，取扩展名优先级最高的那张 */
function resolveBySlug(): Map<string, GraphImage> {
  const best = new Map<string, { globPath: string; src: ImageMetadata }>();

  for (const [globPath, mod] of Object.entries(matches)) {
    const slug = slugOf(globPath);
    const current = best.get(slug);
    if (
      !current ||
      extRank(globPath) < extRank(current.globPath) ||
      (extRank(globPath) === extRank(current.globPath) && globPath < current.globPath)
    ) {
      best.set(slug, { globPath, src: mod.default });
    }
  }

  return new Map(
    [...best].map(([slug, { globPath, src }]) => [
      slug,
      { src, isVector: src.format === 'svg', updated: mtimeOf(globPath) },
    ]),
  );
}

/**
 * 每个分类一项，顺序跟随 consts.ts 里登记的顺序。
 * 缺图的栏目也会返回（image 为 undefined）。
 *
 * counts 由调用方传入：这个模块不碰 content collection，
 * 免得把 node:fs 的依赖扩散到内容层。
 */
export function getCategoryGraphs(counts: Map<string, number>): CategoryGraph[] {
  const bySlug = resolveBySlug();

  return CATEGORIES.map((category) => ({
    category,
    alt: graphAlt(category.name),
    count: counts.get(category.name) ?? 0,
    image: bySlug.get(category.slug),
  }));
}

/** 将文章标题精炼为 1~2 行高辨识度星图短标（单行不超过 10 字），消除长标题重叠与边缘裁切。 */
function formatStarLines(title: string): string[] {
  const episodeMatch = title.match(/^(.+?[（(][一二三四五六七八九十\d]+[）)])[：:](.+?)(?:——|--|$)/u);
  if (episodeMatch) {
    const prefix = episodeMatch[1].replace(/启示录/u, '').trim();
    const sub = episodeMatch[2].trim();
    return [
      prefix.length > 10 ? `${prefix.slice(0, 9)}…` : prefix,
      sub.length > 10 ? `${sub.slice(0, 9)}…` : sub,
    ];
  }

  if (title.includes('（总览）')) {
    const [lead] = title.split(/[：:]/u);
    return [lead.length > 10 ? `${lead.slice(0, 9)}…` : lead, '总览 · AI 历史参照'];
  }

  const [rawHeading] = title.split(/[：:——]/u);
  const heading = rawHeading.trim();
  if (heading.length <= 10) return [heading];
  if (heading.length <= 19) {
    const mid = Math.ceil(heading.length / 2);
    return [heading.slice(0, mid), heading.slice(mid)];
  }
  return [heading.slice(0, 9), `${heading.slice(9, 17)}…`];
}

/** 三个星区各沿一条舒展椭圆轨道错角排列，同日文章用 id 确定先后，确保零重叠与零裁切。 */
export function buildStarGraph(posts: Post[]) {
  const regions = {
    gewu: { x: 255, y: 340, rx: 148, ry: 180 },
    lunshi: { x: 730, y: 206, rx: 206, ry: 138 },
    guanxin: { x: 730, y: 522, rx: 168, ry: 88 },
  };
  const sectors = groupByCategory(posts).map(({ category, posts: items }) => {
    const { x, y, rx, ry } = regions[category.slug];
    items.sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf() || a.id.localeCompare(b.id, 'en'));
    const count = Math.max(1, items.length);
    const angleOffset = -Math.PI / 2 + Math.PI / count;
    const nodes = items.map((post, index) => {
      const angle = (2 * Math.PI * index) / count + angleOffset;
      const lines = formatStarLines(post.data.title);
      return {
        post,
        x: Math.round(x + rx * Math.cos(angle)),
        y: Math.round(y + ry * Math.sin(angle)),
        lines,
        label: lines.join(' '),
      };
    });
    const trail = [{ x, y }, ...nodes].map((point) => `${point.x},${point.y}`).join(' ');
    return { category, x, y, nodes, trail };
  });
  const stars = sectors.flatMap(({ nodes }) => nodes);
  const bridges = stars.flatMap((from, index) =>
    stars
      .slice(index + 1)
      .map((to) => {
        if (to.post.data.category === from.post.data.category) return undefined;
        const sharedTags = to.post.data.tags.filter((tag) => from.post.data.tags.includes(tag));
        return sharedTags.length > 0 ? { from, to, sharedTags } : undefined;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item)),
  );
  return { sectors, bridges };
}

/**
 * 生成 srcset 用的宽度：按容器实际显示宽度的 1x / 2x 取，
 * 并且不超过原图宽度 —— 放大只会让 Astro 报警且徒增体积。
 */
export function widthsFor(displayWidth: number, natural: number): number[] {
  const wanted = [displayWidth, displayWidth * 2];
  const capped = wanted.map((w) => Math.min(Math.round(w), natural));
  return [...new Set(capped)].sort((a, b) => a - b);
}
