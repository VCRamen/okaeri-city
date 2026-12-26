// 緯度経度か駅名の1点から、街の地図の設定とゲームの設定を決める。取得した元データだけを使い、街ごとの手作業は要らない。
// 流れは tools/add-town.ts にある。決め方を変えたら、npm run town:build -- <街> で作り直す。

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { OpeningView } from '../src/content/plan.ts';
import type { TownFile } from '../src/content/town-file.ts';
import { crossingsIn, HALF } from '../src/core/crossings.ts';
import { area, bounds, distance, isInside, middle, toSegment, toWall, type Box, type Coords, type Point } from '../src/core/geo.ts';
import { planLamps } from '../src/core/lamp-roads.ts';
import { project, type CityMap, type LabelKind, type MapFile } from '../src/core/map-file.ts';
import { kindOf, sizeOf, type Kind } from '../src/core/repair/job.ts';
import type { RepairBuilding } from '../src/core/repair/buildings.ts';
import { stopsIn } from '../src/core/stops.ts';
import { rebuild } from '../src/core/territory.ts';
import { LIGHT_REACH, Town } from '../src/core/town.ts';
import { WalkGraph } from '../src/core/walk-graph.ts';
import { barriersOf, divide, homeless } from './blocks.ts';
import { isGarbled } from './overpass.ts';
import { projectionOf, type Bounds, type LatLon, type MapPlan } from './plan.ts';
import { clipLine, simplify, splitBox } from './shapes.ts';

/** 足した街の、もとになる設定。tools/places/<街>.json に置く。fix には、自動で決めた値のうち、直したいものだけを書く。 */
export interface Place {
  readonly id: string;
  /** 街の短い名前 */
  readonly name: string;
  readonly prefecture: string;
  /** 市区町村。code は全国地方公共団体コードの上5桁。分からない国では、行政の境界の番号。 */
  readonly city: { readonly code: string; readonly name: string };
  /** 街の真ん中にする点 */
  readonly at: LatLon;
  /** 点のもとになった駅の名前。駅のない街では null。 */
  readonly station: string | null;
  /** 遊ぶ範囲の1辺（km） */
  readonly size: number;
  readonly fix?: {
    /** 地区をまとめた、街の呼び名 */
    readonly title?: string;
    /** 地図に足す地名と、出さない地名 */
    readonly labels?: MapPlan['labels'];
    readonly hide?: readonly string[];
    readonly districts?: readonly string[];
    readonly base?: LatLon;
    readonly basePlace?: string;
    readonly opening?: OpeningView;
    readonly names?: TownFile['names'];
  };
}

const PLACES = new URL('./places/', import.meta.url);
const OSM = new URL('../data/osm/', import.meta.url);

export const readPlace = (id: string): Place => JSON.parse(readFileSync(new URL(`${id}.json`, PLACES), 'utf8')) as Place;
export const placeFile = (id: string): URL => new URL(`${id}.json`, PLACES);
export const allPlaces = (): Place[] => (existsSync(PLACES) ? readdirSync(PLACES).filter((name) => name.endsWith('.json')).sort().map((name) => readPlace(name.slice(0, -5))) : []);
/** 自動で決めた地図の設定の置き場 */
export const planFile = (id: string): URL => new URL(`${id}/plan.json`, OSM);

/** 自動で作る街の、地図の設定。まだ決めていなければ、取得に要る範囲だけの設定。 */
export function planOf(place: Place): MapPlan {
  const file = planFile(place.id);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as MapPlan) : framePlan(place);
}

/** 遊ぶ範囲の外まで、景色として描く幅（km）。松江と同じくらいにする。 */
const AROUND = { south: 0.44, side: 1.86 };
/** 中心街のある街とみなす、1 km²の建物の数。乃木がおよそ800。 */
const CITY = 800;
/** 遊ぶ範囲の縁から、地区の縁までの幅（m） */
const MARGIN = 40;
const round5 = (value: number) => Math.round(value * 1e5) / 1e5;

