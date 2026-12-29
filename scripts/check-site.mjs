// npm run build 后执行。只读当前构建与 Markdown，不访问外部服务。
import { globSync, readFileSync, statSync } from 'node:fs';
import sax from 'sax';
import { parse } from 'parse5';
import { parse as parseYaml } from 'yaml';
import config, { redirects } from '../astro.config.mjs';
import { CATEGORIES, PUBLIC_EMAIL, SITE_URL } from '../src/consts.ts';
import { HOME } from '../src/home.config.ts';
import { PROJECTS } from '../src/data/projects.ts';
import { enterpriseAI, tocItems } from '../src/data/enterprise-ai.ts';

const origin = 'https://tzujan.me';
const problems = new Set();
const read = (file) => readFileSync(file, 'utf8');
const check = (ok, reason) => { if (!ok) problems.add(reason); };
const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
const decode = (value) => decodeURIComponent(value).normalize('NFC');
const files = new Set(globSync('**/*', { cwd: 'dist' })
  .filter((path) => statSync('dist/' + path).isFile())
  .map((path) => '/' + path.replaceAll('\\', '/').normalize('NFC')));
const pages = new Map();

function absolute(value, source) {
  if (!URL.canParse(value)) {
    problems.add(`${source} 缺少有效绝对网址 ${value}`);
    return '';
  }
  const url = new URL(value);
  check(url.origin === origin, `${source} 主域名错误 ${value}`);
  return decode(url.pathname);
}

// 严格解析 XML，按完整元素路径读取文本，区分频道链接与单篇链接。
function xml(path) {
  const parser = sax.parser(true);
  const stack = [];
  const values = new Map();
  let content = '';
  parser.onopentag = ({ name }) => { stack.push(name); content = ''; };
  parser.ontext = parser.oncdata = (part) => { content += part; };
  parser.onclosetag = () => {
    const key = stack.join('/');
    if (!values.has(key)) values.set(key, []);
    values.get(key).push(content.trim());
    stack.pop();
    content = '';
  };
  parser.write(read('dist' + path)).close();
  return (key) => values.get(key) ?? [];
}

function* elements(node) {
  if (node.tagName) {
    node.props ??= Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
    yield node;
  }
  for (const child of node.childNodes ?? []) yield* elements(child);
}
const text = (node) => node?.value ?? node?.childNodes?.map(text).join('') ?? '';
const hasClass = (node, name) => node.props.class?.split(/\s+/).includes(name);
const hrefs = (nodes) => nodes.filter((n) => n.tagName === 'a').map((n) => n.props.href).filter(Boolean);

