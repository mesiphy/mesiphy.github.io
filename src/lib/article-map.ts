/** 关系图只用构建时筛选过的文章元数据，正文无需传给浏览器。 */
export interface MapArticle {
  id: string;
  title: string;
  label: string;
  href: string;
  tags: string[];
  series?: string;
  seriesOrder?: number;
}

export function mapLabel(title: string, cardTitle?: string) {
  if (cardTitle) return cardTitle;
  const [first, sub] = title.split(/[：:]/u);
  if (first.startsWith('工业革命启示录')) {
    const part = sub?.split('——')[0];
    return first.includes('（') && part ? `工业革命 · ${part}` : '工业革命启示录 · 总论';
  }
  if (first === '为什么我们不应成为“社会达尔文主义者”') return '社会达尔文主义之辨';
  return first;
}

/** 保持专栏顺序，同一连载在首次出现的位置按篇序展开。 */
export function inSeriesOrder(items: MapArticle[]) {
  const series = new Map<string, MapArticle[]>();
  for (const post of items) {
    if (!post.series) continue;
    if (!series.has(post.series)) series.set(post.series, []);
    series.get(post.series)!.push(post);
  }
  return items.flatMap(post => {
    if (!post.series) return [post];
    const parts = series.get(post.series);
    if (!parts) return [];
    series.delete(post.series);
    return parts.sort((a, b) => (a.seriesOrder ?? Infinity) - (b.seriesOrder ?? Infinity));
  });
}

/**
 * 一篇只连一次。连载优先，其他交集按所选文章中的标签顺序归组。
 * 保留完整交集供读者查看，不把同栏或时间相邻视为关联。
 */
export function relatedGroups(source: MapArticle, articles: MapArticle[]) {
  const groups = new Map<string, { post: MapArticle; shared: string[] }[]>();
  for (const post of inSeriesOrder(articles)) {
    if (source.id === post.id) continue;
    const shared = source.tags.filter((tag) => post.tags.includes(tag));
    const key = source.series && post.series === source.series ? '同一系列' : shared[0];
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ post, shared });
  }
  return [...new Set(['同一系列', ...source.tags])]
    .filter((key) => groups.has(key))
    .map(label => ({ label, items: groups.get(label)! }));
}
