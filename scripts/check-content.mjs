// 只读构建结果。独立运行或由 check-site 传入已解析的页面。
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'parse5';
import { CATEGORIES, SITE_AUTHOR, SITE_DESCRIPTION, SITE_TITLE, SITE_URL } from '../src/consts.ts';
import { enterpriseAI } from '../src/data/enterprise-ai.ts';
import { FEATURED_LEADS, HOME } from '../src/home.config.ts';
import { collection, elements, hasClass, hrefs, text, xml } from './site-files.mjs';

const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
const nodesOf = node => node ? [...elements(node)] : [];
const byClass = (nodes, name) => nodes.find(el => hasClass(el, name));
const byTag = (nodes, name) => nodes.find(el => el.tagName === name);
const matches = (actual, expected) => clean(expected) !== '' && clean(actual) === clean(expected);
const day = date => new Date(date).toISOString().slice(0, 10);
const byDate = (a, b) => Date.parse(b.data.date) - Date.parse(a.data.date) || a.id.localeCompare(b.id);

function checkDate(nodes, post, location, check) {
  const time = byTag(nodes, 'time');
  const date = day(post.data.date);
  check(time?.props.datetime === date && clean(text(time)) === date.replaceAll('-', '.'),
    `${location} · ${post.id} 的发布日期与 date 不符`);
}

// 预期值取自原稿与选文配置，独立于模板，能发现链接已经换新但仍沿用旧文案的情况。
export function checkHome({ home, index, posts, selection, leads }, check) {
  const section = nodesOf(home.find(el => el.props.id === 'thoughts'));
  const total = section.find(el => el.tagName === 'a' && el.props.href === '/posts/');
  check(clean(text(total)) === `全部 ${posts.length} 篇`, `首页「全部文章」应显示 ${posts.length} 篇`);
  if (!posts.length) return;

  const featured = posts.find(post => post.id === selection.featured);
  const recommended = posts.find(post => post.id === selection.recommended);
  check(featured, `HOME.featured「${selection.featured}」未发布或不存在，不能用回退文章代替确认选文`);
  check(recommended, `HOME.recommended「${selection.recommended}」未发布或不存在`);
  check(selection.featured !== selection.recommended, '首页卷首和推荐不能指向同一篇文章');
  const primary = hrefs(section.filter(el => hasClass(el, 'begin')));
  check(primary.length === 2 && primary[0] === featured?.path && primary[1] === recommended?.path,
    '首页主要阅读入口应依次指向配置的卷首和推荐文章');

  if (featured) {
    const { title, cardLead, description } = featured.data;
    const lead = leads[featured.id]?.[0] ?? (cardLead?.trim() ?? description ?? '').split(/\r?\n/)[0];
    for (const [label, nodes] of [['首页卷首', section], ['有象第一页卷首', index]]) {
      const books = nodes.filter(el => el.props['data-book']);
      const book = nodesOf(books[0]);
      const heading = book.find(el => el.props.id === 'flagship-title');
      check(books.length === 1 && books[0].props['data-book'] === featured.id &&
        byClass(book, 'begin')?.props.href === featured.path &&
        byTag(nodesOf(heading), 'a')?.props.href === featured.path && matches(text(heading), title),
        `${label} · 应指向 ${featured.id} 并使用原题`);
      check(matches(text(byClass(book, 'lead')), lead),
        `${label} · ${featured.id} 导语与 FEATURED_LEADS 首段或卡片导读回退不符`);
      checkDate(book, featured, label, check);
    }
  }

  if (recommended) {
    const { title, category, cardLead, description } = recommended.data;
    const row = nodesOf(byClass(section, 'recommendation'));
    const link = byClass(row, 'begin');
    check(link?.props.href === recommended.path && hrefs(section).filter(url => url === recommended.path).length === 1,
      `首页推荐 · ${recommended.id} 应直达原文且只出现一次`);
    check(matches(text(byTag(row, 'h3')), title) && matches(text(byTag(row, 'span')), category + '新作'),
      `首页推荐 · ${recommended.id} 的题名或栏目与原文不符`);
    check(matches(link?.props.title, cardLead ?? description),
      `首页推荐 · ${recommended.id} 悬停导读与 ${cardLead ? 'cardLead' : 'description'} 不符`);
    checkDate(row, recommended, '首页推荐', check);
  }

  const leaves = section.filter(el => hasClass(el, 'leaf'));
  check(leaves.length === CATEGORIES.length, '首页近作栏目数与 CATEGORIES 不符');
  const remaining = posts.filter(post => post !== featured && post !== recommended).sort(byDate);
  for (const [i, category] of CATEGORIES.entries()) {
    const nodes = nodesOf(leaves[i]);
    const expected = remaining.find(post => post.data.category === category.name);
    const entry = byClass(nodes, 'entry');
    const label = '首页近作 · ' + category.name;
    check(byClass(nodes, 'category')?.props.href === category.href, label + ' 的栏目入口或顺序错误');
    if (!expected) {
      check(!entry && matches(text(byTag(nodes, 'p')), category.glossBody), label + ' 无候选时应展示栏目说明');
      continue;
    }
    const { cardTitle, title, cardLead, description } = expected.data;
    const children = nodesOf(entry);
    check(entry?.props.href === expected.path, `${label} 应选 ${expected.id}，核对卷首、推荐排除及日期顺序`);
    check(matches(text(byTag(children, 'h3')), cardTitle ?? title), `${label} · ${expected.id} 短题不符`);
    check(matches(text(byTag(children, 'p')), cardLead ?? description), `${label} · ${expected.id} 导读不符`);
    checkDate(children, expected, label, check);
  }
}

