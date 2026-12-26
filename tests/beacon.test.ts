// 起動基地の強化で、明かりの届く距離が延び、離れた建物にも届くかを確かめる。

import { describe, expect, it } from 'vitest';
import { FIRST_KINDS } from '../src/content/matsue.ts';
import { STRETCHES, reachAfter, type SavedBeacon } from '../src/core/beacon.ts';
import { Play } from '../src/core/play.ts';
import { fromText, toText } from '../src/core/save.ts';
import { rebuild, repair, stretch, without } from '../src/core/territory.ts';
import { canHost, type SavedWorks } from '../src/core/works.ts';
import { solve } from './helpers/repair.ts';
import { base, buildings, town } from './helpers/town.ts';

const START = Date.UTC(2026, 11, 26);
const steelOnly = (steel: number): SavedWorks => ({ steel, made: new Map(), since: new Map(), smaller: new Map(), levels: new Map(), loaded: new Set(), jobs: new Map() });
const some = [...town.chainByLand].slice(0, 60);
const open = ({ steel = 0, wp = 0, parts = 0, beacon, repaired = some }: { steel?: number; wp?: number; parts?: number; beacon?: SavedBeacon; repaired?: readonly number[] } = {}) =>
  new Play(town, FIRST_KINDS, {
    territory: rebuild(town, { isAwake: true, reach: reachAfter(beacon?.done ?? 0), parts, repaired, taken: [0] }),
    robot: base, jobs: new Map(), savedAt: START, power: { wp, at: START }, works: steelOnly(steel), beacon,
  }, () => START);
const reopen = (play: Play, edit: (file: Record<string, unknown>) => void = () => {}) => {
  const file = JSON.parse(toText(town, 'v', play.progress(base, START)));
  edit(file);
  return new Play(town, FIRST_KINDS, fromText(town, JSON.stringify(file)), () => START);
};
/** はじめから、直せる建物をすべて直していったときに届く建物 */
const reached = (reach: number) => town.chainAt(reach);

describe('明かりの届く距離', () => {
  it('30 mでは31棟が残り、60 mで1棟、75 mで街の全棟に届く', () => {
    expect([30, ...STRETCHES.map(({ reach }) => reach)].map((reach) => buildings.length - reached(reach).size)).toEqual([31, 28, 1, 0]);
    // 橋を渡らずに届く範囲も広がる
    expect(town.chainAt(45, false).size).toBeGreaterThan(town.chainByLand.size + 400);
  }, 30_000);

  it('延ばすと、もう直してある建物のまわりにも、すぐに届く', () => {
    const before = open().territory;
    for (const { reach } of STRETCHES) {
      const after = stretch(town, before, reach);
      expect(after.reach).toBe(reach);
      for (const building of before.open) expect(after.open.has(building)).toBe(true);
      const near = new Set(some.flatMap((building) => [...buildings.keys()].filter((other) => town.roughGap(building, other) <= reach && town.gapBetween(building, other) <= reach)));
      for (const building of near) expect(after.open.has(building) || after.repaired.has(building)).toBe(true);
      expect(after.open.size).toBeGreaterThan(before.open.size);
      expect([after.repaired, after.taken, after.counts, after.openCrossings, after.parts]).toEqual([before.repaired, before.taken, before.counts, before.openCrossings, before.parts]);
    }
  });

  it('延ばしたあとに直した建物からも、同じ距離だけ届く。順に直しても、まとめて求め直しても同じになる', () => {
    let territory = stretch(town, open().territory, 60);
    for (let i = 0; i < 40; i++) territory = repair(town, territory, [...territory.open].at(-1)!, 0).territory;
    const again = rebuild(town, { isAwake: true, reach: 60, parts: territory.parts, repaired: [...territory.repaired], taken: [...territory.taken] });
    expect([...again.open].sort()).toEqual([...territory.open].sort());
    // 仲間が着くのを待つ間の見た目でも、届く距離は変わらない
    expect(without(town, territory, new Map([[[...territory.repaired].at(-1)!, { taken: null, found: 0 }]])).reach).toBe(60);
  });
});

