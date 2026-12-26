// 作業所、鉄骨、強化が、企画書（GAME_DESIGN.md 第3節、第5節、第7節）の決まりどおりに働くかを確かめる。

import { describe, expect, it } from 'vitest';
import { FIRST_KINDS } from '../src/content/matsue.ts';
import { askPrice, askPriceAt, crewOf } from '../src/core/crew.ts';
import { distance } from '../src/core/geo.ts';
import { Play } from '../src/core/play.ts';
import { sizeOf, type Job, type Size } from '../src/core/repair/job.ts';
import { fromText, toText } from '../src/core/save.ts';
import { rebuild, type Territory } from '../src/core/territory.ts';
import { FIRST_TOP, blocksToNext, canHost, isShop, workshopLimit, type Level, type SavedWorks } from '../src/core/works.ts';
import { look, solve } from './helpers/repair.ts';
import { base, buildings, town } from './helpers/town.ts';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 25);
const sizeAt = (building: number) => sizeOf(buildings[building]!.area);
const [small, medium, large] = (['small', 'medium', 'large'] as const).map((size) => [...buildings.keys()].filter((building) => canHost(buildings[building]!) && sizeAt(building) === size)) as [number[], number[], number[]];
const shops = [...buildings.keys()].filter((building) => isShop(buildings[building]!));
const homes = [...buildings.keys()].filter((building) => !canHost(buildings[building]!) && !isShop(buildings[building]!));
/** 作業力の上限を上げるために、いっしょに直しておく建物 */
const crowd = small.slice(10, 410);

/** 選んだ建物だけを直し、一角を blocks か所取った街。部品は 0 個。 */
const townWith = (repaired: readonly number[], blocks = 1): Territory => ({
  ...rebuild(town, { isAwake: true, parts: 0, repaired, taken: [] }), taken: new Set(Array.from({ length: blocks }, (_, block) => block)),
});

/** 時計を手で進める遊び。作業力は wp から始める。 */
function open(territory: Territory, wp = 0, works?: SavedWorks) {
  let now = START;
  const play = new Play(town, FIRST_KINDS, { territory, robot: base, jobs: new Map(), savedAt: START, power: { wp, at: START }, works }, () => now);
  return { play, pass: (time: number) => (now += time) };
}
const textOf = (play: Play) => toText(town, 'v', play.progress(base, START));
const reopen = (play: Play, text = textOf(play)) => new Play(town, FIRST_KINDS, fromText(town, text), () => START);
const steelOnly = (steel: number): SavedWorks => ({ steel, made: new Map(), since: new Map(), smaller: new Map(), levels: new Map(), loaded: new Set(), jobs: new Map() });

/** 遊ぶ人の代わりに解く。 */
const solveJob = (job: Job) => expect(solve(job.puzzle)).toBe(true);
const makeByHand = (play: Play, building: number) => {
  solveJob(play.works.makingOf(building));
  return play.works.takeMade(building);
};
const raiseByHand = (play: Play, building: number) => {
  expect(play.works.load(building)).toBe(true);
  solveJob(play.works.fittingOf(building));
  return play.completeRaise(building);
};

