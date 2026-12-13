import assert from 'node:assert/strict';
import test from 'node:test';
import { starLayout } from '../src/lib/star-layout.ts';

function groups(counts: number[]) {
  return counts.map((count, i) => ({
    nodes: Array.from({ length: count }, (_, j) => ({ label: '一篇文章', post: { id: i + '-' + j } })),
  }));
}

test('宽窄两版都保留所有文章，栏目空缺和新文章不会让星点超出画布', () => {
  for (const counts of [[0, 0, 0], [1, 0, 2], [7, 3, 3], [8, 4, 3], [10, 9, 12]]) {
    const sections = groups(counts);
    for (const compact of [false, true]) {
      const { width, height, sectors, get } = starLayout(sections, compact);
      const positions = new Set<string>();
      for (const [i, section] of sections.entries()) {
        const line = section.nodes.map(({ post }) => {
          const [x, y] = get(post.id);
          assert.ok(x > 0 && x < width && y > 0 && y < height);
          const position = [x, y].join(',');
          assert.ok(!positions.has(position));
          positions.add(position);
          return position;
        });
        assert.equal(sectors[i].path, line.length > 1 ? line.join(' ') : '');
      }
    }
  }
});

test('栏目只剩两篇时占用折线两端，换文章 ID 不改变星位', () => {
  for (const compact of [false, true]) {
    const full = starLayout(groups([7, 3, 3]), compact);
    const pair = groups([2, 0, 0]);
    pair[0].nodes[0].post.id = 'newest';
    const sparse = starLayout(pair, compact);
    assert.deepEqual(sparse.get('newest'), full.get('0-0'));
    assert.deepEqual(sparse.get('0-1'), full.get('0-6'));
    assert.equal(sparse.sectors.length, 3);
  }
});

test('文章增加时宽版按较长一列增高，窄版累计下移后续栏目', () => {
  const sections = groups([9, 4, 3]);
  const wide = starLayout(sections);
  const narrow = starLayout(sections, true);
  assert.equal(wide.height, 655 + 2 * 74);
  assert.deepEqual(wide.sectors.map(s => s.y), [307 + 2 * 74, 159 + 74, 451 + 74]);
  assert.equal(narrow.height, 630 + 3 * 56);
  assert.deepEqual(narrow.sectors.map(s => s.y), [117 + 2 * 56, 325 + 3 * 56, 502 + 3 * 56]);
  assert.equal(starLayout(groups([7, 4, 5])).height, 655 + 3 * 74);
});

test('跨栏曲线起讫点对应两篇文章，重复生成的路径一致', () => {
  const sections = groups([7, 3, 3]);
  for (const compact of [false, true]) {
    const { get, bridge } = starLayout(sections, compact);
    const other = starLayout(sections, compact);
    for (const { post: from } of sections[0].nodes) {
      for (const { post: to } of sections[2].nodes) {
        const path = bridge(from.id, to.id);
        assert.equal(path, other.bridge(from.id, to.id));
        const coords = path.match(/-?\d+/g)!.map(Number);
        assert.deepEqual(coords.slice(0, 2), get(from.id).slice(0, 2));
        assert.deepEqual(coords.slice(-2), get(to.id).slice(0, 2));
      }
    }
  }
});
