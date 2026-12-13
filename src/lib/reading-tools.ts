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
  const current = root.querySelector<HTMLElement>('[data-current-chapter]')!;
  const meters = root.querySelectorAll<HTMLElement>('[data-read-pct]');
  const compact = matchMedia('(max-width: 1000px)');
  const chapters = Array.from(toc.querySelectorAll<HTMLAnchorElement>('[data-chapter]'), (link) => ({
    link,
    heading: document.getElementById(link.dataset.chapter!)!,
    top: 0,
  })).filter(({ heading }) => heading);
  if (!chapters.length) return;

  let frame = 0;
  let end = 0;
  let percent = -1;
  let active: HTMLAnchorElement | undefined;
  let bookmark: string | undefined;
  const key = root.dataset.readKey;

  function paint() {
    frame = 0;
    const top = Math.max(0, window.scrollY);
    const distance = Math.max(1, end - innerHeight + (compact.matches ? 65 : 0));
    const finished = top >= distance;
    const value = finished ? 100 : Math.floor(100 * top / distance);
    const visible = chapters.findLast((chapter) => chapter.top <= top + Math.min(180, innerHeight / 4));
    const chapter = finished ? chapters[chapters.length - 1] : visible ?? chapters[0];

    if (value !== percent) {
      percent = value;
      root.style.setProperty('--read', value + '%');
      root.toggleAttribute('data-started', value > 0);
      meters.forEach((meter) => (meter.textContent = value + '%'));
    }
    if (active !== chapter.link) {
      active?.removeAttribute('aria-current');
      active = chapter.link;
      active.setAttribute('aria-current', 'location');
      current.textContent = active.querySelector('.label')!.textContent;
    }

    // 首章之前保留上次阅读位置，读至文末才清除。
    const next = finished ? '' : visible?.heading.id;
    if (!key || next === undefined || next === bookmark) return;
    bookmark = next;
    try {
      if (next) sessionStorage.setItem(key, next);
      else sessionStorage.removeItem(key);
    } catch {
      // 存储不可用时仍允许正常阅读和跳转。
    }
  }

  function measure() {
    cancelAnimationFrame(frame);
    const y = window.scrollY;
    end = prose.getBoundingClientRect().bottom + y;
    for (const section of chapters) section.top = section.heading.getBoundingClientRect().top + y;
    paint();
  }

  function restoreRail() {
    if (!dialog.open && toc.parentElement === sheet) railSlot.before(toc);
  }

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
    if (!frame) frame = requestAnimationFrame(paint);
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
