// 街灯の位置。元データには街灯がほとんど入っていないので、道と堀の形から決める。

import { bounds, distance, isInside, toSegment, type Coords, type Point } from './geo.ts';
import { crossingsIn, isLong } from './crossings.ts';
import { stopsIn } from './stops.ts';
import type { CityMap, RoadKind } from './map-file.ts';
import type { Route } from './walk-graph.ts';

/** 光の届く半径（m）を持つ、小さな灯り */
export interface Light extends Point {
  readonly reach: number;
}

export interface Lamp extends Light {
  /** 地区の番号。Building.district と同じ数え方で、地区の外は 0。 */
  readonly district: number;
  /** 立っている道の区間。両端の頂点と、そこまでの長さ（m）。堀端の灯りにはない。 */
  readonly road: { readonly a: number; readonly b: number; readonly toA: number; readonly toB: number; readonly kind: RoadKind } | null;
  /** 柱の高さ（m）。省くと、道の広さから決める。 */
  readonly height?: number;
}

/** 道の種類ごとの、街灯の間隔、道の中心からの距離、光の届く半径（m） */
const ALONG_ROADS: Record<RoadKind, { spacing: number; aside: number; reach: number }> = {
  path: { spacing: 40, aside: 1.6, reach: 16 },
  service: { spacing: 52, aside: 2.2, reach: 16 },
  residential: { spacing: 40, aside: 3, reach: 21 },
  unclassified: { spacing: 38, aside: 3.4, reach: 22 },
  tertiary: { spacing: 34, aside: 4.6, reach: 25 },
  secondary: { spacing: 30, aside: 5.6, reach: 28 },
  primary: { spacing: 28, aside: 6.6, reach: 30 },
  trunk: { spacing: 28, aside: 7.6, reach: 32 },
};
const ALONG_MOAT = { spacing: 22, aside: 1.8, reach: 13 };
/** 橋の街灯。長い橋では、両側に並べる。 */
const ALONG_BRIDGE = { short: { spacing: 16, reach: 15, height: 3.6 }, long: { spacing: 27, reach: 24, height: 6 } };
const ALONG_CABLE = { spacing: 7, reach: 7 };
/** 上下線や側道の街灯がこれより近くに並んだら、広い道のほうだけを残す（m） */
const MIN_GAP = 15;

/** 線に沿って等間隔に取った点。left は、進む向きに対して左へ1 m進んだときの差。 */
function stepsAlong(line: readonly Point[], spacing: number): { at: Point; left: Point; index: number; along: number; rest: number }[] {
  const lengths = line.slice(1).map((point, i) => distance(line[i]!, point));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const count = Math.round(total / spacing);
  const steps = [];
  let index = 0;
  let before = 0;
  for (let i = 0; i < count; i++) {
    const target = ((i + 0.5) * total) / count;
    while (index < lengths.length - 1 && before + lengths[index]! < target) before += lengths[index++]!;
    const [a, b, length] = [line[index]!, line[index + 1]!, lengths[index]!];
    const along = target - before;
    const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    steps.push({ at: { x: a.x + dx * along, y: a.y + dy * along }, left: { x: dy, y: -dx }, index, along, rest: length - along });
  }
  return steps;
}

const beside = ({ at, left }: { at: Point; left: Point }, meters: number): Point => ({ x: at.x + left.x * meters, y: at.y + left.y * meters });

const districtOf = (map: CityMap, point: Point) => map.districts.findIndex(({ ring }) => isInside(point, ring)) + 1;

/** 道に沿った街灯。橋の上は、水面に光がかからないように空けておく。 */
export function roadLamps(map: CityMap): Lamp[] {
  const lamps = map.roads.filter((road) => !road.isHidden && !road.isBridge).flatMap(({ kind, nodes }) => {
    const { spacing, aside, reach } = ALONG_ROADS[kind];
    return stepsAlong(nodes.map((n) => map.nodes[n]!), spacing).map((step, i) => {
      const at = beside(step, i % 2 === 0 ? aside : -aside);
      const road = { a: nodes[step.index]!, b: nodes[step.index + 1]!, toA: step.along, toB: step.rest, kind };
      return { ...at, district: districtOf(map, at), reach, road };
    });
  });
  return thinOut(lamps);
}

/** バス停の横に立つ灯りの、標識からの距離、届く距離、高さ（m） */
const STOP_LAMP = { aside: 3.4, reach: 24, height: 4.6 };

/** 橋の街灯。crossingsIn の橋と同じ順に、橋ごとに分ける。橋は地区の外として扱い、地区や一角をともしても、暗いまま残る。 */
export function bridgeLamps(map: CityMap): Lamp[][] {
  return crossingsIn(map).map((crossing) => {
    const { spacing, reach, height } = isLong(crossing) ? ALONG_BRIDGE.long : ALONG_BRIDGE.short;
    const { line, sides, length } = crossing;
    const count = Math.max(2, Math.round(length / spacing));
    return Array.from({ length: count }, (_, i) => {
      const at = Math.round(((i + 0.5) / count) * (line.length - 1));
      const beside = isLong(crossing) ? sides : [sides[i % 2]!];
      return beside.map((side): Lamp => ({ ...side[at]!, district: 0, reach, road: null, height }));
    }).flat();
  });
}

