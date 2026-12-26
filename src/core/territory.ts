// 陣取りの決まり。直した建物、次に直せる建物、取った一角、部品の数を受け持つ。画面には触れない。
// 部品は、進むための条件にしない。明かりの届く建物は、手持ちが 0 個でも、いつでも直せる。

import { BALANCE } from './balance.ts';
import { distance, type Point } from './geo.ts';
import type { LampRoad } from './lamp-roads.ts';
import { LIGHT_REACH, type Town } from './town.ts';

export interface Territory {
  /** 起動基地が動いているか。動かすまでは、どの建物にも明かりが届かない。 */
  readonly isAwake: boolean;
  /** 直した建物から、明かりの届く距離（m） */
  readonly reach: number;
  /** 手持ちの部品の数 */
  readonly parts: number;
  /** 直した建物。直した順に並ぶ。 */
  readonly repaired: ReadonlySet<number>;
  /** 明かりが届いていて、まだ直していない建物 */
  readonly open: ReadonlySet<number>;
  /** 自分のものになった一角。取った順に並ぶ。 */
  readonly taken: ReadonlySet<number>;
  /** 一角ごとの、直した棟数 */
  readonly counts: readonly number[];
  /** 明かりが届いていて、まだ街灯を直していない橋。Town.crossings での番号。 */
  readonly openCrossings: ReadonlySet<number>;
  /** 街灯を直した橋。直した順に並ぶ。 */
  readonly litCrossings: ReadonlySet<number>;
  /** まわりの建物を直したか、働いているバス停からバスで行けて、まだ直していないバス停。Town.stops での番号。 */
  readonly openStops: ReadonlySet<number>;
  /** 直したバス停。直した順に並ぶ。 */
  readonly litStops: ReadonlySet<number>;
  /** 直したバス停のうち、まわりの建物も決まった数だけ直して、働いているもの。ここから、次のバス停へ行ける。 */
  readonly runningStops: ReadonlySet<number>;
  /** 直した道の灯。直した順に並ぶ。陣地の数には入れない。 */
  readonly lamps: readonly LampRoad[];
}

/** 1棟か、橋かバス停を1つ直した結果 */
export interface Outcome {
  readonly territory: Territory;
  /** 新しく明かりの届いた建物 */
  readonly opened: readonly number[];
  /** 新しく明かりの届いた橋 */
  readonly openedCrossings: readonly number[];
  /** 新しく直せるようになったバス停 */
  readonly openedStops: readonly number[];
  /** いま働き出したバス停 */
  readonly startedStops: readonly number[];
  /** 過半数に届いて、いま自分のものになった一角 */
  readonly taken: number | null;
  /** いま最後の1棟まで直しきった一角 */
  readonly filled: number | null;
  /** 見つかった部品の数。一角で見つかった分を含む。 */
  readonly found: number;
}

export interface BlockCount {
  readonly repaired: number;
  readonly total: number;
  /** 自分のものにするまでの残り。取ったあとは 0。 */
  readonly toTake: number;
  /** 全棟を直すまでの残り */
  readonly toFill: number;
  readonly isTaken: boolean;
  readonly isFilled: boolean;
}

export function asleep(town: Town): Territory {
  return { isAwake: false, reach: LIGHT_REACH, parts: 0, repaired: new Set(), open: new Set(), taken: new Set(), counts: town.blocks.map(() => 0), openCrossings: new Set(), litCrossings: new Set(), openStops: new Set(), litStops: new Set(), runningStops: new Set(), lamps: [] };
}

/** 直したバス停が働き出すまでの、まわりの建物の数。repaired は、goal を超えても数える。 */
export function stopCount(town: Town, { repaired }: Pick<Territory, 'repaired'>, stop: number): { readonly repaired: number; readonly goal: number; readonly rest: number } {
  const goal = town.stopGoal(stop);
  const count = town.besideStop(stop).reduce((sum, building) => sum + (repaired.has(building) ? 1 : 0), 0);
  return { repaired: count, goal, rest: Math.max(0, goal - count) };
}

