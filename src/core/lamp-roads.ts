// 道の灯。明かりの届いている所から、道に沿って街灯を直し、まわりの建物に明かりを届ける。大きな公園や城山のように、建物づたいに越えられない所を越える。
// 陣地の数には入らない。遠くまで続けて延ばせないので、街を広げる中心は、建物を直すことのままになる。画面には触れない。

import { divided } from './crossings.ts';
import { distance, toSegment, type Point } from './geo.ts';
import type { Road } from './map-file.ts';
import { lengthOf } from './rail-path.ts';
import { fittingKindOf, type Kind, type Size } from './repair/job.ts';
import { STOP_REACH } from './stops.ts';
import type { Territory } from './territory.ts';
import { BASE_REACH, type Town } from './town.ts';
import type { Route, Spot, WalkGraph } from './walk-graph.ts';
import { WORK_WP } from './works.ts';

/** 1本で延ばせる長さ（m） */
export const LAMP_LENGTH = 150;
/** 直した建物のまわりから、続けて延ばせる本数。その先へは、まわりの建物を直すと、また延ばせる。 */
export const LAMP_CHAIN = 2;
/** 街灯の修理の大きさ */
export const LAMP_SIZE: Size = 'small';
/** 仲間に頼むのにかかる作業力。道に沿ってする仕事なので、起動基地からの遠さは関係ない。 */
export const LAMP_WP = WORK_WP[LAMP_SIZE];
/** 目あての所までの道のりが、これより長ければ、道の灯を勧めない（m）。 */
const FARTHEST = LAMP_LENGTH * 4;
/** 道の灯の線から、これより近い所は、その道の上とみなす（m）。 */
const ON_ROAD = 1.5;
/** 線の座標を 0.1 m に丸めて、動くことのある長さ（m） */
const ROUNDING = 0.1;
/** 直せるかを、丸めた座標で確かめるときに見のがす差（m） */
const SLACK = 0.5;
/** 短すぎる道の灯は作らない（m）。 */
const SHORTEST = 12;

/** 直した道の灯の1本 */
export interface LampRoad {
  /** 問題を決めるのと、同じものかを見分けるのに使う名札 */
  readonly id: string;
  /** 道の曲がり角だけを並べた線。保存に使う。明かりに近い端から始まる。 */
  readonly corners: readonly Point[];
  /** 細かく区切った線 */
  readonly line: readonly Point[];
  readonly length: number;
}

/** 目あての所へ延ばす、次の1本 */
export interface LampPlan {
  readonly road: LampRoad;
  /** 目あての所まで、あと何本で届くか。この1本も数える。 */
  readonly hops: number;
  /** 途中の建物を直さなくても、続けて延ばして届くか */
  readonly isInReach: boolean;
}

const rounded = (value: number) => Math.round(value * 10) / 10;

/** 曲がり角の並びから、道の灯を作る。 */
export function lampRoad(points: readonly Point[]): LampRoad {
  const corners = points.map(({ x, y }) => ({ x: rounded(x), y: rounded(y) })).filter((point, i, all) => i === 0 || distance(point, all[i - 1]!) > 0.05);
  const [start, end] = [corners[0]!, corners.at(-1)!];
  return { id: `lamp/${start.x},${start.y}/${end.x},${end.y}`, corners, line: divided(corners), length: lengthOf(corners) };
}

export const lampKind = ({ id }: Pick<LampRoad, 'id'>): Kind => fittingKindOf(id);

/** 点が、直した建物、橋、バス停か、動いている起動基地の明かりの中にあるか。slack は、丸めた座標で確かめるときに見のがす差（m）。 */
function isByLight(town: Town, { isAwake, reach, repaired, litCrossings, litStops }: Territory, point: Point, slack: number): boolean {
  return (isAwake && distance(point, town.base) <= BASE_REACH + slack)
    || town.at(point, reach + slack, (building) => repaired.has(building)) !== null
    || [...litStops].some((stop) => town.stops[stop]!.poles.some((pole) => distance(pole, point) <= STOP_REACH + slack))
    || [...litCrossings].some((crossing) => town.crossings[crossing]!.line.some((own) => distance(own, point) <= town.crossings[crossing]!.reach + slack));
}

