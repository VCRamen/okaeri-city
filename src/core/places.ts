// 道の上の位置を、地名で言い表す。

import { distance, isInside, type Point } from './geo.ts';
import type { CityMap } from './map-file.ts';
import type { Route, Spot, WalkGraph } from './walk-graph.ts';

export interface Whereabouts {
  /** 地区の名前。地区の外なら空。 */
  district: string;
  /** いちばん近い町名 */
  town: string;
  /** 歩いている道の名前。名前のない道なら空。 */
  road: string;
  /** 渡っている橋の名前。橋の上でなければ空。 */
  bridge: string;
}

export function whereabouts(map: CityMap, graph: WalkGraph, spot: Spot): Whereabouts {
  const road = map.roads[graph.edges[spot.edge]!.road]!;
  return {
    district: map.districts.find(({ ring }) => isInside(spot, ring))?.name ?? '',
    town: nearestTown(map, spot),
    road: road.name,
    bridge: road.bridgeName,
  };
}

function nearestTown(map: CityMap, point: Point): string {
  let nearest = '';
  let shortest = Infinity;
  for (const label of map.labels) {
    if (label.kind !== 'town') continue;
    const gap = distance(label, point);
    if (gap < shortest) {
      shortest = gap;
      nearest = label.text;
    }
  }
  return nearest;
}

/** 経路で渡る橋の名前を、渡る順に並べる。 */
export function bridgesOn(map: CityMap, graph: WalkGraph, route: Route): string[] {
  const names = route.edges.map((edge) => map.roads[graph.edges[edge]!.road]!.bridgeName).filter((name) => name !== '');
  return names.filter((name, i) => name !== names[i - 1]);
}