/** 範囲と換算だけを決めた設定 */
export function framePlan({ id, name, at: [lat, lon], size }: Place): MapPlan {
  const perLon = 111.32 * Math.cos((lat * Math.PI) / 180);
  const box = (across: number, along: number): Bounds => ({ south: round5(lat - along / 111), west: round5(lon - across / perLon), north: round5(lat + along / 111), east: round5(lon + across / perLon) });
  const play = box(size / 2, size / 2);
  return {
    id, name, folder: `${id}/`, isAuto: true, play, scenery: box(size / 2 + AROUND.side, size / 2 + AROUND.south), projection: projectionOf(play),
    districts: [], extraLinks: [], wideBridges: [], nameFixes: {}, labels: [], centers: [], publicLevels: {}, keep: null,
  };
}

interface Element {
  type: string;
  id: number;
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: { lat: number; lon: number }[];
}

const load = (id: string, name: string): Element[] => (JSON.parse(gunzipSync(readFileSync(new URL(`${id}/${name}.json.gz`, OSM))).toString()) as { elements: Element[] }).elements;
const flat = (line: readonly Point[]): number[] => line.flatMap(({ x, y }) => [x, y]);
const lengthOf = (line: readonly Point[]) => line.slice(1).reduce((sum, point, i) => sum + distance(line[i]!, point), 0);
const mean = (points: readonly Point[]): Point => ({ x: points.reduce((sum, { x }) => sum + x, 0) / points.length, y: points.reduce((sum, { y }) => sum + y, 0) / points.length });

// ---- 地図の設定 ----

/** 元データから、地区、地名、建物の高い中心を決める。 */
export function draftPlan(place: Place): MapPlan {
  const frame = framePlan(place);
  const { projection, play } = frame;
  const at = (lat: number, lon: number) => project(projection, lat, lon);
  const [corner, end] = [at(play.north, play.west), at(play.south, play.east)];
  const box: Box = { left: corner.x + MARGIN, top: corner.y + MARGIN, right: end.x - MARGIN, bottom: end.y - MARGIN };
  const lineOf = ({ geometry = [] }: Element) => geometry.map(({ lat, lon }) => at(lat, lon));
  const houses = load(place.id, 'buildings').filter(({ type }) => type === 'way').map((way) => middle(flat(lineOf(way).slice(0, -1))))
    .filter(({ x, y }) => x > box.left && x < box.right && y > box.top && y < box.bottom);
  const rivers = load(place.id, 'rivers');
  const split = findSplit(box, houses, load(place.id, 'rail').map(lineOf), '線路') ?? findSplit(box, houses, rivers.map(lineOf), '川');
  const whole = [{ x: box.left, y: box.top }, { x: box.right, y: box.top }, { x: box.right, y: box.bottom }, { x: box.left, y: box.bottom }];
  const rings = split ? split.rings : [whole];
  const names = place.fix?.districts ?? (split ? split.names : [`${place.name}地区`]);
  const back = ({ x, y }: Point): LatLon => [projection.lat - y / projection.metersPerLat, projection.lon + x / projection.metersPerLon];
  const districts = rings.map((ring, i) => {
    const own = houses.filter((house) => isInside(house, flat(ring)));
    return { id: `district-${i + 1}`, name: names[i]!, at: back(own.length > 0 ? mean(own) : mean(ring)), border: [], ring };
  });
  const home = at(...place.at);
  // 建物のまばらな町では、ビルの並ぶ中心街を小さくするか、なくす
  const share = Math.min(1, houses.length / place.size ** 2 / CITY);
  return {
    ...frame, districts, labels: labelsOf(place, houses, rivers.map((way) => ({ name: way.tags?.name ?? '', line: lineOf(way) })), box, back),
    centers: [{ ...home, reach: 350 * share }, { ...densest(houses), reach: 300 * share }].filter(({ reach }) => reach >= 100),
  };
}

