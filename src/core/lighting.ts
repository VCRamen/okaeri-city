// どの明かりが、いつともるか。時刻はゲームを開いてからの秒数で、暗いままのものは Infinity。画面には触れない。

import { area, distance, isInside, middle, scatter, toSegment, type Coords, type Point } from './geo.ts';
import { bridgeLamps, lampsAround, moatAround, moatLamps, roadLamps, stopLamps, type Lamp } from './lamps.ts';
import type { CityMap } from './map-file.ts';
import type { Route, Spot, WalkGraph } from './walk-graph.ts';

/** 地区が完成したとき、最後に明かりが届く目印 */
export interface Landmark extends Point {
  readonly district: number;
  /** 目印を囲む堀の岸にも、灯りを並べるか */
  readonly hasMoat: boolean;
  /** 目印そのものがともす光の半径（m）。光らない目印では 0。 */
  readonly lamp: number;
}

/** 地区が完成してから、それぞれの明かりがともり始める秒数と、ともり終わる秒数 */
const STREETS = [0.4, 5.6] as const;
const MOAT = [5, 7] as const;
const GROUNDS = [6.8, 7.8] as const;
export const LANDMARK_AFTER = 8;

/** 施設を動かしたとき最初にともす一灯は、主人公機と名前に隠れないように、これだけ離れたものを選ぶ（m） */
const FIRST_LAMP_FROM = 25;
/** 最初の一灯から、ほかの街灯へ広がり始めるまでの間（秒） */
const FIRST_LAMP_PAUSE = 1.1;

/** 送電した道の、両側の家まで明かりが届く距離（m） */
const ROADSIDE = 26;

/** 街の明かりを受け持つまとまり。目印のある緑地と堀は街路より後に、目印は最後にともす。橋とバス停（alone）は、それを直したときにだけともす。 */
type Part = 'streets' | 'grounds' | 'moat' | 'landmark' | 'alone';

const between = ([from, to]: readonly [number, number], ratio: number) => from + (to - from) * ratio;

export class Lighting {
  readonly lamps: readonly Lamp[];
  /** CityMap.buildings と同じ順 */
  readonly houseTimes: Float64Array;
  /** lamps と同じ順 */
  readonly lampTimes: Float64Array;
  /** 時刻を書き換えるたびに増える。 */
  version = 0;

  private readonly map: CityMap;
  /** 橋ごとの、街灯の番号 */
  private readonly ofBridges: readonly (readonly number[])[];
  /** バス停ごとの、灯りの番号 */
  private readonly ofStops: readonly (readonly number[])[];
  private readonly graph: WalkGraph;
  private readonly landmarks: readonly Landmark[];
  private readonly centers: readonly Point[];
  private readonly lampParts: readonly Part[];
  private readonly houseParts: readonly Part[];

  constructor(map: CityMap, graph: WalkGraph, landmarks: readonly Landmark[]) {
    this.map = map;
    this.graph = graph;
    this.landmarks = landmarks;
    this.centers = map.buildings.map(({ ring }) => middle(ring));
    const grounds = landmarks.map((landmark) => map.green.find(([ring]) => isInside(landmark, ring!))?.[0]).filter((ring): ring is Coords => ring !== undefined);
    const partOf = (point: Point): Part => (grounds.some((ring) => isInside(point, ring)) ? 'grounds' : 'streets');
    const alongMoats = landmarks.flatMap((landmark) => {
      const moat = landmark.hasMoat ? moatAround(map, landmark) : null;
      return moat ? moatLamps(map, moat) : [];
    });
    const alongRoads = roadLamps(map);
    const ofLandmarks = landmarks.filter(({ lamp }) => lamp > 0).map(({ x, y, district, lamp }): Lamp => ({ x, y, district, reach: lamp, road: null }));
    const alongBridges = bridgeLamps(map);
    const byStops = stopLamps(map);
    this.lamps = [...alongRoads, ...alongMoats, ...ofLandmarks, ...alongBridges.flat(), ...byStops.flat()];
    let first = this.lamps.length - alongBridges.flat().length - byStops.flat().length;
    this.ofBridges = alongBridges.map((own) => own.map(() => first++));
    this.ofStops = byStops.map((own) => own.map(() => first++));
    this.lampParts = [...alongRoads.map(partOf), ...alongMoats.map((): Part => 'moat'), ...ofLandmarks.map((): Part => 'landmark'), ...[...alongBridges, ...byStops].flat().map((): Part => 'alone')];
    this.houseParts = this.centers.map(partOf);
    this.houseTimes = new Float64Array(map.buildings.length).fill(Infinity);
    this.lampTimes = new Float64Array(this.lamps.length).fill(Infinity);
  }

