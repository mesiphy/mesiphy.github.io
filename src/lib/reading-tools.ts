import { readChapter, saveChapter } from './bookmarks';

/** 桌面侧栏和手机抽屉共享一份目录，锚点和当前位置始终一致。 */
export function mountReadingTools(root: HTMLElement) {
  if (root.hasAttribute('data-reader-ready')) return;
  const controller = new AbortController();
  const { signal } = controller;
  const prose = root.querySelector<HTMLElement>('.prose')!;
  const toc = root.querySelector<HTMLElement>('.toc')!;
  const railSlot = root.querySelector('.side-card .top-link')!;
  const dialog = root.querySelector<HTMLDialogElement>('[data-mobile-toc-dialog]')!;
  const sheet = dialog.querySelector('.mobile-toc-body')!;
  const opener = root.querySelector<HTMLButtonElement>('[data-open-mobile-toc]')!;
  const dock = root.querySelector<HTMLElement>('.dock')!;
  const current = root.querySelector<HTMLElement>('[data-current-chapter]')!;
  const meters = root.querySelectorAll<HTMLElement>('[data-read-pct]');
  const compact = matchMedia('(max-width: 800px)');
  const chapters = Array.from(toc.querySelectorAll<HTMLAnchorElement>('[data-chapter]'), (link) => ({
    link,
    heading: document.getElementById(link.dataset.chapter!)!,
    top: 0,
  })).filter(({ heading }) => heading);
  if (!chapters.length) return;

  let frame = 0;
  let start = 0;
  let end = 0;
  let percent = -1;
  let active: HTMLAnchorElement | undefined;
  const id = root.dataset.reader!;
  const note = root.querySelector<HTMLElement>('.chapter-bookmark')!;
  const resume = note.querySelector('a')!;
  let returning = false;
  let bookmark = readChapter(id);
  const saved = chapters.find(({ heading }) => heading.id === bookmark);
  function pointTo(link: HTMLAnchorElement) {
    resume.href = link.href;
    resume.textContent = '接着读 · ' + link.querySelector('.label')!.textContent;
  }
  if (saved && !location.hash) {
    pointTo(saved.link);
    note.hidden = false;
    note.querySelector('button')!.addEventListener('click', () => {
      note.hidden = true;
      bookmark = null;
      saveChapter(id, null);
      root.querySelector<HTMLElement>('h1')!.focus({ preventScroll: true });
    }, { signal });
  }

  function paint(remeasure = false) {
    frame = 0;
    const top = Math.max(0, window.scrollY);
    const bottom = end - innerHeight;
    const finished = top >= bottom - 1;
    const value = finished ? 100 : Math.floor(100 * Math.max(0, top - start) / Math.max(1, bottom - start));
    const visible = chapters.findLast((chapter) => chapter.top <= top + Math.min(180, innerHeight / 4));
    const chapter = finished ? chapters[chapters.length - 1] : visible ?? chapters[0];

    if (value !== percent) {
      percent = value;
      root.style.setProperty('--read', value + '%');
      root.toggleAttribute('data-started', value > 0);
      meters.forEach((meter) => (meter.textContent = value + '%'));
    }
    const changed = active !== chapter.link;
    if (changed) {
      active?.removeAttribute('aria-current');
      active = chapter.link;
      active.setAttribute('aria-current', 'location');
      current.textContent = active.querySelector('.label')!.textContent;
    }
    if ((changed || remeasure) && !compact.matches && toc.scrollHeight > toc.clientHeight) {
      const box = toc.getBoundingClientRect();
      const row = chapter.link.getBoundingClientRect();
      if (row.top < box.top) toc.scrollTop -= box.top - row.top;
      if (row.bottom > box.bottom) toc.scrollTop += row.bottom - box.bottom;
    }

    // 回篇首的平滑滚动会路过前面几章，这些中间位置不应改写书签。
    if (returning) {
      if (!visible) returning = false;
      return;
    }
    const next = finished ? null : visible?.heading.id;
    if (next === undefined || next === bookmark) return;
    bookmark = next;
    saveChapter(id, next);
    if (finished) note.hidden = true;
    else if (!note.hidden) pointTo(chapter.link);
  }

  function measure() {
    cancelAnimationFrame(frame);
    const y = window.scrollY;
    const rect = prose.getBoundingClientRect();
    start = rect.top + y;
    end = rect.bottom + y + dock.offsetHeight;
    for (const section of chapters) section.top = section.heading.getBoundingClientRect().top + y;
    paint(true);
  }

  function restoreRail() {
    if (!dialog.open && toc.parentElement === sheet) railSlot.before(toc);
  }

  for (const top of root.querySelectorAll<HTMLAnchorElement>('.top-link')) {
    top.addEventListener('click', event => {
      if (!(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)) returning = true;
    }, { signal });
  }
  document.addEventListener('scrollend', () => { returning = false; }, { signal });

  opener.addEventListener('click', () => {
    sheet.append(toc);
    dialog.showModal();
    active?.focus({ preventScroll: true });
    active?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, { signal });
  dialog.addEventListener('close', restoreRail, { signal });
  dialog.addEventListener('click', (event) => {
    const target = event.target;
    if (target === dialog && event.clientY < dialog.getBoundingClientRect().top) dialog.close();
  }, { signal });

  toc.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const link = event.target instanceof Element && event.target.closest('a[data-chapter]');
    const section = link && chapters.find((chapter) => chapter.link === link);
    if (!section) return;
    returning = false;
    if (dialog.open) dialog.close();
    // 原生链接负责锚点和历史记录，键盘焦点跟随到正文。
    section.heading.tabIndex = -1;
    section.heading.focus({ preventScroll: true });
  }, { signal });

  compact.addEventListener('change', () => {
    if (!compact.matches && dialog.open) {
      dialog.close();
      restoreRail();
      active?.focus({ preventScroll: true });
    } else if (compact.matches && root.querySelector('.sidebar')?.contains(document.activeElement)) {
      opener.focus({ preventScroll: true });
    }
    measure();
  }, { signal });

  root.setAttribute('data-reader-ready', '');
  window.addEventListener('scroll', () => {
    if (!frame) frame = requestAnimationFrame(() => paint());
  }, { passive: true, signal });
  window.addEventListener('resize', measure, { signal });
  const observer = new ResizeObserver(measure);
  observer.observe(prose);
  observer.observe(root);
  measure();
  document.addEventListener('astro:before-swap', () => {
    controller.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    dialog.close();
    restoreRail();
    root.removeAttribute('data-reader-ready');
  }, { once: true });
}