describe('作業所を作る', () => {
  it('最初の一角を取ると1軒置ける。そのあとは、一角を10か所取るごとに1軒ふえる', () => {
    expect([0, 1, 9, 10, 19, 20, 51].map(workshopLimit)).toEqual([0, 1, 1, 2, 2, 3, 6]);
    const { play } = open(townWith(small.slice(0, 5), 0));
    expect([play.room, play.openWorkshop(small[0]!), play.works.workshops]).toEqual([0, false, []]);
  });

  it('次の作業所まで、あと何か所の一角を取るとよいかが、置ける数と食い違わない', () => {
    expect([[0, 0], [1, 0], [1, 1], [9, 1], [10, 1], [10, 2], [35, 3]].map(([taken, own]) => blocksToNext(taken!, own!))).toEqual([1, 0, 9, 1, 0, 10, 0]);
    for (let taken = 0; taken <= town.blocks.length; taken++) {
      for (let own = 0; own < 7; own++) expect(blocksToNext(taken, own) === 0, `${taken}か所 ${own}軒`).toBe(workshopLimit(taken) > own);
    }
  });

  it('直した建物、事務所、倉庫だけを選べる。店や住まいや公共の建物は、元の役目のまま残る', () => {
    const { play } = open(townWith([small[0]!, small[1]!, shops[0]!, homes[0]!]));
    expect([shops[0]!, homes[0]!, small[2]!].map((building) => play.openWorkshop(building))).toEqual([false, false, false]);
    expect([play.openWorkshop(small[0]!), play.works.workshops, play.room]).toEqual([true, [small[0]], 0]);
    // 同じ建物を2回は選べず、数の上限も超えない
    expect([play.openWorkshop(small[0]!), play.openWorkshop(small[1]!)]).toEqual([false, false]);
    expect(new Set([...small, ...medium, ...large].map((building) => buildings[building]!.use))).toEqual(new Set(['建物', '事務所', '倉庫']));
  });

  it('資材も部品も作業力も要らない', () => {
    const { play } = open(townWith([small[0]!]));
    expect(play.openWorkshop(small[0]!)).toBe(true);
    expect([play.works.steel, play.territory.parts, play.countWp()]).toEqual([0, 0, 0]);
  });

  it('頼むのにかかる作業力は、起動基地と作業所のうち、近いほうから数える', () => {
    const far = [...small].sort((a, b) => distance(town.centerOf(b), town.base) - distance(town.centerOf(a), town.base))[0]!;
    const { play } = open(townWith([far]));
    // 大仕事の建物は頼めない
    const wanted = [...buildings.keys()].filter((building) => !town.trialAt(building));
    const before = buildings.map((_, building) => play.askPriceOf(building)!);
    play.openWorkshop(far);
    const after = buildings.map((_, building) => play.askPriceOf(building)!);
    expect([before[far]! > 30, after[far]]).toEqual([true, 20]);
    expect(after.every((price, building) => price <= before[building]!)).toBe(true);
    // 起動基地のそばは変わらない
    expect(after[town.starters[0]!]).toBe(before[town.starters[0]!]);
    expect(wanted.map((building) => after[building])).toEqual(wanted.map((building) => askPrice(town, building, [far])));
    expect(askPriceAt(town, town.centerOf(far), 'medium', [far])).toBe(50);
    // まとめて頼む内訳も、同じ値段で数える
    const block = town.blockOf[far]!;
    const { asked, price } = play.planOf(block, 10_000);
    expect(asked.length).toBeGreaterThan(0);
    expect(price).toBe(asked.reduce((sum, building) => sum + after[building]!, 0));
  });
});

