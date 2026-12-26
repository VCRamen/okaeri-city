// 公園の空のベンチの置き場所。元データにはないので、緑地を通る小道に沿って、いつも同じ所に置く。

import { distance, isInside, scatter, type Point } from './geo.ts';
import type { CityMap } from './map-file.ts';

export interface Bench extends Point {
  /** 座る人の向く先（長さ1）。ふだんは道のほう。城山公園では、園芸ロボットの日誌のとおり、天守のほう。 */
  readonly face: Point;
}

/** 小道の真ん中からの距離（m） */
const ASIDE = 2.1;

export function benchesIn(map: Pick<CityMap, 'roads' | 'nodes' | 'green' | 'labels'>): Bench[] {
  const keep = map.labels.find((label) => label.text === '松江城 天守');
  const castle = keep && map.green.find(([ring]) => isInside(keep, ring!));
  const benches: Bench[] = [];
  let seed = 0;
  let rest = 12;
  for (const { kind, nodes, isHidden, isBridge } of map.roads) {
    if (kind !== 'path' || isHidden || isBridge) continue;
    for (let i = 1; i < nodes.length; i++) {
      const [a, b] = [map.nodes[nodes[i - 1]!]!, map.nodes[nodes[i]!]!];
      const length = distance(a, b);
      for (; rest < length; rest += 34 + 20 * scatter(seed)) {
        const side = scatter(++seed + 0.2) < 0.5 ? -1 : 1;
        const [alongX, alongY] = [(b.x - a.x) / length, (b.y - a.y) / length];
        const at = { x: a.x + alongX * rest - alongY * side * ASIDE, y: a.y + alongY * rest + alongX * side * ASIDE };
        if (!map.green.some(([ring]) => isInside(at, ring!))) continue;
        const far = castle && isInside(at, castle[0]!) ? distance(at, keep) : 0;
        benches.push({ ...at, face: keep && far > 30 ? { x: (keep.x - at.x) / far, y: (keep.y - at.y) / far } : { x: alongY * side, y: -alongX * side } });
      }
      rest -= length;
    }
  }
  return benches;
}