const unchanged = (territory: Territory): Outcome => ({ territory, opened: [], openedCrossings: [], openedStops: [], startedStops: [], taken: null, filled: null, found: 0 });

/** 起動基地を動かす。まわりの建物に明かりが届く。 */
export function wake(town: Town, territory: Territory): Territory {
  if (territory.isAwake) return territory;
  return { ...territory, isAwake: true, open: new Set([...territory.open, ...town.starters.filter((building) => !territory.repaired.has(building))]) };
}

/** 部品を使う。足りなければ、何も変わらない。 */
export function spend(territory: Territory, parts: number): Territory {
  return parts > 0 && parts <= territory.parts ? { ...territory, parts: territory.parts - parts } : territory;
}

/** 1棟を直す。reward は、部品を使わずに直しきって見つかった部品の数。明かりの届いていない建物は直せない。 */
export function repair(town: Town, territory: Territory, building: number, reward: number): Outcome {
  if (!territory.open.has(building)) return unchanged(territory);
  const repaired = new Set(territory.repaired).add(building);
  const opened = town.near(building, territory.reach).filter((other) => !repaired.has(other) && !territory.open.has(other));
  const open = new Set(territory.open);
  open.delete(building);
  for (const other of opened) open.add(other);
  const openedCrossings = town.crossingsNear(building).filter((crossing) => !territory.litCrossings.has(crossing) && !territory.openCrossings.has(crossing));
  const startedStops = town.stopsNear(building).filter((stop) => territory.litStops.has(stop) && !territory.runningStops.has(stop) && stopCount(town, { repaired }, stop).rest === 0);
  const openedStops = [...new Set([...town.stopsNear(building), ...startedStops.flatMap((stop) => town.stopsAround(stop))])].filter((stop) => !territory.litStops.has(stop) && !territory.openStops.has(stop));

  const block = town.blockOf[building]!;
  const counts = territory.counts.map((count, i) => (i === block ? count + 1 : count));
  const isTaken = !territory.taken.has(block) && counts[block]! >= town.majority(block);
  const found = reward + (isTaken ? BALANCE.blockParts : 0);
  return {
    territory: { ...territory, parts: territory.parts + found, repaired, open, counts, openCrossings: new Set([...territory.openCrossings, ...openedCrossings]), openStops: new Set([...territory.openStops, ...openedStops]), runningStops: new Set([...territory.runningStops, ...startedStops]), taken: isTaken ? new Set(territory.taken).add(block) : territory.taken },
    opened,
    openedCrossings,
    openedStops,
    startedStops,
    taken: isTaken ? block : null,
    filled: counts[block] === town.blocks[block]!.members.length ? block : null,
    found,
  };
}

/** 橋の街灯を直す。両岸の建物に明かりが届く。明かりの届いていない橋は直せない。 */
export function repairCrossing(town: Town, territory: Territory, crossing: number, reward: number): Outcome {
  if (!territory.openCrossings.has(crossing)) return unchanged(territory);
  const opened = town.besideCrossing(crossing).filter((building) => !territory.repaired.has(building) && !territory.open.has(building));
  const openCrossings = new Set(territory.openCrossings);
  openCrossings.delete(crossing);
  return {
    territory: {
      ...territory, parts: territory.parts + reward, open: new Set([...territory.open, ...opened]),
      openCrossings, litCrossings: new Set(territory.litCrossings).add(crossing),
    },
    opened, openedCrossings: [], openedStops: [], startedStops: [], taken: null, filled: null, found: reward,
  };
}

/** バス停を直す。まわりの建物に明かりが届く。まわりをもう決まった数だけ直してあれば、すぐに働き出し、そこからバスで行けるバス停も直せるようになる。 */
export function repairStop(town: Town, territory: Territory, stop: number, reward: number): Outcome {
  if (!territory.openStops.has(stop)) return unchanged(territory);
  const opened = town.besideStop(stop).filter((building) => !territory.repaired.has(building) && !territory.open.has(building));
  const isRunning = stopCount(town, territory, stop).rest === 0;
  const openedStops = (isRunning ? town.stopsAround(stop) : []).filter((other) => !territory.litStops.has(other) && !territory.openStops.has(other));
  const openStops = new Set([...territory.openStops, ...openedStops]);
  openStops.delete(stop);
  return {
    territory: { ...territory, parts: territory.parts + reward, open: new Set([...territory.open, ...opened]), openStops, litStops: new Set(territory.litStops).add(stop), runningStops: isRunning ? new Set(territory.runningStops).add(stop) : territory.runningStops },
    opened, openedCrossings: [], openedStops, startedStops: isRunning ? [stop] : [], taken: null, filled: null, found: reward,
  };
}

