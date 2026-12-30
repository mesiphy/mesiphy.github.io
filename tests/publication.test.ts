import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'parse5';
import { CATEGORIES, SITE_TITLE, SITE_URL } from '../src/consts.ts';
import { enterpriseAI } from '../src/data/enterprise-ai.ts';
import { selectHomePosts } from '../src/lib/featured.ts';
import { checkArticle, checkHome, checkIndexes } from '../scripts/check-content.mjs';
import { contentImpact } from '../scripts/content-impact.mjs';
import { elements } from '../scripts/site-files.mjs';

// 仅用小样本，不需要 dist，也不约束真实文章篇数、选文或作者的措辞。
const category = CATEGORIES[0];
const post = (id: string, title: string, date: string) => ({
  id, path: '/posts/' + id + '/', raw: title,
  data: { title, category: category.name, date, draft: false, description: title + '摘要' },
});
const book = post('book', '卷首', '2024-01-01');
const older = post('old', '旧推荐', '2024-01-02');
const current = post('current', '新推荐', '2024-01-03');
const selection = { featured: book.id, recommended: current.id };
const posts = [current, older, book];
const nodes = (html: string) => [...elements(parse(html))];
type Check = (ok: unknown, why: string) => void;
function collect(run: (check: Check) => void) {
  const errors: string[] = [];
  run((ok, why) => { if (!ok) errors.push(why); });
  return errors;
}

test('换推荐后，上一条仍按原日期参与近作，空站与同篇配置不会制造重复项', () => {
  const picks = selectHomePosts(posts, selection);
  assert.deepEqual(picks, { featured: book, recommended: current, recent: [older] });
  assert.deepEqual(selectHomePosts([], selection), { featured: undefined, recommended: undefined, recent: [] });
  const same = selectHomePosts(posts, { featured: book.id, recommended: book.id });
  assert.equal(same.recommended, undefined);
  assert.deepEqual(same.recent, [current, older]);
  assert.deepEqual(posts, [current, older, book]);
});

const featured = `<article data-book="book"><h3 id="flagship-title"><a href="${book.path}">卷首</a></h3>
  <p class="lead">专用导语</p><time datetime="2024-01-01">2024.01.01</time><a class="begin" href="${book.path}">读</a></article>`;
const markup = `<section id="thoughts"><a href="/posts/">全部 3 篇</a>${featured}
  <article class="recommendation"><span>${category.name}新作</span>
    <h3><a href="${current.path}" class="begin" title="独立短导读">新推荐</a></h3>
    <time datetime="2024-01-03">2024.01.03</time></article>
  ${CATEGORIES.map(item => `<article class="leaf"><a class="category" href="${item.href}">${item.name}</a>
    ${item === category ? `<a class="entry" href="${older.path}"><h3>短题</h3><p>旧推荐摘要</p>
        <time datetime="2024-01-02">2024.01.02</time></a>` : `<p>${item.glossBody}</p>`}</article>`).join('')}
  </section>`;
function homeIssues(html: string, lead: string | undefined = '独立短导读', index = featured) {
  const articles = [
    { ...current, data: { ...current.data, cardLead: lead || undefined, cardTitle: '推荐不使用短题' } },
    { ...older, data: { ...older.data, cardTitle: '短题' } },
    book,
  ];
  return collect(check => checkHome({
    home: nodes(html), index: nodes(index), posts: articles, selection, leads: { book: ['专用导语', '后续段落'] },
  }, check));
}

test('推荐题名、日期、栏目和链接全对但悬停导读仍旧时必须失败，未填导读可回退', () => {
  assert.deepEqual(homeIssues(markup), []);
  assert.deepEqual(homeIssues(markup.replace('独立短导读', '新推荐摘要'), ''), []);
  const errors = homeIssues(markup.replace('独立短导读', '旧研报文字'));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /首页推荐.*current.*悬停导读.*cardLead/);
});