/** 200 m以内の建物が、いちばん多い所 */
function densest(houses: readonly Point[]): Point {
  const cells = new Map<string, Point[]>();
  for (const house of houses) {
    const key = `${Math.floor(house.x / 200)},${Math.floor(house.y / 200)}`;
    cells.set(key, [...(cells.get(key) ?? []), house]);
  }
  return mean([...cells.values()].sort((a, b) => b.length - a.length)[0] ?? [{ x: 0, y: 0 }]);
}

/** 片側に、これより少ない割合の建物しかなければ、分けない。 */
const LEAST_SHARE = 0.2;

/** 街を横切る線路か川で、2つの地区に分ける。どちらの側にも、まとまった建物があるときだけ。 */
function findSplit(box: Box, houses: readonly Point[], lines: readonly Point[][], what: string): { rings: Point[][]; names: string[] } | null {
  const key = ({ x, y }: Point) => `${x.toFixed(1)},${y.toFixed(1)}`;
  const spots = new Map<string, Point>();
  const next = new Map<string, Map<string, number>>();
  for (const line of lines.flatMap((one) => (one.length > 1 ? clipLine(one, box) : []))) {
    line.forEach((point, i) => {
      spots.set(key(point), point);
      if (i === 0 || key(point) === key(line[i - 1]!)) return;
      const [a, b] = [key(line[i - 1]!), key(point)];
      for (const [from, to] of [[a, b], [b, a]] as const) next.set(from, (next.get(from) ?? new Map<string, number>()).set(to, distance(line[i - 1]!, point)));
    });
  }
  const isEdge = ({ x, y }: Point) => [x - box.left, x - box.right, y - box.top, y - box.bottom].some((gap) => Math.abs(gap) < 1e-6);
  const ends = [...spots].filter(([, spot]) => isEdge(spot)).map(([name]) => name);
  let best: { rings: Point[][]; share: number } | null = null;
  for (const start of ends) {
    const cost = new Map([[start, 0]]);
    const came = new Map<string, string>();
    const open = new Set([start]);
    while (open.size > 0) {
      const here = [...open].reduce((near, one) => (cost.get(one)! < cost.get(near)! ? one : near));
      open.delete(here);
      // 縁に着いたら、その先へは進まない
      if (here !== start && isEdge(spots.get(here)!)) continue;
      for (const [to, length] of next.get(here) ?? []) {
        const total = cost.get(here)! + length;
        if (total >= (cost.get(to) ?? Infinity)) continue;
        cost.set(to, total);
        came.set(to, here);
        open.add(to);
      }
    }
    for (const goal of ends) {
      if (goal <= start || !came.has(goal)) continue;
      const names = [goal];
      while (names.at(-1) !== start) names.push(came.get(names.at(-1)!)!);
      const rings = splitBox(box, simplify(names.map((name) => spots.get(name)!), 1.5));
      const count = houses.filter((house) => isInside(house, flat(rings[0]))).length;
      const share = Math.min(count, houses.length - count) / Math.max(1, houses.length);
      if (share >= LEAST_SHARE && share > (best?.share ?? 0)) best = { rings, share };
    }
  }
  if (!best) return null;
  const [a, b] = best.rings.map((ring) => mean(houses.filter((house) => isInside(house, flat(ring))))) as [Point, Point];
  const isAcross = Math.abs(a.x - b.x) > Math.abs(a.y - b.y);
  const names = isAcross ? (a.x < b.x ? ['西側', '東側'] : ['東側', '西側']) : a.y < b.y ? ['北側', '南側'] : ['南側', '北側'];
  return { rings: best.rings, names: names.map((name) => `${what}の${name}`) };
}

