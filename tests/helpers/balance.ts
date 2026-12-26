// 街を埋める長さの試算。本物の決まりで、遊ぶ人の代わりに街の端まで直す。

import { BALANCE } from '../../src/core/balance.ts';
import { JOINS, askPrice, crewOf, firstPower, join, settle } from '../../src/core/crew.ts';
import { crossingSize } from '../../src/core/crossings.ts';
import { distance } from '../../src/core/geo.ts';
import { SIZE_RULES, sizeOf, type Size } from '../../src/core/repair/job.ts';
import { asleep, repair, repairCrossing, repairStop, spend, wake, type Outcome } from '../../src/core/territory.ts';
import { Works, canHost, isShop, workshopLimit, type Level } from '../../src/core/works.ts';
import { buildings, town } from './town.ts';

/** 次の建物まで動いて選ぶ時間と、仲間に頼む時間（秒） */
const MOVE = 6;
const CLICK = 4;
/** バスに乗っている時間（秒） */
const RIDE = 6;
export const HOUR = 3600;
export const DAY = 24 * HOUR;

export interface Player {
  /** 1回に遊ぶ長さと、次に遊ぶまでの間（秒）。間は、順に繰り返す。 */
  readonly session: number;
  readonly gaps: readonly number[];
  readonly usesParts: boolean;
  readonly asks: boolean;
  /** 手で直す棟数の上限。省くと、いつでも手で直す。 */
  readonly byHand?: number;
  /** 時計が止まっているか */
  readonly isStopped?: boolean;
  /** 作業所と強化に、どれだけ力を入れるか。省くと、作業所を作らない。 */
  readonly invest?: Invest;
  /** 直せるバス停を、着いたらすぐ手で直すか。省くと、使わない。 */
  readonly rides?: boolean;
}

export interface Invest {
  /** 最初に作る作業所の大きさ。先に、これを上限まで強化する。 */
  readonly size: Size;
  /** Lv. を top まで上げる店の数 */
  readonly shops: number;
  readonly top: Level;
}

/** 2軒目からの作業所を、前線がこれだけ拠点から離れるたびに作る（m） */
const APART = 250;
/** 街のこれだけを直したら、もう強化しない。元を取る前に、街が埋まるため。 */
const UNTIL = 0.75;

export const TWICE = { session: HOUR / 2, gaps: [10 * HOUR, 13 * HOUR] };
export const FOUR_TIMES = { session: HOUR / 2, gaps: [4 * HOUR, 4 * HOUR, 4 * HOUR, 11 * HOUR] };

const centers = buildings.map((_, building) => town.centerOf(building));
const rules = buildings.map(({ area }) => SIZE_RULES[sizeOf(area)]);
const firstPrices = buildings.map((_, building) => askPrice(town, building));
export const LEAST_PRICE = Math.min(...firstPrices);