test('独立核对两处卷首、三脉补位的短题与导读，栏目无候选时使用栏目说明', () => {
  assert.match(homeIssues(markup.replace('专用导语', '未用专用导语')).join(), /首页卷首.*导语/);
  assert.match(homeIssues(markup, '独立短导读', featured.replace('专用导语', '旧文')).join(), /有象第一页卷首/);
  assert.match(homeIssues(markup.replace('短题', '原题')).join(), /短题不符/);
  assert.match(homeIssues(markup.replace('旧推荐摘要', '新推荐摘要')).join(), /近作.*导读不符/);
  assert.match(homeIssues(markup.replace(older.path, current.path)).join(), /只出现一次/);
  assert.match(homeIssues(markup.replace('全部 3 篇', '全部 2 篇')).join(), /应显示 3 篇/);
});

test('页面描述、分享预览、结构化数据分别核对，不因另一个位置正确就放过旧文案', () => {
  const { date, title, description } = current.data;
  const stamp = new Date(date).toISOString();
  const ld = { '@type': 'BlogPosting', headline: title, description, articleSection: category.name, keywords: '', datePublished: stamp };
  const page = `<title>${title} · ${SITE_TITLE}</title><meta property="og:title" content="${title} · ${SITE_TITLE}">
    <meta name="description" content="${description}"><meta property="og:description" content="${description}">
    <meta property="article:published_time" content="${stamp}">
    <script type="application/ld+json">${JSON.stringify(ld)}</script><h1>${title}</h1>`;
  const issues = (html: string) => collect(check => checkArticle(current, nodes(html), check));
  assert.deepEqual(issues(page), []);
  assert.match(issues(page.replace(description, '旧摘要')).join(), /description/);
  assert.match(issues(page.replace('og:description" content="新推荐摘要', 'og:description" content="旧摘要')).join(), /og:description/);
  assert.match(issues(page.replace('"description":"新推荐摘要"', '"description":"旧摘要"')).join(), /JSON-LD/);
});

test('RSS 摘要按文章匹配，机器索引首页选读、完整分类和独立研报互不替代', () => {
  const postURL = (p: typeof book) => SITE_URL + p.path;
  const line = (p: typeof book, role = '') => `- [${role}${p.data.title}](${postURL(p)}): ${p.data.description}（${role ? category.name + '，' : ''}${p.data.date}）`;
  const llms = ['公开文章共 3 篇', '## 首页选读', line(book, '卷首长文 · '), line(current, '首页推荐 · '),
    '## 专题研报', `- [专题研报 · ${enterpriseAI.title}](${SITE_URL}${enterpriseAI.href}): 研报`,
    `## 有象 · ${category.name}（${category.subtitle}）`, ...posts.map(p => line(p))].join('\n');
  const summaries = posts.map(p => p.data.description);
  function issues(input: string, descriptions = summaries) {
    const fields = new Map([
      ['link', posts.map(postURL)], ['title', posts.map(p => p.data.title)],
      ['description', descriptions], ['pubDate', posts.map(p => new Date(p.data.date).toUTCString())],
    ]);
    const feed = (key: string) => fields.get(key.split('/').at(-1)!) ?? [];
    return collect(check => checkIndexes({ posts, selection, feed, llms: input }, check));
  }
  assert.deepEqual(issues(llms), []);
  assert.match(issues(llms, [...summaries].reverse()).join(), /RSS/);
  assert.match(issues(llms.replace(line(current, '首页推荐 · '), line(older, '首页推荐 · '))).join(), /首页推荐/);
  assert.match(issues(llms.replace('## 专题研报', '## 未分类')).join(), /研报/);
  assert.match(issues(llms.replace(line(older), '')).join(), /三脉/);
});

test('影响分析追踪新旧位置、未变摘要和转草稿，单纯保留原摘要只提醒复核', () => {
  const state = (all: typeof posts, recommended: string) => ({
    posts: new Map(all.map(p => [p.id, p])), selection: { featured: book.id, recommended }, leads: {},
  });
  const before = state([book, older], older.id);
  const after = state(posts, current.id);
  assert.deepEqual(contentImpact(before, before), []);
  const changed = contentImpact(before, after).join('\n');
  assert.match(changed, /公开文章总数 · 2 → 3/);
  assert.match(changed, /首页推荐 · old → current/);
  assert.match(changed, /近作 · 无候选 → old/);
  const edited = state([{ ...current, raw: '改了正文' }, older, book], current.id);
  assert.match(contentImpact(after, edited).join(), /description 未变/);
  const draft = state([{ ...current, data: { ...current.data, draft: true } }, older, book], older.id);
  assert.match(contentImpact(after, draft).join(), /转草稿/);
});
