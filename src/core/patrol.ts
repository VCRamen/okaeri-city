// 復興した地区を巡回する保守ロボット。次に歩く道を選ぶ。画面には触れない。

import { distance, isInside, scatter } from './geo.ts';
import type { District } from './map-file.ts';
import type { Route, Spot, WalkGraph } from './walk-graph.ts';

/** 1回に歩く先までの、直線の距離（m） */
const ROUND = [90, 420] as const;

export class Beat {
  private readonly graph: WalkGraph;
  private readonly district: District;
  private readonly spots: readonly Spot[];

  constructor(graph: WalkGraph, district: District) {
    this.graph = graph;
    this.district = district;
    this.spots = graph.walkableNodes.map((node) => graph.spotAtNode(node)).filter((spot) => isInside(spot, district.ring));
  }

  /** 巡回を始める場所。seed ごとに違う。 */
  startAt(seed: number): Spot {
    return this.pick(this.spots, seed);
  }

  /** 地区から出ずに歩いて行ける次の道。見つからなければ null。 */
  next(from: Spot, seed: number): Route | null {
    const near = this.spots.filter((spot) => {
      const far = distance(spot, from);
      return far > ROUND[0] && far < ROUND[1];
    });
    if (near.length === 0) return null;
    for (let i = 0; i < 8; i++) {
      const route = this.graph.route(from, this.pick(near, seed + i * 0.37));
      if (route && route.points.every((point) => isInside(point, this.district.ring))) return route;
    }
    return null;
  }

  private pick(spots: readonly Spot[], seed: number): Spot {
    return spots[Math.floor(scatter(seed) * spots.length)]!;
  }
}