/** 道の灯をともす。まわりの建物と、橋と、バス停に明かりが届く。延ばせる所かは、呼ぶ側（Play）が確かめる。 */
export function lightLamps(town: Town, territory: Territory, road: LampRoad): Outcome {
  const opened = town.besideLine(road.line, territory.reach).filter((building) => !territory.repaired.has(building) && !territory.open.has(building));
  const openedCrossings = town.crossingsBy(road.line).filter((crossing) => !territory.litCrossings.has(crossing) && !territory.openCrossings.has(crossing));
  const openedStops = town.stopsBy(road.line).filter((stop) => !territory.litStops.has(stop) && !territory.openStops.has(stop));
  return {
    ...unchanged(territory), opened, openedCrossings, openedStops,
    territory: {
      ...territory, lamps: [...territory.lamps, road], open: new Set([...territory.open, ...opened]),
      openCrossings: new Set([...territory.openCrossings, ...openedCrossings]), openStops: new Set([...territory.openStops, ...openedStops]),
    },
  };
}

/**
 * まだ明かりのともっていない建物と橋とバス停を除いた、画面に出す陣地。頼んだ仲間や主人公機が着くまでの間、見た目だけを遅らせる。
 * waiting には、直した結果を、建物か橋かバス停の番号ごとに入れておく。dark は、まだともっていない道の灯の名札。
 */
export function without(town: Town, territory: Territory, waiting: ReadonlyMap<number, Pick<Outcome, 'taken' | 'found'>>, dark: ReadonlySet<string> = new Set()): Territory {
  if (waiting.size === 0 && dark.size === 0) return territory;
  const late = [...waiting.values()];
  return rebuild(town, {
    isAwake: territory.isAwake,
    reach: territory.reach,
    parts: Math.max(0, late.reduce((parts, { found }) => parts - found, territory.parts)),
    repaired: [...territory.repaired].filter((building) => !waiting.has(building)),
    taken: [...territory.taken].filter((block) => !late.some(({ taken }) => taken === block)),
    crossings: [...territory.litCrossings].filter((crossing) => !waiting.has(town.siteOf(crossing))),
    stops: [...territory.litStops].filter((stop) => !waiting.has(town.stopSite(stop))),
    lamps: territory.lamps.filter(({ id }) => !dark.has(id)),
  });
}

/** 明かりの届く距離を延ばす。もう直してある建物のまわりにも、すぐに効く。 */
export const stretch = (town: Town, territory: Territory, reach: number): Territory =>
  rebuild(town, { ...territory, reach, repaired: [...territory.repaired], taken: [...territory.taken], crossings: [...territory.litCrossings], stops: [...territory.litStops] });

