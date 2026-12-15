import test from 'node:test';
import assert from 'node:assert/strict';
import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import satteriCredits from '../src/plugins/satteri-credits.mjs';
import satteriPublicImages from '../src/plugins/satteri-public-images.mjs';
import { getChapters, readingStats } from '../src/lib/reading.ts';

test('仅把引文末段的独立署名标出，保留内联链接和普通段落', async () => {
  const processor = await createSatteriMarkdownProcessor({
    syntaxHighlight: false,
    hastPlugins: [satteriPublicImages(), satteriCredits()],
  });
  const { code } = await processor.render([
    '> 正文——句中破折号。\n>\n> ——[作者](/about/)',
    '> ——这是一段独立引文。',
    '> 第一段\n>\n> 普通的第二段',
    '——不在引用里。',
    '![说明](/favicon.svg)',
  ].join('\n\n'));
  assert.equal(code.match(/data-quote-credit/g)?.length, 1);
  assert.match(code, /data-quote-credit[^>]*>——<a href="\/about\/">作者<\/a>/);
  assert.match(code, /<p>普通的第二段<\/p>/);
  assert.match(code, /data-lightbox/);
});

test('目录按真实 H2 生成，新增、调序和脚注不会串用旧章名', () => {
  const headings = [
    { depth: 2, slug: 'inserted', text: '一、新增章节' },
    { depth: 3, slug: 'child', text: '二级下的小标题' },
    { depth: 2, slug: 'education', text: '三、当机器比人聪明，我们为什么还要学习？' },
    { depth: 2, slug: 'footnote-label', text: '脚注' },
    { depth: 2, slug: 'revised', text: '二、原章名已修订' },
  ] as const;
  const chapters = getChapters('dissolving-the-intelligence-filter', headings);
  assert.deepEqual(chapters.map(({ slug, label }) => [slug, label]), [
    ['inserted', '新增章节'],
    ['education', '我们为什么还要学习'],
    ['revised', '原章名已修订'],
  ]);
  assert.equal(chapters[1].text, headings[2].text);
  assert.deepEqual(getChapters('new-post', []), []);
});

test('阅读统计保留链接文字、引文与表格，忽略网址、图片说明、隐藏元素和控件', async () => {
  const processor = await createSatteriMarkdownProcessor({ syntaxHighlight: false });
  const { code: html } = await processor.render([
    '## 问',
    '[甲乙](https://example.org/很长的地址/123) **AI** ![配图](/posts/demo.png)',
    '> 丙丁',
    '| Count |\n| --- |\n| 20 |',
    '<fieldset data-pagefind-ignore><legend>接上电压表</legend></fieldset>',
    '<div hidden>隐藏文字</div><script>let n = 3</script>',
  ].join('\n\n'));
  assert.deepEqual(readingStats({ id: 'article', rendered: { html } }), { words: 8, minutes: 1 });
});

test('中英文按不同阅读速度合计，长网址不会增加时长', () => {
  const html = `<p>${'文'.repeat(400)} <a href="/${'no-count/'.repeat(300)}">${'test '.repeat(200)}</a></p>`;
  assert.deepEqual(readingStats({ id: 'mixed', rendered: { html } }), { words: 600, minutes: 2 });
});
