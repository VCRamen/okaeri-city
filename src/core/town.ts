// 街の建物と、一角のまとまり。明かりの届く建物、いちばん近い建物、いまいる一角を調べる。画面には触れない。

import { majorityOf, type Block } from './blocks.ts';
import type { Crossing } from './crossings.ts';
import { bounds, distance, middle, toWall, type Box, type Coords, type Point } from './geo.ts';
import type { CityMap } from './map-file.ts';
import type { StationPlan } from './railway.ts';
import type { TrialPlan } from './trials.ts';
import type { RepairBuilding } from './repair/buildings.ts';
import { BUS_REACH, STOP_REACH, stopGoalFor, type Stop } from './stops.ts';

/** 直した建物から、明かりの届く距離（m）。壁から壁までを測る。起動基地を強化すると延びる（beacon.ts）。 */
export const LIGHT_REACH = 30;
/** 起動基地から、明かりの届く距離（m） */
export const BASE_REACH = 100;
/** 建物を探すときに使う、マスの1辺（m） */
const CELL = 50;

/** 直せる建物の、地図の建物（CityMap.buildings）での番号。地区の外の建物は、直す対象に入らない。 */
export const housesIn = (map: Pick<CityMap, 'buildings'>): number[] => map.buildings.flatMap(({ district }, house) => (district > 0 ? [house] : []));

const corner = (ring: Coords, i: number): Point => ({ x: ring[i]!, y: ring[i + 1]! });

/** 壁と壁の間の、いちばん狭い所。enough 以下と分かったら、そこで打ち切る。 */
function betweenWalls(a: Coords, b: Coords, enough: number): number {
  let gap = Infinity;
  for (const [ring, other] of [[a, b], [b, a]] as const) {
    for (let i = 0; i < ring.length; i += 2) {
      gap = Math.min(gap, toWall(corner(ring, i), other));
      if (gap <= enough) return gap;
    }
  }
  return gap;
}

/** 四角と四角の間の距離。重なっていれば 0。 */
const betweenBoxes = (a: Box, b: Box) =>
  Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));

/** 橋やバス停ごとの、まわりの建物と、その逆 */
interface Beside {
  readonly ofSpot: readonly (readonly number[])[];
  readonly ofBuilding: ReadonlyMap<number, readonly number[]>;
}

export class Town {
  readonly buildings: readonly RepairBuilding[];
  readonly blocks: readonly Block[];
  /** 建物ごとに、属する一角の番号 */
  readonly blockOf: readonly number[];
  /** 起動基地の位置 */
  readonly base: Point;
  /** 起動基地の明かりが届く、最初に直せる建物。近い順。 */
  readonly starters: readonly number[];
  /**
   * 街灯を直せる橋。修理の対象としては、建物の続きの番号（buildings.length + 橋の番号）で呼ぶ。
   * 建物か橋かバス停のどれかを指す番号は、変数名を site にする。
   */
  readonly crossings: readonly Crossing[];
  /** 直せるバス停。修理の対象としては、橋の続きの番号（buildings.length + crossings.length + バス停の番号）で呼ぶ。 */
  readonly stops: readonly Stop[];
  /** 街の名札。地図ファイルの名前と同じ。 */
  readonly id: string;
  /** 市区町村の番号。部品と作業力は、市区町村ごとに持つ。 */
  readonly city: string;
  /** 街の駅と、そこから延ばす線路。駅のない街では null。 */
  readonly station: StationPlan | null;
  /** 主人公機が自分で直す大仕事。直す建物の番号ごと。 */
  readonly trials: ReadonlyMap<number, TrialPlan>;
  /** 建物づたいに届く建物。調べた条件ごと。 */
  private readonly chains = new Map<string, ReadonlySet<number>>();
  /** 橋と、バス停の、まわりの建物 */
  private shores: Beside | null = null;
  private beside: Beside | null = null;
  private lines: readonly (readonly number[])[] | null = null;
  private readonly boxes: readonly Box[];
  private readonly cells = new Map<string, number[]>();
  /** まわりの建物。明かりの届く距離ごと、建物ごと。 */
  private readonly around = new Map<number, Map<number, readonly number[]>>();
  private readonly byId: ReadonlyMap<string, number>;

