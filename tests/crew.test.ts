// 仲間と作業力が、企画書（GAME_DESIGN.md 第3節、第7節）の決まりどおりに増え、減り、戻るかを確かめる。

import { describe, expect, it } from 'vitest';
import { FACILITIES, FIRST_KINDS } from '../src/content/matsue.ts';
import { BALANCE, BY_HAND, BY_MATES } from '../src/core/balance.ts';
import { JOINS, askPrice, blockPaceOf, crewOf, firstPower, join, settle, tenth } from '../src/core/crew.ts';
import { distance } from '../src/core/geo.ts';
import { project } from '../src/core/map-file.ts';
import { Play } from '../src/core/play.ts';
import { SIZES, SIZE_RULES, sizeOf, type Size } from '../src/core/repair/job.ts';
import { isShop } from '../src/core/works.ts';
import { fromText, toText } from '../src/core/save.ts';
import { rebuild, without } from '../src/core/territory.ts';
import { solve } from './helpers/repair.ts';
import { base, buildings, map, town } from './helpers/town.ts';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 25);
const isSmall = (building: number) => sizeOf(buildings[building]!.area) === 'small';
/** 番号の若い順に選ぶ。一角の倍率が付かないように、どの一角からも4分の1までにする。 */
const near = (use: string, count: number, size: Size = 'small') => {
  const picked = town.blocks.map(() => 0);
  return [...buildings.keys()].filter((building) => {
    const block = town.blockOf[building]!;
    return buildings[building]!.use === use && sizeOf(buildings[building]!.area) === size && ++picked[block]! <= town.blocks[block]!.members.length / 4;
  }).slice(0, count);
};

/** 進められる時計を持った、始めたばかりの遊び */
function open(text: string | null = null, from = START) {
  let now = from;
  const play = new Play(town, FIRST_KINDS, text === null ? null : fromText(town, text), () => now);
  play.wake();
  return { play, pass: (time: number) => (now += time), now: () => now };
}
const byHand = (play: Play, building: number) => {
  expect(solve(play.jobOf(building).puzzle)).toBe(true);
  return play.complete(building)!;
};
const textOf = (play: Play, at = START) => toText(town, 'v', play.progress(base, at));