const isOn = ({ corners }: LampRoad, point: Point) => corners.some((corner, i) => i > 0 && toSegment(point, corners[i - 1]!, corner).gap <= ON_ROAD);

/** 点から道の灯を延ばすとき、直した建物のまわりから数えて、もう何本を続けてきたか。明かりの届いていない所では Infinity。 */
function chainFrom(town: Town, territory: Territory, slack = 0): (point: Point) => number {
  const known: { road: LampRoad; chain: number }[] = [];
  const at = (point: Point) => (isByLight(town, territory, point, slack) ? 0 : Math.min(...known.filter(({ road }) => isOn(road, point)).map(({ chain }) => chain)));
  for (const road of territory.lamps) {
    // 延ばした先の建物を直してあれば、そこから数え直す
    const chain = isByLight(town, territory, road.corners.at(-1)!, 0) ? 0 : Math.min(LAMP_CHAIN, at(road.corners[0]!) + 1);
    known.push({ road, chain });
  }
  return at;
}

/** いま直せる道の灯か。明かりの届いている所から始まり、続けて延ばせる本数に収まっていること。 */
export const canLight = (town: Town, territory: Territory, road: LampRoad): boolean =>
  territory.isAwake && !territory.lamps.some(({ id }) => id === road.id) && chainFrom(town, territory, SLACK)(road.corners[0]!) < LAMP_CHAIN;

/**
 * 目あての建物か、道の上の所へ、明かりの届いている所から道を選んで延ばす、次の1本を求める。
 * もう明かりが届いているか、道がつながっていないか、遠すぎれば null。街灯を直していない橋は渡らない。
 * 前の道は明るいのに、建物の壁までは届いていないこともある。そのときは、少し離れた所から前の道まで、短い1本を延ばす。
 */
export function planLamps(town: Town, graph: WalkGraph, roads: readonly Pick<Road, 'bridgeName'>[], territory: Territory, target: number | Spot): LampPlan | null {
  if (!territory.isAwake) return null;
  const { reach, litCrossings } = territory;
  const spot = typeof target === 'number' ? graph.nearest(town.centerOf(target), 150) : target;
  const isNear = (point: Point) => typeof target !== 'number' || town.gapTo(target, point) <= reach - ROUNDING;
  // 前の道からも明かりが届かない、奥まった建物には、道の灯では届かない
  if (!spot || !isNear(spot)) return null;
  const lit = new Set([...litCrossings].map((crossing) => town.crossings[crossing]!.name));
  const chain = chainFrom(town, territory);
  const isAtDoor = typeof target === 'number' && !territory.open.has(target) && !territory.repaired.has(target) && chain(spot) < LAMP_CHAIN;
  const route = graph.fromNearest(spot, (point) => chain(point) < LAMP_CHAIN && (!isAtDoor || distance(point, spot) >= SHORTEST), (road) => roads[road]!.bridgeName === '' || lit.has(roads[road]!.bridgeName), FARTHEST);
  if (!route || (route.length < SHORTEST && typeof target !== 'number')) return null;
  let needed = Math.min(route.length, SHORTEST);
  while (needed < route.length && !isNear(graph.spotOn(route, needed))) needed = Math.min(route.length, needed + 3);
  const total = typeof target === 'number' ? needed : route.length;
  const hops = Math.max(1, Math.ceil(total / LAMP_LENGTH));
  const points = firstPart(graph, route, Math.min(total, LAMP_LENGTH));
  // 続けられる本数を使い切った道の灯に、重ねるだけになるなら出さない
  if (!isAtDoor && chain(points.at(-1)!) < Infinity) return null;
  return { road: lampRoad(points), hops, isInReach: chain(route.from) + hops <= LAMP_CHAIN };
}

function firstPart(graph: WalkGraph, route: Route, length: number): Point[] {
  return [...route.points.filter((_, i) => route.reached[i]! < length), graph.spotOn(route, length)];
}