/** 地図に出してよい、公共の目印の名前。店や個人の医院、事務所は出さない。 */
const PUBLIC: readonly (readonly [test: (tags: Record<string, string>) => boolean, name: RegExp, rank: number])[] = [
  [({ historic = '' }) => historic === 'castle', /(城|城跡|陣屋跡?)$/, 0],
  [({ amenity = '' }) => amenity === 'townhall', /(市役所|区役所|町役場|村役場|県庁|都庁|道庁|府庁)$/, 1],
  [({ amenity = '' }) => amenity === 'ferry_terminal', /(港|ターミナル|桟橋)/, 1],
  [({ tourism = '' }) => tourism === 'museum', /(館|美術館|資料館|記念館)$/, 2],
  [({ amenity = '' }) => amenity === 'library', /図書館$/, 3],
  [({ amenity = '' }) => amenity === 'hospital', /(市立|県立|国立|都立|道立|府立|町立|村立|赤十字|医療センター|大学).*/, 3],
  [({ amenity = '' }) => amenity === 'university', /大学$/, 3],
  [({ amenity = '' }) => amenity === 'place_of_worship', /(神社|神宮|大社|八幡宮|天満宮|稲荷|寺|院|教会|御嶽)$/, 4],
  [({ amenity = '' }) => amenity === 'school', /(小学校|中学校|高校|高等学校)$/, 5],
];
/** 目印の数の上限と、目印どうしを離す距離（m） */
const MOST_MARKS = 22;
const APART = 90;

type Labels = MapPlan['labels'];

function labelsOf(place: Place, houses: readonly Point[], rivers: readonly { name: string; line: Point[] }[], box: Box, back: (point: Point) => LatLon): Labels {
  const frame = framePlan(place);
  const at = (lat: number, lon: number) => project(frame.projection, lat, lon);
  const spotOf = ({ lat, lon, center }: Element) => at(lat ?? center!.lat, lon ?? center!.lon);
  const inBox = ({ x, y }: Point) => x > box.left && x < box.right && y > box.top && y < box.bottom;
  const hidden = new Set(place.fix?.hide);
  const found: { kind: LabelKind; text: string; spot: Point; rank: 1 | 2 | 3 }[] = [];
  const add = (kind: LabelKind, text: string, spot: Point, rank: 1 | 2 | 3, gap = 0): boolean => {
    if (!text || isGarbled(text) || hidden.has(text) || found.some((one) => one.text === text || distance(one.spot, spot) < gap)) return false;
    found.push({ kind, text, spot, rank });
    return true;
  };
  const features = load(place.id, 'features');
  const home = at(...place.at);
  if (place.station) add('station', place.station, home, 1);
  for (const one of features) if (one.tags!.railway === 'station') add('station', one.tags!.name!.replace(/駅?$/, '駅'), spotOf(one), 1);

  for (const [i, text] of waterNames(place, features, spotOf).entries()) add('water', text.name, text.spot, i === 0 ? 1 : 2);
  const longest = new Map<string, Point[]>();
  for (const { name, line } of rivers) for (const part of line.length > 1 ? clipLine(line, box) : []) if (name && lengthOf(part) > lengthOf(longest.get(name) ?? [part[0]!])) longest.set(name, part);
  for (const [name, line] of [...longest].sort((a, b) => lengthOf(b[1]) - lengthOf(a[1])).slice(0, 5)) add('water', name, line[line.length >> 1]!, 2, 150);

  const parks = load(place.id, 'green').flatMap(({ tags, geometry }) => {
    if (!tags?.name || !geometry || tags.leisure !== 'park') return [];
    const ring = flat(geometry.map(({ lat, lon }) => at(lat, lon)));
    return [{ name: tags.name, spot: middle(ring), size: area(ring) }];
  }).filter(({ spot }) => inBox(spot)).sort((a, b) => b.size - a.size);
  for (const { name, spot } of parks.slice(0, 8)) add('park', name, spot, 2, APART);

  const near = (spot: Point) => houses.filter((house) => distance(house, spot) < 200).length;
  const marks = features.flatMap((one) => {
    const rule = PUBLIC.find(([test, name]) => test(one.tags!) && name.test(one.tags!.name!));
    return rule ? [{ name: one.tags!.name!, spot: spotOf(one), order: rule[2] }] : [];
  }).filter(({ spot }) => inBox(spot)).sort((a, b) => a.order - b.order || near(b.spot) - near(a.spot) || a.name.localeCompare(b.name, 'ja'));
  let count = 0;
  for (const { name, spot, order } of marks) if (count < MOST_MARKS && add('landmark', name, spot, order < 5 && count < 14 ? 2 : 3, APART)) count++;

  // 町名のない地図では、街の名前で呼ぶ
  if (!load(place.id, 'places').some(({ tags }) => tags?.name)) add('town', place.name, home, 3);
  return [...found.map(({ kind, text, spot, rank }) => ({ kind, text, at: back(spot).map(round5) as unknown as LatLon, rank })), ...(place.fix?.labels ?? [])];
}