  /** 施設の前の一灯から始めて、reach メートル以内の街灯をともす。 */
  lightAround(from: Point, reach: number, now: number): void {
    const far = this.lamps.map((lamp, i) => (this.lampParts[i] === 'landmark' || this.lampParts[i] === 'alone' ? Infinity : distance(lamp, from)));
    const first = Math.min(...far.filter((d) => d >= FIRST_LAMP_FROM));
    this.lamps.forEach((_, i) => {
      if (far[i]! <= reach) this.lightLamp(i, far[i] === first ? now : now + FIRST_LAMP_PAUSE + far[i]! / 80);
    });
    this.version++;
  }

  /** 直した1棟の窓をともす。まわりの家と街灯は、そのままにする。 */
  lightOne(house: number, now: number): void {
    this.lightHouse(house, now);
    this.version++;
  }

  /** 橋の街灯を、from に近いほうの岸から順にともす。crossing は、crossingsIn での番号。seconds は、向こう岸まで届くのにかかる時間。 */
  lightBridge(crossing: number, from: Point, now: number, seconds: number): void {
    const own = this.ofBridges[crossing]!;
    const far = own.map((lamp) => distance(this.lamps[lamp]!, from));
    const [nearest, farthest] = [Math.min(...far), Math.max(...far)];
    own.forEach((lamp, i) => this.lightLamp(lamp, now + ((far[i]! - nearest) / Math.max(1, farthest - nearest)) * seconds));
    this.version++;
  }

  /** バス停の灯りをともす。stop は、stopsIn での番号。 */
  lightStop(stop: number, now: number): void {
    for (const lamp of this.ofStops[stop]!) this.lightLamp(lamp, now);
    this.version++;
  }

  /** 取った一角を囲む道の街灯を、from に近い所から両回りにともす。seconds は、向こう側まで届くのにかかる時間。家の窓はともさない。 */
  lightBlock(shape: readonly (readonly Coords[])[], from: Point, now: number, seconds: number): void {
    for (const { lamp, order } of lampsAround(this.map, this.lamps, shape, from)) this.lightLamp(lamp, now + order * seconds);
    this.version++;
  }

  /** 道の線に沿って、街灯だけをともす。seconds は、端から端まで届くのにかかる時間。線の近くの点へ、明かりの届く時刻を引く手順を返す。 */
  lightRoad(line: readonly Point[], now: number, seconds: number): (point: Point, within: number) => number | null {
    const far = [0];
    for (let i = 1; i < line.length; i++) far.push(far[i - 1]! + distance(line[i - 1]!, line[i]!));
    const reached = (point: Point, within: number): number | null => {
      let nearest = within;
      let at: number | null = null;
      for (let i = 1; i < line.length; i++) {
        const { gap, ratio } = toSegment(point, line[i - 1]!, line[i]!);
        if (gap > nearest) continue;
        nearest = gap;
        at = far[i - 1]! + (far[i]! - far[i - 1]!) * ratio;
      }
      return at === null ? null : now + (at / Math.max(1, far.at(-1)!)) * seconds;
    };
    this.lamps.forEach((lamp, i) => {
      const time = this.lampParts[i] === 'landmark' || this.lampParts[i] === 'alone' ? null : reached(lamp, 12);
      if (time !== null) this.lightLamp(i, time);
    });
    this.version++;
    return reached;
  }

  /** 送電した道に沿って、街灯と両側の家をともす。seconds は、端から端まで届くのにかかる時間。 */
  lightAlong(route: Route, now: number, seconds: number): void {
    const reached = this.lightRoad(route.points, now, seconds);
    this.map.buildings.forEach(({ district, ring }, i) => {
      const time = district > 0 ? reached(this.centers[i]!, ROADSIDE + Math.sqrt(area(ring)) / 2) : null;
      if (time !== null) this.lightHouse(i, time + 0.3 + scatter(i + 0.5) * 0.7);
    });
    this.version++;
  }