  constructor(buildings: readonly RepairBuilding[], blocks: readonly Block[], base: Point, crossings: readonly Crossing[] = [], city = '', station: StationPlan | null = null, stops: readonly Stop[] = [], id = '', trials: readonly TrialPlan[] = []) {
    this.id = id;
    this.buildings = buildings;
    this.blocks = blocks;
    this.base = base;
    this.crossings = crossings;
    this.stops = stops;
    this.city = city;
    this.station = station;
    const blockOf: number[] = [];
    blocks.forEach(({ members }, block) => members.forEach((building) => (blockOf[building] = block)));
    this.blockOf = blockOf;
    this.byId = new Map([...buildings, ...crossings, ...stops].map(({ id }, i) => [id, i]));
    this.trials = new Map(trials.flatMap((plan) => (this.byId.has(plan.building) ? [[this.byId.get(plan.building)!, plan] as const] : [])));
    this.boxes = buildings.map(({ ring }) => bounds(ring));
    this.boxes.forEach((box, building) => {
      for (const key of this.keysIn(box)) this.cells.set(key, [...(this.cells.get(key) ?? []), building]);
    });
    const far = buildings.map((_, building) => this.gapTo(building, base));
    this.starters = [...buildings.keys()].filter((building) => far[building]! <= BASE_REACH).sort((a, b) => far[a]! - far[b]!);
  }

  /** 名札（建物は way/…、橋は bridge/…（2つめからの街では、頭に街の名札が付く）、バス停は stop/…）で探す。いまの地図になければ undefined。 */
  find(id: string): number | undefined {
    return this.byId.get(id);
  }

  idOf(site: number): string {
    return (this.crossingAt(site) ?? this.stopAt(site) ?? this.buildings[site]!).id;
  }

  /** 橋の番号から、修理の対象としての番号を求める。 */
  siteOf(crossing: number): number {
    return this.buildings.length + crossing;
  }

  /** 橋なら、その橋。ほかなら null。 */
  crossingAt(site: number): Crossing | null {
    return this.crossings[site - this.buildings.length] ?? null;
  }

  /** バス停の番号から、修理の対象としての番号を求める。 */
  stopSite(stop: number): number {
    return this.buildings.length + this.crossings.length + stop;
  }

  /** 修理の対象としての番号から、バス停の番号を求める。バス停でなければ null。 */
  stopOf(site: number): number | null {
    const stop = site - this.buildings.length - this.crossings.length;
    return this.stops[stop] ? stop : null;
  }

  /** バス停なら、そのバス停。ほかなら null。 */
  stopAt(site: number): Stop | null {
    return this.stops[site - this.buildings.length - this.crossings.length] ?? null;
  }

  /** 大仕事として直す建物なら、その中身。ほかなら null。 */
  trialAt(site: number): TrialPlan | null {
    return this.trials.get(site) ?? null;
  }

  isBuilding(site: number): boolean {
    return site < this.buildings.length;
  }

  /** バス停を直すと明かりの届く、まわりの建物 */
  besideStop(stop: number): readonly number[] {
    return this.findStops().ofSpot[stop]!;
  }

  /** 建物を直すと明かりの届くバス停 */
  stopsNear(building: number): readonly number[] {
    return this.findStops().ofBuilding.get(building) ?? [];
  }

  /** 直したバス停から、バスで行けるバス停。近い順。 */
  stopsAround(stop: number): readonly number[] {
    const all = [...this.stops.keys()];
    this.lines ??= all.map((a) => all.filter((b) => b !== a && this.stopGap(a, b) <= BUS_REACH).sort((b, c) => this.stopGap(a, b) - this.stopGap(a, c)));
    return this.lines[stop]!;
  }

  /** バス停のまわりの建物（besideStop）のうち何棟を直すと、バス停が働き出して、次のバス停へ行けるようになるか */
  stopGoal(stop: number): number {
    return stopGoalFor(this.besideStop(stop).length);
  }

  /** バス停とバス停の間の、まっすぐ測った距離（m） */
  stopGap(a: number, b: number): number {
    return Math.min(...this.stops[a]!.poles.flatMap((from) => this.stops[b]!.poles.map((to) => distance(from, to))));
  }