describe('起動基地の強化', () => {
  it('鉄骨を1度だけ運び入れ、手で取り付ける。作業力も部品も要らない', () => {
    const play = open({ steel: 10 });
    const before = play.territory.open.size;
    expect([play.loadStretch(), play.loadStretch(), play.works.steel, play.completeStretch()]).toEqual([true, true, 0, null]);
    play.beacon.job().change();
    expect(solve(play.beacon.job().puzzle)).toBe(true);
    expect([play.completeStretch(), play.territory.reach, play.beacon.reach, play.beacon.isLoaded, play.completeStretch()]).toEqual([45, 45, 45, false, null]);
    expect(play.territory.open.size).toBeGreaterThan(before);
    expect(open({ steel: 9 }).loadStretch()).toBe(false);
  });

  it('仲間に頼むと、鉄骨と作業力がかかる。足りなければ、何も減らない', () => {
    const play = open({ steel: 12, wp: 45 });
    expect([play.askStretch(), play.works.steel, play.countWp()]).toEqual([45, 2, 5]);
    for (const poor of [open({ steel: 9, wp: 45 }), open({ steel: 12, wp: 39 })]) {
      const held = [poor.works.steel, poor.countWp()];
      expect([poor.askStretch(), poor.works.steel, poor.countWp(), poor.territory.reach, poor.beacon.isLoaded]).toEqual([null, ...held, 30, false]);
    }
  });

  it('部品1個で楽にできるのは、鉄骨を運び入れてから', () => {
    const play = open({ steel: 10, parts: 1 });
    expect(play.easeStretch()).toBe(false);
    play.loadStretch();
    expect([play.easeStretch(), play.territory.parts, play.easeStretch()]).toEqual([true, 0, false]);
  });

  it('何もない所からでも、手だけで上限まで延ばせる。上限の先はない', () => {
    const hall = [...town.chainByLand].find((building) => canHost(buildings[building]!))!;
    const play = open({ repaired: [...new Set([...some, hall])] });
    play.openWorkshop(hall);
    while (play.beacon.next) {
      while (!play.loadStretch()) {
        expect(solve(play.works.makingOf(hall, 'small').puzzle)).toBe(true);
        play.works.takeMade(hall, 'small');
      }
      expect(solve(play.beacon.job().puzzle)).toBe(true);
      play.completeStretch();
    }
    expect([play.territory.reach, play.countWp(), play.loadStretch(), play.askStretch()]).toEqual([75, 0, false, null]);
  });

  it('起動基地が止まっている間は、強化できない', () => {
    const play = new Play(town, FIRST_KINDS, null, () => START);
    play.works.spend(0);
    expect([play.loadStretch(), play.askStretch()]).toEqual([false, null]);
  });
});

describe('強化の保存', () => {
  it('届く距離も、解きかけの取り付けも、開き直して続けられる', () => {
    const play = open({ steel: 40, wp: 45 });
    play.askStretch();
    play.loadStretch();
    play.beacon.job().change();
    const again = reopen(play);
    expect([again.territory.reach, again.beacon.isLoaded, again.works.steel, again.beacon.job().attempt]).toEqual([45, true, 5, 1]);
    expect([...again.territory.open].sort()).toEqual([...play.territory.open].sort());
  });

  it('前の版の記録も、壊れた記録も、30 mから始めて街の続きは残す', () => {
    for (const edit of [(file: Record<string, unknown>) => delete file.beacon, ...[null, 3, [], [-1, 1, 3], ['x']].map((value) => (file: Record<string, unknown>) => (file.beacon = { [town.city]: value }))]) {
      const play = reopen(open({ steel: 7 }), edit);
      expect([play.territory.reach, play.beacon.isLoaded, play.works.steel, play.territory.repaired.size]).toEqual([30, false, 7, some.length]);
    }
    expect(reopen(open(), (file) => (file.beacon = { [town.city]: [99, 1, [3, ['x']]] })).beacon.save()).toEqual({ done: 3, isLoaded: false, jobs: new Map() });
  });
});
