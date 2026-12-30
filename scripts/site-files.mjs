// 构建检查共用的源数据与 HTML、RSS、站点地图读取方式。
import { globSync, readFileSync } from 'node:fs';
import sax from 'sax';
import { parse as parseYaml } from 'yaml';

const read = file => readFileSync(file, 'utf8');

// 严格解析 XML，按完整元素路径读取文本，区分频道链接与单篇链接。
export function xml(path) {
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

export function* elements(node) {
  if (node.tagName) {
    node.props ??= Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
    yield node;
  }
  for (const child of node.childNodes ?? []) yield* elements(child);
}
export const text = (node) => node?.value ?? node?.childNodes?.map(text).join('') ?? '';
export const hasClass = (node, name) => node.props.class?.split(/\s+/).includes(name);
export const hrefs = (nodes) => nodes.filter((n) => n.tagName === 'a').map((n) => n.props.href).filter(Boolean);

export function frontmatter(source, file) {
  const raw = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!raw) throw Error('缺少 frontmatter ' + file);
  return parseYaml(raw);
}

export function collection(name, prefix) {
  return globSync(`content/${name}/*.md`).map((file) => {
    const id = file.split(/[\\/]/).at(-1).slice(0, -3);
    return { data: frontmatter(read(file), file), id, path: prefix + id + '/' };
  });
}