/** 湾や海峡の名前。位置は、海の広い所に置き直す（placeSea）。 */
const waterNames = (_: Place, features: readonly Element[], spotOf: (one: Element) => Point) =>
  features.filter(({ tags }) => /^(bay|strait)$/.test(tags!.natural ?? '')).map((one) => ({ name: one.tags!.name!, spot: spotOf(one) })).slice(0, 1);

/** 海のある街では、海の名前を、遊ぶ範囲の中で岸からいちばん離れた海の上に置く。名前が分からなければ「海」とする。 */
export function placeSea(plan: MapPlan, map: CityMap): MapPlan {
  const { left, top, right, bottom } = map.play;
  const isBay = ({ kind, rank }: Labels[number]) => kind === 'water' && rank === 1;
  if (!map.hasSea) return plan;
  let best: { spot: Point; gap: number } | null = null;
  for (let x = left + 60; x < right - 60; x += 60) {
    for (let y = top + 60; y < bottom - 60; y += 60) {
      const own = map.water.find(([outer, ...islands]) => isInside({ x, y }, outer!) && !islands.some((island) => isInside({ x, y }, island)));
      if (!own) continue;
      // 範囲の縁に寄りすぎないように、縁までの距離の倍も、岸までの距離と同じに扱う
      const gap = Math.min(2 * Math.min(x - left, right - x, y - top, bottom - y), ...own.map((ring) => toEdge({ x, y }, ring)));
      if (gap > (best?.gap ?? 40)) best = { spot: { x, y }, gap };
    }
  }
  const { projection } = plan;
  const text = plan.labels.find(isBay)?.text ?? '海';
  const rest = plan.labels.filter((label) => !isBay(label));
  if (!best) return { ...plan, labels: rest };
  return { ...plan, labels: [...rest, { kind: 'water', text, at: [round5(projection.lat - best.spot.y / projection.metersPerLat), round5(projection.lon + best.spot.x / projection.metersPerLon)], rank: 1 }] };
}

function toEdge(point: Point, ring: Coords): number {
  let gap = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) gap = Math.min(gap, toSegment(point, { x: ring[j]!, y: ring[j + 1]! }, { x: ring[i]!, y: ring[i + 1]! }).gap);
  return gap;
}

// ---- 起動基地と、直せる建物 ----

/** 地図だけから作る、一角のない仮の街。明かりの届き方を調べるのに使う。member は、地図の建物の番号。 */
export function trialTown(map: CityMap, members: readonly number[], ids: readonly number[], base: Point): Town {
  const buildings = members.map((house): RepairBuilding => ({ id: `way/${ids[house]!}`, town: '', use: '建物', area: area(map.buildings[house]!.ring), ring: map.buildings[house]!.ring }));
  const block = { district: 1, town: '', shape: [], members: [...buildings.keys()], x: 0, y: 0 };
  return new Town(buildings, [block], base, crossingsIn(map), '', null, stopsIn(map));
}

