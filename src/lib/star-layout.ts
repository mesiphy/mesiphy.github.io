/** 图上坐标以宽版 1350 和窄版 348 为基准。标题放在折线外侧。 */
type Slot = [x: number, y: number, side: 'top' | 'bottom' | 'left' | 'right', offset?: number];
type Plate = { center: [number, number]; slots: Slot[] };

const wide: Plate[] = [
  {
    center: [355, 307],
    slots: [
      [438, 163, 'top', 38], [527, 279, 'right'], [475, 438, 'bottom', 60],
      [327, 496, 'bottom'], [197, 432, 'left'], [160, 292, 'left'], [262, 166, 'top', -59],
    ],
  },
  {
    center: [914, 159],
    slots: [[1128, 114, 'top', 58], [905, 308, 'bottom', 12], [706, 114, 'top']],
  },
  {
    center: [970, 451],
    slots: [[1149, 455, 'top', 61], [955, 568, 'bottom'], [775, 452, 'top', -36]],
  },
];

const narrow: Plate[] = [
  {
    center: [166, 117],
    slots: [
      [223, 56, 'top', 25], [240, 108, 'right'], [237, 166, 'right'],
      [161, 205, 'bottom'], [91, 164, 'left'], [89, 109, 'left'], [107, 56, 'top', -32],
    ],
  },
  { center: [174, 325], slots: [[293, 297, 'top', -43], [174, 392, 'bottom'], [50, 297, 'top', 10]] },
  { center: [174, 502], slots: [[293, 475, 'top', -13], [174, 570, 'bottom'], [50, 475, 'top', 10]] },
];

interface Group { nodes: { post: { id: string }; label: string }[] }
type Bounds = [left: number, top: number, right: number, bottom: number];

function labelBounds([x, y, side, offset = 0]: Slot, label: string, size: number): Bounds {
  const width = Math.min([...label].length, 13) * size;
  const left = x + offset - width / 2;
  if (side === 'top') return [left, y - size * 2.4, left + width, y - size * .6];
  if (side === 'bottom') return [left, y + size * .6, left + width, y + size * 2.4];
  const start = side === 'left' ? x - width - size : x + size;
  return [start, y - size * .85, start + width, y + size * .85];
}

export function starLayout(groups: Group[], compact = false) {
  const width = compact ? 348 : 1350;
  const plates = compact ? narrow : wide;
  const row = compact ? 56 : 74;
  const points = new Map<string, Slot>();
  const bounds: Bounds[] = [];
  const size = compact ? 14 : 20;
  // 宽版左、右列各自向下让位，窄版三栏在同一列累计增高。
  const extraByColumn = [0, 0];
  const sectors = groups.map(({ nodes }, i) => {
    const { slots, center } = plates[i];
    const overflow = Math.max(0, nodes.length - slots.length);
    const column = compact || i === 0 ? 0 : 1;
    extraByColumn[column] += overflow * row;
    const shift = extraByColumn[column];
    const [cx, cy] = center;
    const half = compact ? 36 : 67;
    bounds.push([cx - half, cy + shift - half, cx + half, cy + shift + half]);
    const path = nodes.map(({ post, label }, j) => {
      const k = j - overflow;
      let seat: Slot;
      if (k < 0) {
        const x = slots[0][0] + (k % 2 === 0 ? 0 : -row);
        seat = [x, slots[0][1] + shift + k * row, 'top'];
      } else {
        const idx = nodes.length < slots.length && nodes.length > 1
          ? Math.round(j * (slots.length - 1) / (nodes.length - 1)) : k;
        const [x, y, side, offset] = slots[idx];
        seat = [x, y + shift, side, offset];
      }
      points.set(post.id, seat);
      bounds.push(labelBounds(seat, label, size));
      return seat[0] + ',' + seat[1];
    });
    return { x: cx, y: cy + shift, path: path.length > 1 ? path.join(' ') : '' };
  });
  const height = (compact ? 630 : 655) + Math.max(...extraByColumn);
  const get = (id: string) => points.get(id)!;
  // 构建时试算不同弧度，优先选择避开篇名和栏目名的浅弧。
  function bridge(from: string, to: string) {
    const start = get(from), end = get(to);
    const [x, y] = start;
    const [tx, ty] = end;
    const dx = tx - x, dy = ty - y;
    const others = [...points.values()].filter(p => p !== start && p !== end);
    let best = Infinity, path = '';
    for (const bend of [.14, -.14, .26, -.26, .36, -.36, .06, -.06, .5, -.5, .65, -.65]) {
      const cx = Math.round((x + tx) / 2 + dy * bend);
      const cy = Math.round((y + ty) / 2 - dx * bend);
      let cost = 0;
      for (let i = 1; i < 56 && cost < best; i++) {
        const t = i / 56, u = 1 - t;
        const px = u * u * x + 2 * t * u * cx + t * t * tx;
        const py = u * u * y + 2 * t * u * cy + t * t * ty;
        if (px < 3 || py < 3 || px > width - 3 || py > height - 3) cost += 100;
        if (bounds.some(([l, top, r, b]) => px > l && px < r && py > top && py < b)) cost++;
        // 穿过其他星点会让读者误认两篇文章有关联。
        if (others.some(([ox, oy]) => (px - ox) ** 2 + (py - oy) ** 2 < size ** 2)) cost += 5;
      }
      if (cost < best) {
        best = cost;
        path = 'M' + x + ' ' + y + 'Q' + cx + ' ' + cy + ' ' + tx + ' ' + ty;
      }
      if (best === 0) break;
    }
    return path;
  }
  return { width, height, sectors, get, bridge };
}
