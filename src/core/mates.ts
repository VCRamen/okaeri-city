// 仲間の動き。頼まれた仲間が近くの家から走り、着いて働き、帰るまでの段取りと、家の前での立ち位置を決める。画面には触れない。
// 建物は、頼んだ時点で直したことになっている。ここで決めるのは見た目の順番だけで、途中で閉じても失うものはない。

import { distance, isInside, toSegment, type Point } from './geo.ts';
import { sizeOf, type Size } from './repair/job.ts';
import type { Town } from './town.ts';
import type { Spot, WalkGraph } from './walk-graph.ts';

/** 建物の大きさごとの、働きに行く仲間の数 */
const TEAM: Readonly<Record<Size, number>> = { small: 1, medium: 2, large: 3 };
/** 走る速さ（m/秒）と、着くまでの時間の下限と上限（秒）。遠くからは、上限の時間で着くように急ぐ。 */
const RUN = 11;
const RUN_SECONDS = { least: 0.7, most: 2.4 };
/** 着いてから窓がともるまで働く時間と、ともったあとに喜んでから帰り始めるまでの時間（秒） */
const WORK = 1.1;
const CHEER = 0.6;
/** まとめて頼んだとき、次の仲間が出るまでの間（秒）。棟数が多いときは、最後の仲間が LAST 秒までに出るように詰める。 */
const GAP = 0.35;
const LAST = 6;
/** 目を覚ました仲間が、家の前へ出てくるまでの時間（秒） */
const WAKE = 0.8;
/** 壁から仲間の立つ所までの距離と、並んで働くときの間（m） */
const ASIDE = 1.5;
const SHOULDER = 2.6;
/** 走って行く仲間を選ぶとき、道のりを比べる数。川の向こうの家が、まっすぐ測ると近いことがある。 */
const COMPARED = 5;
/** 家の前に立つ仲間を、一度に出す数と、選び直すまでの間（秒） */
const STANDING = 240;
const LOOK_AGAIN = 0.2;
/** 立つ所を、1回に新しく調べる数。1体に約0.2ミリ秒かかるので、何コマかに分ける。 */
const FRESH = 24;

/** 家の前の、仲間の立つ所 */
export interface Door extends Point {
  /** 家から外へ向く向き（長さ1） */
  readonly out: Point;
  /** 前の道の上の位置。走るときに通る。 */
  readonly road: Spot | null;
}

/** 走る、働く、喜ぶ、家から出てくる、家の前に立つ、作業所で溶接を続ける */
export type Doing = 'run' | 'work' | 'cheer' | 'wake' | 'stand' | 'weld';

/** いまの、仲間1体の姿 */
export interface Figure extends Point {
  /** 仲間の家（建物の番号） */
  readonly home: number;
  /** 向いている向き（長さ1） */
  readonly toward: Point;
  readonly doing: Doing;
  /** いまの動きを始めてからの秒数 */
  readonly since: number;
}

/** 家の前に立つ仲間を出す範囲 */
export interface Range {
  readonly at: Point;
  readonly within: number;
}

interface Path {
  readonly points: readonly Point[];
  /** reached[i] は、始まりから points[i] までの距離 */
  readonly reached: readonly number[];
  readonly length: number;
}

/** 1体の、行って帰るまでの予定（秒） */
interface Trip {
  readonly home: number;
  readonly path: Path;
  /** 働いている間に向く向き */
  readonly work: Point;
  readonly leaveAt: number;
  readonly arriveAt: number;
  readonly litAt: number;
  readonly backAt: number;
  readonly homeAt: number;
}

/** 仲間を送るときに選べる家と、そこの仲間の手が空く時刻 */
interface Ready {
  readonly places: readonly { readonly home: number; readonly at: Point }[];
  readonly freeAt: Map<number, number>;
}

/** 走って行く仲間1体。wait は、手が空くまでの秒数。 */
interface Member {
  readonly home: number;
  readonly path: Path;
  readonly wait: number;
}

/** 戸口の前で、count 体が並ぶときの、k 番目の立つ所。壁に沿って少しずつずらす。 */
function beside(door: Door, k: number, count: number): Point {
  const shift = (k - (count - 1) / 2) * SHOULDER;
  return { x: door.x - door.out.y * shift, y: door.y + door.out.x * shift };
}