/** バス停の灯り。stopsIn のバス停と同じ順に、バス停ごとに分ける。橋と同じように、地区や一角をともしても、暗いまま残る。 */
export const stopLamps = (map: CityMap): Lamp[][] =>
  stopsIn(map).map(({ poles }) => poles.map(({ x, y, toRoad }): Lamp => ({ x: x - toRoad.y * STOP_LAMP.aside, y: y + toRoad.x * STOP_LAMP.aside, district: 0, reach: STOP_LAMP.reach, road: null, height: STOP_LAMP.height })));

function thinOut(lamps: Lamp[]): Lamp[] {
  const cells = new Map<string, Lamp[]>();
  const around = [-1, 0, 1].flatMap((column) => [-1, 0, 1].map((row) => [column, row] as const));
  return lamps.sort((a, b) => b.reach - a.reach).filter((lamp) => {
    const [column, row] = [Math.floor(lamp.x / MIN_GAP), Math.floor(lamp.y / MIN_GAP)];
    if (around.some(([c, r]) => cells.get(`${column + c},${row + r}`)?.some((other) => distance(lamp, other) < MIN_GAP))) return false;
    const cell = `${column},${row}`;
    cells.set(cell, [...(cells.get(cell) ?? []), lamp]);
    return true;
  });
}

/** 街灯の立つ道の中心が、一角の輪郭からこれより近ければ、一角を囲む道とみなす（m）。 */
const BESIDE_BLOCK = 9.5;
/** 上下線に分かれた国道では、向こう側の車線までを、一角を囲む道とみなす（m）。 */
const BESIDE_TRUNK = 20;

/** 輪をたどって測った、点にいちばん近い所までの長さと、そこから点までの距離（m） */
function alongRing(point: Point, ring: Coords): { gap: number; along: number; length: number } {
  let [gap, along, length] = [Infinity, 0, 0];
  for (let i = 0; i < ring.length; i += 2) {
    const a = { x: ring[i]!, y: ring[i + 1]! };
    const next = (i + 2) % ring.length;
    const b = { x: ring[next]!, y: ring[next + 1]! };
    const side = distance(a, b);
    const near = toSegment(point, a, b);
    if (near.gap < gap) [gap, along] = [near.gap, length + near.ratio * side];
    length += side;
  }
  return { gap, along, length };
}

/**
 * 一角の中と、一角を囲む道の街灯。order は、from にいちばん近い所から両回りに輪郭をたどって、届く順を 0〜1 で表したもの。
 * 堀端の灯りと、目印の灯りは入らない。
 */
export function lampsAround(map: Pick<CityMap, 'nodes'>, lamps: readonly Lamp[], shape: readonly (readonly Coords[])[], from: Point): { lamp: number; order: number }[] {
  const outers = shape.map(([outer]) => ({ outer: outer!, start: alongRing(from, outer!).along, box: bounds(outer!) }));
  return lamps.flatMap(({ road }, lamp) => {
    if (!road) return [];
    const [a, b] = [map.nodes[road.a]!, map.nodes[road.b]!];
    const ratio = road.toA / (road.toA + road.toB);
    const center = { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio };
    const within = road.kind === 'trunk' ? BESIDE_TRUNK : BESIDE_BLOCK;
    for (const { outer, start, box } of outers) {
      if (center.x < box.left - within || center.x > box.right + within || center.y < box.top - within || center.y > box.bottom + within) continue;
      const { gap, along, length } = alongRing(center, outer);
      if (gap > within && !isInside(center, outer)) continue;
      const steps = Math.abs(along - start);
      return [{ lamp, order: Math.min(steps, length - steps) / (length / 2) }];
    }
    return [];
  });
}

/** 送電した道に並べる誘導灯。接続元に近い順。 */
export function guideLamps(route: Route): Light[] {
  return stepsAlong(route.points, ALONG_CABLE.spacing).map(({ at }) => ({ ...at, reach: ALONG_CABLE.reach }));
}

/** 堀の岸に沿った灯り。岸をたどる順に並べる。 */
export function moatLamps(map: CityMap, moat: Coords): Lamp[] {
  const ring = Array.from({ length: moat.length / 2 }, (_, i) => ({ x: moat[2 * i]!, y: moat[2 * i + 1]! }));
  const { spacing, aside, reach } = ALONG_MOAT;
  return stepsAlong([...ring, ring[0]!], spacing)
    .map((step) => [beside(step, aside), beside(step, -aside)].find((point) => !isInside(point, moat)))
    .filter((point) => point !== undefined)
    .map((point) => ({ ...point, district: districtOf(map, point), reach, road: null }))
    .filter(({ district }) => district > 0);
}

/** 点を取り囲む水面の岸。輪が途切れていてもよく、いちばん狭い範囲で囲むものを選ぶ。 */
export function moatAround(map: CityMap, point: Point): Coords | null {
  let moat: Coords | null = null;
  let smallest = Infinity;
  for (const [ring] of map.water) {
    const { left, top, right, bottom } = bounds(ring!);
    const size = (right - left) * (bottom - top);
    if (point.x < left || point.x > right || point.y < top || point.y > bottom || size >= smallest) continue;
    smallest = size;
    moat = ring!;
  }
  return moat;
}
