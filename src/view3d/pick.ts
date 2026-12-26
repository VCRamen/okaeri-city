// 画面で指した先の建物を探す。建物を、壁のまっすぐ立った柱とみなして、視線が最初に当たるものを選ぶ。

import { bounds, isInside, type Box, type Coords } from '../core/geo.ts';
import type { Ray } from './camera3.ts';

export interface Pillar {
  readonly ring: Coords;
  /** 足元と、てっぺんの高さ（m） */
  readonly bottom: number;
  readonly top: number;
}

export class Pillars {
  private readonly pillars: readonly Pillar[];
  private readonly boxes: readonly Box[];

  constructor(pillars: readonly Pillar[]) {
    this.pillars = pillars;
    this.boxes = pillars.map(({ ring }) => bounds(ring));
  }

  /** 視線が最初に当たる柱の番号。どれにも当たらなければ null。limit は、調べる長さ（toward の何倍か）。 */
  first(ray: Ray, limit = Infinity): number | null {
    let nearest: number | null = null;
    let shortest = limit;
    this.pillars.forEach((pillar, i) => {
      const at = reach(ray, pillar, this.boxes[i]!, shortest);
      if (at < shortest) [nearest, shortest] = [i, at];
    });
    return nearest;
  }
}

/** 視線が柱に入るまでの長さ（toward の何倍か）。limit までに当たらなければ Infinity。 */
function reach({ from, toward }: Ray, { ring, bottom, top }: Pillar, box: Box, limit: number): number {
  let start = 0;
  let end = limit;
  for (const [position, speed, low, high] of [[from.z, toward.z, bottom, top], [from.x, toward.x, box.left, box.right], [from.y, toward.y, box.top, box.bottom]] as const) {
    if (Math.abs(speed) < 1e-12) {
      if (position < low || position > high) return Infinity;
      continue;
    }
    const [a, b] = [(low - position) / speed, (high - position) / speed];
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
    if (start > end) return Infinity;
  }
  // 屋根から入るとき。壁から入るときは、いちばん手前の壁を探す
  if (isInside({ x: from.x + toward.x * start, y: from.y + toward.y * start }, ring)) return start;
  let first = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [dx, dy] = [ring[i]! - ring[j]!, ring[i + 1]! - ring[j + 1]!];
    const [cx, cy] = [ring[j]! - from.x, ring[j + 1]! - from.y];
    const cross = toward.x * dy - toward.y * dx;
    if (Math.abs(cross) < 1e-12) continue;
    const at = (cx * dy - cy * dx) / cross;
    const along = (cx * toward.y - cy * toward.x) / cross;
    if (along >= 0 && along <= 1 && at >= start && at <= end) first = Math.min(first, at);
  }
  return first;
}
