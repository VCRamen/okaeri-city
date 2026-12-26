// 街灯を直せる橋。直すと、橋の両岸の建物に明かりが届き、川の向こうへ渡れるようになる。

import { distance, toSegment, type Coords, type Point } from './geo.ts';
import type { CityMap, RoadKind } from './map-file.ts';
import { fittingKindOf, type Kind, type Size } from './repair/job.ts';

export interface Crossing {
  /** 保存と、問題を決めるのに使う名札 */
  readonly id: string;
  readonly name: string;
  /** 橋の長さ（m） */
  readonly length: number;
  /** 橋の真ん中 */
  readonly center: Point;
  /** 橋の幅の真ん中を通る線。細かく区切ってある。 */
  readonly line: readonly Point[];
  /** 橋の両側の縁。line の点と同じ数だけ並ぶ。 */
  readonly sides: readonly [readonly Point[], readonly Point[]];
  /** 橋の輪郭 */
  readonly ring: Coords;
  /** 橋のまわりで、明かりの行き来する距離（m） */
  readonly reach: number;
}

/** これより長い橋は、大きな街灯が並び、岸の奥まで明かりが届く（m）。 */
const LONG = 60;
/** 短い橋では、建物どうしと同じ距離にする。 */
const REACH = { short: 30, long: 70 };
/** 縁の位置。道の中心からの距離（m）。 */
export const HALF: Record<RoadKind, number> = { path: 1.5, service: 2.2, residential: 3, unclassified: 3.5, tertiary: 4.5, secondary: 5.5, primary: 6.5, trunk: 7.5 };
/** 道筋を区切る長さ（m） */
const STEP = 6;

const lengthOf = (line: readonly Point[]) => line.slice(1).reduce((sum, point, i) => sum + distance(line[i]!, point), 0);

/** 線を、等間隔の点に区切る。両端を含む。 */
export function divided(line: readonly Point[]): Point[] {
  const points = [line[0]!];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const count = Math.max(1, Math.ceil(distance(a, b) / STEP));
    for (let k = 1; k <= count; k++) points.push({ x: a.x + ((b.x - a.x) * k) / count, y: a.y + ((b.y - a.y) * k) / count });
  }
  return points;
}

/** 点ごとの、進む向きに対して右へ1 m進んだときの差 */
function rights(line: readonly Point[]): Point[] {
  return line.map((_, i) => {
    const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
    const length = distance(a, b) || 1;
    return { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
  });
}

/** 線の上で、点にいちばん近い所 */
function nearestOn(line: readonly Point[], point: Point): Point {
  let [nearest, shortest] = [line[0]!, Infinity];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const { gap, ratio } = toSegment(point, a, b);
    if (gap < shortest) [nearest, shortest] = [{ x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio }, gap];
  }
  return nearest;
}

/** 名前があって歩いて渡れる橋。上下線や歩道に分かれていても、名前が同じなら1つの橋にする。area は、別の街にある同じ名前の橋と区別するために、名札の頭に付ける。 */
export function crossingsIn(map: Pick<CityMap, 'roads' | 'nodes'>, area = ''): Crossing[] {
  const groups = new Map<string, { kind: RoadKind; line: Point[] }[]>();
  for (const { kind, bridgeName, isBridge, isHidden, isWalkable, nodes } of map.roads) {
    if (!isBridge || isHidden || !isWalkable || bridgeName === '') continue;
    groups.set(bridgeName, [...(groups.get(bridgeName) ?? []), { kind, line: nodes.map((n) => map.nodes[n]!) }]);
  }
  return [...groups].map(([name, roads]) => {
    const main = roads.reduce((best, road) => (lengthOf(road.line) > lengthOf(best.line) ? road : best));
    const along = divided(main.line);
    const right = rights(along);
    // 並んで走る車道や歩道までを含めた、左右の縁。橋の途中で間隔が変わるので、点ごとに測る
    const spans = along.map((point, i) => roads.map(({ kind, line }) => {
      const near = nearestOn(line, point);
      const aside = (near.x - point.x) * right[i]!.x + (near.y - point.y) * right[i]!.y;
      return [aside - HALF[kind], aside + HALF[kind]] as const;
    }));
    const shifted = (meters: (i: number) => number) => along.map(({ x, y }, i) => ({ x: x + right[i]!.x * meters(i), y: y + right[i]!.y * meters(i) }));
    const low = (i: number) => Math.min(...spans[i]!.map(([from]) => from));
    const high = (i: number) => Math.max(...spans[i]!.map(([, to]) => to));
    const sides = [shifted(low), shifted(high)] as const;
    const line = shifted((i) => (low(i) + high(i)) / 2);
    const length = lengthOf(line);
    return {
      id: `${area}bridge/${name}`, name, length, line, sides,
      center: line[Math.floor(line.length / 2)]!,
      ring: [...sides[0], ...[...sides[1]].reverse()].flatMap(({ x, y }) => [x, y]),
      reach: length >= LONG ? REACH.long : REACH.short,
    };
  });
}

export const isLong = ({ length }: Crossing) => length >= LONG;

/** 橋の長さから決まる、修理の大きさ */
export const crossingSize = ({ length }: Crossing): Size => (length < 25 ? 'small' : length < 200 ? 'medium' : 'large');

/** 橋の街灯の修理に出すパズル */
export const crossingKind = ({ id }: Crossing): Kind => fittingKindOf(id);
