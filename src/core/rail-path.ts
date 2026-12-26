// 地図の線路をたどって、駅から隣の駅のほうへ延びる1本の道筋を作る。車両を走らせる位置も、ここで求める。

import { distance, type Coords, type Point } from './geo.ts';

const keyOf = ({ x, y }: Point) => `${x},${y}`;

/** 線路の上で、start にいちばん近い点から、goal にいちばん近い点までの、いちばん短い道筋。 */
export function railPath(rails: readonly Coords[], start: Point, goal: Point): Point[] {
  const spots = new Map<string, Point>();
  const links = new Map<string, Set<string>>();
  for (const rail of rails) {
    let before: string | null = null;
    for (let i = 0; i < rail.length; i += 2) {
      const spot = { x: rail[i]!, y: rail[i + 1]! };
      const key = keyOf(spot);
      if (!spots.has(key)) {
        spots.set(key, spot);
        links.set(key, new Set());
      }
      if (before !== null && before !== key) {
        links.get(before)!.add(key);
        links.get(key)!.add(before);
      }
      before = key;
    }
  }
  const nearest = (point: Point, keys: Iterable<string>) => [...keys].reduce((best, key) => (distance(spots.get(key)!, point) < distance(spots.get(best)!, point) ? key : best));
  const from = nearest(start, spots.keys());
  const far = new Map([[from, 0]]);
  const back = new Map<string, string>();
  const open = new Set([from]);
  while (open.size > 0) {
    const here = [...open].reduce((best, key) => (far.get(key)! < far.get(best)! ? key : best));
    open.delete(here);
    for (const next of links.get(here)!) {
      const length = far.get(here)! + distance(spots.get(here)!, spots.get(next)!);
      if (length >= (far.get(next) ?? Infinity)) continue;
      far.set(next, length);
      back.set(next, here);
      open.add(next);
    }
  }
  // 駅の構内でつながっていない線路には、たどり着けないことがある。着ける中で、いちばん近い所まで延ばす
  const path = [nearest(goal, far.keys())];
  while (back.has(path[0]!)) path.unshift(back.get(path[0]!)!);
  return path.map((key) => spots.get(key)!);
}

export const lengthOf = (path: readonly Point[]): number => path.slice(1).reduce((sum, point, i) => sum + distance(path[i]!, point), 0);

/** 始まりから far メートル進んだ所と、そこでの進む向き（長さ1）。端を越えたら、端で止まる。 */
export function alongPath(path: readonly Point[], far: number): { readonly at: Point; readonly heading: Point } {
  let left = Math.max(0, far);
  for (let i = 1; ; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const length = distance(a, b);
    if (left <= length || i === path.length - 1) {
      const t = Math.min(1, left / length);
      return { at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, heading: { x: (b.x - a.x) / length, y: (b.y - a.y) / length } };
    }
    left -= length;
  }
}

/** 道筋の、始まりから length メートルまで */
export function headOf(path: readonly Point[], length: number): Point[] {
  const end = Math.min(length, lengthOf(path));
  const head: Point[] = [];
  let far = 0;
  for (const [i, point] of path.entries()) {
    far += i === 0 ? 0 : distance(path[i - 1]!, point);
    if (far >= end - 0.01) break;
    head.push(point);
  }
  return [...head, alongPath(path, end).at];
}

/** 道筋を、同じ長さの count 個に分ける。 */
export function cutPath(path: readonly Point[], count: number): Point[][] {
  const whole = lengthOf(path);
  const parts: Point[][] = [];
  let far = 0;
  const marks = path.map((point, i) => ({ point, far: (far += i === 0 ? 0 : distance(path[i - 1]!, point)) }));
  for (let k = 0; k < count; k++) {
    const [from, to] = [(whole * k) / count, (whole * (k + 1)) / count];
    parts.push([alongPath(path, from).at, ...marks.filter((mark) => mark.far > from + 0.01 && mark.far < to - 0.01).map(({ point }) => point), alongPath(path, to).at]);
  }
  return parts;
}