describe('仲間の数と、働ける量', () => {
  it('小さな建物は1体。2棟ごとに上限が1、戻る速さは小さな店と飲食店で3、ほかの小さな建物で0.2上がる', () => {
    expect(crewOf(town, [])).toEqual({ mates: 0, limit: 300, pace: 120 });
    expect(crewOf(town, near('建物', 1))).toEqual({ mates: 1, limit: 300, pace: 120.2 });
    expect(crewOf(town, near('建物', 7))).toEqual({ mates: 7, limit: 303, pace: 121.4 });
    expect(crewOf(town, [...near('建物', 4), ...near('店', 3), ...near('飲食店', 2), ...near('事務所', 1)])).toEqual({ mates: 10, limit: 305, pace: 136 });
    // 何棟直しても、小数の細かなずれは残らない
    expect(crewOf(town, near('建物', 333)).pace).toBe(186.6);
  });

  it('大きな建物ほど、加わる仲間が多い。戻る速さも多く上がり、店ならさらに多い。店でない建物は、1棟で1に届かない。上限は、どの大きさでも2棟ごとに1', () => {
    for (const [size, mates, pace, home] of [['small', 1, 3, 0.2], ['medium', 2, 6, 0.3], ['large', 6, 12, 0.5]] as const) {
      expect(home).toBeLessThan(1);
      expect(crewOf(town, near('建物', 2, size)), size).toEqual({ mates: 2 * mates, limit: 301, pace: 120 + 2 * home });
      expect(crewOf(town, near('店', 1, size)), size).toEqual({ mates, limit: 300, pace: 120 + pace });
    }
  });

  it('一角の過半数で1.2倍、全棟で1.5倍。その一角の店と強化の分にも掛かり、もとの120と、ほかの一角には掛からない', () => {
    const block = town.blocks.findIndex(({ members }) => members.length >= 8 && members.some((building) => isShop(buildings[building]!)));
    const { members } = town.blocks[block]!;
    const shop = members.find((building) => isShop(buildings[building]!))!;
    const order = [shop, ...members.filter((building) => building !== shop)];
    const levels = new Map([[shop, 3 as const]]);
    const plain = (count: number) => order.slice(0, count).reduce((sum, building) => {
      const size = sizeOf(buildings[building]!.area);
      return sum + (building === shop ? BALANCE.shopPace[size] + BALANCE.raised[3].pace : isShop(buildings[building]!) ? BALANCE.shopPace[size] : BALANCE.homePace[size]);
    }, 0);
    const other = near('建物', 400).find((building) => town.blockOf[building] !== block)!;
    const half = Math.floor(members.length / 2) + 1;
    for (const [count, rate] of [[half - 1, 1], [half, 1.2], [members.length - 1, 1.2], [members.length, 1.5]] as const) {
      const repaired = new Set(order.slice(0, count));
      expect(blockPaceOf({ town, repaired, levels }, block)).toEqual({ rate, pace: tenth(plain(count) * rate) });
      expect(crewOf(town, [...repaired, other], levels).pace).toBeCloseTo(120 + 0.2 + plain(count) * rate, 0.9);
    }
  });

  it('時間がたつと戻り、上限で止まる。小数も残る', () => {
    const crew = crewOf(town, near('店', 5));
    expect(settle({ wp: 10, at: START }, crew, START + HOUR)).toEqual({ wp: 145, at: START + HOUR });
    expect(settle({ wp: 10, at: START }, crew, START + 90_000).wp).toBeCloseTo(13.375);
    expect(settle({ wp: 10, at: START }, crew, START + 100 * HOUR).wp).toBe(302);
    let power = { wp: 10, at: START };
    for (let i = 1; i <= 3600; i++) power = settle(power, crew, START + i * 1000);
    expect(power.wp).toBeCloseTo(145, 6);
  });

  it('時計が戻っていたら、その間の分は0にして、いまの時刻から数え直す', () => {
    const crew = crewOf(town, []);
    const back = settle({ wp: 10, at: START }, crew, START - 5 * HOUR);
    expect(back).toEqual({ wp: 10, at: START - 5 * HOUR });
    expect(settle(back, crew, START - 4 * HOUR).wp).toBe(130);
  });

  it('手で直しきった分だけ増え、仲間が加わるだけでは増えない。いっぱいでも上限を超えてたまり、時間がたっても減りも増えもしない', () => {
    const crew = crewOf(town, near('建物', 2));
    expect(join({ wp: 30, at: START }, 1)).toEqual({ wp: 30, at: START });
    const full = join({ wp: crew.limit, at: START }, JOINS.large, BALANCE.handWp.large);
    expect(full.wp).toBe(crew.limit + 50);
    expect(settle(full, crew, START + 5 * HOUR)).toEqual({ wp: crew.limit + 50, at: START + 5 * HOUR });
  });
});

describe('頼むのにかかる作業力', () => {
  it('起動基地のそばの小さな家は22。松江駅のあたりの小さな家は47前後', () => {
    const starters = town.starters.filter(isSmall);
    expect(starters.slice(0, 3).map((building) => askPrice(town, building))).toEqual([22, 22, 22]);
    const { lat, lon } = FACILITIES.find(({ id }) => id === 'station')!;
    const station = project(map.projection, lat, lon);
    const around = [...buildings.keys()].filter((building) => isSmall(building) && distance(town.centerOf(building), station) < 150);
    expect(around.length).toBeGreaterThan(5);
    for (const building of around) expect(Math.abs(askPrice(town, building) - 47)).toBeLessThanOrEqual(3);
  });

  it('大きいほど、遠いほど多くかかり、どの大きさのいちばん安い建物でも、加わる仲間の分の2倍より多い', () => {
    const prices = [...buildings.keys()].map((building) => askPrice(town, building));
    for (const size of SIZES) expect(Math.min(...prices.filter((_, building) => sizeOf(buildings[building]!.area) === size)), size).toBeGreaterThan(BALANCE.joinWp * JOINS[size] * 2);
    const at = (size: string) => Math.min(...[...buildings.keys()].filter((building) => sizeOf(buildings[building]!.area) === size).map((building) => prices[building]!));
    expect(at('small') < at('medium') && at('medium') < at('large')).toBe(true);
  });
});