const unit = (a: Point, b: Point): Point => {
  const length = distance(a, b) || 1;
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
};

function pathOf(corners: readonly Point[]): Path {
  const points = corners.filter((point, i) => i === 0 || distance(corners[i - 1]!, point) > 0.01);
  const reached = [0];
  for (let i = 1; i < points.length; i++) reached.push(reached[i - 1]! + distance(points[i - 1]!, points[i]!));
  return { points, reached, length: reached.at(-1)! };
}

/** 始まりから walked メートル進んだ所と、そこでの向き */
function along({ points, reached, length }: Path, walked: number): { at: Point; toward: Point } {
  if (points.length < 2) return { at: points[0]!, toward: { x: 0, y: 1 } };
  const far = Math.min(length, Math.max(0, walked));
  const next = Math.max(1, reached.findIndex((from) => from >= far));
  const [a, b] = [points[next - 1]!, points[next]!];
  const ratio = (far - reached[next - 1]!) / (reached[next]! - reached[next - 1]!);
  return { at: { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio }, toward: unit(a, b) };
}

export class Mates {
  private readonly town: Town;
  private readonly graph: WalkGraph;
  private readonly doors = new Map<number, Door>();
  private trips: Trip[] = [];
  /** 目を覚まして、家から出てくる仲間と、その時刻 */
  private readonly waking = new Map<number, number>();
  /** 前に選んだ、家の前に立つ仲間 */
  private idle: { figures: Figure[]; until: number; away: string } = { figures: [], until: -Infinity, away: '' };

  constructor(town: Town, graph: WalkGraph) {
    this.town = town;
    this.graph = graph;
  }

