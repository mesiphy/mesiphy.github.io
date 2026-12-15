import { globSync, readFileSync } from 'node:fs';
import { parse, serialize } from 'parse5';
import * as pagefind from 'pagefind';
import { separateHan } from '../src/lib/search.ts';

// 构建端和浏览器的中文分词词典不同。仅在索引副本的文字间标记字界，
// 保留链接、标题 ID 和站点 HTML 原样，供浏览器按连续汉字检索。
function segment(node) {
  if (node.nodeName === '#text') {
    node.value = separateHan(node.value, '\u200b');
    return;
  }
  if (['script', 'style'].includes(node.nodeName)) return;
  for (const child of node.childNodes ?? []) segment(child);
}

function checked(result) {
  if (result.errors.length) throw new Error(result.errors.join('\n'));
  return result;
}

try {
  const { index } = checked(await pagefind.createIndex());
  let count = 0;
  for (const file of globSync('**/*.html', { cwd: 'dist' }).sort()) {
    const html = readFileSync('dist/' + file, 'utf8');
    if (!html.includes('data-pagefind-body')) continue;
    const doc = parse(html);
    segment(doc);
    const url = ('/' + file.replaceAll('\\', '/')).replace(/\/index\.html$/, '/');
    checked(await index.addHTMLFile({ url, content: serialize(doc) }));
    count++;
  }
  checked(await index.writeFiles({ outputPath: 'dist/pagefind' }));
  console.log(`已为 ${count} 页生成 Pagefind 索引。`);
} finally {
  await pagefind.close();
}