describe('仲間に頼む', () => {
  it('始めは100で、まだ仲間がいないので頼めない。最初の1棟を手で直すと、続けて4棟を頼める', () => {
    const { play, pass } = open();
    const [first, second, third] = town.starters as [number, number, number];
    expect(play.countWp()).toBe(BALANCE.firstWp);
    // 待って作業力がたまっても、頼む相手がいない
    pass(HOUR);
    expect([play.countWp(), play.ask(first)]).toEqual([220, null]);

    const again = open().play;
    expect(byHand(again, first).wp).toBe(10);
    expect([again.crew.mates, again.countWp()]).toEqual([1, 110]);
    // 仲間が直しても、仲間は加わるが、作業力は増えない
    expect(again.ask(second)).toMatchObject({ found: 0, wp: 0 });
    expect([again.crew.mates, again.countWp(), again.territory.parts]).toEqual([2, 110 - 22, 1]);
    expect(again.territory.repaired.has(second)).toBe(true);
    for (let i = 0; i < 3; i++) expect(again.ask([...again.territory.open].filter(isSmall).sort((a, b) => askPrice(town, a) - askPrice(town, b))[0]!)).not.toBeNull();
    // 足りなければ、何も変わらない
    const { territory } = open(textOf(again)).play;
    const poor = new Play(town, FIRST_KINDS, { territory, robot: base, jobs: new Map(), savedAt: START, power: { wp: 21, at: START } }, () => START);
    expect(poor.ask([...territory.open].includes(third) ? third : [...territory.open][0]!)).toBeNull();
    expect([poor.territory.repaired.size, poor.countWp()]).toEqual([5, 21]);
  });

  it('起動基地のそばの大きな建物は、最初の1棟を直したあと、少し待つか、あと3棟ほどを手で直せば頼める', () => {
    const { play, pass } = open();
    byHand(play, town.starters[0]!);
    const large = town.starters.find((building) => sizeOf(buildings[building]!.area) === 'large')!;
    const { play: other } = open(textOf(play));
    expect(play.ask(large)).toBeNull();
    pass(HOUR / 4);
    expect(play.ask(large)).toMatchObject({ wp: 0 });
    const rest = town.starters.slice(1).filter((building) => building !== large);
    let more = 0;
    while (other.ask(large) === null) byHand(other, rest[more++]!);
    expect(more).toBeLessThanOrEqual(3);
  });

  it('頼んで一角の過半数に届くと、部品は見つからず、その一角の戻る速さが1.2倍、全棟を直すと1.5倍になる', () => {
    const { play, pass } = open();
    const block = town.blockOf[town.starters.filter(isSmall).find((building) => town.blockOf[building] !== town.blockAt(base))!]!;
    byHand(play, town.starters[0]!);
    const { parts } = play.territory;
    const { members } = town.blocks[block]!;
    const reached: number[] = [];
    while (play.territory.open.size > 0 && members.some((building) => play.territory.open.has(building))) {
      pass(24 * HOUR);
      const next = [...play.territory.open].filter((building) => town.blockOf[building] === block).sort((a, b) => askPrice(town, a) - askPrice(town, b))[0]!;
      const gain = play.gainOf(next);
      const { pace } = play.crew;
      const outcome = play.ask(next)!;
      const { rate } = play.blockPaceOf(block);
      expect(outcome.found).toBe(0);
      expect(gain.pace).toBe(tenth(play.crew.pace - pace));
      expect([gain.blockRate, gain.fillsBlock]).toEqual([outcome.taken !== null || outcome.filled !== null ? rate : 1, outcome.filled !== null]);
      if (rate !== reached.at(-1)) reached.push(rate);
    }
    expect(reached).toEqual([1, 1.2, 1.5]);
    expect(play.territory.parts).toBe(parts);
  });

  it('橋、明かりの届いていない建物、もう直した建物は頼めない', () => {
    const { play, pass } = open();
    byHand(play, town.starters[0]!);
    pass(24 * HOUR);
    const wp = play.countWp();
    const far = [...buildings.keys()].find((building) => !play.territory.open.has(building) && !play.territory.repaired.has(building) && isSmall(building))!;
    expect([play.ask(far), play.ask(town.starters[0]!), play.ask(town.siteOf(0))]).toEqual([null, null, null]);
    expect([play.askPriceOf(town.siteOf(0)), play.countWp(), play.crew.mates]).toEqual([null, wp, 1]);
  });

  it('途中まで直した建物を頼むと、盤面はなくなり、使った部品は戻らない', () => {
    const { play, pass } = open();
    const [first, second, third] = town.starters as [number, number, number];
    byHand(play, first);
    byHand(play, second);
    expect(play.ease(third)).toBe(true);
    pass(2 * HOUR);
    expect(play.ask(third)).not.toBeNull();
    expect([play.territory.parts, play.isStarted(third), play.progress(base, START).jobs.size]).toEqual([1, false, 0]);
  });

  it('作業力が0で時計が止まっていても、手で直せて、仲間が加わる', () => {
    const play = new Play(town, FIRST_KINDS, { territory: open().play.territory, robot: base, jobs: new Map(), savedAt: START, power: { wp: 0, at: START } }, () => START);
    town.starters.slice(0, 3).forEach((building) => byHand(play, building));
    expect([play.crew.mates, play.countWp(), play.territory.repaired.size]).toEqual([3, 3 * 10, 3]);
  });
});

