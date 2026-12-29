import type { MarkdownHeading } from 'astro';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import type { Post } from './posts';

// 只在构建时统计渲染后的正文。链接文字照计，网址、图片路径和图表控件不计。
function visibleText(node: DefaultTreeAdapterMap['childNode']): string {
  if ('value' in node) return node.value;
  if (!('tagName' in node) || ['script', 'style', 'svg'].includes(node.tagName)
    || node.attrs.some(({ name }) => name === 'hidden' || name === 'data-pagefind-ignore')) return '';
  return node.childNodes.map(visibleText).join(['ul', 'ol', 'tr', 'tbody', 'table'].includes(node.tagName) ? ' ' : '');
}

export function readingStats(post: Pick<Post, 'id' | 'rendered'>) {
  if (!post.rendered) throw new Error(`缺少文章正文：${post.id}`);
  const text = parseFragment(post.rendered.html).childNodes.map(visibleText).join(' ');
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const latin = text.match(/[A-Za-z0-9]+/g)?.length ?? 0;
  return { words: han + latin, minutes: Math.max(1, Math.round(han / 400 + latin / 200)) };
}

// 按原题绑定短章名。换序不串章，修订或新增标题自动沿用正文原题。
const chapterLabels: Record<string, Record<string, string>> = {
  'the-self-in-the-echo': {
    '在 AI 回答之前，我已经筛选过一次': '提问之前的筛选',
    '同一份意见，可能被我算了两遍': '一份意见算了两遍',
    '学习中，我可能失去修正直觉的机会': '修正直觉的机会',
    '工作中，一个猜想可能变成一群人的任务': '一个猜想，一群人的任务',
  },
  'agent-coding-early-vs-maintenance': {
    '如果连这个例外也是 AI 想到的': '如果 AI 也想到了',
  },
  'dissolving-the-intelligence-filter': {
    '序　为什么我们如此在意自己是否聪明？': '为什么在意聪明',
    '一、当数学家也开始面对 AI': '数学家也开始面对 AI',
    '二、那些我们习以为常的事情': '习以为常的事情',
    '三、当机器比人聪明，我们为什么还要学习？': '我们为什么还要学习',
    '四、人与人之间，究竟是高低之分，还是差异之别？': '高低之分，还是差异之别',
    '五、当人不再需要证明自己有用': '当人不再需要证明自己有用',
    '六、走出稀缺纪元，人性会发生变化吗？': '稀缺与人性',
    '七、以手指月': '以手指月',
  },
};

export function getChapters(postId: string, headings: readonly MarkdownHeading[]) {
  const labels = chapterLabels[postId];
  return headings
    .filter(({ depth, slug }) => depth === 2 && slug !== 'footnote-label')
    .map(({ slug, text }) => ({
      slug,
      text,
      label: labels?.[text] ?? text.replace(/^[一二三四五六七八九十]+、/u, ''),
    }));
}

export type Chapter = ReturnType<typeof getChapters>[number];
