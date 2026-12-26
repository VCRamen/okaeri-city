// 橋の街灯を直して、川の向こうへ明かりを広げられること。

import { describe, expect, it } from 'vitest';
import { FIRST_KINDS, landmarksOf } from '../src/content/matsue.ts';
import { distance } from '../src/core/geo.ts';
import { bridgeLamps } from '../src/core/lamps.ts';
import { Lighting } from '../src/core/lighting.ts';
import { Play } from '../src/core/play.ts';
import { fromText, toText } from '../src/core/save.ts';
import { asleep, repair, repairCrossing, toLight, wake, type Territory } from '../src/core/territory.ts';
import { WalkGraph } from '../src/core/walk-graph.ts';
import { solve } from './helpers/repair.ts';
import { base, map, town } from './helpers/town.ts';

const numberOf = (name: string) => town.crossings.findIndex((crossing) => crossing.name === name);
const LAKE = numberOf('宍道湖大橋');
const south = (territory: Territory) => [...territory.repaired].filter((building) => town.blocks[town.blockOf[building]!]!.district === 2).length;

/** 建物を直せるだけ直す。canCross の橋は、明かりが届きしだい直す。 */
function spread(from: Territory, canCross: (crossing: number) => boolean): Territory {
  let territory = from;
  for (;;) {
    const building = territory.open.values().next().value;
    const crossing = [...territory.openCrossings].find(canCross);
    if (building !== undefined) ({ territory } = repair(town, territory, building, 0));
    else if (crossing !== undefined) ({ territory } = repairCrossing(town, territory, crossing, 0));
    else return territory;
  }
}
const awake = () => wake(town, asleep(town));

describe('橋の形', () => {
  it('同じ名前の車道と歩道を、1つの橋にまとめる', () => {
    expect(new Set(town.crossings.map(({ id }) => id)).size).toBe(town.crossings.length);
    const { length, sides } = town.crossings[LAKE]!;
    expect(length).toBeGreaterThan(300);
    // 上下の車道と、両側の歩道を合わせた幅
    const width = distance(sides[0][20]!, sides[1][20]!);
    expect(width).toBeGreaterThan(18);
    expect(width).toBeLessThan(35);
  });

  it('どの橋にも街灯が立ち、橋の縁から離れない', () => {
    bridgeLamps(map).forEach((lamps, i) => {
      expect(lamps.length, town.crossings[i]!.name).toBeGreaterThan(1);
      for (const lamp of lamps) expect(Math.min(...town.crossings[i]!.sides.flat().map((point) => distance(point, lamp)))).toBeLessThan(0.1);
    });
  });
});

describe('橋を渡る', () => {
  it('橋を直さなければ、大橋川の南へは届かない', () => {
    const territory = spread(awake(), () => false);
    expect(south(territory)).toBe(0);
    expect(territory.openCrossings.has(LAKE)).toBe(true);
  });

  it('宍道湖大橋だけでも、南岸の街へ明かりを広げられる', () => {
    expect(south(spread(awake(), (crossing) => crossing === LAKE))).toBeGreaterThan(1000);
  });

  it('橋をすべて直せば、街のほとんどの建物を直せる', () => {
    const territory = spread(awake(), () => true);
    expect(territory.repaired.size).toBeGreaterThan(3800);
    expect(territory.repaired).toEqual(new Set(town.chain));
    expect(territory.openCrossings.size).toBe(0);
  }, 60_000);

  it('橋まで明かりの届いていないうちは直せず、直した橋は二度直せない', () => {
    const dark = awake();
    expect(repairCrossing(town, dark, LAKE, 5).territory).toBe(dark);
    const near = spread(dark, () => false);
    const { territory, opened, found } = repairCrossing(town, near, LAKE, 5);
    expect(opened.length).toBeGreaterThan(0);
    expect(found).toBe(5);
    for (const building of opened) {
      expect(territory.open.has(building)).toBe(true);
      expect(toLight(town, territory, building)).toBeLessThanOrEqual(town.crossings[LAKE]!.reach);
    }
    expect(repairCrossing(town, territory, LAKE, 5).territory).toBe(territory);
  });
});

describe('橋の街灯の修理', () => {
  const site = town.siteOf(LAKE);
  const near = spread(awake(), () => false);
  const start = () => new Play(town, FIRST_KINDS, { territory: { ...near, parts: 0 }, robot: base, jobs: new Map(), savedAt: 0 });

  it('部品0個でも、どの橋もパズルを解けば直せる', () => {
    const play = new Play(town, FIRST_KINDS, { territory: { ...near, parts: 0, openCrossings: new Set(town.crossings.keys()) }, robot: base, jobs: new Map(), savedAt: 0 });
    for (const crossing of town.crossings.keys()) {
      expect(solve(play.jobOf(town.siteOf(crossing)).puzzle), town.crossings[crossing]!.name).toBe(true);
      expect(play.complete(town.siteOf(crossing))).not.toBeNull();
    }
    expect(play.territory.litCrossings.size).toBe(town.crossings.length);
  }, 60_000);

  it('解きかけも、直した橋も、閉じて開き直すと残っている', () => {
    const reopen = (play: Play) => new Play(town, FIRST_KINDS, fromText(town, toText(town, 'v', play.progress(base, 1))));
    const play = start();
    play.jobOf(site).change();
    const again = reopen(play);
    expect(again.isStarted(site)).toBe(true);
    solve(again.jobOf(site).puzzle);
    again.complete(site);
    const last = reopen(again);
    expect(last.territory.litCrossings).toEqual(new Set([LAKE]));
    expect(new Set(last.territory.open)).toEqual(new Set(again.territory.open));
    expect(last.isStarted(site)).toBe(false);
  });

  it('橋を直せなかった頃の続きも読めて、近くの橋を直せる', () => {
    const file = JSON.parse(toText(town, 'v', start().progress(base, 1))) as Record<string, unknown>;
    delete file.bridges;
    const read = fromText(town, JSON.stringify(file))!;
    expect(read.territory.repaired.size).toBe(near.repaired.size);
    expect(read.territory.openCrossings).toEqual(new Set(near.openCrossings));
  });

  it('橋の街灯は、橋を直したときにだけ、近い岸から順にともる', () => {
    const lighting = new Lighting(map, new WalkGraph(map), landmarksOf(map));
    const lit = () => [...lighting.lampTimes.keys()].filter((i) => lighting.lampTimes[i]! < Infinity);
    const { line } = town.crossings[LAKE]!;
    lighting.lightBridge(LAKE, line[0]!, 10, 2);
    expect(lit()).toHaveLength(bridgeLamps(map)[LAKE]!.length);
    const order = lit().sort((a, b) => lighting.lampTimes[a]! - lighting.lampTimes[b]!);
    expect(distance(lighting.lamps[order[0]!]!, line[0]!)).toBeLessThan(40);
    expect(distance(lighting.lamps[order.at(-1)!]!, line.at(-1)!)).toBeLessThan(40);
    expect(lighting.lampTimes[order.at(-1)!]).toBe(12);
  });
});
