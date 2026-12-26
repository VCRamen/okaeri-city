// バスの走る道筋。路線の情報は使わず、地図の車道の上の、いちばん短い道のりを走らせる。

import type { Point } from './geo.ts';
import type { CityMap } from './map-file.ts';
import { isDriven, type Stop } from './stops.ts';
import { WalkGraph, type Spot } from './walk-graph.ts';

/** バス停の標識から、バスの止まる道までの距離の上限（m） */
const TO_ROAD = 60;
/** 走る速さ（m/秒）と、乗っている時間の下限と上限（秒）。遠くへは、上限の時間で着くように急ぐ。 */
const SPEED = 90;
const SECONDS = { least: 2.6, most: 6 };

export const busSeconds = (length: number): number => Math.min(SECONDS.most, Math.max(SECONDS.least, length / SPEED));

export class BusRoads {
  private readonly graph: WalkGraph;

  constructor(map: Pick<CityMap, 'nodes' | 'roads'>) {
    this.graph = new WalkGraph({ nodes: map.nodes, roads: map.roads.filter((road) => isDriven(road)).map((road) => ({ ...road, isWalkable: true })) });
  }

  /** from から to までの道筋。標識がいくつもあるときは、いちばん短くなる組で結ぶ。車道がつながっていなければ、まっすぐ結ぶ。 */
  between(from: Stop, to: Stop): Point[] {
    const spotsOf = ({ poles }: Stop) => poles.map((pole) => this.graph.nearest(pole, TO_ROAD)).filter((spot): spot is Spot => spot !== null);
    const ends = spotsOf(to);
    const routes = spotsOf(from).flatMap((start) => ends.map((end) => this.graph.route(start, end))).filter((route) => route !== null && route.length > 0);
    const best = routes.sort((a, b) => a!.length - b!.length)[0];
    return best ? [...best.points] : [from.center, to.center];
  }
}
