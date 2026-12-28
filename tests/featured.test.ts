import assert from 'node:assert/strict';
import test from 'node:test';
import { withFeaturedFirst } from '../src/lib/featured.ts';
import { PAGE_SIZE } from '../src/consts.ts';

test('卷首跨页移动后仍占一个分页名额，其他文章保持原顺序', () => {
  const source = Array.from({ length: PAGE_SIZE * 2 + 1 }, (_, n) => ({ id: String(n) }));
  const original = source.slice();
  for (const selected of [0, 4, PAGE_SIZE, source.length - 1]) {
    const ordered = withFeaturedFirst(source, source[selected].id);
    assert.equal(ordered[0], source[selected]);
    assert.deepEqual(ordered.slice(1), original.filter((_, i) => i !== selected));
    assert.equal(new Set(ordered).size, source.length);
    assert.equal(ordered.slice(PAGE_SIZE * 2).length, 1);
    assert.deepEqual(source, original);
  }
});

test('未发布卷首回退至最新文章，空站无卷首', () => {
  assert.deepEqual(withFeaturedFirst([{ id: 'new' }], 'draft'), [{ id: 'new' }]);
  assert.deepEqual(withFeaturedFirst([], 'draft'), []);
});