  private findStops(): Beside {
    return (this.beside ??= this.findBeside(this.stops.map(({ poles }) => ({ points: poles, reach: STOP_REACH }))));
  }

  private readonly alongLines = new WeakMap<readonly Point[], Map<number, readonly number[]>>();

  /** 道の灯の線から、reach メートル以内の建物。line は、細かく区切ってあること。 */
  besideLine(line: readonly Point[], reach: number): readonly number[] {
    const known = this.alongLines.get(line) ?? new Map<number, readonly number[]>();
    this.alongLines.set(line, known);
    const near = known.get(reach) ?? this.findBeside([{ points: line, reach }]).ofSpot[0]!;
    known.set(reach, near);
    return near;
  }

  /** 道の灯の線から、明かりの届く橋。橋ごとに決めた距離で測る。 */
  crossingsBy(line: readonly Point[]): number[] {
    return [...this.crossings.keys()].filter((crossing) => {
      const { line: own, reach } = this.crossings[crossing]!;
      return own.some((a) => line.some((b) => distance(a, b) <= reach));
    });
  }

  /** 道の灯の線から、明かりの届くバス停 */
  stopsBy(line: readonly Point[]): number[] {
    return [...this.stops.keys()].filter((stop) => this.stops[stop]!.poles.some((pole) => line.some((point) => distance(pole, point) <= STOP_REACH)));
  }

  /** 橋を直すと明かりの届く、両岸の建物 */
  besideCrossing(crossing: number): readonly number[] {
    return this.findShores().ofSpot[crossing]!;
  }

  /** 建物を直すと明かりの届く橋 */
  crossingsNear(building: number): readonly number[] {
    return this.findShores().ofBuilding.get(building) ?? [];
  }

  private findShores(): Beside {
    return (this.shores ??= this.findBeside(this.crossings.map(({ line, reach }) => ({ points: line, reach }))));
  }

  /** どの点からも reach メートル以内の建物を、両方向から引けるようにする。 */
  private findBeside(spots: readonly { readonly points: readonly Point[]; readonly reach: number }[]): Beside {
    const ofSpot = spots.map(({ points, reach }) => {
      const near = new Set<number>();
      for (const point of points) {
        for (const building of this.within({ left: point.x, top: point.y, right: point.x, bottom: point.y }, reach)) {
          if (!near.has(building) && this.gapTo(building, point) <= reach) near.add(building);
        }
      }
      return [...near].sort((a, b) => a - b);
    });
    const ofBuilding = new Map<number, number[]>();
    ofSpot.forEach((near, spot) => near.forEach((building) => ofBuilding.set(building, [...(ofBuilding.get(building) ?? []), spot])));
    return { ofSpot, ofBuilding };
  }

  /** 直すと明かりの届く、まわりの建物。自分は含まない。 */
  near(building: number, reach = LIGHT_REACH): readonly number[] {
    const known = this.around.get(reach) ?? new Map<number, readonly number[]>();
    this.around.set(reach, known);
    const near = known.get(building) ?? this.within(this.boxes[building]!, reach).filter((other) => other !== building && this.gapBetween(building, other, reach) <= reach);
    known.set(building, near);
    return near;
  }

  /** 起動基地から、橋を渡らずに、建物を1棟ずつ直していくだけで明かりの届く建物 */
  get chainByLand(): ReadonlySet<number> {
    return this.chainAt(LIGHT_REACH, false);
  }

  /** 起動基地から、建物と橋を順に直していけば明かりの届く建物。強化する前の距離で数える。 */
  get chain(): ReadonlySet<number> {
    return this.chainAt(LIGHT_REACH);
  }

  /** 明かりが reach メートル届くときに、起動基地から順に直していけば明かりの届く建物。usesBridges が false なら、橋を渡らずに届く分だけ。usesStops が true なら、バスで行ける分も入れる。 */
  chainAt(reach: number, usesBridges = true, usesStops = false): ReadonlySet<number> {
    const key = `${reach} ${usesBridges} ${usesStops}`;
    const linked = this.chains.get(key) ?? this.spread(reach, usesBridges, usesStops);
    this.chains.set(key, linked);
    return linked;
  }