describe('直す前に見せる、増えるもの', () => {
  it('手で直すと、見せたとおりに増える。大きな建物ほど多い', () => {
    const { play } = open();
    const seen = new Map<Size, number>();
    const queue = SIZES.map((size) => town.starters.find((building) => sizeOf(buildings[building]!.area) === size)!);
    for (const building of [...queue, ...town.starters.filter((one) => !queue.includes(one))]) {
      const size = sizeOf(buildings[building]!.area);
      const gain = play.gainOf(building);
      const [crew, wp, { parts, open: lit }] = [play.crew, play.countWp(), play.territory];
      const outcome = byHand(play, building);
      expect([gain.mates, gain.limit, gain.pace]).toEqual([play.crew.mates - crew.mates, play.crew.limit - crew.limit, tenth(play.crew.pace - crew.pace)]);
      expect(gain.pace).toBeGreaterThan(0);
      expect([gain.wp + gain.handWp, gain.parts + gain.blockParts, gain.opened]).toEqual([play.countWp() - wp, play.territory.parts - parts, outcome.opened.length]);
      expect([gain.crossings, gain.stops, gain.blockParts]).toEqual([outcome.openedCrossings.length, outcome.openedStops.length, 0]);
      expect(outcome.opened.every((other) => !lit.has(other))).toBe(true);
      expect([gain.wp, gain.parts]).toEqual([BALANCE.joinWp * JOINS[size], SIZE_RULES[size].reward]);
      seen.set(size, gain.wp + gain.handWp);
    }
    expect([...seen]).toEqual([['small', 10], ['medium', 20], ['large', 50]]);
  });

  it('見るだけでは、何も変わらない。橋とバス停では仲間は増えず、手で直した分の作業力だけが増える', () => {
    const { play } = open();
    byHand(play, town.starters[0]!);
    const before = textOf(play);
    for (const site of [...play.territory.open, town.siteOf(0), town.stopSite(0)]) {
      const gain = play.gainOf(site);
      if (!town.isBuilding(site)) expect([gain.mates, gain.wp, gain.limit, gain.pace, gain.steel, gain.handWp]).toEqual([0, 0, 0, 0, 0, BALANCE.handWp[play.sizeOf(site)]]);
    }
    expect(textOf(play)).toBe(before);
  });

  it('明かりがまだ届いていなくても、仲間と作業力は分かる。部品を使って楽にすると、手で直した分は増えない', () => {
    const { play } = open();
    const far = [...buildings.keys()].find((building) => !play.isOpen(building) && isShop(buildings[building]!) && sizeOf(buildings[building]!.area) === 'large')!;
    expect(play.gainOf(far)).toMatchObject({ mates: 6, wp: 0, handWp: 50, pace: 12, parts: 8, opened: 0 });
    const [first, second] = town.starters as [number, number];
    byHand(play, first);
    expect(play.ease(second)).toBe(true);
    expect(play.gainOf(second)).toMatchObject({ parts: 0, handWp: 0, wp: 0 });
    expect(byHand(play, second).wp).toBe(0);
  });

  it('作業所にできる建物は、最初の一角を取ってから、1回にできる鉄骨も見せる。大きいほど多い', () => {
    const { play } = open();
    const hall = (size: Size) => near('建物', 1, size)[0]!;
    expect(play.gainOf(hall('large')).steel).toBe(0);
    const taken = { ...play.territory, taken: new Set([0]) };
    expect(SIZES.map((size) => play.gainOf(hall(size), taken).steel)).toEqual([2, 5, 12]);
    expect(play.gainOf(near('店', 1)[0]!, taken).steel).toBe(0);
  });
});

