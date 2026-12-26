// 大仕事（松江城と神社）の決まり。自分の手でだけ直せること、途中から続けられること、強化の上限が上がることを確かめる。

import { describe, expect, it } from 'vitest';
import { TRIALS } from '../src/content/matsue.ts';
import { planBlock } from '../src/core/crew.ts';
import { Play } from '../src/core/play.ts';
import type { Boards } from '../src/core/repair/boards.ts';
import { puzzleFor } from '../src/core/repair/job.ts';
import { effortOf, deduce, type Leaks } from '../src/core/repair/leaks.ts';
import type { Wiring } from '../src/core/repair/wiring.ts';
import { fromText, toText, type Progress } from '../src/core/save.ts';
import { rebuild } from '../src/core/territory.ts';
import { TRIAL_HELPS, nextTop, topLevelFor } from '../src/core/trials.ts';
import { TOP_LEVEL, isShop } from '../src/core/works.ts';
import { nogi } from './helpers/nogi.ts';
import { town } from './helpers/town.ts';

const [castle, shrine] = TRIALS.map(({ building }) => town.find(building)!) as [number, number];
const sites = TRIALS.map(({ building }) => town.find(building)!);
/** 大仕事の建物のまわりまで、明かりが届いている街 */
const near = (extra: Partial<Progress> = {}, parts = 0): Progress => ({
  territory: rebuild(town, { isAwake: true, reach: 75, parts, repaired: [...town.chainAt(75)].filter((building) => !town.trialAt(building)), taken: [] }),
  robot: town.base, jobs: new Map(), savedAt: 0, power: { wp: 0, at: 0 }, ...extra,
});
const start = (progress = near()) => new Play(town, {}, progress, () => 0);
const solve = (play: Play, site: number) => {
  play.trials.jobOf(site).puzzle.finish();
  return play.completeTrial(site)!;
};
const clear = (play: Play, site: number) => {
  while (!play.trials.isCleared(site)) solve(play, site);
};

