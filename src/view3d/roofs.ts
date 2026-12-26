// 家の屋根の形。建物の輪郭を、くの字の角で四角に切り分けて、それぞれに瓦屋根をかける。

import type { Coords, Point } from '../core/geo.ts';

/** 向きの付いた四角。a は長いほうの辺の半分、b は短いほうの辺の半分（m）。u は長い辺の向き。 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly ux: number;
  readonly uy: number;
  readonly a: number;
  readonly b: number;
}

/** これだけ四角に近ければ、もう切り分けない。 */
const ENOUGH = 0.88;
/** 切り分けたあとの、いちばん小さな辺（m）。これより細い切れ端は作らない。 */
const THIN = 1.2;

type Ring = readonly Point[];

const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
/** 向きの付いた面積。y が下へ増える座標で、時計回りなら正。 */
const signed = (ring: Ring) => ring.reduce((sum, p, i) => sum + cross({ x: 0, y: 0 }, p, ring[(i + 1) % ring.length]!), 0) / 2;

export const toPoints = (ring: Coords): Point[] => Array.from({ length: ring.length / 2 }, (_, i) => ({ x: ring[2 * i]!, y: ring[2 * i + 1]! }));

/** ほとんど一直線に並んだ角と、重なった角を取り除く。 */
export function tidy(ring: Ring): Point[] {
  let points = [...ring];
  for (let i = 0; i < points.length && points.length > 3; ) {
    const [before, here, after] = [points.at(i - 1)!, points[i]!, points[(i + 1) % points.length]!];
    const width = Math.hypot(after.x - before.x, after.y - before.y);
    const isFlat = Math.hypot(here.x - before.x, here.y - before.y) < 0.15 || (width > 0 && Math.abs(cross(before, here, after)) / width < 0.12);
    if (isFlat) points = points.filter((_, k) => k !== i);
    else i++;
  }
  return points;
}

/** 輪郭を囲む、いちばん小さな四角 */
export function boxAround(ring: Ring): Rect {
  let best: Rect | null = null;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length < 0.01) return;
    const [ux, uy] = [(q.x - p.x) / length, (q.y - p.y) / length];
    let [low, high, near, far] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const { x, y } of ring) {
      const [along, across] = [x * ux + y * uy, -x * uy + y * ux];
      [low, high, near, far] = [Math.min(low, along), Math.max(high, along), Math.min(near, across), Math.max(far, across)];
    }
    const [a, b, along, across] = [(high - low) / 2, (far - near) / 2, (low + high) / 2, (near + far) / 2];
    if (best && best.a * best.b <= a * b) return;
    const center = { x: along * ux - across * uy, y: along * uy + across * ux };
    best = a >= b ? { ...center, ux, uy, a, b } : { ...center, ux: -uy, uy: ux, a: b, b: a };
  });
  return best ?? { x: ring[0]!.x, y: ring[0]!.y, ux: 1, uy: 0, a: 0, b: 0 };
}

const fill = (ring: Ring, { a, b }: Rect) => (a * b > 0 ? Math.abs(signed(ring)) / (4 * a * b) : 1);

/** 点から向き (dx, dy) へ伸ばした線が、最初に当たる辺と、その点。隣り合う辺は飛ばす。 */
function firstHit(ring: Ring, from: number, dx: number, dy: number): { edge: number; at: Point } | null {
  const start = ring[from]!;
  let nearest = Infinity;
  let edge = -1;
  ring.forEach((p, i) => {
    const next = (i + 1) % ring.length;
    if (i === from || next === from) return;
    const [ex, ey] = [ring[next]!.x - p.x, ring[next]!.y - p.y];
    const slope = dx * ey - dy * ex;
    if (Math.abs(slope) < 1e-9) return;
    const t = ((p.x - start.x) * ey - (p.y - start.y) * ex) / slope;
    const s = ((p.x - start.x) * dy - (p.y - start.y) * dx) / slope;
    if (t > 0.05 && s >= -1e-6 && s <= 1 + 1e-6 && t < nearest) [nearest, edge] = [t, i];
  });
  return edge < 0 ? null : { edge, at: { x: start.x + dx * nearest, y: start.y + dy * nearest } };
}

/** 角 from と、辺 edge の上の点で、輪郭を2つに切る。 */
function cut(ring: Ring, from: number, edge: number, at: Point): [Point[], Point[]] {
  const size = ring.length;
  const walk = (first: number, last: number) => {
    const points: Point[] = [];
    for (let i = first; ; i = (i + 1) % size) {
      points.push(ring[i]!);
      if (i === last) return points;
    }
  };
  return [tidy([...walk(from, edge), at]), tidy([at, ...walk((edge + 1) % size, from)])];
}

/** へこんだ角から壁を延ばして切り、2つの四角がいちばん無駄なく収まる切り方を選ぶ。 */
function split(ring: Ring): [Point[], Point[]] | null {
  const turn = Math.sign(signed(ring));
  let best: [Point[], Point[]] | null = null;
  let least = Infinity;
  ring.forEach((here, i) => {
    const [before, after] = [ring.at(i - 1)!, ring[(i + 1) % ring.length]!];
    if (cross(before, here, after) * turn >= 0) return;
    for (const from of [before, after]) {
      const length = Math.hypot(here.x - from.x, here.y - from.y);
      const hit = firstHit(ring, i, (here.x - from.x) / length, (here.y - from.y) / length);
      if (!hit) continue;
      const parts = cut(ring, i, hit.edge, hit.at);
      if (parts.some((part) => part.length < 3)) continue;
      const boxes = parts.map(boxAround);
      if (boxes.some(({ b }) => b < THIN / 2)) continue;
      const size = boxes.reduce((sum, { a, b }) => sum + a * b, 0);
      if (size < least) [least, best] = [size, parts];
    }
  });
  return best;
}

/** 屋根をかける四角。輪郭がほぼ四角なら1つ、くの字やコの字なら、いくつかに分かれる。 */
export function roofRects(ring: Coords, depth = 3): Rect[] {
  const divide = (points: Ring, rest: number): Rect[] => {
    const box = boxAround(points);
    if (rest === 0 || fill(points, box) >= ENOUGH) return [box];
    const parts = split(points);
    return parts ? parts.flatMap((part) => divide(part, rest - 1)) : [box];
  };
  return divide(tidy(toPoints(ring)), depth).filter(({ b }) => b > 0.4);
}