describe('一角をまとめて頼む', () => {
  /** 30棟を直し、作業力をためた遊び */
  const grown = (wp: number) => {
    const { play } = open();
    let { territory } = play;
    const repaired = [...town.starters];
    for (let i = 0; repaired.length < 30; i++) for (const other of town.near(repaired[i]!)) if (!repaired.includes(other) && repaired.length < 30) repaired.push(other);
    territory = rebuild(town, { ...territory, repaired, taken: [] });
    return new Play(town, FIRST_KINDS, { territory, robot: base, jobs: new Map(), savedAt: START, power: { wp, at: START } }, () => START);
  };
  const blocksNear = (play: Play) => [...new Set([...play.territory.open].map((building) => town.blockOf[building]!))];

  it('頼む建物と、頼まない理由を足すと、その一角のまだ暗い建物の数になる', () => {
    for (const wp of [0, 40, 115]) {
      const play = grown(wp);
      const started = [...play.territory.open][3]!;
      play.jobOf(started).change();
      for (const block of blocksNear(play)) {
        const { asked, price, dear, started: half, dark, trials } = play.planOf(block);
        const rest = town.blocks[block]!.members.filter((building) => !play.territory.repaired.has(building));
        expect(asked.length + dear + half + dark + trials).toBe(rest.length);
        expect(price).toBe(asked.reduce((sum, building) => sum + play.askPriceOf(building)!, 0));
        expect(price).toBeLessThanOrEqual(wp);
        expect(asked.every((building) => play.isOpen(building) && !play.isStarted(building))).toBe(true);
        expect(half).toBe(block === town.blockOf[started] ? 1 : 0);
        if (wp === 0) expect(asked).toEqual([]);
      }
    }
  });

  it('安い順に選ぶので、同じ作業力でいちばん多く頼める。見せた合計だけが減る', () => {
    const play = grown(115);
    const block = blocksNear(play).find((own) => play.planOf(own).asked.length >= 3)!;
    const { asked, price } = play.planOf(block);
    expect(asked.map((building) => play.askPriceOf(building)!)).toEqual(asked.map((building) => play.askPriceOf(building)!).sort((a, b) => a - b));
    const gained = asked.map((building) => play.ask(building)!.wp);
    expect(gained).toEqual(asked.map((building) => BALANCE.joinWp * JOINS[sizeOf(buildings[building]!.area)]));
    expect(play.countWp()).toBe(115 - price + gained.reduce((sum, wp) => sum + wp, 0));
    expect(asked.every((building) => play.territory.repaired.has(building))).toBe(true);
  });

  it('仲間が働いている間は、向かっている建物と、窓がともるまで明かりの届かない隣を入れない', () => {
    const play = grown(115);
    const block = blocksNear(play).find((own) => play.planOf(own).asked.length >= 3)!;
    const before = play.territory;
    const waiting = new Map(play.planOf(block).asked.slice(0, 2).map((building) => [building, play.ask(building)!]));
    const seen = without(town, play.territory, waiting);
    expect([...play.territory.open].some((building) => !before.open.has(building))).toBe(true);
    for (const own of blocksNear(play)) {
      const { asked, dear, started, dark, trials } = play.planOf(own, 10_000, seen.open);
      expect(asked.every((building) => before.open.has(building) && !waiting.has(building))).toBe(true);
      const rest = town.blocks[own]!.members.filter((building) => !play.territory.repaired.has(building));
      expect(asked.length + dear + started + dark + trials).toBe(rest.length);
    }
  });

  it('仲間がいなければ、作業力があっても、だれも頼めない', () => {
    const { play, pass } = open();
    pass(24 * HOUR);
    expect(play.planOf(town.blockAt(base)).asked).toEqual([]);
  });
});

