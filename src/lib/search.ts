// Pagefind 在静态构建后生成。搜索弹窗和独立页共用同一份按需加载的索引。
interface Match {
  url: string;
  meta: { title?: string };
  excerpt: string;
  sub_results?: { url: string; title: string }[];
}
interface Index {
  search(term: string): Promise<{ results: { data(): Promise<Match> }[] }>;
  destroy(): Promise<void>;
}

let engine: Promise<Index> | undefined;
let attempt = 0;

function getIndex(): Promise<Index> {
  if (!engine) {
    // 浏览器会缓存失败的模块请求，重试时换一个模块地址。
    const url = '/pagefind/pagefind.js' + (attempt ? '?retry=' + attempt : '');
    engine = import(/* @vite-ignore */ url).then(({ createInstance }) =>
      createInstance({ basePath: '/pagefind/', excerptLength: 38 }),
    );
  }
  return engine;
}

function titleScore(hit: Match, term: string) {
  const title = (hit.meta.title ?? '').trim().toLowerCase();
  if (title === term) return 4;
  if (title.startsWith(term + '：')) return 3;
  if (title.startsWith(term)) return 2;
  return Number(title.includes(term));
}

function resultRow(match: Match, term: string) {
  const row = document.createElement('li');
  const link = document.createElement('a');
  link.className = 'pagefind-ui__result-link';
  link.href = match.url;
  const title = match.meta.title || match.url;
  const start = title.toLowerCase().indexOf(term);
  if (start < 0) link.textContent = title;
  else {
    const highlight = document.createElement('mark');
    highlight.textContent = title.slice(start, start + term.length);
    link.append(title.slice(0, start), highlight, title.slice(start + term.length));
  }
  if (match.url.startsWith('/reports/') || match.url === '/posts/enterprise-ai-interaction-report/') {
    const label = document.createElement('small');
    label.textContent = match.url.startsWith('/reports/') ? '完整研报' : '精炼导读';
    row.append(label);
  }
  const text = document.createElement('p');
  // 仅保留索引中的命中标记，其他内容按纯文本处理。
  for (const part of match.excerpt.split(/(<mark>.*?<\/mark>)/gu)) {
    if (part.startsWith('<mark>')) {
      const mark = document.createElement('mark');
      mark.textContent = part.slice(6, -7);
      text.append(mark);
    } else text.append(part);
  }
  row.append(link, text);
  // 只显示一条正文命中的章节直链，避免把同一篇长文列成多条结果。
  const chapter = match.sub_results?.find((item) =>
    item.title && item.title !== title && item.url.startsWith(match.url + '#'),
  );
  if (chapter) {
    const jump = document.createElement('a');
    jump.className = 'chapter-result';
    jump.href = chapter.url;
    jump.textContent = '跳至 ' + chapter.title;
    row.append(jump);
  }
  return row;
}

export function attachSearch(box: HTMLElement, signal: AbortSignal) {
  const input = box.querySelector<HTMLInputElement>('input');
  if (!input) return; // 开发模式只显示索引生成提示。
  const list = box.querySelector<HTMLUListElement>('.results')!;
  const status = box.querySelector<HTMLElement>('[role="status"]')!;
  const retry = box.querySelector<HTMLButtonElement>('[data-retry]')!;
  const clear = box.querySelector<HTMLButtonElement>('[data-clear]')!;
  const more = box.querySelector<HTMLButtonElement>('[data-more]')!;
  const pageSize = 6;
  let version = 0;
  let timer: number;

  const queue = (delay = 0, append = false) => {
    window.clearTimeout(timer);
    const revision = ++version;
    const stale = () => signal.aborted || revision !== version;
    const term = input.value.trim();
    clear.hidden = !input.value;
    retry.hidden = true;
    more.hidden = true;
    if (!append) list.replaceChildren();
    status.textContent = term ? '正在搜索…' : '';

    timer = window.setTimeout(async () => {
      const pending = getIndex();
      try {
        const index = await pending;
        if (!term || stale()) return;
        const { results } = await index.search(term);
        if (stale()) return;
        const offset = list.childElementCount;
        const hits = await Promise.all(results.slice(offset, offset + pageSize).map((item) => item.data()));
        if (stale()) return;
        // 只在当前批次内优先匹配完整题名和主标题，正文命中保留 Pagefind 的相对顺序。
        const needle = term.toLowerCase();
        hits.sort((a, b) => titleScore(b, needle) - titleScore(a, needle));
        const rows = hits.map((hit) => resultRow(hit, needle));
        list.append(...rows);
        if (append) rows[0]?.querySelector('a')?.focus();
        more.hidden = list.childElementCount >= results.length;
        status.textContent = results.length ? `找到 ${results.length} 条结果` : '没有找到结果，试试更短的关键词。';
      } catch {
        if (engine === pending) {
          // 引擎内部也缓存分片请求，失败后连同实例一起释放。
          engine = undefined;
          attempt++;
          void pending.then((index) => index.destroy()).catch(() => {});
        }
        if (stale()) return;
        status.textContent = '检索加载失败，请检查网络后重试。';
        retry.hidden = false;
      }
    }, delay);
  };

  box.querySelector<HTMLElement>('.controls')!.hidden = false;
  input.addEventListener('input', (event) => {
    if (!(event instanceof InputEvent && event.isComposing)) queue(200);
  }, { signal });
  input.addEventListener('compositionend', () => queue(200), { signal });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) queue();
  }, { signal });
  clear.addEventListener('click', () => { input.value = ''; input.focus(); queue(); }, { signal });
  more.addEventListener('click', () => queue(0, true), { signal });
  retry.addEventListener('click', () => { input.focus(); queue(); }, { signal });
  signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  return () => queue();
}
