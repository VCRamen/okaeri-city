// 仲間と、仲間の働ける量（作業力、WP）の決まり。仲間の数、上限、戻る速さは、直した建物と、強化した店から求める。画面には触れない。
// 作業力は、進むための条件にしない。手持ちが 0 でも、時計が止まっていても、手で直して先へ進める。

import { BALANCE, type ShopGain } from './balance.ts';
import { distance, type Point } from './geo.ts';
import { sizeOf, type Size } from './repair/job.ts';
import type { Territory } from './territory.ts';
import type { Town } from './town.ts';
import { isShop, type Level } from './works.ts';

/** 1棟を直すと加わる仲間の数。大きな建物ほど、中で眠っていたロボットが多い。 */
export const JOINS: Readonly<Record<Size, number>> = { small: 1, medium: 2, large: 6 };
/** 頼むのにかかる、基本の量 */
const BASIC: Readonly<Record<Size, number>> = { small: 20, medium: 50, large: 120 };
const HOUR = 3_600_000;

/** 小数の足し算で出る細かなずれを、0.1 の位までにそろえて消す。 */
export const tenth = (value: number): number => Math.round(value * 10) / 10;

export const shopGain = (size: Size, level: Level): ShopGain => ({ limit: BALANCE.raised[level].limit, pace: BALANCE.shopPace[size] + BALANCE.raised[level].pace });

/** 一角の建物が生む「1時間に戻る量」への倍率。repaired は、その一角で直した棟数。 */
export const blockRate = (town: Town, block: number, repaired: number): number =>
  repaired >= town.blocks[block]!.members.length ? BALANCE.blockRate.full : repaired >= town.majority(block) ? BALANCE.blockRate.half : 1;

/** 建物1棟が、一角の倍率を掛ける前に、1時間に戻す量 */
const paceOf = ({ town, levels }: Pick<Homes, 'town' | 'levels'>, building: number): number => {
  const own = town.buildings[building]!;
  const size = sizeOf(own.area);
  return isShop(own) ? shopGain(size, levels.get(building) ?? 1).pace : BALANCE.homePace[size];
};

/** 1つの一角が生む、作業力の戻る速さ */
export interface BlockPace {
  /** いまの倍率。まだ過半数に届いていなければ 1。 */
  readonly rate: number;
  /** 倍率を掛けたあとの、1時間に戻る量 */
  readonly pace: number;
}

export function blockPaceOf({ town, repaired, levels }: Omit<Homes, 'repaired'> & { readonly repaired: ReadonlySet<number> }, block: number): BlockPace {
  const own = town.blocks[block]!.members.filter((building) => repaired.has(building));
  const rate = blockRate(town, block, own.length);
  return { rate, pace: tenth(rate * own.reduce((sum, building) => sum + paceOf({ town, levels }, building), 0)) };
}

/** 仲間の数と、働ける量。直した建物と Lv. だけで決まるので、保存しない。開き直しても、二重に増えない。 */
export interface Crew {
  /** 直した建物の大きさごとに JOINS 体。橋とバス停と起動基地では増えない。 */
  readonly mates: number;
  /** 手持ちの上限 */
  readonly limit: number;
  /** 1時間に戻る量 */
  readonly pace: number;
}

/** 手持ちの作業力と、それを数えた日時（ミリ秒）。小数も残し、画面では切り捨てて見せる。 */
export interface Power {
  readonly wp: number;
  readonly at: number;
}

/** 1つの街の、直した建物と、強化した建物の Lv. */
export interface Homes {
  readonly town: Town;
  readonly repaired: Iterable<number>;
  readonly levels: ReadonlyMap<number, Level>;
}

