/** 引用末尾单独成段的署名。保留段落内的书名、链接和强调。 */
export default function satteriCredits() {
  return {
    name: 'quote-credits',
    element: {
      filter: ['blockquote'],
      visit(node, ctx) {
        const blocks = node.children.filter((child) => child.type === 'element');
        const last = blocks.at(-1);
        if (blocks.length > 1 && last.tagName === 'p' && ctx.textContent(last).trimStart().startsWith('——')) {
          ctx.setProperty(last, 'data-quote-credit', '');
        }
      },
    },
  };
}