describe('鉄骨を作る', () => {
  const yields: readonly [Size, number, readonly number[]][] = [['small', small[0]!, [2, 3, 4]], ['medium', medium[0]!, [5, 8, 10]], ['large', large[0]!, [12, 18, 24]]];

  it.each(yields)('%s の作業所は、手で組み立てるたびに鉄骨ができ、次の問題に替わる', (size, building, counts) => {
    for (const [i, steel] of counts.entries()) {
      const { play } = open(townWith([building]), 0, { ...steelOnly(0), made: new Map([[building, 0]]), levels: new Map([[building, (i + 1) as Level]]) });
      const looks = new Set<string>();
      for (let n = 1; n <= 3; n++) {
        const job = play.works.makingOf(building);
        expect([job.kind, job.size]).toEqual(['frames', size]);
        looks.add(look(job.puzzle));
        expect(play.works.takeMade(building)).toBe(0);
        expect(makeByHand(play, building)).toBe(steel);
        expect(play.works.steel).toBe(steel * n);
      }
      expect(looks.size).toBe(3);
      expect([play.territory.parts, play.countWp()]).toEqual([0, 0]);
    }
  });

  it('仲間には作業力で頼めて、まとめても頼める。どの大きさでも、はじめは1本20 WP', () => {
    for (const [, building, [steel]] of yields) {
      const { play } = open(townWith([building, ...crowd]), 300);
      play.openWorkshop(building);
      const wp = play.countWp();
      expect(play.works.makingWp(building)).toBe(20 * steel!);
      expect(play.askSteel(building)).toBe(steel);
      expect([play.works.steel, wp - play.countWp()]).toEqual([steel, 20 * steel!]);
    }
    const { play, pass } = open(townWith([small[0]!, ...crowd]), 200);
    play.openWorkshop(small[0]!);
    expect([play.askSteel(small[0]!, 5), play.works.steel, play.countWp()]).toEqual([10, 10, 0]);
    // 足りなければ、何も変わらない
    expect([play.askSteel(small[0]!), play.works.steel, play.countWp()]).toEqual([0, 10, 0]);
    // まとめて頼めるのは、いまの作業力で足りる分だけ。5回まで
    expect([0, 39.9, 40, 119, 200, 900].map((wp) => play.works.timesFor(small[0]!, wp))).toEqual([0, 0, 1, 2, 5, 5]);
    // 手持ちは、受け取るまで増えない
    pass(1000 * HOUR);
    expect([play.works.steel, play.countWp()]).toEqual([10, play.crew.limit]);
  });

  it('頼んでも、解きかけの盤面は残る。「別の問題にする」は、いつでも無料', () => {
    const { play } = open(townWith([small[0]!, ...homes.slice(0, 50)]), 100);
    play.openWorkshop(small[0]!);
    const job = play.works.makingOf(small[0]!);
    const before = look(job.puzzle);
    job.change();
    expect(look(job.puzzle)).not.toBe(before);
    if (job.puzzle.kind !== 'frames') throw new Error();
    job.puzzle.put(0, 1);
    expect(play.works.isMaking(small[0]!)).toBe(true);
    play.askSteel(small[0]!);
    expect(play.works.makingOf(small[0]!)).toBe(job);
    expect([job.puzzle.beamsAt(0), play.territory.parts]).toEqual([1, 0]);
  });

  it('大きい作業所では、小さい骨組みも選べる。できる鉄骨は骨組みの大きさで決まり、ほかの大きさの盤面は残る', () => {
    let { play } = open(townWith([large[0]!]));
    play.openWorkshop(large[0]!);
    const big = play.works.makingOf(large[0]!);
    if (big.puzzle.kind !== 'frames') throw new Error();
    big.puzzle.put(0, 1);
    const looks = new Set<string>();
    for (const [size, steel] of [['small', 2], ['small', 2], ['medium', 5]] as const) {
      const job = play.works.makingOf(large[0]!, size);
      expect([job.size, play.works.takeMade(large[0]!, size)]).toEqual([size, 0]);
      looks.add(look(job.puzzle));
      solveJob(job);
      expect(play.works.takeMade(large[0]!, size)).toBe(steel);
      const before = play.works.save();
      play = reopen(play);
      expect(play.works.save()).toEqual(before);
    }
    expect([looks.size, play.works.steel]).toEqual([3, 9]);
    const { puzzle } = play.works.makingOf(large[0]!);
    expect(puzzle.kind === 'frames' && puzzle.beamsAt(0)).toBe(1);
  });

  it('部品1個で、骨組みを1か所ずつ決められる。部品がなければ何も変わらない', () => {
    const { play } = open({ ...townWith([small[0]!]), parts: 5 });
    play.openWorkshop(small[0]!);
    const { puzzle } = play.works.makingOf(small[0]!);
    if (puzzle.kind !== 'frames') throw new Error();
    for (let left = 4; left >= 0; left--) {
      expect([play.easeMaking(small[0]!), play.territory.parts, puzzle.isSolved]).toEqual([true, left, false]);
      expect(puzzle.spans.filter((_, span) => puzzle.isFixed(span)).length).toBe(5 - left);
    }
    expect([play.easeMaking(small[0]!), play.territory.parts]).toEqual([false, 0]);
    const again = reopen(play).works.makingOf(small[0]!).puzzle;
    expect(look(again)).toBe(look(puzzle));
    expect(makeByHand(play, small[0]!)).toBe(2);
  });

  it('何もしなくても、1軒につき1時間に1本ずつたまり、8本で止まる。受け取ると、また数え始める', () => {
    const { play, pass } = open(townWith([small[0]!, large[0]!], 10));
    play.openWorkshop(small[0]!);
    pass(1.5 * HOUR);
    play.openWorkshop(large[0]!);
    expect([play.readySteel(), play.collectSteel(), play.works.steel]).toEqual([1, 1, 1]);
    // 1本に満たない分は、次へ引き継ぐ
    pass(0.5 * HOUR);
    expect([play.readySteel(small[0]!), play.readySteel(large[0]!)]).toEqual([1, 0]);
    pass(1000 * HOUR);
    expect([play.readySteel(small[0]!), play.readySteel(), play.collectSteel(), play.collectSteel(), play.works.steel]).toEqual([8, 16, 16, 0, 17]);
    // たたむときは、たまっている分も受け取る。すぐ作り直しても、二重にはたまらない
    pass(3 * HOUR);
    expect([play.closeWorkshop(small[0]!), play.openWorkshop(small[0]!), play.readySteel(small[0]!), play.works.steel]).toEqual([3, true, 0, 20]);
  });

  it('閉じている間もたまる。時計が戻っても、たまり方は壊れない。前の版の作業所は、開いた時から数える', () => {
    const { play } = open(townWith([small[0]!]));
    play.openWorkshop(small[0]!);
    const text = textOf(play);
    const at = (now: number, from = text) => new Play(town, FIRST_KINDS, fromText(town, from), () => now);
    expect([at(START).readySteel(), at(START + 5 * HOUR).readySteel(), at(START - 5 * HOUR).readySteel()]).toEqual([0, 5, 0]);
    let now = START - 5 * HOUR;
    const back = new Play(town, FIRST_KINDS, fromText(town, text), () => now);
    now += 2 * HOUR;
    expect(back.collectSteel()).toBe(2);
    const old = JSON.parse(text) as { works: Record<string, { workshops: unknown[][] }> };
    for (const row of old.works[town.city]!.workshops) row.length = 3;
    let later = START + 100 * HOUR;
    const opened = new Play(town, FIRST_KINDS, fromText(town, JSON.stringify(old)), () => later);
    expect(opened.readySteel()).toBe(0);
    later += 2 * HOUR;
    expect(opened.readySteel()).toBe(2);
  });

  it('作業所でない建物では作れない', () => {
    const { play } = open(townWith([small[0]!, shops[0]!, ...homes.slice(0, 50)]), 100);
    expect([play.askSteel(small[0]!), play.askSteel(shops[0]!), play.works.steel, play.countWp()]).toEqual([0, 0, 0, 100]);
  });
});