/** elsewhere は、同じ市区町村の、ほかの街。仲間と作業力は、市区町村で1つにまとめて持つ。 */
export function crewOf(town: Town, repaired: Iterable<number>, levels: ReadonlyMap<number, Level> = new Map(), elsewhere: readonly Homes[] = []): Crew {
  let [count, mates] = [0, 0];
  let { limit, pace } = BALANCE;
  for (const homes of [{ town, repaired, levels }, ...elsewhere]) {
    const blocks = homes.town.blocks.map(() => ({ count: 0, pace: 0 }));
    for (const building of homes.repaired) {
      const own = homes.town.buildings[building]!;
      const size = sizeOf(own.area);
      count++;
      mates += JOINS[size];
      const block = blocks[homes.town.blockOf[building]!]!;
      block.count++;
      block.pace += paceOf(homes, building);
      if (isShop(own)) limit += shopGain(size, homes.levels.get(building) ?? 1).limit;
    }
    blocks.forEach((block, i) => (pace += block.pace * blockRate(homes.town, i, block.count)));
  }
  return { mates, limit: limit + Math.floor(count * BALANCE.perBuilding), pace: tenth(pace) };
}

/** 始めの手持ち。作業力のなかった頃の続きには、直してある建物の分を足す。 */
export const firstPower = ({ mates, limit }: Crew, now: number): Power => ({ wp: Math.min(limit, BALANCE.firstWp + BALANCE.joinWp * mates), at: now });

/** 前に数えたときから戻った分を、上限まで足す。もう上限を超えて持っていれば、そのまま残す。閉じていた間も同じ速さで戻る。時計が戻っていたら、その間の分は 0 とし、いまから数え直す。 */
export const settle = ({ wp, at }: Power, { limit, pace }: Crew, now: number): Power =>
  ({ wp: Math.max(wp, Math.min(limit, wp + (Math.max(0, now - at) / HOUR) * pace)), at: now });

/** 直して加わる仲間と、手で直しきった分（byHand）の作業力を足す。手持ちがいっぱいでも上限を超えてたまるので、無駄にならない。 */
export const join = ({ wp, at }: Power, mates: number, byHand = 0): Power => ({ wp: wp + BALANCE.joinWp * mates + byHand, at });

/** size の大きさの1棟を頼むのにかかる作業力。起動基地と、作業所と、直したバス停のうち、いちばん近い所から道具を運ぶので、遠いほど多くかかる。hubs は、作業所とバス停の番号。 */
export function askPriceAt(town: Town, point: Point, size: Size, hubs: readonly number[] = []): number {
  const far = Math.min(distance(point, town.base), ...hubs.map((hub) => distance(point, town.centerOf(hub))));
  return Math.ceil(BASIC[size] * (1 + far / 1000));
}

export const askPrice = (town: Town, building: number, hubs?: readonly number[]): number =>
  askPriceAt(town, town.centerOf(building), sizeOf(town.buildings[building]!.area), hubs);

/** 一角をまとめて頼むときの内訳。頼む前に、このまま見せる。 */
export interface BlockPlan {
  /** 頼む建物。かかる作業力の少ない順。 */
  readonly asked: readonly number[];
  /** 頼む建物の、作業力の合計 */
  readonly price: number;
  /** 頼まない建物の数。順に、作業力が足りない、途中まで手で直してある、明かりがまだ届いていない。 */
  readonly dear: number;
  readonly started: number;
  readonly dark: number;
  /** 主人公機が自分で直す大仕事なので、頼まない建物の数 */
  readonly trials: number;
}

/** 明かりの届いている建物を、かかる作業力の少ない順に、いまの手持ちで頼める分だけ選ぶ。頼んでいる間に加わる仲間の分は、当てにしない。 */
export function planBlock(
  town: Town, { repaired, open: lit }: Pick<Territory, 'repaired' | 'open'>, block: number, wp: number,
  { isStarted, priceOf }: { readonly isStarted: (building: number) => boolean; readonly priceOf: (building: number) => number },
): BlockPlan {
  const left = town.blocks[block]!.members.filter((building) => !repaired.has(building));
  const rest = left.filter((building) => !town.trialAt(building));
  const open = rest.filter((building) => lit.has(building));
  const ready = open.filter((building) => !isStarted(building)).map((building) => ({ building, price: priceOf(building) }))
    .sort((a, b) => a.price - b.price || a.building - b.building);
  const asked: number[] = [];
  let price = 0;
  for (const one of ready) {
    if (price + one.price > wp) break;
    price += one.price;
    asked.push(one.building);
  }
  return { asked, price, dear: ready.length - asked.length, started: open.length - ready.length, dark: rest.length - open.length, trials: left.length - rest.length };
}