/** 保存した内容から、直せる範囲と一角の数を求め直す。取った一角は、いまの数が足りなくても取ったままにする。 */
export function rebuild(town: Town, saved: { isAwake: boolean; reach?: number; parts: number; repaired: readonly number[]; taken: readonly number[]; crossings?: readonly number[]; stops?: readonly number[]; lamps?: readonly LampRoad[] }): Territory {
  const { reach = LIGHT_REACH, lamps = [] } = saved;
  const repaired = new Set(saved.repaired);
  const lit = new Set<number>(saved.isAwake ? town.starters : []);
  const litCrossings = new Set(saved.crossings);
  const openCrossings = new Set<number>();
  const litStops = new Set(saved.stops);
  const openStops = new Set<number>();
  for (const building of repaired) {
    for (const other of town.near(building, reach)) lit.add(other);
    for (const crossing of town.crossingsNear(building)) if (!litCrossings.has(crossing)) openCrossings.add(crossing);
    for (const stop of town.stopsNear(building)) if (!litStops.has(stop)) openStops.add(stop);
  }
  const runningStops = new Set([...litStops].filter((stop) => stopCount(town, { repaired }, stop).rest === 0));
  for (const stop of litStops) for (const other of town.besideStop(stop)) lit.add(other);
  for (const stop of runningStops) {
    for (const other of town.stopsAround(stop)) if (!litStops.has(other)) openStops.add(other);
  }
  for (const crossing of litCrossings) for (const other of town.besideCrossing(crossing)) lit.add(other);
  for (const { line } of lamps) {
    for (const other of town.besideLine(line, reach)) lit.add(other);
    for (const crossing of town.crossingsBy(line)) if (!litCrossings.has(crossing)) openCrossings.add(crossing);
    for (const stop of town.stopsBy(line)) if (!litStops.has(stop)) openStops.add(stop);
  }
  const counts = town.blocks.map(({ members }) => members.filter((building) => repaired.has(building)).length);
  const taken = new Set(saved.taken);
  counts.forEach((count, block) => count >= town.majority(block) && taken.add(block));
  return { isAwake: saved.isAwake, reach, parts: saved.parts, repaired, open: new Set([...lit].filter((building) => !repaired.has(building))), taken, counts, openCrossings, litCrossings, openStops, litStops, runningStops, lamps };
}

export function countOf(town: Town, territory: Territory, block: number): BlockCount {
  const total = town.blocks[block]!.members.length;
  const repaired = territory.counts[block]!;
  const isTaken = territory.taken.has(block);
  return { repaired, total, toTake: isTaken ? 0 : town.majority(block) - repaired, toFill: total - repaired, isTaken, isFilled: repaired === total };
}

/** 地区ごとの、取った一角と、そのうち全棟を直した一角の数 */
export function takenIn(town: Town, territory: Territory, district: number): { taken: number; filled: number; total: number } {
  const own = [...town.blocks.keys()].filter((block) => town.blocks[block]!.district === district);
  return { taken: own.filter((block) => territory.taken.has(block)).length, filled: own.filter((block) => countOf(town, territory, block).isFilled).length, total: own.length };
}

/** いちばん近い明かりから、建物か橋かバス停までの距離（m）。直した建物と、街灯を直した橋と、直したバス停と、道の灯と、動いている起動基地を明かりとして数える。まだ何もともっていなければ null。 */
export function toLight(town: Town, territory: Territory, site: number): number | null {
  const points = town.crossingAt(site)?.line ?? town.stopAt(site)?.poles;
  if (points) {
    const gapFrom = (gap: (point: Point) => number) => Math.min(...points.map(gap));
    let shortest = territory.isAwake ? gapFrom((point) => distance(point, town.base)) : Infinity;
    for (const building of territory.repaired) {
      // 大まかな距離で、近づきようのない建物を先に除く
      if (gapFrom((point) => distance(point, town.centerOf(building))) - Math.sqrt(town.buildings[building]!.area) * 2 >= shortest) continue;
      shortest = Math.min(shortest, gapFrom((point) => town.gapTo(building, point)));
    }
    for (const { line } of territory.lamps) for (const own of line) shortest = Math.min(shortest, gapFrom((point) => distance(point, own)));
    return shortest < Infinity ? shortest : null;
  }
  const building = site;
  let shortest = territory.isAwake ? town.gapTo(building, town.base) : Infinity;
  for (const other of territory.repaired) {
    if (town.roughGap(building, other) < shortest) shortest = Math.min(shortest, town.gapBetween(building, other));
  }
  for (const stop of territory.litStops) for (const point of town.stops[stop]!.poles) shortest = Math.min(shortest, town.gapTo(building, point));
  for (const crossing of territory.litCrossings) {
    for (const point of town.crossings[crossing]!.line) shortest = Math.min(shortest, town.gapTo(building, point));
  }
  for (const { line } of territory.lamps) for (const point of line) shortest = Math.min(shortest, town.gapTo(building, point));
  return shortest < Infinity ? shortest : null;
}