describe('強化する', () => {
  it('店は、Lv.2 で上限が15、戻る速さが3上がり、Lv.3 でさらに30と6上がる', () => {
    const own = [shops[0]!, shops[1]!, small[0]!];
    expect(crewOf(town, own)).toEqual({ mates: 3, limit: 301, pace: 126.2 });
    expect(crewOf(town, own, new Map([[shops[0]!, 2]]))).toEqual({ mates: 3, limit: 316, pace: 129.2 });
    expect(crewOf(town, own, new Map([[shops[0]!, 3]]))).toEqual({ mates: 3, limit: 346, pace: 135.2 });
    // 作業所の Lv. は、作業力には効かない
    expect(crewOf(town, own, new Map([[small[0]!, 3]]))).toEqual({ mates: 3, limit: 301, pace: 126.2 });
  });

  it('要る鉄骨は、店なら4本と10本。作業所なら、はじめの加工の3回分と6回分。Lv.3 で終わる', () => {
    const { play } = open(townWith([small[0]!, medium[0]!, large[0]!, shops[0]!, homes[0]!], 20), 0, steelOnly(500));
    for (const building of [small[0]!, medium[0]!, large[0]!]) play.openWorkshop(building);
    const costs = [small[0]!, medium[0]!, large[0]!, shops[0]!].map((building) => [2, 3].map((level) => {
      const { to, steel, size, wp } = play.works.raiseOf(building)!;
      expect([to, size, wp]).toEqual(level === 2 ? [2, 'small', 40] : [3, 'medium', 100]);
      expect(raiseByHand(play, building)).toBe(level);
      return steel;
    }));
    expect(costs).toEqual([[6, 12], [15, 30], [36, 72], [4, 10]]);
    expect(play.works.steel).toBe(500 - costs.flat().reduce((sum, steel) => sum + steel, 0));
    expect([small[0]!, shops[0]!, homes[0]!, small[1]!].map((building) => play.works.raiseOf(building))).toEqual([null, null, null, null]);
    expect(play.works.levelOf(shops[0]!)).toBe(FIRST_TOP);
  });

  it('手で取り付けると、鉄骨だけを使う。運び入れた鉄骨は、途中でやめても、別の問題にしても、二重には取られない', () => {
    const { play } = open(townWith([shops[0]!]), 0, steelOnly(5));
    expect(play.completeRaise(shops[0]!)).toBeNull();
    expect([play.works.load(shops[0]!), play.works.load(shops[0]!), play.works.steel, play.works.isLoaded(shops[0]!)]).toEqual([true, true, 1, true]);
    const job = play.works.fittingOf(shops[0]!);
    expect(['wiring', 'leaks', 'units']).toContain(job.kind);
    job.change();
    expect(play.completeRaise(shops[0]!)).toBeNull();
    expect(play.works.isFitting(shops[0]!)).toBe(true);
    solveJob(job);
    expect([play.completeRaise(shops[0]!), play.works.steel, play.works.isLoaded(shops[0]!)]).toEqual([2, 1, false]);
    expect([play.crew.limit, play.crew.pace, play.territory.parts]).toEqual([315, 126, 0]);
    // 次の段には、まだ足りない
    expect([play.works.load(shops[0]!), play.works.steel]).toEqual([false, 1]);
  });

  it('仲間に頼むと、鉄骨と作業力を使う。運び入れてあれば、作業力だけを使う', () => {
    const { play } = open(townWith([shops[0]!, shops[1]!, ...homes.slice(0, 20)]), 100, steelOnly(8));
    expect([play.askRaise(shops[0]!), play.works.steel, play.countWp()]).toEqual([2, 4, 60]);
    play.works.load(shops[1]!);
    play.works.fittingOf(shops[1]!).change();
    expect(play.works.steel).toBe(0);
    expect([play.askRaise(shops[1]!), play.works.steel, play.countWp()]).toEqual([2, 0, 20]);
    expect(play.works.isFitting(shops[1]!)).toBe(false);
    // 鉄骨か作業力のどちらかが足りなければ、どちらも減らない
    expect([play.askRaise(shops[0]!), play.works.steel, play.countWp()]).toEqual([null, 0, 20]);
    const poor = open(townWith([shops[0]!, ...homes.slice(0, 20)]), 39, steelOnly(8)).play;
    expect([poor.askRaise(shops[0]!), poor.works.steel, poor.countWp()]).toEqual([null, 8, 39]);
  });

  it('強化する前の作業力は、前の上限と速さで数えてから変える', () => {
    const { play, pass } = open(townWith([shops[0]!]), 0, steelOnly(4));
    pass(HOUR);
    raiseByHand(play, shops[0]!);
    expect(play.countWp()).toBe(123);
    pass(HOUR);
    expect(play.countWp()).toBe(123 + 126);
  });

  it('まだ直していない店や、店でも作業所でもない建物は、強化できない', () => {
    const { play } = open(townWith([homes[0]!, small[0]!, ...homes.slice(1, 20)]), 100, steelOnly(50));
    expect([shops[0]!, homes[0]!, small[0]!].map((building) => play.askRaise(building))).toEqual([null, null, null]);
    expect([play.works.steel, play.countWp()]).toEqual([50, 100]);
  });
});

