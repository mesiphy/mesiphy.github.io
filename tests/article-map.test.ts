import test from 'node:test';
import assert from 'node:assert/strict';
import { inSeriesOrder, mapLabel, relatedGroups, type MapArticle } from '../src/lib/article-map.ts';

function article(id: string, tags: string[], order?: number): MapArticle {
  return {
    id, label: id, title: id, href: '/posts/' + id + '/', tags,
    series: order === undefined ? undefined : '工业革命启示录',
    seriesOrder: order,
  };
}

test('只连接真实共同标签，一篇只显示一次，保留所有共同标签', () => {
  const root = article('甲', ['系统与反馈', '人的边界']);
  const peer = article('乙', ['人的边界', '系统与反馈']);
  const other = article('丙', ['经典重读']);
  const end = article('丁', ['人的边界']);
  const result = relatedGroups(root, [root, peer, other, end]);
  assert.deepEqual(result.map(group => group.label), root.tags);
  assert.deepEqual(result.flatMap(group => group.items.map(item => item.post.id)), ['乙', '丁']);
  assert.deepEqual(result[0].items[0].shared, root.tags);
  assert.deepEqual(relatedGroups(other, [root, other]), []);
});

test('系列在索引与连线中都按篇序排列，优先于共同标签，不改原始顺序', () => {
  const first = article('总论', ['技术周期'], 1);
  const second = article('蒸汽', ['历史与变迁'], 2);
  const third = article('电气', ['技术周期'], 3);
  const other = article('另文', ['技术周期']);
  const posts = [third, other, first, second];
  assert.deepEqual(inSeriesOrder(posts), [first, second, third, other]);
  assert.deepEqual(posts, [third, other, first, second]);
  const groups = relatedGroups(first, posts);
  assert.deepEqual(groups.map(group => group.label), ['同一系列', '技术周期']);
  assert.deepEqual(groups[0].items.map(item => item.post), [second, third]);
  assert.equal(groups[1].items[0].post, other);
});

test('图中短题保留系列主题，未策展的文章也有可读题名', () => {
  assert.equal(mapLabel('长题名：副题', '短题'), '短题');
  assert.equal(mapLabel('工业革命启示录（一）：蒸汽时代——工厂制的形成与扩展'), '工业革命 · 蒸汽时代');
  assert.equal(mapLabel('一般标题：详细说明'), '一般标题');
  assert.equal(mapLabel('一篇新作'), '一篇新作');
});
