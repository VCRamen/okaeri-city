// 直せるバス停。直すと、まわりの建物に明かりが届き、近くのバス停へバスで行けるようになる。
// 位置と名前だけを、地図データから使う。どのバス停を通るかという路線の情報は、ない地域が多いので使わない。

import { BALANCE } from './balance.ts';
import { HALF } from './crossings.ts';
import { bounds, distance, isInside, toSegment, toWall, type Coords, type Point } from './geo.ts';
import type { BusPole, CityMap, RoadKind } from './map-file.ts';

/** 直したバス停と、まわりの建物の間で、明かりの行き来する距離（m） */
export const STOP_REACH = 60;
/** 直したバス停から、まだ暗いバス停へ、バスで行ける距離（m）。まっすぐ測る。 */
export const BUS_REACH = 400;
/** 明かりの届く STOP_REACH 以内に count 棟あるとき、何棟直すとバス停が働き出すか。広く数えると、隣の町で直した分だけで働き出してしまう。 */
export const stopGoalFor = (count: number): number => Math.min(count, BALANCE.stopMost, Math.max(BALANCE.stopLeast, Math.ceil(count * BALANCE.stopShare)));

/** 同じ名前の標識を、1つのバス停にまとめる距離（m） */
const SAME = 150;
/** 標識を探す道の範囲と、道の縁からの距離（m） */
const TO_ROAD = 40;
const KERB = 1.6;
/** バスの通れる道 */
const DRIVEN: ReadonlySet<RoadKind> = new Set(['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk']);

export const isDriven = ({ kind }: { readonly kind: RoadKind }): boolean => DRIVEN.has(kind);

/** バス停の標識と屋根の立つ所 */
export interface Pole extends Point {
  /** 前の道へ向く向き（長さ1） */
  readonly toRoad: Point;
}

export interface Stop {
  /** 保存と、問題を決めるのに使う名札 */
  readonly id: string;
  readonly name: string;
  /** 真ん中に近い標識の位置 */
  readonly center: Point;
  /** 道の両側などに立つ、標識ごとの位置 */
  readonly poles: readonly Pole[];
  /** 地図で囲む輪郭 */
  readonly ring: Coords;
}

type StopMap = Pick<CityMap, 'stops' | 'roads' | 'nodes' | 'buildings' | 'labels'>;

/** 道の真ん中にも建物にもかからないように、標識を道の脇へ寄せ、道のほうへ向ける。isFree は、そこに立てるか。 */
function besideRoad(map: StopMap, pole: Point, isFree: (at: Point) => boolean): Pole {
  let nearest: { gap: number; at: Point; half: number; along: Point } | null = null;
  for (const road of map.roads) {
    if (road.isHidden || !isDriven(road)) continue;
    for (let i = 1; i < road.nodes.length; i++) {
      const [a, b] = [map.nodes[road.nodes[i - 1]!]!, map.nodes[road.nodes[i]!]!];
      const { gap, ratio } = toSegment(pole, a, b);
      if (gap >= (nearest?.gap ?? TO_ROAD)) continue;
      const length = distance(a, b) || 1;
      nearest = { gap, at: { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio }, half: HALF[road.kind], along: { x: (b.x - a.x) / length, y: (b.y - a.y) / length } };
    }
  }
  if (!nearest) return { x: pole.x, y: pole.y, toRoad: { x: 0, y: 1 } };
  const { gap, at, half, along } = nearest;
  // 道の線のすぐ上にある標識は、道の向きから、脇を決める
  const out = gap > 0.5 ? { x: (pole.x - at.x) / gap, y: (pole.y - at.y) / gap } : { x: along.y, y: -along.x };
  const spot = (side: number, far: number): Pole => ({ x: at.x + out.x * side * far, y: at.y + out.y * side * far, toRoad: { x: -out.x * side, y: -out.y * side } });
  // 元の位置がふさがっていれば、道の縁へ寄せ、それでもだめなら向かい側へ移す
  const spots = [spot(1, Math.max(gap, half + KERB)), ...[1, -1].flatMap((side) => [KERB, KERB / 2, 0].map((over) => spot(side, half + over)))];
  return spots.find(isFree) ?? spots[0]!;
}

/** 名前が同じで近い標識を、1つにまとめる。名前のない標識は、それぞれを1つのバス停にする。 */
function gather(poles: readonly BusPole[]): BusPole[][] {
  const rest = new Set(poles);
  const groups: BusPole[][] = [];
  for (const pole of rest) {
    const group = [pole];
    rest.delete(pole);
    if (pole.name) {
      for (const own of group) {
        for (const other of rest) {
          if (other.name !== own.name || distance(other, own) > SAME) continue;
          group.push(other);
          rest.delete(other);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

const known = new WeakMap<object, readonly Stop[]>();

/** 直せる建物が近くにあるバス停。まわりに直す建物のないバス停は、起点にならないので入れない。 */
export function stopsIn(map: StopMap): readonly Stop[] {
  const found = known.get(map) ?? findStops(map);
  known.set(map, found);
  return found;
}

function findStops(map: StopMap): Stop[] {
  const all = map.buildings.map(({ district, ring }) => ({ ring, box: bounds(ring), district }));
  const walls = all.filter(({ district }) => district > 0);
  const isFree = ({ x, y }: Point) => !all.some(({ ring, box }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom && isInside({ x, y }, ring));
  const hasHouse = ({ x, y }: Point) => walls.some(({ ring, box }) =>
    x > box.left - STOP_REACH && x < box.right + STOP_REACH && y > box.top - STOP_REACH && y < box.bottom + STOP_REACH && toWall({ x, y }, ring) <= STOP_REACH);
  const towns = map.labels.filter(({ kind }) => kind === 'town');
  return gather(map.stops).flatMap((group) => {
    const poles = group.map((pole) => besideRoad(map, pole, isFree));
    if (!poles.some(hasHouse)) return [];
    const mean = { x: poles.reduce((sum, { x }) => sum + x, 0) / poles.length, y: poles.reduce((sum, { y }) => sum + y, 0) / poles.length };
    const { x, y } = poles.reduce((best, pole) => (distance(pole, mean) < distance(best, mean) ? pole : best));
    // 名前のないバス停は、いちばん近い町名で呼ぶ
    const place = [...towns].sort((a, b) => distance(a, mean) - distance(b, mean))[0]?.text ?? '';
    return [{
      id: `stop/${Math.min(...group.map(({ id }) => id))}`, name: group[0]!.name || place, center: { x, y }, poles,
      ring: Array.from({ length: 8 }, (_, i) => [x + 4.5 * Math.cos(((i + 0.5) * Math.PI) / 4), y + 4.5 * Math.sin(((i + 0.5) * Math.PI) / 4)]).flat(),
    }];
  });
}