/** 道や水面の上だけにあって、どの一角にも入れない建物 */
function homelessIn(map: CityMap): Set<number> {
  const roads = barriersOf(map);
  return new Set(map.districts.flatMap(({ ring }, i) => {
    const own = [...map.buildings.keys()].filter((house) => map.buildings[house]!.district === i + 1);
    return homeless(ring, map.water, roads, own.map((house) => map.buildings[house]!.ring)).map((index) => own[index]!);
  }));
}

/** 地図の一角の、輪郭と棟数 */
function blocksOf(map: CityMap): { outers: Coords[]; size: number }[] {
  const roads = barriersOf(map);
  return map.districts.flatMap(({ ring }, i) => {
    const own = map.buildings.filter(({ district }) => district === i + 1).map((building) => building.ring);
    const lost = new Set(homeless(ring, map.water, roads, own));
    return divide(ring, map.water, roads, own.filter((_, index) => !lost.has(index))).map(({ members, shape }) => ({ outers: shape.map(([outer]) => flat(outer!)), size: members.length }));
  });
}

/** 最初の一角は、これより大きいと取るまでが長い（棟）。松江の起動基地の一角は6棟。 */
const EASY = 16;

/** 起動基地のまわり100 mにあってほしい棟数。松江は13棟。 */
const WANTED = { least: 8, most: 22, ideal: 13 };

