// 川と湖にかかる長い橋。水面から少し持ち上げて、ゆるい弧を描かせる。短い橋は、道と同じ高さのままにする。

import type { Point } from '../core/geo.ts';
import type { CityMap, Road } from '../core/map-file.ts';

/** これより長い橋だけを、弧にする（m） */
const LONG = 60;
/** 橋の真ん中の高さの、長さに対する割合と上限（m） */
const RISE = { ratio: 0.024, max: 7 };

interface Arch {
  readonly from: Point;
  /** 渡る向き（長さ1）と、橋の長さ（m） */
  readonly u: Point;
  readonly length: number;
  readonly rise: number;
  readonly roads: readonly { readonly road: Road; readonly line: readonly Point[] }[];
}

const lengthOf = (line: readonly Point[]) => line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - line[i]!.x, p.y - line[i]!.y), 0);

export class Bridges {
  readonly arches: readonly Arch[];
  private readonly raised: ReadonlySet<Road>;

  constructor(map: Pick<CityMap, 'roads' | 'nodes'>) {
    // 上下線や歩道は別々の道になっているので、名前でまとめて、同じ弧に乗せる
    const groups = new Map<string, { road: Road; line: Point[] }[]>();
    map.roads.forEach((road, i) => {
      if (!road.isBridge || road.isHidden) return;
      const key = road.bridgeName || `road-${i}`;
      groups.set(key, [...(groups.get(key) ?? []), { road, line: road.nodes.map((n) => map.nodes[n]!) }]);
    });
    this.arches = [...groups.values()].flatMap((roads): Arch[] => {
      const { line } = roads.reduce((best, other) => (lengthOf(other.line) > lengthOf(best.line) ? other : best));
      const [from, to] = [line[0]!, line.at(-1)!];
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      if (length < LONG) return [];
      return [{ from, u: { x: (to.x - from.x) / length, y: (to.y - from.y) / length }, length, rise: Math.min(RISE.max, length * RISE.ratio), roads }];
    });
    this.raised = new Set(this.arches.flatMap(({ roads }) => roads.map(({ road }) => road)));
  }

  /** 弧に乗せた道か。平らな道として描くと、水面に二重に見える。 */
  isRaised(road: Road): boolean {
    return this.raised.has(road);
  }

  /** 弧の上での、路面の高さ（m） */
  heightOn({ from, u, length, rise }: Arch, point: Point): number {
    const along = ((point.x - from.x) * u.x + (point.y - from.y) * u.y) / length;
    if (along <= 0 || along >= 1) return 0;
    return rise * Math.sin(Math.PI * along) ** 0.8;
  }

  /** その地点の路面の高さ。橋の上でなければ 0。 */
  at(point: Point): number {
    let highest = 0;
    for (const arch of this.arches) {
      const { from, u, length, roads } = arch;
      const across = Math.abs(-(point.x - from.x) * u.y + (point.y - from.y) * u.x);
      const along = (point.x - from.x) * u.x + (point.y - from.y) * u.y;
      if (along < 0 || along > length || across > 60) continue;
      const isOnRoad = roads.some(({ line }) => line.some((b, i) => {
        if (i === 0) return false;
        const a = line[i - 1]!;
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const t = Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t) < 8;
      }));
      if (isOnRoad) highest = Math.max(highest, this.heightOn(arch, point));
    }
    return highest;
  }
}
