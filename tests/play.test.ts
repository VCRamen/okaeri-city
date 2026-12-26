// 1回の遊びの流れが、企画書（GAME_DESIGN.md 第3節、第6節）のとおりに進むかを確かめる。

import { describe, expect, it } from 'vitest';
import { FIRST_KINDS } from '../src/content/matsue.ts';
import { BASE_PUZZLE } from '../src/content/plan.ts';
import { Play } from '../src/core/play.ts';
import { PLAYED, SIZE_RULES } from '../src/core/repair/job.ts';
import { randomFrom } from '../src/core/repair/random.ts';
import { Wiring } from '../src/core/repair/wiring.ts';
import { fromText, toText } from '../src/core/save.ts';
import { countOf } from '../src/core/territory.ts';
import { solve } from './helpers/repair.ts';
import { base, buildings, town } from './helpers/town.ts';

const fresh = () => {
  const play = new Play(town, FIRST_KINDS);
  play.wake();
  return play;
};
/** 手で直しきる。 */
const byHand = (play: Play, building: number) => {
  expect(solve(play.jobOf(building).puzzle), buildings[building]!.id).toBe(true);
  return play.complete(building)!;
};
/** 閉じて、開き直す。 */
const reopen = (play: Play) => new Play(town, FIRST_KINDS, fromText(town, toText(town, 'v', play.progress(base, 1))));

describe('始まり', () => {
  it('起動基地の配線は、4マスのうち3マスを1回ずつ右へ回すとつながる', () => {
    const wiring = new Wiring(2, randomFrom(BASE_PUZZLE));
    expect(wiring.isSolved).toBe(false);
    expect(wiring.lamps).toEqual({ lit: 0, total: 1 });
    for (const cell of [1, 2, 3]) wiring.turn(cell);
    expect(wiring.isSolved).toBe(true);
  });

  it('いちばん近い3棟は小さな建物で、基地と合わせて4種類のパズルに1回ずつ出会う', () => {
    const play = fresh();
    const first = town.starters.slice(0, 3);
    expect(first.map((building) => buildings[building]!.id).sort()).toEqual(Object.keys(FIRST_KINDS).sort());
    expect(first.map((building) => play.sizeOf(building))).toEqual(['small', 'small', 'small']);
    expect(new Set(['wiring', ...first.map((building) => play.kindOf(building))])).toEqual(new Set(PLAYED));
    for (const building of first) expect(play.jobOf(building).kind).toBe(play.kindOf(building));
  });

  it('手で3棟直すと部品が3個になり、初めて「すぐ直す」を選べる', () => {
    const play = fresh();
    const [first, second, third] = town.starters as [number, number, number];
    const next = town.starters.find((building) => play.sizeOf(building) === 'small' && building !== first && building !== second && building !== third)!;
    byHand(play, first);
    byHand(play, second);
    expect(play.finish(next)).toBe(false);
    expect(play.territory.parts).toBe(2);
    byHand(play, third);
    expect(play.priceOf(next)).toBe(3);
    expect(play.finish(next)).toBe(true);
    expect(play.complete(next)).toMatchObject({ found: 0 });
    expect(play.territory.parts).toBe(0);
    expect(play.territory.repaired.size).toBe(4);
  });

  it('最初の一角は、近くの3棟と、岸の大きな建物で取れる', () => {
    const play = fresh();
    const block = town.blockAt(base);
    const own = town.starters.filter((building) => town.blockOf[building] === block);
    own.slice(0, 3).forEach((building) => byHand(play, building));
    expect(countOf(town, play.territory, block)).toMatchObject({ repaired: 3, total: 6, toTake: 1, isTaken: false });
    expect(play.sizeOf(own[3]!)).toBe('large');
    expect(byHand(play, own[3]!)).toMatchObject({ taken: block, filled: null, found: 8 });
  });
});

describe('部品の使い方', () => {
  it('楽にした分だけ「すぐ直す」が安くなり、見つかる部品はなくなる', () => {
    const play = fresh();
    town.starters.slice(0, 3).forEach((building) => byHand(play, building));
    const large = town.starters.find((building) => play.sizeOf(building) === 'large')!;
    expect([play.priceOf(large), play.rewardOf(large), play.isStarted(large)]).toEqual([20, 8, false]);
    expect(play.ease(large)).toBe(true);
    expect([play.priceOf(large), play.rewardOf(large), play.isStarted(large), play.territory.parts]).toEqual([19, 0, true, 2]);
    expect(play.ease(large) && play.ease(large)).toBe(true);
    expect(play.ease(large)).toBe(false);
    expect([play.priceOf(large), play.territory.parts]).toEqual([17, 0]);
    expect(byHand(play, large).found).toBe(0);
  });

  it('楽にするだけで直しきれるときも、払う数は「すぐ直す」を超えない', () => {
    const play = new Play(town, FIRST_KINDS, { territory: { ...fresh().territory, parts: 50 }, robot: base, jobs: new Map(), savedAt: 0 });
    for (const building of town.starters.filter((other) => play.sizeOf(other) === 'small').slice(0, 4)) {
      const { parts } = play.territory;
      while (!play.jobOf(building).isDone) expect(play.ease(building)).toBe(true);
      expect(parts - play.territory.parts).toBeLessThanOrEqual(SIZE_RULES.small.price);
      expect(play.complete(building)).toMatchObject({ found: 0 });
    }
  });

  it('直しきる前や、明かりの届いていない建物は、街に加わらない', () => {
    const play = fresh();
    expect(play.complete(town.starters[0]!)).toBeNull();
    play.jobOf(town.starters[0]!);
    expect(play.complete(town.starters[0]!)).toBeNull();
    const far = [...buildings.keys()].find((building) => !play.territory.open.has(building) && play.sizeOf(building) === 'small')!;
    solve(play.jobOf(far).puzzle);
    expect(play.complete(far)).toBeNull();
    expect(play.finish(far)).toBe(false);
    expect(play.territory.repaired.size).toBe(0);
  });
});

describe('閉じて、開き直す', () => {
  it('部品、直した建物、解きかけの盤面、別の問題にした回数が残る', () => {
    const play = fresh();
    const [first, second, third] = town.starters as [number, number, number];
    byHand(play, first);
    play.jobOf(second).change();
    expect(play.ease(second)).toBe(true);
    const board = play.jobOf(second).save();

    const again = reopen(play);
    expect(again.territory).toEqual(play.territory);
    expect([again.isStarted(second), again.priceOf(second), again.rewardOf(second)]).toEqual([true, 2, 0]);
    // 開かないまま、もう一度閉じても残る
    const third_ = reopen(again);
    expect(third_.jobOf(second).save()).toEqual(board);
    expect(third_.jobOf(second).kind).toBe(FIRST_KINDS[buildings[second]!.id]);
    expect(third_.isStarted(third)).toBe(false);
  });

  it('直した建物の盤面は、もう残さない', () => {
    const play = fresh();
    byHand(play, town.starters[0]!);
    expect(play.progress(base, 1).jobs.size).toBe(0);
    expect(play.isStarted(town.starters[0]!)).toBe(false);
  });
});
