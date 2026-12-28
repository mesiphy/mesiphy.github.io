/**
 * 先把卷首移至全集首位，再按页切片。编年、栏目、标签仍使用原来的时间顺序。
 * 卷首撤稿或不存在时，首篇自然回退到最近发布的文章。
 */
export function withFeaturedFirst<T extends { id: string }>(posts: readonly T[], featured: string): T[] {
  const index = posts.findIndex(post => post.id === featured);
  if (index < 1) return posts.slice();
  return [posts[index], ...posts.slice(0, index), ...posts.slice(index + 1)];
}