/** 起動基地を置く所。街の真ん中に近い道の脇で、まわりにほどよく家があり、そこから建物づたいに遠くまで広げられる所を選ぶ。 */
export function chooseBase(map: CityMap, ids: readonly number[], center: Point): Point {
  const blocks = blocksOf(map);
  const graph = new WalkGraph(map);
  /** その地点の一角の棟数。ゲームの Town.blockAt と同じ選び方 */
  const sizeAt = (spot: Point) => {
    let [size, shortest] = [0, Infinity];
    for (const block of blocks) for (const outer of block.outers) {
      const gap = toWall(spot, outer);
      if (gap < shortest) [size, shortest] = [block.size, gap];
    }
    return size;
  };
  // あとで景色に回す建物は、はじめから数えない
  const lost = homelessIn(map);
  const houses = [...map.buildings.keys()].filter((house) => map.buildings[house]!.district > 0 && !lost.has(house));
  const walls = map.buildings.map(({ ring }) => ({ ring, box: bounds(ring) }));
  const roads = map.roads.filter(({ isHidden, isBridge }) => !isHidden && !isBridge).map(({ kind, nodes, isWalkable }) => ({ kind, isWalkable, line: nodes.map((node) => map.nodes[node]!) }));
  const rails = map.rails.map((line) => Array.from({ length: line.length / 2 }, (_, i) => ({ x: line[2 * i]!, y: line[2 * i + 1]! })));
  const toLine = (point: Point, line: readonly Point[]) => line.reduce((gap, b, i) => (i === 0 ? gap : Math.min(gap, toSegment(point, line[i - 1]!, b).gap)), Infinity);
  const { left, top, right, bottom } = map.play;
  /** 起動基地の土台は、半径7.2 m */
  const isFree = (spot: Point, room: number) => spot.x > left + MARGIN && spot.x < right - MARGIN && spot.y > top + MARGIN && spot.y < bottom - MARGIN
    && walls.every(({ ring, box }) => spot.x < box.left - room || spot.x > box.right + room || spot.y < box.top - room || spot.y > box.bottom + room || toWall(spot, ring) >= room)
    && map.water.every(([outer, ...islands]) => (!isInside(spot, outer!) || islands.some((island) => isInside(spot, island))) && [outer!, ...islands].every((ring) => toEdge(spot, ring) > room))
    && roads.every(({ kind, line }) => toLine(spot, line) > HALF[kind] + (kind === 'path' ? 3 : 6.5)) && rails.every((line) => toLine(spot, line) > 12);
  const spots: Point[] = [];
  for (const { kind, line, isWalkable } of roads) {
    if (!isWalkable || kind === 'path') continue;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const length = distance(a, b);
      if (length < 1 || Math.min(distance(a, center), distance(b, center)) > 900) continue;
      const [ex, ey] = [(b.x - a.x) / length, (b.y - a.y) / length];
      for (let far = Math.min(6, length / 2); far < length; far += 12) {
        for (const side of [1, -1]) {
          const out = side * (HALF[kind] + 8.5);
          spots.push({ x: Math.round((a.x + ex * far - ey * out) * 10) / 10, y: Math.round((a.y + ey * far + ex * out) * 10) / 10 });
        }
      }
    }
  }
  const boxGap = ({ x, y }: Point, { left: l, top: t, right: r, bottom: b }: Box) => Math.hypot(Math.max(0, l - x, x - r), Math.max(0, t - y, y - b));
  // 小さな一角から始まる所を先に探し、なければ条件をゆるめる
  for (const [within, room, largest] of [[250, 8.5, EASY], [500, 8.5, EASY], [250, 8.5, Infinity], [500, 7.4, Infinity], [900, 7.4, Infinity]] as const) {
    const scored = spots.filter((spot) => distance(spot, center) <= within).map((spot) => {
      const near = houses.filter((house) => boxGap(spot, walls[house]!.box) <= 100 && toWall(spot, walls[house]!.ring) <= 100)
        .map((house) => ({ house, gap: toWall(spot, walls[house]!.ring) })).sort((a, b) => a.gap - b.gap);
      // 3種類のパズルに出会う最初の3棟は、近い小さな建物から選ぶ（firstKindsOf）
      const small = near.slice(0, 12).filter(({ house }) => sizeOf(area(walls[house]!.ring)) === 'small').length;
      return { spot, count: near.length, small, cost: Math.abs(near.length - WANTED.ideal) * 12 + distance(spot, center) };
    }).filter(({ count, small }) => count >= WANTED.least && count <= WANTED.most && small >= 3)
      // 始まりの画面には、道に立つロボットの側の一角が出る
      .filter(({ spot }) => largest === Infinity || Math.max(sizeAt(spot), sizeAt(graph.nearestNode(spot))) <= largest).sort((a, b) => a.cost - b.cost);
    const kept: { spot: Point; chain: number; cost: number }[] = [];
    for (const { spot, cost } of scored) {
      if (kept.length >= 12) break;
      if (kept.some((one) => distance(one.spot, spot) < 30) || !isFree(spot, room)) continue;
      kept.push({ spot, cost, chain: trialTown(map, houses, ids, spot).chainAt(LIGHT_REACH).size });
    }
    const widest = Math.max(0, ...kept.map(({ chain }) => chain));
    // 建物づたいに、街の3割か300棟には届く所。どこでも同じくらい広がるなら、近いほうにする
    if (widest < Math.min(300, houses.length * 0.3)) continue;
    return kept.filter(({ chain }) => chain >= widest * 0.9).sort((a, b) => a.cost - b.cost)[0]!.spot;
  }
  throw new Error('起動基地を置ける所が見つかりません。点を、家の多い所へずらしてください');
}

/** いちばん遠くまで延ばせる距離（m）。起動基地を最後まで強化したとき。 */
const FARTHEST_REACH = 75;