// 题图由 CSS 变量切换，单独核对两个主题引用的图片。
function checkStyles(source, css) {
  for (const [, path] of css.matchAll(/url\(\s*["']?(\/ink\/[^"')?\s]+)/g)) {
    check(files.has(path), source + ' 缺少水墨图 ' + path);
  }
  check(!css.includes(':global('), source + ' 含有未编译的 :global 选择器');
}

for (const file of files) {
  if (file.endsWith('.css')) checkStyles(file, read('dist' + file));
  if (!file.endsWith('.html')) continue;
  const path = file.replace(/\/index\.html$/, '/');
  const nodes = [...elements(parse(read('dist' + file)))];
  const ids = new Set();
  for (const node of nodes) {
    const { props } = node;
    if (node.tagName === 'style') checkStyles(path, text(node));
    if (props.style) checkStyles(path, props.style);
    if (!props.id) continue;
    check(!ids.has(props.id), `${path} 重复 id="${props.id}"`);
    ids.add(props.id);
  }
  pages.set(path, { nodes, ids });
}

check(config.site === origin && SITE_URL === origin, 'astro.config.mjs 或 SITE_URL 主域名错误');
check(files.has('/favicon.ico'), '跳转页缺少默认站点图标');
const indexedPages = [...pages.values()].filter(({ nodes }) =>
  nodes.some(node => 'data-pagefind-body' in node.props)).length;
const manifest = '/pagefind/pagefind-entry.json';
check(files.has(manifest) && files.has('/pagefind/pagefind.js'), '未生成 Pagefind 索引，请运行 npm run build');
if (files.has(manifest)) {
  const { languages } = JSON.parse(read('dist' + manifest));
  check(languages['zh-cn']?.page_count === indexedPages, 'Pagefind 中文索引页数与正文页面数量不符');
}
const robots = [...read('dist/robots.txt').matchAll(/^Sitemap:\s*(\S+)/gim)];
check(robots.length === 1 && robots[0][1] === origin + '/sitemap-index.xml', 'robots.txt 的站点地图地址错误');
const sitemap = new Set();
const maps = xml('/sitemap-index.xml')('sitemapindex/sitemap/loc');
check(maps.length > 0, '站点地图索引为空');
for (const map of maps) {
  const path = absolute(map, '站点地图索引');
  check(files.has(path), `缺少站点地图 ${path}`);
  if (!files.has(path)) continue;
  for (const page of xml(path)('urlset/url/loc')) {
    const route = absolute(page, path);
    check(pages.has(route) && !sitemap.has(route), `站点地图地址缺失或重复 ${route}`);
    sitemap.add(route);
  }
}

const linksFrom = (path) => hrefs(pages.get(path)?.nodes ?? []).map(decode);
for (const [path, target] of Object.entries(redirects)) {
  check(pages.has(path) && sitemap.has(target), `旧地址或目标缺失 ${path} → ${target}`);
}
for (const item of PROJECTS) {
  check(linksFrom('/projects/').includes(item.href) && sitemap.has(item.href), '作品入口缺失 ' + item.href);
  for (const image of [item.coverLight, item.coverDark, ...item.views.map((view) => view.src)]) {
    check(files.has(image), '作品图缺失 ' + image);
  }
}

let links = 0;
let fragments = 0;
function checkLink(path, value) {
  if (!value || value.startsWith('data:')) return;
  if (!URL.canParse(value, origin + path)) return problems.add(`${path} 无法解析链接 ${value}`);
  const url = new URL(value, origin + path);
  if (url.origin !== origin) return;
  links++;
  const target = decode(url.pathname).replace(/\/index\.html$/, '/');
  const page = pages.get(redirects[target] ?? target);
  check(page || files.has(target), `${path} 站内地址缺失 ${value}`);
  if (page && url.hash && url.hash !== '#top') {
    fragments++;
    check(page.ids.has(decode(url.hash.slice(1))), `${path} 锚点缺失 ${value}`);
  }
}

for (const [path, { nodes }] of pages) {
  const meta = (name) => nodes.find(({ props: p }) => (p.property ?? p.name) === name)?.props.content;
  const canonical = nodes.filter((el) => el.props.rel === 'canonical');
  const is404 = path === '/404.html';
  const redirect = redirects[path];
  const prototype = path === '/projects/learnbranch/prototype/';
  if (!redirect && !prototype) {
    const footer = nodes.find((el) => el.tagName === 'footer' && el.parentNode.tagName === 'body');
    const links = hrefs(nodes);
    check(!links.some((url) => url.toLowerCase() === 'mailto:' + PUBLIC_EMAIL.toLowerCase()),
      `${path} 站主邮箱应可直接复制，避免唤起邮件应用`);
    check(footer && hrefs([...elements(footer)]).includes('/rss.xml')
      && links.filter((url) => url === '/rss.xml').length === 1,
      `${path} 仅在公共页脚保留一个 RSS 入口`);
    check(nodes.some(({ tagName, props }) => tagName === 'link' && props.rel === 'alternate'
      && props.type === 'application/rss+xml' && props.href === '/rss.xml'), `${path} 缺少 RSS 自动发现链接`);
  }
  check(sitemap.has(path) === !(is404 || redirect || prototype), `${path} 站点地图收录错误`);
  if (!prototype && !is404) {
    check(canonical.length === 1, `${path} 需唯一 canonical`);
    check(absolute(canonical[0]?.props.href, path) === (redirect ?? path), `${path} canonical 与页面不符`);
  }
  if (redirect || is404) check(meta('robots')?.includes('noindex'), `${path} 应标记 noindex`);
  if (is404) check(!canonical.length && !meta('og:url'), '404 不应声明不存在的地址');
  if (redirect) {
    const refresh = nodes.find((el) => el.props['http-equiv'] === 'refresh')?.props.content;
    check(refresh?.split(/url=/i)[1] === redirect && hrefs(nodes).includes(redirect), `${path} 跳转错误`);
  } else if (!prototype) {
    if (!is404) check(absolute(meta('og:url'), path) === path, `${path} og:url 错误`);
    const image = absolute(meta('og:image'), path + ' og:image');
    check(files.has(image), `${path} 分享图缺失 ${image}`);
    check(meta('twitter:image') === meta('og:image'), `${path} 分享图不一致`);
  }

  const schemas = [];
  for (const node of nodes) {
    const { tagName, props } = node;
    if (tagName === 'meta' || tagName === 'link') {
      const value = props.href ?? props.content;
      if (URL.canParse(value, origin)) check(new URL(value, origin).hostname !== 'mesiphy.github.io', `${path} 元数据引用旧域名`);
    }
    if (tagName === 'script' && props.type === 'application/ld+json') {
      const json = text(node);
      check(!/\/\/mesiphy\.github\.io(?=[:/"])/i.test(json), `${path} JSON-LD 引用旧域名`);
      schemas.push(JSON.parse(json));
    }
    checkLink(path, props.href);
    checkLink(path, props.src);
    if (props.srcset && !props.srcset.includes('data:')) {
      for (const src of props.srcset.split(',')) checkLink(path, src.trim().split(/\s+/)[0]);
    }
  }
  if (PROJECTS.some((project) => project.href === path)) {
    const app = schemas.find((item) => item['@type'] === 'SoftwareApplication');
    check(absolute(app?.url, path) === path, `${path} 软件网址错误`);
    check(app?.image === meta('og:image'), `${path} 软件分享图与页面不符`);
    check(absolute(app?.author?.url, path) === '/about/', `${path} 作者网址错误`);
  }
  if (!redirect && /^\/posts\/[^/]+\/$/.test(path)) {
    check(meta('og:type') === 'article', `${path} 应声明 og:type 为 article`);
    const article = schemas.find((item) => item['@type'] === 'BlogPosting');
    check(absolute(article?.mainEntityOfPage?.['@id'], path) === path, `${path} 文章 JSON-LD 网址错误`);
  }
}

const home = pages.get('/')?.nodes ?? [];
const cover = home.find((el) => hasClass(el, 'scene'));
const thoughts = home.find((el) => el.props.id === 'thoughts');
const works = home.find((el) => el.props.id === 'works');
const outro = home.find((el) => el.props.id === 'outro');
check(cover && home.indexOf(cover) < home.indexOf(thoughts) && home.indexOf(thoughts) < home.indexOf(works)
  && home.indexOf(works) < home.indexOf(outro) && home.some((el) => el.tagName === 'footer'),
  '首页应在湖景之后依次展示有象、有物、联系与页脚');
for (const [label, href] of [['读有象', '#thoughts'], ['观有物', '#works']]) {
  check(cover && [...elements(cover)].some((el) => el.tagName === 'a' && el.props.href === href && text(el).trim() === label),
    `首页缺少 ${label} → ${href}`);
}
const workLinks = works ? hrefs([...elements(works)]) : [];
check(workLinks.includes('/projects/') && PROJECTS.every(({ href }) => workLinks.includes(href)),
  '首页有物缺少作品入口');
const outroNodes = outro ? [...elements(outro)] : [];
check(hrefs(outroNodes).includes('/about/'), '首页联系区缺少关于入口');
if (PUBLIC_EMAIL) {
  const about = pages.get('/about/')?.nodes ?? [];
  const hasEmailCopy = (el) => el && text(el).includes(PUBLIC_EMAIL) && [...elements(el)].some(
    (node) => node.tagName === 'button' && 'data-copy-email' in node.props && node.props.value === PUBLIC_EMAIL);
  for (const [label, nodes] of [['首页', outroNodes], ['行迹页', about]]) {
    const contacts = nodes.filter((el) => el.tagName === 'details'
      && el.childNodes.some((child) => child.tagName === 'summary' && text(child).trim() === '邮件联系'));
    check(contacts.length === 1 && !('open' in contacts[0].props) && hasEmailCopy(contacts[0]),
      `${label}应仅保留一处默认收起的邮件联系，展开后可查看并复制邮箱`);
  }
}

function collection(name, prefix) {
  return globSync(`content/${name}/*.md`).map((file) => {
    const id = file.split(/[\\/]/).at(-1).slice(0, -3);
    const raw = read(file).match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    if (!raw) throw Error('缺少 frontmatter ' + file);
    return { data: parseYaml(raw), id, path: prefix + id + '/' };
  });
}

const allPosts = collection('posts', '/posts/');
const posts = allPosts.filter(({ data }) => !data.draft);
if (posts.length) {
  const homePosts = thoughts ? [...elements(thoughts)] : [];
  check(homePosts.some((el) => el.props['data-book']) && hrefs(homePosts).includes('/posts/')
    && homePosts.filter((el) => hasClass(el, 'leaf')).length === CATEGORIES.length,
    '首页有象应保留卷首、三脉近作和全部文章入口');
  const book = homePosts.find(el => el.props['data-book']);
  const bookPath = '/posts/' + book.props['data-book'] + '/';
  const reportPath = enterpriseAI.href;
  const recommended = posts.find(post => post.id === HOME.recommended);
  const primary = homePosts.filter(el => hasClass(el, 'begin'));
  check(recommended && same(hrefs(primary), [bookPath, recommended.path])
    && hrefs(homePosts).filter(href => href === recommended.path).length === 1
    && !hrefs(homePosts).includes(reportPath), '首页推荐应直达指定文章，且不重复出现在卷首或三脉近作');
  const cards = homePosts.filter(el => el.tagName === 'article' && el.props['aria-labelledby']);
  check(cards.length === 2 && cards[0] === book && hasClass(cards[1], 'recommendation')
    && [...elements(book)].some(el => hasClass(el, 'lead') && text(el).trim())
    && cards.every(card => ![...elements(card)].some(el => el.tagName === 'details')),
    '首页应依次展示带导语的卷首长文与推荐文章');
  const row = cards[1] ? [...elements(cards[1])] : [];
  check(recommended && text(row.find(el => el.tagName === 'h3')).trim() === recommended.data.title
    && row.some(el => el.tagName === 'time' && el.props.datetime === recommended.data.date)
    && text(cards[1]).includes(recommended.data.category), '首页推荐的题名、日期或栏目与原文不符');
  const headings = pages.get(bookPath).nodes.filter(el => el.props['data-chapter']);
  const savedChapters = JSON.parse(book.props['data-chapters'] ?? '[]');
  check(same(savedChapters.map(([slug]) => slug), headings.map(el => el.props['data-chapter']))
    && savedChapters.every(([, label]) => label.trim()), '首页接读章节与长文正文不符');
  const report = pages.get(reportPath).nodes;
  const oldGuide = '/posts/enterprise-ai-interaction-report/';
  check(redirects[oldGuide] === reportPath && !allPosts.some(post => post.path === oldGuide),
    '旧导读地址应仅跳转至完整研报');
  check(linksFrom('/gewu/').includes(reportPath),
    '格物应直达完整研报');
  check(text(report.find(el => el.tagName === 'h1')).trim() === enterpriseAI.title,
    '研报正文与配置的题名不一致');
  for (const [path, { nodes }] of pages) {
    check(!hrefs(nodes).includes(oldGuide), `${path} 仍链接到已撤下的研报导读`);
  }
  const sections = report.filter(el => el.tagName === 'section' && /^(exec-summary|chapter-\d+)$/.test(el.props.id));
  check(same(tocItems.filter(item => item.level === 1).map(item => item.href), sections.map(el => '#' + el.props.id)),
    '研报目录与专题正文不符');
  check(report.filter(el => 'data-report-figure' in el.props).length === enterpriseAI.figures,
    '研报图数与专题正文不符');
  const picks = pages.get('/posts/')?.nodes.find((el) => hasClass(el, 'picks'));
  check(picks && [...elements(picks)].some((el) => el.props['data-book']), '有象第一页缺少卷首');
}
const albums = collection('albums', '/music/albums/');
const tracks = collection('music', '/music/');
const hiddenAlbums = new Set(albums.filter(({ data }) => data.draft).map((album) => album.id));
for (const { path, data } of [...allPosts, ...albums, ...tracks]) {
  if (data.draft || hiddenAlbums.has(data.album)) {
    // 转草稿后可能保留旧地址静态跳转，但绝不能留有正文。
    const hidden = !pages.has(path) || (redirects[path] && !pages.get(path).nodes.some((el) => 'data-pagefind-body' in el.props));
    check(!sitemap.has(path) && hidden, '草稿出现在生产站 ' + path);
  } else check(sitemap.has(path), '已发布内容缺失 ' + path);
}

const feed = xml('/rss.xml');
check(same(feed('rss/channel/link'), [origin + '/']), 'RSS 主站链接错误');
const entries = feed('rss/channel/item/link');
check(same(entries, feed('rss/channel/item/guid')), 'RSS GUID 与原文不符');
const rss = entries.map((url) => absolute(url, 'RSS'));
check(same(rss.sort(), posts.map((post) => post.path).sort()), 'RSS 与公开文章集合不一致');

// 推荐与脉络图也有文章链接，单独检查列表，避免详情入口掩盖漏项。
const index = pages.get('/posts/')?.nodes ?? [];
const listRows = [...pages].filter(([path]) => /^\/posts\/(page\/\d+\/)?$/.test(path))
  .flatMap(([, page]) => page.nodes.filter((el) => hasClass(el, 'post-row')));
const lists = listRows.flatMap((row) => hrefs([...elements(row)]).map(decode));
const titleLinks = (row) => [...elements(row)].filter(el => el.tagName === 'h2')
  .flatMap(h2 => hrefs([...elements(h2)])).map(decode);
check(same(listRows.flatMap(titleLinks).sort(), posts.map(post => post.path).sort()),
  '有象分页的文章标题应恰好覆盖所有公开文章一次（含卷首）');
if (posts.length) {
  const feature = home.find(el => el.props['data-book'])?.props['data-book'];
  const first = index.find(el => hasClass(el, 'post-row'));
  check(first && first.props['data-book'] === feature && same(titleLinks(first), ['/posts/' + feature + '/']),
    '有象第一页的首篇应与首页卷首相同');
}
const bookmarks = new Map(listRows.flatMap(row => [...elements(row)])
  .filter(el => el.props['data-resume-post'])
  .map(el => [el.props['data-resume-post'], el.props['data-sections'].split(' ')]));
const mapLinks = index.filter((node) => node.props['data-origin']).map((node) => decode(node.props.href));
check(same(mapLinks.sort(), posts.map(post => post.path).sort()), '文章脉络必须恰好包括每篇公开文章一次');
if (posts.length) {
  check(hrefs(index).includes('#map') && hrefs(index).includes('#list'), '有象页缺少列表或脉络切换入口');
}
const archive = linksFrom('/archive/');
const tagIndex = linksFrom('/tags/');
let chapters = 0;
for (const { path, data, id } of posts) {
  check(lists.includes(path) && archive.includes(path), path + ' 未出现在文章分页或编年');
  const category = CATEGORIES.find((item) => item.name === data.category);
  check(category && linksFrom(category.href).includes(path), path + ' 缺失栏目入口');
  const nodes = pages.get(path)?.nodes ?? [];
  const article = nodes.find((el) => el.tagName === 'article' && 'data-pagefind-body' in el.props);
  const indexed = article ? [...elements(article)] : [];
  const title = indexed.find((el) => el.tagName === 'h1');
  check(text(title).trim() === data.title, path + ' 搜索正文缺少完整 H1');
  const prose = indexed.find((el) => hasClass(el, 'prose'));
  check(prose, path + ' 正文缺失');
  const sections = prose ? [...elements(prose)]
    .filter((el) => el.tagName === 'h2' && el.props.id !== 'footnote-label')
    .map((el) => el.props.id) : [];
  chapters += sections.length;
  check(same(bookmarks.get(id) ?? [], sections), path + ' 文章列表接读位置与正文 H2 不一致');
  const toc = nodes.filter((el) => el.props['data-chapter']);
  check(toc.length === sections.length && toc.every(({ props }, i) =>
    props['data-chapter'] === sections[i] && decode(props.href) === '#' + sections[i]), path + ' 目录未对应正文 H2');
  for (const tag of data.tags ?? []) {
    const tagPath = '/tags/' + tag + '/';
    check(tagIndex.includes(tagPath) && linksFrom(tagPath).includes(path), `${tagPath} 缺少标签入口或文章 ${path}`);
  }
}

for (const name of new Set(posts.map(({ data }) => data.series).filter(Boolean))) {
  const order = posts.filter(({ data }) => data.series === name)
    .sort(({ data: a }, { data: b }) => (a.seriesOrder ?? Infinity) - (b.seriesOrder ?? Infinity) || Date.parse(a.date) - Date.parse(b.date))
    .map((post) => post.path);
  if (order.length < 2) continue;
  for (const [i, path] of order.entries()) {
    const nodes = pages.get(path)?.nodes ?? [];
    const nav = nodes.find((el) => el.props.id === 'series-guide');
    const list = nav && [...elements(nav)].find((el) => el.tagName === 'ol');
    const sequence = list ? [...elements(list)].filter((el) => el.tagName === 'a' || el.props['aria-current'] === 'page')
      .map((el) => el.props.href ?? path) : [];
    check(same(sequence, order), path + ' 连载节点与实际顺序不符');
    for (const [side, target] of [['prev', order[i - 1]], ['next', order[i + 1]]]) {
      const found = hrefs(nodes.filter((el) => hasClass(el, 'adjacent-' + side)));
      check(same(found, target ? [target] : []), path + ' 连载上下篇错误 ' + side);
    }
  }
}

if (problems.size) {
  console.error([...problems].join('\n'));
  process.exitCode = 1;
} else {
  console.log(`通过：${pages.size} 个 HTML，${sitemap.size} 个站点地图地址，${Object.keys(redirects).length} 个跳转，${posts.length} 篇文章，${chapters} 章，${links} 处站内引用（含 ${fragments} 处锚点）。`);
}
