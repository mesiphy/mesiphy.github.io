// 书签只在本标签页内有效。沿用卷首的键，旧书签也能接读。
const key = (id: string) => 'huhuang:chapter:' + id;

export function readChapter(id: string) {
  try {
    return sessionStorage.getItem(key(id));
  } catch {
    return null;
  }
}

export function saveChapter(id: string, slug: string | null) {
  try {
    if (slug) sessionStorage.setItem(key(id), slug);
    else sessionStorage.removeItem(key(id));
  } catch {
    // 禁用会话存储时，普通目录和章节链接仍可用。
  }
}

export function showBookmarks() {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-resume-post]')) {
    const slug = readChapter(link.dataset.resumePost!);
    link.hidden = !slug || !link.dataset.sections!.split(' ').includes(slug);
    if (!slug || link.hidden) continue;
    const title = link.closest('article')!.querySelector<HTMLAnchorElement>('h2 a')!;
    link.href = title.href + '#' + encodeURIComponent(slug);
    link.setAttribute('aria-label', '接着读 · ' + title.textContent);
  }
}