/** どうやっても直せない建物。道や水面の上だけにあるものと、強化、橋、バス停、道の灯のどれを使っても明かりの届かないもの。地図の建物の番号で返す。 */
export function unreachable(map: CityMap, ids: readonly number[], base: Point): number[] {
  const lost = homelessIn(map);
  const members = [...map.buildings.keys()].filter((house) => map.buildings[house]!.district > 0 && !lost.has(house));
  const town = trialTown(map, members, ids, base);
  const graph = new WalkGraph(map);
  const reached = new Set(town.chainAt(FARTHEST_REACH, true, true));
  /** 新しく届いた建物から、その先へ広げる。 */
  const spread = (start: number) => {
    const queue = new Set([start]);
    for (const building of queue) {
      reached.add(building);
      for (const other of [...town.near(building, FARTHEST_REACH), ...town.crossingsNear(building).flatMap((crossing) => town.besideCrossing(crossing)), ...town.stopsNear(building).flatMap((stop) => town.besideStop(stop))]) if (!reached.has(other)) queue.add(other);
    }
  };
  for (let isMoving = true; isMoving; ) {
    isMoving = false;
    const territory = rebuild(town, {
      isAwake: true, reach: FARTHEST_REACH, parts: 0, repaired: [...reached], taken: [],
      crossings: [...town.crossings.keys()].filter((crossing) => town.besideCrossing(crossing).some((building) => reached.has(building))),
      stops: [...town.stops.keys()].filter((stop) => town.besideStop(stop).some((building) => reached.has(building))),
    });
    for (const building of members.keys()) {
      if (reached.has(building) || !planLamps(town, graph, map.roads, territory, building)?.isInReach) continue;
      spread(building);
      isMoving = true;
    }
  }
  return [...lost, ...[...members.keys()].filter((building) => !reached.has(building)).map((building) => members[building]!)].sort((a, b) => a - b);
}

// ---- ゲームの設定 ----

/** 起動基地に近い3棟で、3種類のパズルに1回ずつ出会うようにする。 */
export function firstKindsOf(town: Town): Record<string, Kind> {
  const first = town.starters.filter((building) => sizeOf(town.buildings[building]!.area) === 'small').slice(0, 3).map((building) => town.buildings[building]!.id);
  const rest = new Set<Kind>(['wiring', 'leaks', 'units']);
  const kinds: Record<string, Kind> = {};
  // もともとの種類が重ならないものは、そのままにする
  for (const id of first) if (rest.delete(kindOf(id))) kinds[id] = kindOf(id);
  for (const id of first) if (!kinds[id]) rest.delete((kinds[id] = [...rest][0]!));
  return kinds;
}

/** 始まりの眺め。起動基地の後ろから、家の多いほうを見渡す。 */
export function openingOf(town: Town): OpeningView {
  const { x, y } = town.base;
  const ahead = mean([...town.buildings.keys()].map((building) => town.centerOf(building)).filter((center) => distance(center, town.base) < 900));
  const yaw = (Math.atan2(ahead.x - x, y - ahead.y) * 180) / Math.PI;
  const far = Math.min(160, distance(ahead, town.base));
  const [dx, dy] = [Math.sin((yaw * Math.PI) / 180), -Math.cos((yaw * Math.PI) / 180)];
  return { x: Math.round(x + dx * far), y: Math.round(y + dy * far), scale: 1.5, yaw: Math.round(yaw), pitch: 14 };
}

/** 右上の地図に書く名前。駅、水面、役所や城、公園から、離れたものを3つまで選ぶ。 */
export function namesOf(map: Pick<MapFile, 'labels' | 'play'>, station: string | null): TownFile['names'] {
  const { left, right, top, bottom } = map.play;
  const isIn = ({ x, y }: Point) => x > left + 150 && x < right - 150 && y > top + 60 && y < bottom - 60;
  const [width, height] = [right - left, bottom - top];
  const order = [...map.labels.filter(({ text }) => text === station), ...map.labels.filter(({ kind, rank }) => kind === 'water' && rank === 1), ...map.labels.filter(({ kind }) => kind === 'landmark'), ...map.labels.filter(({ kind }) => kind === 'park')];
  const chosen: typeof order = [];
  for (const label of order) {
    if (chosen.length >= 3) break;
    if (label.text.length <= 8 && isIn(label) && chosen.every((one) => one !== label && (Math.abs(one.x - label.x) > width * 0.36 || Math.abs(one.y - label.y) > height * 0.12))) chosen.push(label);
  }
  return chosen.map(({ text }) => ({ text, of: text }));
}
