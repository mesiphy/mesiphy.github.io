// Pagefind 在静态构建后生成。搜索弹窗和独立页共用同一份按需加载的索引。
interface Match {
  url: string;
  meta: { title?: string };
  excerpt: string;
  sub_results?: { url: string; title: string; excerpt: string; plain_excerpt: string }[];
}
interface Result { id: string; data(): Promise<Match> }
interface Index {
  search(term: string): Promise<{ results: Result[] }>;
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

const han = /\p{Script=Han}/u;
const display = (value: string) => value.replaceAll('\u200b', '');

/** 索引中的零宽边界和查询中的空格必须落在相同位置。 */
export function separateHan(value: string, separator: string) {
  return value.replace(/(\p{Script=Han})(?=\p{Script=Han})/gu, '$1' + separator);
}

// 与 scripts/build-search.mjs 的字界对应。书名号等标点不参与匹配，
// 每段连续的中文按原句搜索，多个关键词取交集，分页前无需下载全文。
export async function searchIndex(index: Pick<Index, 'search'>, term: string) {
  const parts = /^"[^"]+"$/.test(term) && !han.test(term)
    ? [term] : term.split(han.test(term) ? /[\s\p{P}]+/u : /\s+/u);
  const terms = [...new Set(parts.filter(Boolean))];
  if (!terms.length) return { needle: '', results: [] };
  const groups = await Promise.all(terms.map(async (part) => {
    const query = han.test(part) ? '"' + separateHan(part, ' ') + '"' : part;
    const { results } = await index.search(query);
    return { part, results };
  }));
  const [first, ...rest] = groups.sort((a, b) => a.results.length - b.results.length);
  const others = rest.map(group => new Set(group.results.map(hit => hit.id)));
  return {
    needle: first.part.toLowerCase(),
    results: first.results.filter(hit => others.every(ids => ids.has(hit.id))),
  };
}

function titleScore(hit: Match, term: string) {
  const title = display(hit.meta.title ?? '').trim().toLowerCase();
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
  const title = display(match.meta.title || match.url);
  const start = title.toLowerCase().indexOf(term);
  if (start < 0) link.textContent = title;
  else {
    const highlight = document.createElement('mark');
    highlight.textContent = title.slice(start, start + term.length);
    link.append(title.slice(0, start), highlight, title.slice(start + term.length));
  }
  if (match.url.startsWith('/reports/')) {
    const label = document.createElement('small');
    label.textContent = '专题研报';
    row.append(label);
  }
  // 摘录和直链指向同一处。只命中题名或篇首时不猜测章节。
  const chapter = match.sub_results?.find((item) =>
    item.title && display(item.title) !== title && item.url.startsWith(match.url + '#')
    && (!han.test(term) || item.plain_excerpt.toLowerCase().includes(term)),
  );
  const text = document.createElement('p');
  // 仅保留索引中的命中标记，其他内容按纯文本处理。
  const excerpt = display(chapter?.excerpt ?? match.excerpt).replaceAll('</mark><mark>', '');
  for (const part of excerpt.split(/(<mark>.*?<\/mark>)/gu)) {
    if (part.startsWith('<mark>')) {
      const mark = document.createElement('mark');
      mark.textContent = part.slice(6, -7);
      text.append(mark);
    } else text.append(part);
  }
  row.append(link, text);
  if (chapter) {
    const jump = document.createElement('a');
    jump.className = 'chapter-result';
    jump.href = chapter.url;
    jump.textContent = '跳至 ' + display(chapter.title);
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
  const examples = box.querySelector<HTMLElement>('[data-examples]')!;
  const alternatives = box.querySelector<HTMLElement>('[data-alternatives]')!;
  const pageSize = 6;
  // 独立页随当前历史记录恢复，搜索词不写入网址。弹层由 Astro 保留原有输入。
  const standalone = box.id === 'search';
  const previous = standalone ? history.state?.siteSearch : undefined;
  if (previous) input.value = previous.term;
  let version = 0;
  let timer: number;

  const queue = (delay = 0, append = false, size = pageSize) => {
    window.clearTimeout(timer);
    const revision = ++version;
    const term = input.value.trim();
    const stale = () => signal.aborted || revision !== version || input.value.trim() !== term;
    clear.hidden = !input.value;
    examples.hidden = Boolean(term);
    alternatives.hidden = true;
    retry.hidden = true;
    more.hidden = true;
    if (!append) list.replaceChildren();
    status.textContent = term ? '正在搜索…' : '';
    if (!term) {
      if (standalone && history.state?.siteSearch) {
        history.replaceState({ ...history.state, siteSearch: null }, '');
      }
      return;
    }

    timer = window.setTimeout(async () => {
      const pending = getIndex();
      try {
        const index = await pending;
        if (stale()) return;
        const { results, needle } = await searchIndex(index, term);
        if (stale()) return;
        const offset = list.childElementCount;
        const hits = await Promise.all(results.slice(offset, offset + size).map((item) => item.data()));
        if (stale()) return;
        // 后退可能同时恢复多批。按照首次加载时的分批排序，避免跨页移动结果。
        const rows = [];
        for (let start = 0; start < hits.length; start += pageSize) {
          const batch = hits.slice(start, start + pageSize);
          batch.sort((a, b) => titleScore(b, needle) - titleScore(a, needle));
          rows.push(...batch.map(hit => resultRow(hit, needle)));
        }
        list.append(...rows);
        if (standalone) {
          history.replaceState({ ...history.state, siteSearch: { term, size: offset + size } }, '');
        }
        if (append) rows[0]?.querySelector('a')?.focus();
        more.hidden = list.childElementCount >= results.length;
        alternatives.hidden = results.length > 0;
        status.textContent = results.length ? `找到 ${results.length} 条结果` : '没有找到结果。可以缩短词句，或用空格分开关键词。';
      } catch {
        if (stale()) return;
        if (engine === pending) {
          // 引擎内部也缓存分片请求，失败后连同实例一起释放。
          engine = undefined;
          attempt++;
          void pending.then((index) => index.destroy()).catch(() => {});
        }
        status.textContent = '检索加载失败，请检查网络后重试。';
        alternatives.hidden = false;
        retry.hidden = false;
      }
    }, delay);
  };

  box.querySelector<HTMLElement>('.controls')!.hidden = false;
  input.addEventListener('input', (event) => {
    if (!(event instanceof InputEvent && event.isComposing)) queue(200);
  }, { signal });
  box.querySelector('[data-submit]')!.addEventListener('click', () => queue(), { signal });
  for (const suggestion of examples.querySelectorAll<HTMLButtonElement>('[data-term]')) {
    suggestion.addEventListener('click', () => {
      input.value = suggestion.dataset.term!;
      input.focus();
      queue();
    }, { signal });
  }
  input.addEventListener('compositionend', () => queue(200), { signal });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) queue();
  }, { signal });
  clear.addEventListener('click', () => { input.value = ''; input.focus(); queue(); }, { signal });
  more.addEventListener('click', () => queue(0, true), { signal });
  retry.addEventListener('click', () => { input.focus(); queue(); }, { signal });
  signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  return () => queue(0, false, previous?.size ?? pageSize);
}