/** 届く建物をすべて直すか、days 日たつか、時計が止まったまま手詰まりになるまで遊ぶ。橋は、着いたらすぐ手で直す。 */
export function playOn(player: Player, days = 365) {
  const { invest } = player;
  let territory = wake(town, asleep(town));
  const works = new Works(town);
  let crew = crewOf(town, []);
  let power = firstPower(crew, 0);
  let prices = firstPrices;
  let [clock, played, turn] = [0, 0, 0];
  let here = town.base;
  /** 仲間が道具を受け取れる所 */
  const hubs = () => [...works.workshops, ...[...territory.litStops].map((stop) => town.stopSite(stop))];
  const reprice = () => (prices = buildings.map((_, building) => askPrice(town, building, hubs())));
  const how = { byHand: 0, atOnce: 0, asked: 0, auto: 0, made: 0, fitted: 0 };
  const pass = (seconds: number) => {
    if (!player.isStopped) clock += seconds;
    power = settle(power, crew, clock * 1000);
  };
  const spendTime = (seconds: number): number => {
    played += seconds;
    pass(seconds);
    return seconds;
  };
  /** 手で解いて得る作業力。橋とバス停でも増える。 */
  const earn = (size: Size) => (power = join(power, 0, BALANCE.handWp[size]));
  const add = (outcome: Outcome, building: number) => {
    territory = outcome.territory;
    crew = crewOf(town, territory.repaired, works.levels);
    power = join(power, JOINS[sizeOf(buildings[building]!.area)]);
    here = centers[building]!;
  };
  const canUseHands = () => how.byHand < (player.byHand ?? Infinity);
  /** 作業所の仕事を1つする。作業力が足りれば仲間に頼み、足りなければ手でする。どちらもできなければ 0。 */
  const workOn = (size: Size, wp: number, done: () => void): number => {
    const isAsked = player.asks && power.wp >= wp;
    if (!isAsked && !canUseHands()) return 0;
    if (isAsked) power = { ...power, wp: power.wp - wp };
    done();
    return spendTime(isAsked ? CLICK : SIZE_RULES[size].target + MOVE);
  };
  /** 強化を1段進める。鉄骨が足りなければ、先に1回作る。 */
  const raise = (building: number): number => {
    // ひとりでにたまった鉄骨は、使う前に全部受け取る
    for (const one of works.workshops) how.auto += works.collect(one, clock * 1000);
    const { steel, size, wp } = works.raiseOf(building)!;
    const [workshop] = works.workshops as [number];
    if (works.steel < steel) {
      return workOn(works.sizeOf(workshop), works.makingWp(workshop), () => {
        works.add(workshop, 1);
        how.made++;
      });
    }
    return workOn(size, wp, () => {
      works.load(building);
      works.raise(building);
      crew = crewOf(town, territory.repaired, works.levels);
      how.fitted++;
    });
  };
  /** 作業所を作るか、強化を進める。いますることがなければ 0。 */
  const grow = ({ size, shops, top }: Invest): number => {
    if (territory.repaired.size > UNTIL * town.chain.size) return 0;
    const [workshop] = works.workshops;
    if (works.workshops.length < workshopLimit(territory.taken.size)) {
      const isFar = [town.base, ...works.workshops.map((one) => centers[one]!)].every((hub) => distance(hub, here) > APART);
      const site = [...territory.repaired].find((building) => canHost(buildings[building]!) && (workshop === undefined ? works.sizeOf(building) === size : isFar && distance(centers[building]!, here) < 150));
      if (site !== undefined) {
        works.open(site, clock * 1000);
        reprice();
        return spendTime(CLICK);
      }
    }
    if (workshop === undefined) return 0;
    if (works.levelOf(workshop) < works.top) return raise(workshop);
    const own = [...territory.repaired].filter((building) => isShop(buildings[building]!)).slice(0, shops);
    const next = own.find((building) => works.levelOf(building) < top);
    return next === undefined ? 0 : raise(next);
  };
  /** 1つ直して、かかった秒数を返す。できることがなければ 0。 */
  const next = (): number => {
    const [bridge] = territory.openCrossings;
    if (bridge !== undefined) {
      const size = crossingSize(town.crossings[bridge]!);
      const rule = SIZE_RULES[size];
      earn(size);
      territory = repairCrossing(town, territory, bridge, rule.reward).territory;
      return spendTime(rule.target + MOVE);
    }
    const [stop] = player.rides ? territory.openStops : [];
    if (stop !== undefined) {
      territory = repairStop(town, territory, stop, SIZE_RULES.small.reward).territory;
      earn('small');
      reprice();
      return spendTime(SIZE_RULES.small.target + MOVE + RIDE);
    }
    const seconds = invest ? grow(invest) : 0;
    if (seconds > 0) return seconds;
    if (player.asks && crew.mates > 0) {
      /** 作業力1あたり、手で直す時間をどれだけ省けるか */
      const worth = (building: number) => rules[building]!.target / prices[building]!;
      let best: number | null = null;
      for (const building of territory.open) if (prices[building]! <= power.wp && (best === null || worth(building) > worth(best))) best = building;
      if (best !== null) {
        how.asked++;
        power = { ...power, wp: power.wp - prices[best]! };
        add(repair(town, territory, best, 0), best);
        return spendTime(CLICK);
      }
    }
    if (!canUseHands()) return 0;
    let [nearest, shortest]: [number | null, number] = [null, Infinity];
    for (const building of territory.open) {
      const gap = distance(centers[building]!, here);
      if (gap < shortest) [nearest, shortest] = [building, gap];
    }
    if (nearest === null) throw new Error('まだ直していない建物があるのに、直せる建物がなくなった');
    const { price, reward, target } = rules[nearest]!;
    if (player.usesParts && territory.parts >= price) {
      how.atOnce++;
      territory = spend(territory, price);
      add(repair(town, territory, nearest, 0), nearest);
      return spendTime(MOVE);
    }
    how.byHand++;
    add(repair(town, territory, nearest, reward), nearest);
    earn(sizeOf(buildings[nearest]!.area));
    return spendTime(target + MOVE);
  };
  let isStuck = false;
  while (!isStuck && territory.repaired.size < town.chain.size && clock < days * DAY) {
    const before = territory.repaired.size + how.made + how.fitted;
    for (let left = player.session; left > 0 && territory.repaired.size < town.chain.size;) {
      const seconds = next();
      if (seconds === 0) break;
      left -= seconds;
    }
    pass(player.gaps[turn++ % player.gaps.length]!);
    isStuck = player.isStopped === true && territory.repaired.size + how.made + how.fitted === before;
  }
  return {
    ...how, hours: played / HOUR, days: clock / DAY, repaired: territory.repaired.size, mates: crew.mates, wp: power.wp, bridges: territory.litCrossings.size, stops: territory.litStops.size,
    workshops: works.workshops.length, levels: works.levels, limit: crew.limit, pace: crew.pace,
  };
}