  /**
   * 地区の全体をともす。最後に直した施設から街路と家々の窓へ広がり、堀端、目印のある緑地の順に届く。
   * 目印に明かりが届くのは LANDMARK_AFTER 秒後。
   */
  lightDistrict(district: number, from: Spot, now: number): void {
    const far = this.farFrom(from);
    const lampsIn = (part: Part) => this.lamps.map((_, i) => i).filter((i) => this.lamps[i]!.district === district && this.lampParts[i] === part);
    const [streets, grounds, moat] = [lampsIn('streets'), lampsIn('grounds'), lampsIn('moat')];
    const landmark = this.landmarks.find((l) => l.district === district);
    const times = new Map<number, number>();

    for (const [lamps, span] of [[streets, STREETS], [grounds, GROUNDS]] as const) {
      const farthest = Math.max(1, ...lamps.map((i) => far[i]!));
      // 近くの一灯ずつが見えるように、ゆっくり始めてだんだん速く広げる
      for (const i of lamps) times.set(i, between(span, (far[i]! / farthest) ** 0.6));
    }
    const first = moat.reduce((best, i, k) => (distance(this.lamps[i]!, from) < distance(this.lamps[moat[best]!]!, from) ? k : best), 0);
    moat.forEach((i, k) => {
      const steps = Math.abs(k - first);
      times.set(i, between(MOAT, Math.min(steps, moat.length - steps) / (moat.length / 2)));
    });
    for (const i of lampsIn('landmark')) times.set(i, LANDMARK_AFTER);
    for (const [i, time] of times) this.lightLamp(i, now + time);

    this.map.buildings.forEach((building, i) => {
      if (building.district !== district) return;
      if (landmark && isInside(landmark, building.ring)) return this.lightHouse(i, now + LANDMARK_AFTER);
      const lamp = this.nearestLamp(this.centers[i]!, this.houseParts[i] === 'grounds' ? grounds : streets);
      this.lightHouse(i, now + times.get(lamp)! + 0.3 + scatter(i + 0.5) * 0.9);
    });
    this.version++;
  }

  /** 建物と街灯を、地区の外まで残らずともす。描画の速さを測るのに使う。 */
  lightEverything(now: number): void {
    this.houseTimes.fill(now);
    this.lampTimes.fill(now);
    this.version++;
  }

  /** これからともる明かりを、すべていまともす。演出をとばすのに使う。 */
  finish(now: number): void {
    for (const times of [this.houseTimes, this.lampTimes]) {
      times.forEach((time, i) => {
        if (time > now && time < Infinity) times[i] = now;
      });
    }
    this.version++;
  }

  /** 道のりで測った、街灯までの距離。歩けない道の街灯は、直線の距離から見積もる。 */
  private farFrom(from: Spot): number[] {
    const cost = this.graph.distances(from);
    return this.lamps.map((lamp) => {
      const walk = lamp.road ? Math.min(cost[lamp.road.a]! + lamp.road.toA, cost[lamp.road.b]! + lamp.road.toB) : Infinity;
      return walk < Infinity ? walk : distance(lamp, from) * 1.3;
    });
  }

  /** 候補の街灯のうち、いちばん近いもの。建物の数だけ呼ぶので、距離は2乗のまま比べる。 */
  private nearestLamp(to: Point, candidates: readonly number[]): number {
    let nearest = candidates[0]!;
    let gap = Infinity;
    for (const i of candidates) {
      const lamp = this.lamps[i]!;
      const squared = (lamp.x - to.x) ** 2 + (lamp.y - to.y) ** 2;
      if (squared < gap) {
        gap = squared;
        nearest = i;
      }
    }
    return nearest;
  }

  /** すでにともっているものは、そのままにする。 */
  private lightLamp(index: number, time: number): void {
    this.lampTimes[index] = Math.min(this.lampTimes[index]!, time);
  }

  private lightHouse(index: number, time: number): void {
    this.houseTimes[index] = Math.min(this.houseTimes[index]!, time);
  }
}
