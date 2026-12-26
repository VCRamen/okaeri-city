// 平面の座標計算。単位はメートル。x は東、y は南へ増え、原点は遊ぶ範囲の北西の角。

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** 輪や線の頂点を x, y, x, y … と並べたもの。 */
export type Coords = ArrayLike<number>;

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** 点が輪の内側にあるか。輪の始点を最後に繰り返していなくてもよい。 */
export function isInside(point: Point, ring: Coords): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i]!;
    const yi = ring[i + 1]!;
    const xj = ring[j]!;
    const yj = ring[j + 1]!;
    if (yi > point.y !== yj > point.y && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 点から線分 a–b までの距離と、いちばん近い点の a からの割合（0〜1）。 */
export function toSegment(point: Point, a: Point, b: Point): { gap: number; ratio: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const squared = dx * dx + dy * dy;
  const ratio = squared > 0 ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared)) : 0;
  return { gap: Math.hypot(point.x - a.x - dx * ratio, point.y - a.y - dy * ratio), ratio };
}

/** 線分 a–b が、輪の縁と交わるか。 */
export function crosses(a: Point, b: Point, ring: Coords): boolean {
  const side = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) > 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const c = { x: ring[j]!, y: ring[j + 1]! };
    const d = { x: ring[i]!, y: ring[i + 1]! };
    if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return true;
  }
  return false;
}

/** 番号から決まる 0〜1 の値。毎回同じ結果になる、ばらつきのもと。 */
export function scatter(n: number): number {
  const value = Math.sin(n * 12.9898) * 43758.5453;
  return value - Math.floor(value);
}

/** 輪の面積（平方メートル）。 */
export function area(ring: Coords): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    sum += ring[j]! * ring[i + 1]! - ring[i]! * ring[j + 1]!;
  }
  return Math.abs(sum) / 2;
}

/** 頂点がすべて収まる、いちばん小さな四角 */
export function bounds(coords: Coords): Box {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let i = 0; i < coords.length; i += 2) {
    box.left = Math.min(box.left, coords[i]!);
    box.right = Math.max(box.right, coords[i]!);
    box.top = Math.min(box.top, coords[i + 1]!);
    box.bottom = Math.max(box.bottom, coords[i + 1]!);
  }
  return box;
}

/** 頂点の平均。建物の明かりの中心や、地区の判定に使う。 */
export function middle(ring: Coords): Point {
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length; i += 2) {
    x += ring[i]!;
    y += ring[i + 1]!;
  }
  const count = ring.length / 2;
  return { x: x / count, y: y / count };
}

/** 点から壁までの距離。輪の中なら 0。 */
export function toWall(point: Point, ring: Coords): number {
  if (isInside(point, ring)) return 0;
  let gap = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) gap = Math.min(gap, toSegment(point, { x: ring[j]!, y: ring[j + 1]! }, { x: ring[i]!, y: ring[i + 1]! }).gap);
  return gap;
}
