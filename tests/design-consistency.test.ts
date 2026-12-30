import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { parse } from '@astrojs/compiler';
import type { Node as AstroNode } from '@astrojs/compiler/types';
import postcss from 'postcss';
import ts from 'typescript';
import { ENABLE_DUSK_THEME, PAGE_SIZE } from '../src/consts.ts';
import { HOME } from '../src/home.config.ts';
import { dawnTiming } from '../src/lib/cover-motion.ts';
import { learnBranch } from '../src/data/projects.ts';
import { index, readGuide, referringPages } from '../scripts/design-guide.mjs';

const docs = await readGuide();
const read = (file: string) => readFileSync(file, 'utf8');
const colors = 'design/foundations/colors.md';
const layout = 'design/foundations/layout.md';
const motion = 'design/foundations/motion.md';
const reading = 'design/pages/reading.md';
const home = 'design/pages/home.md';
const cards = 'design/components/cards.md';

// 只比对现行表格中的指定字段，忽略正文里的历史样本和试调建议。
function row(file: string, key: string): string[] {
  const matches = docs.get(file)?.rows.filter(([name]) => name === key) ?? [];
  assert.equal(matches.length, 1, file + ' 应有且仅有一行「' + key + '」，请检查表格或更新校验入口');
  return matches[0];
}

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').replace(/\s*([,:/])\s*/g, '$1')
  .replace(/(^|[ (,:/])0\./g, '$1.')
  .replace(/#[\da-f]+/gi, hex => hex.toLowerCase());

function compare(file: string, key: string, source: string, actual: string, column = 1) {
  const documented = row(file, key)[column];
  assert.ok(documented, file + ' 缺少「' + key + '」的值');
  assert.equal(normalize(actual), normalize(documented),
    file + '「' + key + '」记载 ' + documented + '，' + source + ' 为 ' + actual +
    '。请核实变更意图，同步对应规范或修复实现。');
}

test('项目入口可到达现行手册，每个专项都有直接索引，文件、图片和章节链接有效', () => {
  const problems: string[] = [];
  const linksTo = (file: string, target: string) =>
    docs.get(file)?.links.some(link => link.target === target && !link.image);
  const commands = JSON.parse(read('package.json')).scripts;
  for (const [file, doc] of docs) {
    const guide = file.startsWith('design/');
    if (!guide && !linksTo(file, index)) problems.push(file + ' 缺少手册入口 ' + index);
    if (!guide && !linksTo(file, 'design/maintenance/publishing.md')) problems.push(file + ' 缺少内容发布规范入口');
    if (guide && file !== index && !linksTo(index, file)) problems.push(index + ' 未收录 ' + file);
    for (const { target, hash, href } of doc.links) {
      if (!guide && file !== 'AGENTS.md' && !target.startsWith('design/')) continue;
      if (!href || target.startsWith('../') || !existsSync(target)) {
        problems.push(file + ' 链接失效 → ' + href);
      } else if (hash && target.endsWith('.md') && !docs.get(target)?.ids.has(hash)) {
        problems.push(file + ' 章节不存在 → ' + target + '#' + hash);
      }
    }
    for (const name of doc.commands) {
      if (!Object.hasOwn(commands, name)) problems.push(file + ' 引用了缺失的 npm 命令 ' + name);
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('每个页面、布局、组件及样式表都可以反查到维护说明', () => {
  const files = globSync(['src/pages/**/*.astro', 'src/layouts/**/*.astro', 'src/components/**/*.astro',
    'src/styles/**/*.css', 'scripts/learnbranch-demo/**/*.{jsx,css}']);
  const missing = files.map(file => file.replaceAll('\\', '/')).filter(file =>
    !referringPages(docs, file).some(page => page !== index && !page.startsWith('design/reference/'))
  );
  assert.deepEqual(missing, [], '请在相关专项中添加实际源码链接，便于 design:impact 反查：' + missing.join('、'));
});

// 读取真实标签和属性，保持对注释、换行和属性顺序的容忍。
async function component(file: string, source = read(file)) {
  const { ast } = await parse(source);
  const styles: string[] = [];
  const pictures = new Map<string, string>();
  function visit(node: AstroNode) {
    if ('children' in node) node.children.forEach(visit);
    if (node.type !== 'element') return;
    if (node.name === 'style') {
      for (const child of node.children) if (child.type === 'text') styles.push(child.value);
    }
    if (node.name === 'source') {
      const attrs = new Map(node.attributes.map(attr => [attr.name, attr.value.trim()]));
      if (attrs.has('srcset') && attrs.has('media')) pictures.set(attrs.get('srcset')!, attrs.get('media')!);
    }
  }
  visit(ast);
  return { sheet: stylesheet(file, styles.join('\n')), pictures };
}

function directoryQuery(source: string) {
  const file = ts.createSourceFile('reading-tools.ts', source, ts.ScriptTarget.Latest);
  const widths = new Map<string, string>();
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)) {
      const { expression, arguments: args } = node.initializer;
      const name = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
      if (ts.isIdentifier(name) && name.text === 'matchMedia' && args[0] && ts.isStringLiteralLike(args[0])
        && /max-width/i.test(args[0].text)) widths.set(node.name.getText(file), args[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return widths.get('compact') ?? (widths.size === 1 ? [...widths.values()][0] : undefined);
}

// 按选择器和媒体或容器条件读取直接声明，避开其他主题和打印覆盖。
function stylesheet(file: string, css = read(file)) {
  const root = postcss.parse(css, { from: file });
  const selectorKey = (s: string) => s.replaceAll('"', "'").replace(/\s*>\s*/g, '>');
  const palette = new Set<string>();
  root.walkRules(rule => {
    if (rule.parent?.type !== 'root' || !rule.selectors.some(s =>
      [':root', "html[data-theme='dusk']"].includes(selectorKey(s)))) return;
    for (const node of rule.nodes) {
      if (node.type === 'decl' && node.prop.startsWith('--') && /^(#|rgba?\()/i.test(node.value)) {
        palette.add(node.prop);
      }
    }
  });
  function value(selector: string, prop: string, media = '', fallback?: string) {
    const found = new Map<string, string>();
    root.walkRules(rule => {
      if (!rule.selectors.some(s => selectorKey(s) === selectorKey(selector))) return;
      const parent = rule.parent;
      if (parent?.type !== 'root' && !(parent?.type === 'atrule' && ['media', 'container'].includes(parent.name))) return;
      const query = parent.type === 'root' ? '' : normalize(
        parent.name === 'container' ? '@container ' + parent.params : parent.params
      );
      for (const node of rule.nodes) {
        if (node.type === 'decl' && node.prop === prop) found.set(query, node.value);
      }
    });
    const result = found.get(normalize(media));
    if (fallback !== undefined && result === undefined) return fallback;
    assert.ok(result, [file, selector, prop, media || '默认'].join(' ') +
      ' 未找到，实际条件为 ' + ([...found.keys()].map(key => key || '默认').join('、') || '无') +
      '。请核对规范、断点或选择器是否已变更。');
    return result;
  }
  function check(doc: string, key: string, selector: string, prop: string, media = '', column = 1) {
    compare(doc, key, file + ' ' + selector + ' ' + prop, value(selector, prop, media), column);
  }
  return { check, value, palette };
}

const globalCSS = stylesheet('src/styles/global.css');
const reader = stylesheet('src/styles/reading.css');

test('主站开关、分页与两套色板分别对应实际配置，独立工作台单独核对', () => {
  compare(colors, 'ENABLE_DUSK_THEME', 'src/consts.ts', String(ENABLE_DUSK_THEME));
  compare('design/pages/writing.md', 'PAGE_SIZE', 'src/consts.ts', String(PAGE_SIZE));
  const sitegardener = 'design/pages/sitegardener.md';
  // 两边取并集，新加的颜色不能漏记，已退役的变量也不能留在手册里。
  const documented = docs.get(colors)!.rows.map(([key]) => key).filter(key => key.startsWith('--'));
  for (const key of new Set([...globalCSS.palette, ...documented])) {
    const mist = globalCSS.value(':root', key, '', '未声明');
    const dusk = globalCSS.value("html[data-theme='dusk']", key, '', mist === '未声明' ? '未声明' : '继承');
    assert.ok(mist !== '未声明' || dusk !== '未声明', colors + ' 引用了已移除的变量 ' + key);
    compare(colors, key, 'src/styles/global.css 晨雾', mist);
    compare(colors, key, 'src/styles/global.css 暮色', dusk, 2);
  }
  const workspace = stylesheet('src/styles/sitegardener.css');
  for (const key of ['--sg-canvas-bg', '--sg-sidebar-bg', '--sg-accent']) {
    workspace.check(sitegardener, key, ':root', key);
    workspace.check(sitegardener, key, "html[data-sg-theme='dark']", key, '', 2);
  }
});

test('晨雾纸纹与手册一致，分别检查画幅、页首尾、短页和行迹', async () => {
  const lake = stylesheet('src/styles/lake.css');
  const screen = 'screen and (forced-colors: none)';
  const portrait = row(home, '竖幅')[1];
  const { sheet: cover } = await component('src/components/home/Cover.astro');
  for (const [label, prefix] of [['普通水痕', ''], ['行迹水痕', 'body:has(.about-page) ']]) {
    lake.check(colors, label, prefix + '.paper-wash::before', 'opacity', screen);
    lake.check(colors, label, prefix + '.paper-wash::after', 'opacity', screen, 2);
  }
  for (const layer of ['.paper-wash::before', '.paper-wash::after']) {
    lake.check(colors, '短页水痕', layer, '--wash-stops', row(colors, '短页水痕')[1], 2);
    for (const media of [screen, portrait]) {
      assert.match(lake.value(layer, 'mask-image', media), /var\(--wash-stops\b/);
    }
  }
  cover.check(colors, '首屏水痕', '.scene::before', 'opacity');
  cover.check(colors, '首屏水痕', '.scene::before', 'opacity', portrait, 2);
  lake.check(colors, '长文纸纹', 'body:has(.post-reader) .paper-wash', 'opacity', screen);
  lake.check(colors, '长文纸纹', 'body:has(.post-reader) .paper-wash', 'opacity', portrait, 2);
});

test('版心、页边距、阅读栏宽与动效变量匹配当前作用域', () => {
  for (const key of ['--gutter', '--shell', '--measure']) globalCSS.check(layout, key, ':root', key);
  for (const key of ['--dur-fast', '--dur-mid', '--dur-reveal', '--ease-out']) globalCSS.check(motion, key, ':root', key);
  globalCSS.check(layout, '手机 --gutter', ':root', '--gutter', row(layout, '手机页边距')[1]);
  reader.check(layout, '--reader-width', 'html:has(.post-reader)', '--reader-width');
  reader.check(layout, '阅读双栏', '.post-reader', 'grid-template-columns');
  reader.check(layout, '阅读栏距', '.post-reader', 'gap');
  reader.check(layout, '阅读单栏', '.post-reader', 'max-width', row(reading, '目录切换')[1]);
  reader.check(layout, '无目录正文', '.post-reader:not(:has(.sidebar))', 'max-width');
});

test('阅读排印与断点一致，普通段落的新增覆盖也需说明', () => {
  const prose = '.post-reader .prose';
  const phone = row(reading, '手机排印')[1];
  reader.check(reading, '基础排印', prose, 'font');
  reader.check(reading, '基础字距', prose, 'letter-spacing');
  reader.check(reading, '普通段落外距', prose + ' > p', 'margin');
  reader.check(reading, '窄屏字号', prose, 'font-size', row(reading, '字号切换')[1]);
  reader.check(reading, '手机行高', prose, 'line-height', phone);
  reader.check(reading, '手机字距', prose, 'letter-spacing', phone);
  compare(reading, '手机普通段落行高', 'src/styles/reading.css 直属 p 的 line-height',
    reader.value(prose + ' > p', 'line-height', phone, '继承'));
});

test('文章目录切换时，正文、侧栏与脚本使用同一个边界', async () => {
  const compact = row(reading, '目录切换')[1];
  const { sheet: toc } = await component('src/components/TableOfContents.astro');
  const tools = 'src/lib/reading-tools.ts';
  const query = directoryQuery(read(tools));
  assert.ok(query, tools + ' 无法唯一定位目录媒体条件，请核对 matchMedia');
  compare(reading, '目录切换', tools, query);
  reader.value('[data-reader-ready] .dock-slot', 'display', compact);
  toc.value(':global([data-reader-ready]) .sidebar', 'display', compact);
  const boundary = normalize(compact).match(/^\(max-width:(\d+)px\)$/);
  assert.ok(boundary, reading + ' 目录切换条件已改变，请重新核对宽窄两种布局');
  toc.value('.sidebar', 'display', '(min-width: ' + (Number(boundary[1]) + 1) + 'px)');
});

test('首页展示的三张原图来自当前配置，题跋位置和取景按画幅匹配', async () => {
  const file = 'src/components/home/Cover.astro';
  const { sheet: cover, pictures } = await component(file);
  const images = docs.get(home)!.links.filter(link => link.image).map(link => link.target);
  const configured = [HOME.desktopImage, HOME.mobileImage, HOME.inscriptionImage].map(path => 'public' + path.split('?')[0]);
  assert.deepEqual(images.slice(0, 3), configured, home + ' 底图或题跋与 src/home.config.ts 不一致');
  const picture = pictures.get('HOME.mobileImage');
  assert.ok(picture, file + ' 未找到晨雾竖幅选图条件');
  compare(home, '竖幅', file + ' picture', picture);
  for (const name of ['一般横幅', '竖幅', '近方形', '矮屏']) {
    const media = name === '一般横幅' ? '' : row(home, name)[1];
    if (name !== '矮屏') {
      cover.check(home, name, media ? '.backdrop-mist img' : '.backdrop img', 'object-position', media, 2);
      cover.check(home, name, '.inscription', 'right', media, 3);
    }
    cover.check(home, name, '.inscription', 'top', media, 4);
    cover.check(home, name, '.inscription', 'height', media, 5);
  }
  cover.value('.backdrop-mist', 'width', row(home, '超宽屏')[1]);
});

test('首页入场依次显现六层，题字后留出空岸，人物在第六秒末定格', () => {
  const labels = { sun: '太阳', far: '远山', near: '近山', water: '水面', inscription: '题字', person: '人物' };
  const stages = Object.keys(labels) as (keyof typeof labels)[];
  const documented = docs.get(home)!.rows.filter(([label]) => Object.values(labels).includes(label));
  assert.deepEqual(documented.map(cells => cells.slice(0, 3)),
    stages.map(key => [labels[key], ...dawnTiming[key].map(String)]));
  let previous = 0;
  for (const key of stages) {
    const [start, end] = dawnTiming[key];
    assert.ok(start >= previous && end > start, labels[key] + ' 的出现顺序或时长不符');
    previous = end;
  }
  assert.equal(dawnTiming.sun[0], 0);
  assert.ok(dawnTiming.person[0] > dawnTiming.inscription[1]);
  assert.equal(dawnTiming.person[1], 6000);
});

test('作品卡片分别检查首页与有物页，保留两者的差异', async () => {
  const { sheet } = await component('src/components/WorkCards.astro');
  sheet.check(cards, '桌面列距', '.works', 'gap');
  sheet.check(cards, '桌面列距', '.catalog', 'gap', '', 2);
  sheet.check(cards, '桌面画框宽高比', '.product', 'aspect-ratio');
  sheet.check(cards, '桌面画框宽高比', '.catalog .product', 'aspect-ratio', '', 2);
  const { sheet: showcase } = await component('src/components/ProjectShowcase.astro');
  globalCSS.check('design/pages/projects.md', '截图衬底 --project-frame-bg', "html[data-theme='mist']", '--project-frame-bg');
  assert.doesNotMatch(sheet.value('.product', 'background'), /--project-frame-bg/);
  assert.match(sheet.value(":global(html[data-theme='mist']) .catalog .product", 'background'), /var\(--project-frame-bg\b/);
  assert.match(showcase.value('.zoom', 'background'), /var\(--project-frame-bg\b/);
});

test('作品预览和详情使用的 LearnBranch 体验入口、场景名与直达片段都有记录', () => {
  const page = 'design/pages/projects.md';
  const source = 'src/data/projects.ts';
  compare(page, learnBranch.action.label, source, learnBranch.action.href);
  const views = learnBranch.views.map(({ label, scene }) => {
    assert.ok(scene, source + '「' + label + '」缺少场景标识');
    return [label, '#' + scene];
  });
  const documented = docs.get(page)!.rows.filter(([, value]) => value?.startsWith('#'));
  assert.deepEqual(views, documented, source + ' 与 ' + page + ' 的场景名、顺序或链接不一致');
});

test('规则回归：重排选图属性、加入其他媒体查询或注释，不改变识别结果', async () => {
  const { pictures } = await component('example.astro',
    '<picture><source srcset={HOME.mobileImage} media="(max-aspect-ratio: 1/2)" /></picture>');
  assert.equal(pictures.get('HOME.mobileImage'), '(max-aspect-ratio: 1/2)');
  const sample = [
    '// const compact = matchMedia("(max-width: 300px)")',
    'const motion = matchMedia("(prefers-reduced-motion: reduce)")',
    'const compact = window.matchMedia("(max-width: 700px)")',
  ].join('\n');
  assert.equal(directoryQuery(sample), '(max-width: 700px)');
  assert.equal(directoryQuery('// ' + sample.split('\n').at(-1)), undefined);
});
