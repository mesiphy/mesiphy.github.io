import { relatedGroups, type MapArticle } from './article-map';

// 用实际排版后的端点走线。文字保留为可聚焦链接，SVG 只画批注。
function drawLinks(field: HTMLElement, source: HTMLElement, compact: boolean) {
  const svg = field.querySelector('svg')!;
  const bounds = field.getBoundingClientRect();
  if (!bounds.width) return;
  const strokes = document.createDocumentFragment();

  function line(d: string, color = 'ink', width = 1.35, opacity = 1) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'var(--note-' + color + ')');
    path.setAttribute('stroke-width', String(width));
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('opacity', String(opacity));
    strokes.append(path);
  }

  function point(el: Element, side: 'left' | 'right', pad: number) {
    const r = el.getBoundingClientRect();
    return { x: r[side] - bounds.left + pad, y: r.top - bounds.top + r.height / 2 };
  }
  function fan(parent: Element, leaves: NodeListOf<Element>, color: string, pad: number, arrow: boolean, join = 0) {
    const start = point(parent, 'right', pad);
    // 短题先水平延伸至本列右边，避开上下相邻的长题。
    if (join > start.x && leaves.length) {
      line(`M${start.x} ${start.y} Q${(start.x + join) / 2} ${start.y - 2} ${join} ${start.y}`);
      start.x = join;
    }
    leaves.forEach((leaf, index) => {
      const selected = leaf === source;
      const end = point(leaf, 'left', selected ? -15 : -9);
      const dx = end.x - start.x;
      if (dx < 6) return;
      const bend = index % 2 ? .53 : .47;
      const a = start.x + dx * bend;
      const b = start.x + dx * (1 - bend);
      const tilt = index % 2 ? -1.1 : 1.5;
      const ink = selected ? 'blue' : color;
      line(`M${start.x} ${start.y} C${a} ${start.y + tilt} ${b} ${end.y} ${end.x} ${end.y}`, ink);
      if (index % 3 === 0) {
        line(`M${start.x} ${start.y + 1.6} C${a + 1} ${start.y} ${b - 2} ${end.y + 2} ${end.x - 1} ${end.y}`, ink, .8, .44);
      }
      if (arrow) {
        line(`M${end.x - 6} ${end.y - 3.5} q4 .8 6 3.5 q-3 1 -6 3`, ink, 1.3);
      }
    });
  }
  const catalog = field.querySelector('details')!;
  if (catalog.open) {
    for (const branch of field.querySelectorAll('.strand')) {
      fan(branch.querySelector('h2')!, branch.querySelectorAll('[data-origin]'), 'muted', 7, false);
    }
    const r = source.querySelector('span')!.getBoundingClientRect();
    const x = r.left - bounds.left - 9;
    const y = r.top - bounds.top - 5;
    const w = r.width + 18, h = r.height + 10;
    // 朱笔收尾略有交叠，圈住正在看的题名。
    line(`M${x + .62*w} ${y + .5} C${x + .26*w} ${y - 1} ${x - 2} ${y} ${x} ${y + .53*h}
      S${x + w*.46} ${y + h + 1} ${x + w*.72} ${y + h - 1}
      Q${x + w + 3} ${y + h - 2} ${x + w} ${y + .44*h}
      C${x + w - 2} ${y - 2} ${x + w*.64} ${y - 2} ${x + w*.39} ${y + 1.2}`, 'red', 1.6);
    if (!compact) {
      const join = point(catalog, 'right', 6).x;
      fan(source, field.querySelectorAll('.topic'), 'ink', 15, true, join);
    }
  }
  for (const branch of field.querySelectorAll('.group')) {
    fan(branch.querySelector('.topic')!, branch.querySelectorAll('a'), 'blue', 9, true);
  }
  svg.replaceChildren(strokes);
}

export function mountArticleMap(root: HTMLElement) {
  const articles: MapArticle[] = JSON.parse(root.dataset.articles!);
  const byId = new Map(articles.map(post => [post.id, post]));
  const field = root.querySelector<HTMLElement>('.field')!;
  const catalog = field.querySelector('details')!;
  const sources = Array.from(catalog.querySelectorAll<HTMLAnchorElement>('[data-origin]'));
  const read = root.querySelector<HTMLAnchorElement>('[data-read]')!;
  const groups = root.querySelector<HTMLElement>('.branches')!;
  const empty = root.querySelector<HTMLElement>('.empty')!;
  const controller = new AbortController();
  const { signal } = controller;
  let current: HTMLAnchorElement;
  let compact: boolean | undefined;
  let pending = 0;

  function schedule() {
    if (pending || signal.aborted) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      if (!field.clientWidth) return;
      const narrow = getComputedStyle(catalog.querySelector('summary')!).display !== 'none';
      if (narrow !== compact) {
        compact = narrow;
        catalog.open = !narrow;
      }
      drawLinks(field, current, narrow);
    });
  }

  function select(link: HTMLAnchorElement) {
    const post = byId.get(link.dataset.origin!)!;
    current = link;
    sources.forEach(item => item.setAttribute('aria-pressed', String(item === link)));
    read.textContent = post.label;
    read.href = post.href;
    read.title = post.title;
    read.setAttribute('aria-label', '读原文 · ' + post.title);
    const branches = relatedGroups(post, articles);
    empty.hidden = branches.length > 0;
    groups.replaceChildren(...branches.map(({label, items}) => {
      const group = document.createElement('div');
      group.className = 'group';
      const title = document.createElement('h3');
      title.className = 'topic';
      const word = document.createElement('span');
      word.textContent = label;
      title.append(word);
      const list = document.createElement('ul');
      for (const {post: peer, shared} of items) {
        const li = document.createElement('li');
        const target = document.createElement('a');
        target.href = peer.href;
        target.textContent = peer.label;
        target.title = [peer.title, ...shared].join(' · ');
        target.setAttribute('aria-label', target.title);
        li.append(target);
        list.append(li);
      }
      group.append(title, list);
      return group;
    }));
    schedule();
  }

  for (const link of sources) {
    // 无 JS 时所有题名仍为原文直链。增强后主操作是选择图上的起点。
    link.setAttribute('role', 'button');
    link.setAttribute('aria-label', '查看关联 · ' + link.title);
    link.addEventListener('click', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      select(link);
      if (history.state) {
        history.replaceState({ ...history.state, mapSource: link.dataset.origin }, '');
      }
      if (compact) {
        catalog.open = false;
        read.focus({preventScroll:true});
        root.scrollIntoView({block: 'start', behavior: 'instant'});
      }
    }, {signal});
    link.addEventListener('keydown', (e) => {
      if (e.key === ' ') { e.preventDefault(); link.click(); }
    }, {signal});
  }
  function restore() {
    // Astro 交换 DOM 后返回带片段的地址，浏览器可能仍把旧节点当作 :target。
    const section = root.closest('#map')!;
    section.toggleAttribute('data-restored', location.hash === '#map' && !section.matches(':target'));
    const selected = sources.find(link => link.dataset.origin === history.state?.mapSource);
    const start = selected ?? sources[0];
    if (start !== current) select(start);
  }
  restore();
  document.addEventListener('astro:page-load', restore, {signal});
  window.addEventListener('hashchange', restore, {signal});
  window.addEventListener('popstate', restore, {signal});
  const observer = new ResizeObserver(schedule);
  observer.observe(field);
  catalog.addEventListener('toggle', schedule, {signal});
  document.fonts.ready.then(schedule);
  document.fonts.addEventListener('loadingdone', schedule, {signal});
  return () => {
    controller.abort();
    observer.disconnect();
    cancelAnimationFrame(pending);
  };
}
