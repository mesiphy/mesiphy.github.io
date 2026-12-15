import test from 'node:test';
import assert from 'node:assert/strict';
import { searchIndex, separateHan } from '../src/lib/search.ts';

test('构建和查询的中文字界一致，不切开英文和数字', () => {
  const text = '《中庸》与 AI 2026，尽物之性。';
  const indexed = separateHan(text, '\u200b');
  assert.equal(indexed, '《中\u200b庸》与 AI 2026，尽\u200b物\u200b之\u200b性。');
  assert.equal(separateHan(text, ' '), indexed.replaceAll('\u200b', ' '));
  assert.equal(indexed.replaceAll('\u200b', ''), text);
});

function mockIndex(hits: Record<string, string[]>) {
  const queries: string[] = [];
  return {
    queries,
    async search(term: string) {
      queries.push(term);
      return {
        results: (hits[term] ?? []).map(id => ({
          id,
          async data(): Promise<never> { throw new Error('筛选阶段不应加载全文'); },
        })),
      };
    },
  };
}

test('连写的中文按原句查找，不把书名号或空格作为命中条件', async () => {
  const index = mockIndex({ '"中 庸"': ['zhongyong'], '"尽 物 之 性"': ['tianyan', 'zhongyong'] });
  const found = await searchIndex(index, '《中庸》 尽物之性 中庸');
  assert.deepEqual(index.queries, ['"中 庸"', '"尽 物 之 性"']);
  assert.deepEqual(found.results.map(r => r.id), ['zhongyong']);
  assert.equal(found.needle, '中庸');
});

test('多个关键词取交集，保留较少命中的关键词所给出的顺序和摘要来源', async () => {
  const index = mockIndex({ AI: ['a', 'b', 'c'], '"写 程 序"': ['c', 'a'] });
  const found = await searchIndex(index, 'AI 写程序');
  assert.deepEqual(found.results.map(r => r.id), ['c', 'a']);
  assert.equal(found.needle, '写程序');
  assert.deepEqual((await searchIndex(index, 'AI 无关词')).results, []);
});

test('英文词和带引号的英文短语按原样交给 Pagefind', async () => {
  const index = mockIndex({});
  await searchIndex(index, 'LearnBranch');
  await searchIndex(index, '"Coding Agent"');
  await searchIndex(index, '   ');
  assert.deepEqual(index.queries, ['LearnBranch', '"Coding Agent"']);
});
