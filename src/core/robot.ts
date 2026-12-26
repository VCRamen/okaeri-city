// 主人公機の位置と移動。経過時間を受け取り、次の状態を返す。画面には触れない。

import type { Route, Spot, WalkGraph } from './walk-graph.ts';

/** 地図上の速さ（m/秒） */
export const WALK_SPEED = 10;

export interface Robot {
  readonly spot: Spot;
  /** 歩いている経路と、そこまでに進んだ距離。止まっているときは null。 */
  readonly walk: { readonly route: Route; readonly walked: number } | null;
}

export function depart(robot: Robot, route: Route): Robot {
  return { spot: robot.spot, walk: route.length > 0 ? { route, walked: 0 } : null };
}

export function advance(graph: WalkGraph, robot: Robot, seconds: number): Robot {
  if (!robot.walk) return robot;
  const { route } = robot.walk;
  const walked = robot.walk.walked + seconds * WALK_SPEED;
  if (walked >= route.length) return { spot: route.to, walk: null };
  return { spot: graph.spotOn(route, walked), walk: { route, walked } };
}