  /** 家の前の、仲間の立つ所。前の道にいちばん近い壁の前で、隣の建物に重ならない所を選ぶ。 */
  doorOf(building: number): Door {
    const known = this.doors.get(building);
    if (known) return known;
    const { ring } = this.town.buildings[building]!;
    const center = this.town.centerOf(building);
    const road = this.graph.nearest(center, 200);
    const goal = road ?? center;
    const spots: (Door & { readonly gap: number })[] = [];
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [a, b] = [{ x: ring[j]!, y: ring[j + 1]! }, { x: ring[i]!, y: ring[i + 1]! }];
      const length = distance(a, b);
      if (length < 0.5) continue;
      // 角へ寄りすぎないようにする
      const ratio = Math.min(0.8, Math.max(0.2, toSegment(goal, a, b).ratio));
      const wall = { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio };
      const side = { x: (b.y - a.y) / length, y: -(b.x - a.x) / length };
      const out = isInside({ x: wall.x + side.x * 0.2, y: wall.y + side.y * 0.2 }, ring) ? { x: -side.x, y: -side.y } : side;
      spots.push({ x: wall.x + out.x * ASIDE, y: wall.y + out.y * ASIDE, out, road, gap: distance(goal, wall) });
    }
    spots.sort((a, b) => a.gap - b.gap);
    const { gap: _, ...door } = spots.find((spot) => this.town.at(spot, 0) === null) ?? spots[0]!;
    this.doors.set(building, door);
    return door;
  }

  /**
   * 頼まれた建物へ、近くの仲間を送る。homes は、仲間のいる建物。targets と同じ順に、窓のともる時刻を返す。
   * 仲間が足りないときは、先に出た仲間が帰ってから、続けて行く。
   */
  send(targets: readonly number[], homes: Iterable<number>, now: number): number[] {
    const ready = this.readyIn(homes);
    const gap = Math.min(GAP, LAST / Math.max(1, targets.length));
    return targets.map((target, i) => this.leave(target, this.teamFor(target, ready, now + i * gap), now + i * gap, ready));
  }

  /** 強化を頼まれた建物へ、homes の中から近い仲間を送る。その建物の仲間も、並んで働く。取り付け終わる時刻を返す。 */
  fit(target: number, homes: Iterable<number>, now: number): number {
    const ready = this.readyIn([...homes].filter((home) => home !== target));
    // その建物の仲間は、家の前から、並ぶ所まで寄るだけ
    const door = this.doorOf(target);
    const resident: Member = { home: target, path: { points: [door, door], reached: [0, 0], length: 0 }, wait: Math.max(0, (ready.freeAt.get(target) ?? 0) - now) };
    return this.leave(target, [resident, ...this.teamFor(target, ready, now)], now, ready);
  }

  private readyIn(homes: Iterable<number>): Ready {
    // 目を覚ましている途中の仲間は、家の前へ出てきてから行ける
    const freeAt = new Map([...this.waking].map(([home, at]) => [home, at + WAKE]));
    for (const { home, homeAt } of this.trips) freeAt.set(home, Math.max(homeAt, freeAt.get(home) ?? 0));
    return { places: [...homes].map((home) => ({ home, at: this.town.centerOf(home) })), freeAt };
  }

  /** target へ行く仲間を、建物の大きさに合わせた数だけ選ぶ。早く着ける順。 */
  private teamFor(target: number, { places, freeAt }: Ready, start: number): Member[] {
    const count = Math.min(places.length, TEAM[sizeOf(this.town.buildings[target]!.area)]);
    const waitOf = (home: number) => Math.max(0, (freeAt.get(home) ?? 0) - start);
    return this.nearestTo(target, places, count + COMPARED, waitOf)
      .map((home) => ({ home, path: this.pathTo(home, target), wait: waitOf(home) }))
      .sort((a, b) => a.wait - b.wait || a.path.length - b.path.length)
      .slice(0, count);
  }

  /** 選んだ仲間の、行って帰るまでの予定を立てる。明かりがともる時刻を返す。 */
  private leave(target: number, team: readonly Member[], start: number, { freeAt }: Ready): number {
    const door = this.doorOf(target);
    const runs = team.map(({ home, path, wait }, k) => {
      const leaveAt = start + wait;
      const arriveAt = leaveAt + Math.min(RUN_SECONDS.most, Math.max(RUN_SECONDS.least, path.length / RUN));
      return { home, path: pathOf([...path.points.slice(0, -1), beside(door, k, team.length)]), leaveAt, arriveAt };
    });
    // 全員がそろってから、窓がともる
    const litAt = Math.max(start + RUN_SECONDS.least, ...runs.map(({ arriveAt }) => arriveAt)) + WORK;
    for (const run of runs) {
      const backAt = litAt + CHEER;
      const homeAt = backAt + (run.arriveAt - run.leaveAt);
      this.trips.push({ ...run, work: { x: -door.out.x, y: -door.out.y }, litAt, backAt, homeAt });
      freeAt.set(run.home, homeAt);
    }
    return litAt;
  }

  /** 建物で眠っていた仲間が、at に目を覚まして、家の前へ出てくる。 */
  wake(building: number, at: number): void {
    this.waking.set(building, at);
  }

  /** いま動いている仲間。家の前へ帰った分は、忘れる。 */
  moving(time: number): Figure[] {
    this.trips = this.trips.filter(({ homeAt }) => time < homeAt);
    for (const [building, at] of this.waking) if (time >= at + WAKE) this.waking.delete(building);
    const figures = this.trips.filter(({ leaveAt }) => time >= leaveAt).map((trip) => this.onTrip(trip, time));
    for (const [home, at] of this.waking) {
      if (time < at) continue;
      const door = this.doorOf(home);
      const left = (1 - (time - at) / WAKE) * (ASIDE + 0.6);
      figures.push({ home, x: door.x - door.out.x * left, y: door.y - door.out.y * left, toward: door.out, doing: 'wake', since: time - at });
    }
    return figures;
  }

  /**
   * 街に出す仲間を、毎コマ選ぶ。動いている分と、作業所で働く分はどこにいても、家の前に立つ分は range の中だけを出す。
   * workshops は、作業所と、そこで働く仲間の数。
   */
  appear(range: Range | null, homes: Iterable<number>, time: number, workshops: ReadonlyMap<number, number> = new Map()): { moving: Figure[]; standing: Figure[]; welding: Figure[] } {
    const moving = this.moving(time);
    // 出かけた仲間と帰った仲間は、すぐに入れ替える
    const away = range ? [...moving.map(({ home }) => home), ...workshops.keys()].join() : '-';
    if (time >= this.idle.until || away !== this.idle.away) {
      const idle = [...homes].filter((home) => !workshops.has(home));
      this.idle = { figures: range ? this.standing(range, STANDING, idle, time, FRESH) : [], until: time + LOOK_AGAIN, away };
    }
    return { moving, standing: this.idle.figures, welding: this.welding(workshops, time) };
  }

  /** 作業所の戸口で、溶接を続ける仲間。1体目は作業所の仲間なので、頼まれて出かけている間は抜ける。 */
  welding(workshops: ReadonlyMap<number, number>, time: number): Figure[] {
    const away = this.awayAt(time);
    return [...workshops].flatMap(([home, count]) => {
      const door = this.doorOf(home);
      const team = Array.from({ length: count }, (_, k): Figure =>
        ({ home, ...beside(door, k, count), toward: { x: -door.out.x, y: -door.out.y }, doing: 'weld', since: time }));
      return away.has(home) ? team.slice(1) : team;
    });
  }

  /** 家の前にいない仲間の家 */
  private awayAt(time: number): Set<number> {
    const away = new Set(this.trips.filter(({ leaveAt, homeAt }) => time >= leaveAt && time < homeAt).map(({ home }) => home));
    for (const [building, from] of this.waking) if (time < from + WAKE) away.add(building);
    return away;
  }

  /** 家の前に立っている仲間。近い順に、count 体まで。fresh は、立つ所を新しく調べてよい数。 */
  standing({ at, within }: Range, count: number, homes: Iterable<number>, time: number, fresh = Infinity): Figure[] {
    const away = this.awayAt(time);
    const near: { home: number; gap: number }[] = [];
    for (const home of homes) {
      const gap = distance(this.centerOf(home), at);
      if (gap <= within && !away.has(home)) near.push({ home, gap });
    }
    let left = fresh;
    return near.sort((a, b) => a.gap - b.gap).slice(0, count).flatMap(({ home }): Figure[] => {
      if (!this.doors.has(home) && left-- <= 0) return [];
      const { x, y, out } = this.doorOf(home);
      return [{ home, x, y, toward: out, doing: 'stand', since: time }];
    });
  }

  private readonly centers = new Map<number, Point>();

  private centerOf(building: number): Point {
    const known = this.centers.get(building) ?? this.town.centerOf(building);
    this.centers.set(building, known);
    return known;
  }

  private onTrip({ home, path, work, leaveAt, arriveAt, litAt, backAt, homeAt }: Trip, time: number): Figure {
    if (time < arriveAt) {
      const { at, toward } = along(path, path.length * eased((time - leaveAt) / (arriveAt - leaveAt)));
      return { home, ...at, toward, doing: 'run', since: time - leaveAt };
    }
    const { x, y } = path.points.at(-1)!;
    if (time < litAt) return { home, x, y, toward: work, doing: 'work', since: time - arriveAt };
    if (time < backAt) return { home, x, y, toward: { x: -work.x, y: -work.y }, doing: 'cheer', since: time - litAt };
    const { at, toward } = along(path, path.length * (1 - eased((time - backAt) / (homeAt - backAt))));
    return { home, ...at, toward: { x: -toward.x, y: -toward.y }, doing: 'run', since: time - backAt };
  }

  /** 早く手の空く仲間から先に、まっすぐ測って近い順に選ぶ。wait は、手が空くまでの秒数。 */
  private nearestTo(target: number, places: readonly { home: number; at: Point }[], count: number, wait: (home: number) => number): number[] {
    const goal = this.town.centerOf(target);
    const best: { home: number; wait: number; gap: number }[] = [];
    const isBefore = (a: { wait: number; gap: number }, b: { wait: number; gap: number }) => a.wait < b.wait || (a.wait === b.wait && a.gap < b.gap);
    for (const { home, at } of places) {
      const one = { home, wait: wait(home), gap: distance(at, goal) };
      if (best.length === count && !isBefore(one, best[count - 1]!)) continue;
      const rank = best.findIndex((other) => isBefore(one, other));
      best.splice(rank < 0 ? best.length : rank, 0, one);
      if (best.length > count) best.pop();
    }
    return best.map(({ home }) => home);
  }

  /** 家の前から、道を通って、頼まれた建物の前まで */
  private pathTo(home: number, target: number): Path {
    const [from, to] = [this.doorOf(home), this.doorOf(target)];
    const route = from.road && to.road && this.graph.route(from.road, to.road);
    return pathOf([from, ...(route?.points ?? []), to]);
  }
}

/** 走り始めと着くときだけ、少しゆっくりにする。 */
const eased = (t: number) => 0.6 * t + 0.4 * t * t * (3 - 2 * t);
