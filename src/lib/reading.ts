import type { MarkdownHeading } from 'astro';

// 按原题绑定短章名。换序不串章，修订或新增标题自动沿用正文原题。
const chapterLabels: Record<string, Record<string, string>> = {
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