describe('作業所をたたむ', () => {
  it('強化に使った鉄骨と運び入れた鉄骨が全部戻り、別の建物へ移せる', () => {
    const { play } = open(townWith([small[0]!, large[0]!]), 0, steelOnly(20));
    play.openWorkshop(small[0]!);
    expect(raiseByHand(play, small[0]!)).toBe(2);
    expect([play.works.load(small[0]!), play.works.steel, play.works.refundOf(small[0]!)]).toEqual([true, 2, 18]);
    play.works.makingOf(small[0]!).change();
    expect(play.openWorkshop(large[0]!)).toBe(false);
    expect([play.closeWorkshop(small[0]!), play.room]).toEqual([18, 1]);
    expect(play.works.save()).toEqual(steelOnly(20));
    expect(reopen(play).works.save()).toEqual(steelOnly(20));
    expect([play.closeWorkshop(small[0]!), play.openWorkshop(large[0]!), play.works.workshops]).toEqual([null, true, [large[0]]]);
    // 前の建物も、また選べる。強化は、はじめから
    play.closeWorkshop(large[0]!);
    expect([play.openWorkshop(small[0]!), play.works.levelOf(small[0]!)]).toEqual([true, 1]);
  });

  it('Lv.3 からたたむと、2段分の鉄骨が戻る', () => {
    const { play } = open(townWith([medium[0]!]), 0, steelOnly(45));
    play.openWorkshop(medium[0]!);
    raiseByHand(play, medium[0]!);
    raiseByHand(play, medium[0]!);
    expect([play.works.steel, play.closeWorkshop(medium[0]!), play.works.steel]).toEqual([0, 45, 45]);
  });
});

