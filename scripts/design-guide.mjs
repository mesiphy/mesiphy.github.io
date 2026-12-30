// 共用手册里的真实链接做正向校验和反向查询。只读工作树，不写设计规范。
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { parseFragment } from 'parse5';

export const index = 'design/README.md';

/** @typedef {{ids: Set<string>, links: {target: string, hash: string, href: string, image: boolean}[], rows: string[][], commands: string[]}} GuidePage */

function text(node) {
  if (node.nodeName === '#text') return node.value;
  return (node.childNodes ?? []).map(text).join('');
}

function localLink(file, href) {
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) return;
  const [url, hash = ''] = href.split('#');
  const path = decodeURIComponent(url.split('?')[0]);
  const target = path ? posix.join(posix.dirname(file), path) : file;
  return { target, hash: decodeURIComponent(hash), href };
}

// 渲染后再检查，避免把代码示例中的 Markdown 和 HTML 当成实际链接。
export async function readGuide() {
  // 保持 CSS 自定义属性的双连字符原样，避免 --paper 在表格里被排成 –paper。
  const processor = await createSatteriMarkdownProcessor({ syntaxHighlight: false, smartypants: false });
  const files = globSync('design/**/*.md', {
    exclude: ['design/brief.md', 'design/mockups/**', 'design/archive/**'],
  }).map(file => file.replaceAll('\\', '/')).sort();
  /** @type {Map<string, GuidePage>} */
  const docs = new Map();
  for (const file of ['AGENTS.md', 'README.md', 'WEBSITE-UPDATES.md', ...files]) {
    const { code } = await processor.render(readFileSync(file, 'utf8'));
    const ids = new Set();
    const links = [];
    const rows = [];
    const commands = [];
    function visit(node) {
      const attr = name => node.attrs?.find(a => a.name === name)?.value;
      if (attr('id')) ids.add(attr('id'));
      const image = node.tagName === 'img';
      if (image || node.tagName === 'a') {
        const link = localLink(file, attr(image ? 'src' : 'href') ?? '');
        if (link) links.push({ ...link, image });
      }
      if (node.tagName === 'tr') {
        const cells = node.childNodes.filter(n => n.tagName === 'td');
        if (cells.length) rows.push(cells.map(n => text(n).trim()));
      }
      if (node.tagName === 'code') {
        for (const match of text(node).matchAll(/\bnpm (?:run ([\w:-]+)|(test))\b/g)) {
          commands.push(match[1] ?? match[2]);
        }
      }
      node.childNodes?.forEach(visit);
    }
    visit(parseFragment(code));
    docs.set(file, { ids, links, rows, commands });
  }
  return docs;
}

/**
 * @param {Map<string, GuidePage>} docs
 * @param {string} path
 */
export function referringPages(docs, path) {
  return [...docs].filter(([file, doc]) =>
    file !== path && file.startsWith('design/') && doc.links.some(link => link.target === path)
  ).map(([file]) => file);
}

function changedFiles(docs, since) {
  const git = args => execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
  // 已经合并到 HEAD 的改动不会出现在工作区差异中。指定基准时只看这段提交。
  const range = since ? [git(['rev-parse', '--verify', '--end-of-options', since + '^{commit}'])[0].trim(), 'HEAD'] : ['HEAD'];
  // 不合并重命名，让旧路径上的失效引用也出现在建议中。
  const tracked = git(['diff', '--name-only', '--no-renames', '-z', ...range, '--']);
  const added = since ? [] : git(['ls-files', '--others', '--exclude-standard', '-z']);
  // 跟随手册里的源码与规则链接，新增文件即使还没有文档也要提示。
  return [...new Set([...tracked, ...added])].filter(file =>
    !file.startsWith('design/') &&
    (/^(?:src\/|public\/|scripts\/learnbranch-demo\/|\.sitegardener\/)/.test(file) || referringPages(docs, file).length > 0)
  ).sort();
}

if (import.meta.main) {
  const docs = await readGuide();
  const args = process.argv.slice(2);
  if (args[0] === '--since' && args.length !== 2) throw new Error('用法：npm run design:impact -- --since <本地提交>');
  const files = args[0] === '--since' ? changedFiles(docs, args[1])
    : args.length ? args.map(file => posix.normalize(file.replaceAll('\\', '/'))) : changedFiles(docs);
  if (!files.length) console.log('未发现相关源码或规则改动。可在命令后加 -- 和仓库相对路径。');
  for (const file of files) {
    const pages = referringPages(docs, file);
    console.log(file);
    if (!pages.length) console.log('  未找到直接引用。若影响界面或维护规则，请查 design/README.md 并补充所属文档的链接。');
    for (const page of pages) console.log('  → ' + page);
  }
  if (files.length) console.log('以上为直接引用，另查共用组件和实际调用方。仅在规则或维护入口改变时更新文档。');
}