export function checkArticle(post, nodes, check) {
  const { path, data } = post;
  const meta = key => nodes.find(el => el.tagName === 'meta' &&
    (el.props.name ?? el.props.property) === key)?.props.content;
  check(matches(text(byTag(nodes, 'h1')), data.title), path + ' 文章标题与 title 不符');
  const pageTitle = data.title + ' · ' + (data.title === SITE_TITLE ? SITE_AUTHOR : SITE_TITLE);
  check(matches(text(byTag(nodes, 'title')), pageTitle) && matches(meta('og:title'), pageTitle),
    path + ' 页面标题或 og:title 不符');
  for (const key of ['description', 'og:description']) {
    check(matches(meta(key), data.description), `${path} ${key} 与原稿摘要不符`);
  }
  const article = nodes.filter(el => el.props.type === 'application/ld+json')
    .map(el => JSON.parse(text(el))).find(item => item['@type'] === 'BlogPosting');
  check(matches(article?.description, data.description), path + ' JSON-LD description 与原稿摘要不符');
  check(matches(article?.headline, data.title) && article?.articleSection === data.category &&
    article?.keywords === (data.tags ?? []).join(', '), path + ' JSON-LD 标题、栏目或标签不符');
  for (const [source, openGraph, jsonKey] of [['date', 'published_time', 'datePublished'], ['updated', 'modified_time', 'dateModified']]) {
    const expected = data[source] ? new Date(data[source]).toISOString() : undefined;
    check(meta('article:' + openGraph) === expected && article?.[jsonKey] === expected,
      `${path} 分享与结构化数据中的 ${source} 不符`);
  }
}