describe('閉じて、開き直す', () => {
  it('何度開き直しても、仲間も作業力も増えない', () => {
    let { play } = open();
    town.starters.slice(0, 3).forEach((building) => byHand(play, building));
    play.ask(town.starters.find((building) => play.isOpen(building) && isSmall(building))!);
    const [crew, wp] = [play.crew, play.countWp()];
    expect(crew.mates).toBe(4);
    for (let i = 0; i < 5; i++) {
      ({ play } = open(textOf(play)));
      expect([play.crew, play.countWp()]).toEqual([crew, wp]);
    }
  });

  it('頼んだ建物は、頼んだ時点で保存に入る', () => {
    const { play } = open();
    byHand(play, town.starters[0]!);
    play.ask(town.starters[1]!);
    expect([...open(textOf(play)).play.territory.repaired]).toEqual(town.starters.slice(0, 2));
  });

  it('閉じていた間の分も、開いていたときと同じ速さで戻る', () => {
    const { play } = open();
    byHand(play, town.starters[0]!);
    const { play: later, pass } = open(textOf(play), START + HOUR / 2);
    expect(later.countWp()).toBeCloseTo(110 + 120.2 / 2);
    pass(HOUR / 2);
    expect(later.countWp()).toBeCloseTo(110 + 120.2);
    // 時計を戻して開いても、減りも増えもしない
    expect(open(textOf(play), START - 2 * HOUR).play.countWp()).toBe(110);
  });

  it('作業力のなかった頃の続きは、始めの手持ちから始める', () => {
    const { play } = open();
    town.starters.slice(0, 4).forEach((building) => byHand(play, building));
    const { power: _, ...old } = JSON.parse(textOf(play)) as Record<string, unknown>;
    expect(open(JSON.stringify(old)).play.countWp()).toBe(BALANCE.firstWp + play.crew.mates * BALANCE.joinWp);
    expect(firstPower(crewOf(town, near('建物', 200)), START)).toEqual({ wp: 100, at: START });
  });

  it('作業力だけが壊れていても、街の続きは残る。ほかの市区町村の分は数えない', () => {
    const { play } = open();
    byHand(play, town.starters[0]!);
    const file = JSON.parse(textOf(play)) as { power: Record<string, unknown> };
    expect(file.power).toEqual({ [town.city]: [110, START] });
    for (const power of [null, 3, 'x', [], {}, { [town.city]: 5 }, { [town.city]: [-1, 0] }, { [town.city]: [null, 0] }, { [town.city]: ['5', 0] }, { 32203: [90, START] }]) {
      const read = open(JSON.stringify({ ...file, power }));
      expect([read.play.territory.repaired.size, read.play.countWp()], JSON.stringify(power)).toEqual([1, 100]);
    }
  });
});

describe('窓がともるまでの、画面に出す陣地', () => {
  it('まだともっていない建物は、直す前の姿で見せる。順番が入れ替わっても、最後は同じになる', () => {
    const { play, pass } = open();
    const own = town.starters.filter(isSmall).slice(0, 6);
    own.slice(0, 2).forEach((building) => byHand(play, building));
    const before = play.territory;
    const waiting = new Map<number, ReturnType<Play['complete']> & object>();
    for (const building of own.slice(2)) {
      pass(2 * HOUR);
      waiting.set(building, play.ask(building)!);
    }
    const seen = () => without(town, play.territory, waiting);
    expect({ ...seen(), open: new Set([...seen().open].sort()) }).toEqual({ ...before, open: new Set([...before.open].sort()) });
    for (const building of own.slice(2).reverse()) {
      waiting.delete(building);
      const { repaired, open: lit } = seen();
      expect([repaired.has(building), lit.has(building)]).toEqual([true, false]);
    }
    expect(seen()).toBe(play.territory);
  });
});

describe('バランスの切り替え', () => {
  it('手で直すと★1つで10、2つで20、3つで50の作業力がふえ、仲間に頼むと0', () => {
    expect([BALANCE.joinWp, BALANCE.handWp]).toEqual([0, { small: 10, medium: 20, large: 50 }]);
  });

  it('いまは、仲間に頼むのが中心の値を使う。前の値は、docs/BALANCE.md に書いたまま残っている', () => {
    expect(BALANCE).toBe(BY_MATES);
    expect(BY_HAND).toEqual({
      firstWp: 20, joinWp: 5, handWp: { small: 0, medium: 0, large: 0 }, limit: 100, perBuilding: 0.5, pace: 15, homePace: { small: 0, medium: 0, large: 0 }, shopPace: { small: 1, medium: 2, large: 4 },
      raised: { 1: { limit: 0, pace: 0 }, 2: { limit: 5, pace: 1 }, 3: { limit: 15, pace: 3 }, 4: { limit: 30, pace: 6 }, 5: { limit: 50, pace: 10 } }, stopShare: 0, stopLeast: 0, stopMost: 0,
      blockRate: { half: 1, full: 1 }, blockParts: 5,
    });
  });
});