describe('手作業だけで、すべてそろえられる', () => {
  it('部品も作業力も0で時計が止まり、工場が1軒もなくても、作業所と店を上限まで強化し、2軒目の作業所も作れる', () => {
    expect(buildings.some(({ use }) => /工場/.test(use))).toBe(false);
    const play = new Play(town, FIRST_KINDS, {
      territory: townWith([small[0]!, medium[0]!, shops[0]!], 10), robot: base, jobs: new Map(), savedAt: START, power: { wp: 0, at: START },
    }, () => START);
    play.openWorkshop(small[0]!);
    const need = (building: number) => {
      while (play.works.steel < play.works.raiseOf(building)!.steel) expect(makeByHand(play, small[0]!)).toBeGreaterThan(0);
      return raiseByHand(play, building);
    };
    expect([need(small[0]!), need(small[0]!), need(shops[0]!), need(shops[0]!)]).toEqual([2, 3, 2, 3]);
    expect(play.openWorkshop(medium[0]!)).toBe(true);
    expect(need(medium[0]!)).toBe(2);
    expect([play.territory.parts, play.countWp(), play.works.workshops]).toEqual([0, 0, [small[0], medium[0]]]);
  });
});

describe('閉じて、開き直す', () => {
  /** 作業所が2軒、強化した店が1軒、取り付けの途中が1軒ある街 */
  const grown = () => {
    const { play } = open(townWith([small[0]!, medium[0]!, shops[0]!, shops[1]!, ...homes.slice(0, 40)], 10), 100, steelOnly(30));
    play.openWorkshop(small[0]!);
    play.openWorkshop(medium[0]!);
    makeByHand(play, small[0]!);
    play.askRaise(shops[0]!);
    play.works.load(shops[1]!);
    play.works.fittingOf(shops[1]!).change();
    const { puzzle } = play.works.makingOf(small[0]!);
    if (puzzle.kind !== 'frames') throw new Error();
    puzzle.put(0, 1);
    return play;
  };
  const stateOf = (play: Play) => ({ ...play.works.save(), crew: play.crew, wp: play.countWp(), parts: play.territory.parts });

  it('何度開き直しても、鉄骨も Lv. も二重に増えず、解きかけの盤面も残る', () => {
    let play = grown();
    const before = stateOf(play);
    expect([before.steel, before.made, before.levels, before.loaded, before.jobs.size]).toEqual([24, new Map([[small[0], 1], [medium[0], 0]]), new Map([[shops[0], 2]]), new Set([shops[1]]), 2]);
    const boards = [play.works.makingOf(small[0]!), play.works.fittingOf(shops[1]!)].map(({ puzzle }) => look(puzzle));
    for (let i = 0; i < 4; i++) {
      play = reopen(play);
      expect(stateOf(play)).toEqual(before);
    }
    expect([play.works.makingOf(small[0]!), play.works.fittingOf(shops[1]!)].map(({ puzzle }) => look(puzzle))).toEqual(boards);
    const { puzzle } = play.works.makingOf(small[0]!);
    expect(puzzle.kind === 'frames' && puzzle.beamsAt(0)).toBe(1);
    // 組み立て終えた盤面を、もう一度受け取ることもできない
    expect(makeByHand(play, medium[0]!)).toBe(5);
    expect(reopen(play).works.takeMade(medium[0]!)).toBe(0);
  });

  it('段階6までの続きは、街も作業力もそのままで、鉄骨0本、作業所なしから始まる', () => {
    const { works: _, ...old } = JSON.parse(textOf(grown())) as Record<string, unknown>;
    const play = reopen(grown(), JSON.stringify(old));
    expect(play.works.save()).toEqual(steelOnly(0));
    expect([play.territory.repaired.size, play.room]).toEqual([44, 2]);
    expect(play.crew).toEqual(crewOf(town, play.territory.repaired));
  });

  it('作業所の記録が壊れていても、読める所と、街の続きは残る', () => {
    const play = grown();
    const file = JSON.parse(textOf(play)) as { works: Record<string, Record<string, unknown>> };
    const own = file.works[town.city]!;
    const read = (works: unknown) => reopen(play, JSON.stringify({ ...file, works })).works.save();
    for (const works of [null, 3, 'x', [], {}, { [town.city]: null }, { [town.city]: 5 }, { [town.city]: [] }, { 32203: own }]) expect(read(works), JSON.stringify(works)).toEqual(steelOnly(0));
    const changed = (change: Record<string, unknown>) => read({ [town.city]: { ...own, ...change } });
    expect([changed({ steel: -1 }).steel, changed({ steel: 1.5 }).steel, changed({ steel: 'x' }).steel]).toEqual([0, 0, 0]);
    const idOf = (building: number) => town.idOf(building);
    // 直していない建物、店や住まい、地図にない建物は、作業所にならない
    expect(changed({ workshops: [[idOf(small[5]!), 1, 0], [idOf(shops[0]!), 1, 0], [idOf(homes[0]!), 1, 0], ['way/1', 1, 0], null, 3, [], [idOf(small[0]!), 9, -4]] })).toMatchObject({ made: new Map([[small[0], 0]]), steel: own.steel });
    expect(changed({ shops: [[idOf(shops[0]!), 6], [idOf(shops[1]!), 3], [idOf(small[0]!), 2], [idOf(shops[2]!), 2]] }).levels).toEqual(new Map([[shops[1], 3]]));
    // もう上限の店には、鉄骨を運び入れてあったことにしない
    expect(changed({ shops: [[idOf(shops[1]!), 5]], loaded: [idOf(shops[1]!), idOf(homes[0]!), 7] }).loaded.size).toBe(0);
    expect(changed({ jobs: [[`${idOf(small[0]!)}/steel/0`, 1, []], [`${idOf(small[0]!)}/steel/1`, -1, []], [`${idOf(small[0]!)}/steel/1`, 2, ['x']], ['constructor', 0, []]] }).jobs.size).toBe(0);
    expect(reopen(play, JSON.stringify({ ...file, works: 'x' })).territory.repaired.size).toBe(44);
  });
});