export function checkIndexes({ posts, selection, feed, llms }, check) {
  // RSS 按文章 URL 关联字段，换序或复用旧条目都不能把别篇摘要配给新标题。
  const links = feed('rss/channel/item/link');
  const titles = feed('rss/channel/item/title');
  const descriptions = feed('rss/channel/item/description');
  const dates = feed('rss/channel/item/pubDate');
  const items = new Map(links.map((link, i) => [link, i]));
  check([links, titles, descriptions, dates].every(list => list.length === posts.length) && items.size === posts.length,
    'RSS 条目、标题、摘要或日期数量与公开文章不一致');
  const sections = new Map();
  for (const block of llms.split(/^## /m).slice(1)) {
    const [heading, ...lines] = block.trim().split('\n');
    check(!sections.has(heading.trim()), `llms.txt 重复章节「${heading.trim()}」`);
    sections.set(heading.trim(), lines.filter(line => line.startsWith('- [')));
  }
  check(llms.includes(`公开文章共 ${posts.length} 篇`), 'llms.txt 的公开文章数不符');
  const picks = sections.get('首页选读') ?? [];
  const report = sections.get('专题研报') ?? [];
  check(report.some(line => line.includes(`[专题研报 · ${enterpriseAI.title}](${SITE_URL}${enterpriseAI.href})`)),
    'llms.txt 缺少独立的专题研报入口');
  if (posts.length) {
    check(picks.length === 2, 'llms.txt 首页选读应依次列出卷首和推荐');
    for (const [i, [role, id]] of [['卷首长文', selection.featured], ['首页推荐', selection.recommended]].entries()) {
      const post = posts.find(p => p.id === id);
      if (!post) continue; // 配置失效由首页检查指出
      const { title, description, category, date } = post.data;
      const expected = `- [${role} · ${title}](${SITE_URL}${post.path}): ${description}（${category}，${day(date)}）`;
      check(matches(picks[i], expected), `llms.txt ${role} · ${id} 的标题、链接、摘要、栏目或日期不符`);
    }
  } else check(!picks.length, 'llms.txt 空站不应保留旧的首页选读');

  const allLines = [...sections].filter(([key]) => key.startsWith('有象 · ')).flatMap(([, lines]) => lines);
  check(allLines.length === posts.length, 'llms.txt 三脉应恰好收录每篇已发布文章一次');
  const sorted = [...posts].sort(byDate);
  for (const category of CATEGORIES) {
    const lines = sections.get(`有象 · ${category.name}（${category.subtitle}）`) ?? [];
    const group = sorted.filter(p => p.data.category === category.name);
    check(lines.length === group.length, `llms.txt ${category.name}文章数不符`);
    for (const [i, { data, path }] of group.entries()) {
      const url = SITE_URL + path;
      const j = items.get(url);
      check(j !== undefined && matches(titles[j], data.title) && matches(descriptions[j], data.description)
        && Date.parse(dates[j]) === Date.parse(data.date), `RSS ${path} 缺失或题名、摘要、发布日期与原文不符`);
      const meta = [day(data.date)];
      if (data.updated) meta.push('修订 ' + day(data.updated));
      if (data.series) meta.push('连载：' + data.series);
      check(matches(lines[i], `- [${data.title}](${url}): ${data.description}（${meta.join('；')}）`),
        `llms.txt ${category.name} · ${path} 的条目、顺序或摘要与原稿不符`);
    }
  }
}

export function checkPublishedContent({ allPosts, nodesAt, feed }, check) {
  const posts = allPosts.filter(post => !post.data.draft);
  const home = nodesAt('/');
  checkHome({ home, index: nodesAt('/posts/'), posts, selection: HOME, leads: FEATURED_LEADS }, check);
  const about = nodesAt('/about/').find(el => el.tagName === 'a' && el.props.href === '/posts/' && text(el).includes('篇有象'));
  check(matches(text(about), `${posts.length} 篇有象`), '行迹的文章数与公开文章不符');
  for (const key of ['description', 'og:description']) {
    check(home.some(el => el.tagName === 'meta' && (el.props.name ?? el.props.property) === key &&
      matches(el.props.content, SITE_DESCRIPTION)), `首页 ${key} 应使用站点介绍`);
  }
  const llms = existsSync('dist/llms.txt') ? readFileSync('dist/llms.txt', 'utf8') : '';
  check(llms, '缺少 dist/llms.txt，请重新构建');
  checkIndexes({ posts, selection: HOME, feed, llms }, check);
  for (const post of allPosts) {
    if (post.data.draft) {
      check(!llms.includes(SITE_URL + post.path), `草稿 ${post.id} 不应进入 llms.txt`);
    } else {
      const nodes = nodesAt(post.path);
      if (nodes.length) checkArticle(post, nodes, check);
      else check(false, `构建缺少文章页 ${post.path}，请先核对构建版本`);
    }
  }
}

if (import.meta.main) {
  if (!existsSync('dist/index.html') || !existsSync('dist/rss.xml')) {
    console.error('缺少构建结果。先运行 npm run build，再运行 npm run check:content。');
    process.exitCode = 1;
  } else {
    const allPosts = collection('posts', '/posts/');
    const problems = new Set();
    const nodesAt = path => {
      const file = 'dist' + path + 'index.html';
      return existsSync(file) ? nodesOf(parse(readFileSync(file, 'utf8'))) : [];
    };
    checkPublishedContent({ allPosts, nodesAt, feed: xml('/rss.xml') }, (ok, why) => {
      if (!ok) problems.add(why);
    });
    if (problems.size) {
      console.error([...problems].join('\n') + '\n如尚未重新构建，请先运行 npm run build。');
      process.exitCode = 1;
    } else {
      console.log(`通过：${allPosts.filter(post => !post.data.draft).length} 篇公开文章，首页卷首、推荐、三脉近作、分享摘要、RSS 和 llms.txt 一致。`);
    }
  }
}
