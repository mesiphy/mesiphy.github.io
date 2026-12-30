/**
 * 先把卷首移至全集首位，再按页切片。编年、栏目、标签仍使用原来的时间顺序。
 * 卷首撤稿或不存在时，首篇自然回退到最近发布的文章。
 */
export function withFeaturedFirst<T extends { id: string }>(posts: readonly T[], featured: string): T[] {
  const index = posts.findIndex(post => post.id === featured);
  if (index < 1) return posts.slice();
  return [posts[index], ...posts.slice(0, index), ...posts.slice(index + 1)];
}

/** 传入已按发布日期排好的文章。首页和公开索引共用选文，避免把同一篇再放到近作里。 */
export function selectHomePosts<T extends { id: string }>(
  posts: readonly T[], selection: { featured: string; recommended?: string },
) {
  const [featured, ...otherPosts] = withFeaturedFirst(posts, selection.featured);
  const recommended = otherPosts.find(post => post.id === selection.recommended);
  return { featured, recommended, recent: otherPosts.filter(post => post !== recommended) };
}