  private spread(reach: number, usesBridges: boolean, usesStops: boolean): ReadonlySet<number> {
    const linked = new Set(this.starters);
    const ridden = new Set<number>();
    for (const building of linked) {
      for (const other of this.near(building, reach)) linked.add(other);
      if (usesBridges) for (const crossing of this.crossingsNear(building)) for (const other of this.besideCrossing(crossing)) linked.add(other);
      if (!usesStops) continue;
      const before = ridden.size;
      for (const stop of this.stopsNear(building)) ridden.add(stop);
      if (ridden.size === before) continue;
      for (const stop of ridden) {
        for (const other of this.stopsAround(stop)) ridden.add(other);
        for (const other of this.besideStop(stop)) linked.add(other);
      }
    }
    return linked;
  }

  /** 壁と壁の間の距離（m）。enough 以下と分かれば、正確な値の代わりに、その時点の値を返す。 */
  gapBetween(a: number, b: number, enough = 0): number {
    return betweenWalls(this.buildings[a]!.ring, this.buildings[b]!.ring, enough);
  }

  gapTo(building: number, point: Point): number {
    return toWall(point, this.buildings[building]!.ring);
  }

  /** 四角どうしで測った、おおよその距離。本当の距離より長くはならない。 */
  roughGap(a: number, b: number): number {
    return betweenBoxes(this.boxes[a]!, this.boxes[b]!);
  }

  /** 点にある建物。なければ、reach メートル以内でいちばん近い建物。isWanted で、探す建物を絞れる。 */
  at(point: Point, reach: number, isWanted: (building: number) => boolean = () => true): number | null {
    let nearest: number | null = null;
    let shortest = Infinity;
    for (const building of this.within({ left: point.x, top: point.y, right: point.x, bottom: point.y }, reach)) {
      if (!isWanted(building)) continue;
      const gap = this.gapTo(building, point);
      if (gap > reach || gap >= shortest) continue;
      shortest = gap;
      nearest = building;
    }
    return nearest;
  }

  /** 点のある一角。道の上などで、どの一角の中でもなければ、いちばん近い一角。 */
  blockAt(point: Point): number {
    let nearest = 0;
    let shortest = Infinity;
    this.blocks.forEach(({ shape }, block) => {
      for (const [outer] of shape) {
        const gap = toWall(point, outer!);
        if (gap < shortest) [shortest, nearest] = [gap, block];
      }
    });
    return nearest;
  }

  /** 保存に使う、一角の名札。区分けを作り直しても変わりにくいように、中の建物の番号から決める。 */
  keyOf(block: number): string {
    const numbers = this.blocks[block]!.members.map((building) => Number(this.buildings[building]!.id.split('/')[1]));
    return `block/${Math.min(...numbers)}`;
  }

  /** 自分のものにするのに要る棟数 */
  majority(block: number): number {
    return majorityOf(this.blocks[block]!.members.length);
  }

  /** 建物か橋かバス停の真ん中。ロボットの向かう道を選ぶのに使う。 */
  centerOf(site: number): Point {
    return this.crossingAt(site)?.center ?? this.stopAt(site)?.center ?? middle(this.buildings[site]!.ring);
  }

  /** 建物か橋かバス停の輪郭 */
  ringOf(site: number): Coords {
    return (this.crossingAt(site) ?? this.stopAt(site) ?? this.buildings[site]!).ring;
  }

  private keysIn({ left, top, right, bottom }: Box): string[] {
    const keys: string[] = [];
    for (let x = Math.floor(left / CELL); x <= Math.floor(right / CELL); x++) {
      for (let y = Math.floor(top / CELL); y <= Math.floor(bottom / CELL); y++) keys.push(`${x},${y}`);
    }
    return keys;
  }

  /** 四角から reach メートル以内に、四角で測って入る建物 */
  private within({ left, top, right, bottom }: Box, reach: number): number[] {
    const box = { left: left - reach, top: top - reach, right: right + reach, bottom: bottom + reach };
    const found = new Set(this.keysIn(box).flatMap((key) => this.cells.get(key) ?? []));
    return [...found].filter((building) => betweenBoxes(this.boxes[building]!, { left, top, right, bottom }) <= reach).sort((a, b) => a - b);
  }
}