describe('大仕事', () => {
  it('松江城と、神社2社がある', () => {
    expect(sites.map((site) => [town.trialAt(site)!.name, town.trialAt(site)!.stages.length])).toEqual([['松江城', 5], ['須衛都久神社', 3], ['賣布神社', 3]]);
    expect(nogi.trials.size).toBe(0);
  });

  it('神社2社は、強化も道の灯もなしで、建物づたいに明かりが届く', () => {
    for (const site of sites.slice(1)) expect(town.chain.has(site)).toBe(true);
    expect(town.chainByLand.has(shrine)).toBe(true);
  });

  it('仲間にも「すぐ直す」にも頼めない', () => {
    const play = start(near({ power: { wp: 1e6, at: 0 } }, 1000));
    for (const site of sites) {
      expect(play.isOpen(site)).toBe(true);
      expect(play.askPriceOf(site)).toBeNull();
      expect(play.ask(site)).toBeNull();
      expect(play.finish(site)).toBe(false);
      play.jobOf(site).puzzle.finish();
      expect(play.complete(site)).toBeNull();
      expect(play.trials.jobOf(site).finish(1000)).toBe(0);
      expect(play.completeTrial(site)).toBeNull();
      const plan = play.planOf(town.blockOf[site]!);
      expect(plan.asked).not.toContain(site);
      expect(plan.trials).toBe(1);
    }
    expect(planBlock(town, { repaired: new Set(), open: new Set() }, town.blockOf[castle]!, 0, { isStarted: () => false, priceOf: () => 1 }).trials).toBe(1);
  });

  it('楽にするだけを続けて押しても、どの段も終わらない', () => {
    for (const site of sites) {
      const play = start(near({}, 1000));
      while (!play.trials.isCleared(site)) {
        let helps = 0;
        while (play.easeTrial(site)) helps++;
        expect(helps).toBe(TRIAL_HELPS);
        expect(play.trials.jobOf(site).isDone).toBe(false);
        solve(play, site);
      }
    }
  });

  it('作業力も部品もなく、時計が止まっていても、手だけで終えられて、強化の上限が上がる', () => {
    const play = start();
    expect(play.works.top).toBe(3);
    const { size } = play.territory.repaired;
    const before = play.territory.parts;
    for (let i = 0; i < 4; i++) expect(solve(play, castle)).toMatchObject({ done: i + 1, total: 5, parts: 0, repaired: null, top: null });
    expect(play.territory.repaired.has(castle)).toBe(false);
    const last = solve(play, castle);
    expect(last).toMatchObject({ done: 5, parts: 30, steel: 60, top: 4 });
    expect([last.wp, last.repaired!.wp]).toEqual([100, 0]);
    expect(play.territory.repaired.size).toBe(size + 1);
    expect(play.territory.parts).toBeGreaterThanOrEqual(before + 30);
    expect(play.works.steel).toBe(60);
    expect(play.works.top).toBe(4);
    expect(play.completeTrial(castle)).toBeNull();
    clear(play, shrine);
    expect(play.cleared).toBe(2);
    expect(play.works.top).toBe(4);
  });

  it('上限は、1件で Lv.4、5件で Lv.5 になる', () => {
    expect([0, 1, 4, 5, 9].map(topLevelFor)).toEqual([3, 4, 4, 5, 5]);
    expect(nextTop(0)).toEqual({ level: 4, rest: 1 });
    expect(nextTop(3)).toEqual({ level: 5, rest: 2 });
    expect(nextTop(5)).toBeNull();
    expect(TOP_LEVEL).toBe(5);
  });

  it('大仕事を終えると、店を Lv.4 まで強化でき、Lv.5 はまだできない', () => {
    const play = start(near({ power: { wp: 1e5, at: 0 } }));
    const shop = [...play.territory.repaired].find((building) => isShop(town.buildings[building]!))!;
    play.works.receive(1000);
    expect([play.askRaise(shop), play.askRaise(shop), play.askRaise(shop)]).toEqual([2, 3, null]);
    clear(play, shrine);
    const { limit, pace } = play.crew;
    expect([play.askRaise(shop), play.askRaise(shop)]).toEqual([4, null]);
    expect(play.crew.limit).toBeGreaterThan(limit);
    expect(play.crew.pace).toBeGreaterThan(pace);
  });

  it('途中でやめても、その段の続きから解ける。楽にした回数も残る', () => {
    const play = start(near({}, 10));
    solve(play, castle);
    solve(play, castle);
    play.easeTrial(castle);
    play.easeTrial(castle);
    const board = play.trials.save().jobs;
    const text = toText(town, 'test', play.progress(town.base, 0));
    const again = new Play(town, {}, fromText(town, text)!, () => 0);
    expect(again.trials.doneOf(castle)).toBe(2);
    expect(again.trials.save().jobs).toEqual(board);
    expect(again.trials.jobOf(castle).helps).toBe(TRIAL_HELPS - 2);
    expect(again.trials.doneOf(shrine)).toBe(0);
  });

  it('終えた件数は、ほかの街にいても数える', () => {
    const play = start();
    clear(play, shrine);
    const text = toText(town, 'test', play.progress(town.base, 0));
    const there = fromText(nogi, text)!;
    expect(there.trials!.done.size).toBe(0);
    const away = new Play(nogi, {}, there, () => 0, [{ town, progress: fromText(town, text)! }]);
    expect(away.cleared).toBe(1);
    expect(away.works.top).toBe(4);
    const back = fromText(town, toText(nogi, 'test', away.progress(nogi.base, 0), away.neighbors))!;
    expect(back.trials!.done.get(shrine)).toBe(3);
  });

  it('前の版で、ふつうの建物として直してあれば、明かりを残したまま、初めの段から始められる', () => {
    const territory = rebuild(town, { isAwake: true, parts: 0, repaired: [shrine, castle], taken: [] });
    const works = { steel: 0, made: new Map([[castle, 0]]), since: new Map(), smaller: new Map(), levels: new Map([[castle, 2 as const]]), loaded: new Set<number>(), jobs: new Map() };
    const play = start(near({ territory, works }));
    // 天守を作業所にしてあったら、使った鉄骨を返して、天守に戻す
    expect(play.works.workshops).toHaveLength(0);
    expect(play.works.steel).toBe(36);
    expect(play.canHost(castle)).toBe(false);
    expect(play.canTry(shrine)).toBe(true);
    expect(play.cleared).toBe(0);
    solve(play, shrine);
    solve(play, shrine);
    expect(solve(play, shrine)).toMatchObject({ repaired: null, parts: 12, steel: 20, top: 4 });
    expect(play.territory.repaired.size).toBe(2);
  });

  it('壊れた記録は読み飛ばし、街の続きは残す', () => {
    const file = JSON.parse(toText(town, 'test', start().progress(town.base, 0))) as Record<string, unknown>;
    for (const trials of [3, 'x', { done: [['way/299654325', 99], ['way/1', 2], [4]], jobs: [['x', 0, 0, []], 5] }]) {
      const read = fromText(town, JSON.stringify({ ...file, trials, lamps: { matsue: [[1], 'a', [0, 0, 'x', 1]] }, lampJobs: { matsue: [1] } }))!;
      expect(read.territory.repaired.size).toBeGreaterThan(100);
      expect(read.territory.lamps).toHaveLength(0);
      expect(read.lamp).toBeUndefined();
    }
    expect(fromText(town, JSON.stringify({ ...file, trials: { done: [['way/299654325', 99]], jobs: [] } }))!.trials!.done.get(castle)).toBe(5);
  });

  it('松江城の1〜4段目は、街の大きな建物より軽く、神社より手ごわい盤になる', () => {
    const play = start();
    const castleBoards = Array.from({ length: 4 }, () => {
      const { puzzle, size } = play.trials.jobOf(castle);
      solve(play, castle);
      return { puzzle, size };
    });
    expect(castleBoards.map(({ size }) => size)).toEqual(['large', 'large', 'large', 'large']);
    const [first, units, leaks, second] = castleBoards.map(({ puzzle }) => puzzle) as [Wiring, Boards, Leaks, Wiring];
    expect([first.side, second.side]).toEqual([7, 7]);
    expect([units.width, units.height, units.hole.size, units.count]).toEqual([5, 4, 20, 4]);
    expect([leaks.side, leaks.total, leaks.save().filter((value) => value === 3).length]).toEqual([6, 10, 3]);
    expect((play.trials.jobOf(shrine).puzzle as Wiring).side).toBe(6);
    // 街の大きな建物の盤は、変えない
    expect((puzzleFor('x', 'large', 0, 'wiring') as Wiring).side).toBe(8);
    expect((puzzleFor('x', 'large', 0, 'units') as Boards).count).toBe(5);
    expect((puzzleFor('x', 'large', 0, 'leaks') as Leaks).save().filter((value) => value === 3)).toHaveLength(2);
  });

  it('軽くした盤は、「別の問題にする」を何度押しても作れて、始めは解けておらず、答えで解ける', () => {
    for (let stage = 0; stage < 4; stage++) {
      const play = start();
      for (let i = 0; i < stage; i++) solve(play, castle);
      const job = play.trials.jobOf(castle);
      for (let i = 0; i < 200; i++) {
        expect(job.isDone).toBe(false);
        job.change();
      }
      job.puzzle.finish();
      expect(job.isDone).toBe(true);
    }
  });

  it('前の重い盤の解きかけは捨て、終えた段、神社の解きかけ、最後の段の解きかけは残す', () => {
    const file = (done: number, jobs: readonly unknown[]) => {
      const text = JSON.parse(toText(town, 'test', start().progress(town.base, 0))) as Record<string, unknown>;
      return new Play(town, {}, fromText(town, JSON.stringify({ ...text, trials: { done: [['way/299654325', done]], jobs } }))!, () => 0);
    };
    const old = file(1, [['way/299654325/trial/2', 0, 3, []], ['way/754450758/trial/1', 0, 2, []]]);
    expect(old.trials.doneOf(castle)).toBe(1);
    expect(old.trials.isStarted(castle)).toBe(false);
    expect(old.trials.jobOf(castle).helps).toBe(TRIAL_HELPS);
    expect(old.trials.jobOf(shrine).helps).toBe(TRIAL_HELPS - 2);
    expect(file(4, [['way/299654325/trial/5', 0, 1, []]]).trials.jobOf(castle).helps).toBe(TRIAL_HELPS - 1);
  });

  it('最後の段は、手がかりのない漏電探しで、推理だけで解ける', () => {
    for (const site of sites) {
      const play = start();
      while (play.trials.stageOf(site)!.index < town.trialAt(site)!.stages.length - 1) solve(play, site);
      const puzzle = play.trials.jobOf(site).puzzle as Leaks;
      expect(puzzle.kind).toBe('leaks');
      expect(Array.from({ length: puzzle.side ** 2 }, (_, cell) => puzzle.isFixed(cell)).some(Boolean)).toBe(false);
      const found = deduce(puzzle.side, puzzle.meters, Array.from({ length: puzzle.side ** 2 }, () => null), 3);
      expect(found.filter(({ isBad }) => isBad)).toHaveLength(puzzle.total);
      expect(effortOf(found)[2] + effortOf(found)[3]).toBeGreaterThan(0);
    }
  });
});
