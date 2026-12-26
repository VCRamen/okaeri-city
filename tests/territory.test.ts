// 一角の区分けと陣取りの決まりが、企画書（GAME_DESIGN.md 第2節、第3節、第8節の段階5）のとおりかを確かめる。

import { describe, expect, it } from 'vitest';
import { landmarksOf } from '../src/content/matsue.ts';
import { area, distance, isInside, middle } from '../src/core/geo.ts';
import { Lighting } from '../src/core/lighting.ts';
import { Job, SIZE_RULES, sizeOf } from '../src/core/repair/job.ts';
import { asleep, countOf, repair, rebuild, spend, takenIn, toLight, wake, type Territory } from '../src/core/territory.ts';
import { BASE_REACH, LIGHT_REACH, housesIn } from '../src/core/town.ts';
import { WalkGraph } from '../src/core/walk-graph.ts';
import { solve } from './helpers/repair.ts';
import { base, blocksFile, buildings, buildingsFile, map, town } from './helpers/town.ts';

const awake = () => wake(town, asleep(town));
const all = [...buildings.keys()];

/** 明かりの届く建物を、届いた順に直せるだけ直す。 */
function spread(from: Territory, within: (building: number) => boolean = () => true): Territory {
  let territory = from;
  for (;;) {
    const next = [...territory.open].find(within);
    if (next === undefined) return territory;
    ({ territory } = repair(town, territory, next, 0));
  }
}

describe('一角の区分け', () => {
  it('どの建物も、ちょうど一つの一角に入る', () => {
    expect(blocksFile.version).toBe(buildingsFile.version);
    expect(blocksFile.of).toHaveLength(buildings.length);
    expect(town.blocks.flatMap(({ members }) => members).sort((a, b) => a - b)).toEqual(all);
    expect(town.blocks.every(({ members }, block) => members.every((building) => town.blockOf[building] === block))).toBe(true);
  });

  it('二つの地区に171か所あり、3棟以下のものはない', () => {
    expect([1, 2].map((district) => town.blocks.filter((block) => block.district === district).length)).toEqual([73, 98]);
    expect(Math.min(...town.blocks.map(({ members }) => members.length))).toBeGreaterThan(3);
  });

  it('輪郭は、自分の建物を囲み、よその建物の真ん中を含まない', () => {
    const outside: number[] = [];
    for (const [block, { shape, district, members }] of town.blocks.entries()) {
      const contains = (building: number) => {
        const center = middle(buildings[building]!.ring);
        return shape.some(([outer, ...holes]) => isInside(center, outer!) && !holes.some((hole) => isInside(center, hole)));
      };
      outside.push(...members.filter((building) => !contains(building)));
      const near = all.filter((building) => town.blockOf[building] !== block && distance(middle(buildings[building]!.ring), town.blocks[block]!) < 250);
      expect(near.filter(contains)).toEqual([]);
      const houses = housesIn(map);
      expect(members.every((building) => map.buildings[houses[building]!]!.district === district)).toBe(true);
    }
    // 道の際に立つ小さな建物の1棟だけ、真ん中が輪郭からわずかに外れる
    expect(outside.length).toBeLessThanOrEqual(1);
  });

  it('保存に使う名札は、重ならない', () => {
    expect(new Set(town.blocks.map((_, block) => town.keyOf(block))).size).toBe(town.blocks.length);
  });

  it('直せる建物は、地図の建物と同じ順に並ぶ', () => {
    const houses = housesIn(map);
    expect(houses).toHaveLength(buildings.length);
    for (const building of all) {
      const [center, other] = [middle(buildings[building]!.ring), middle(map.buildings[houses[building]!]!.ring)];
      expect(distance(center, other)).toBeLessThan(0.5);
      expect(Math.abs(area(buildings[building]!.ring) - area(map.buildings[houses[building]!]!.ring))).toBeLessThan(1);
    }
  });
});

describe('直せる範囲', () => {
  it('起動基地を動かすまでは、どこも直せない', () => {
    const dark = asleep(town);
    expect(dark.open.size).toBe(0);
    expect(repair(town, dark, town.starters[0]!, 1)).toMatchObject({ territory: dark, found: 0 });
    expect(toLight(town, dark, 0)).toBeNull();
  });

  it('最初は、起動基地のまわり100 mの13棟が直せる', () => {
    const { open } = awake();
    expect(open.size).toBe(13);
    for (const building of all) expect(open.has(building)).toBe(town.gapTo(building, base) <= BASE_REACH);
  });

  it('直した建物から30 m以内の建物だけに、明かりが届く', () => {
    for (const building of all.filter((i) => i % 61 === 0)) {
      const near = new Set(town.near(building));
      for (const other of all) {
        if (other === building || town.roughGap(building, other) > 2 * LIGHT_REACH) continue;
        expect(near.has(other), `${building} と ${other}`).toBe(town.gapBetween(building, other) <= LIGHT_REACH);
        if (near.has(other)) expect(town.near(other)).toContain(building);
      }
    }
  });

  it('範囲の外の建物は直せない。いちばん近い明かりまでの距離が分かる', () => {
    let territory = awake();
    const far = all.find((building) => town.gapTo(building, base) > 400)!;
    expect(repair(town, territory, far, 5).territory).toBe(territory);
    expect(toLight(town, territory, far)).toBeCloseTo(town.gapTo(far, base));

    territory = spread(territory, (building) => building < 80);
    const nearest = Math.min(town.gapTo(far, base), ...[...territory.repaired].map((building) => town.gapBetween(far, building)));
    expect(toLight(town, territory, far)).toBeCloseTo(nearest);
    for (const building of territory.open) expect(toLight(town, territory, building)).toBeLessThanOrEqual(BASE_REACH);
  });

  it('一度直した建物は、もう直せず、部品も二度は見つからない', () => {
    const { territory } = repair(town, awake(), town.starters[0]!, 1);
    expect(territory.parts).toBe(1);
    expect(repair(town, territory, town.starters[0]!, 1)).toMatchObject({ territory, found: 0, taken: null, filled: null });
  });
});

describe('一角の取り方', () => {
  it('過半数で自分のものになる。取っても、全棟を直しても、部品は見つからない', () => {
    const block = town.blockOf[town.starters.at(-1)!]!;
    const { members } = town.blocks[block]!;
    const majority = Math.floor(members.length / 2) + 1;
    let territory = awake();
    let done = 0;
    for (;;) {
      const next = [...territory.open].find((building) => town.blockOf[building] === block);
      if (next === undefined) break;
      const before = countOf(town, territory, block);
      expect(before).toMatchObject({ repaired: done, total: members.length, toTake: Math.max(0, majority - done), isTaken: done >= majority, isFilled: false });
      const outcome = repair(town, territory, next, 0);
      done++;
      expect(outcome.taken).toBe(done === majority ? block : null);
      expect(outcome.found).toBe(0);
      expect(outcome.filled).toBe(done === members.length ? block : null);
      territory = outcome.territory;
    }
    expect(done).toBe(members.length);
    expect(territory.parts).toBe(0);
    expect(countOf(town, territory, block)).toMatchObject({ toTake: 0, toFill: 0, isTaken: true, isFilled: true });
    expect(takenIn(town, territory, 1)).toEqual({ taken: 1, filled: 1, total: 73 });
    expect(takenIn(town, territory, 2)).toEqual({ taken: 0, filled: 0, total: 98 });
  });

  it('起動基地のある一角は6棟で、4棟を直すと取れる', () => {
    const block = town.blockAt(base);
    expect(town.blockOf[town.starters[0]!]).toBe(block);
    expect(town.blocks[block]!.members).toHaveLength(6);
    expect(town.majority(block)).toBe(4);
    // 最初に光る13棟の中に、取るのに足りる4棟がある
    expect(town.starters.filter((building) => town.blockOf[building] === block)).toHaveLength(4);
  });

  it('部品は、持っている分しか使えない', () => {
    const territory = { ...awake(), parts: 4 };
    expect(spend(territory, 5)).toBe(territory);
    expect(spend(territory, 3).parts).toBe(1);
  });

  it('直した建物の一覧から、範囲と一角の数を同じように組み立て直せる', () => {
    const played = spread(awake(), (building) => building < 400);
    const again = rebuild(town, { isAwake: true, parts: played.parts, repaired: [...played.repaired], taken: [...played.taken] });
    expect([...again.repaired]).toEqual([...played.repaired]);
    expect([...again.taken]).toEqual([...played.taken]);
    expect(again.counts).toEqual(played.counts);
    expect(new Set(again.open)).toEqual(new Set(played.open));
  });
});

// 段階5の合格の目安「部品0個・入荷なしのまま、一角の全棟を直せる。直した建物だけがともる」
describe('部品0個のまま、手だけで一角を直しきる', () => {
  const graph = new WalkGraph(map);
  const houses = housesIn(map);
  const lighting = new Lighting(map, graph, landmarksOf(map));
  const isLit = (times: Float64Array) => [...times.keys()].filter((i) => times[i]! < Infinity);
  const block = town.blockOf[town.starters.at(-1)!]!;

  it('すべての建物を、パズルを解くだけで直せて、直した建物だけがともる', () => {
    let territory = awake();
    let now = 0;
    for (;;) {
      const building = [...territory.open].find((other) => town.blockOf[other] === block);
      if (building === undefined) break;
      // 手持ちを使わないことを確かめるために、直す前にいつも 0 個へ戻す
      territory = { ...territory, parts: 0 };
      const { id, area: size } = buildings[building]!;
      const job = new Job(id, sizeOf(size));
      expect(job.finish(territory.parts)).toBe(0);
      expect(job.ease(territory.parts)).toBe(0);
      expect(solve(job.puzzle), id).toBe(true);
      expect(job.isDone).toBe(true);

      const outcome = repair(town, territory, building, job.reward);
      expect(outcome.found).toBe(SIZE_RULES[job.size].reward);
      territory = outcome.territory;
      lighting.lightOne(houses[building]!, ++now);
      const lamps = isLit(lighting.lampTimes);
      if (outcome.taken !== null) lighting.lightBlock(town.blocks[block]!.shape, town.centerOf(building), now, 2);
      // 街灯は、一角を取ったときにだけともる
      expect(isLit(lighting.lampTimes).length > lamps.length).toBe(outcome.taken !== null);
    }
    expect(countOf(town, territory, block).isFilled).toBe(true);
    expect(isLit(lighting.houseTimes)).toEqual([...territory.repaired].map((building) => houses[building]!).sort((a, b) => a - b));
  }, 60_000);

  it('一角を取ると、囲む道の街灯が、直した建物に近いほうから順にともる', () => {
    const own = town.blocks[block]!;
    const lit = isLit(lighting.lampTimes);
    expect(lit.length).toBeGreaterThan(8);
    const times = lit.map((i) => lighting.lampTimes[i]!);
    expect(Math.max(...times) - Math.min(...times)).toBeGreaterThan(1);
    expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(2);
    // 囲む道から外れた街灯は、暗いまま
    for (const i of lit) expect(distance(lighting.lamps[i]!, own)).toBeLessThan(200);
  });
});

describe('届く広さ', () => {
  it('橋を直さなくても、起動基地から50か所の一角を直しきれる', () => {
    const territory = spread(awake());
    const counts = town.blocks.map((_, block) => countOf(town, territory, block));
    expect(counts.filter(({ isFilled }) => isFilled)).toHaveLength(50);
  });

  it('建物づたいに届く建物と届かない建物を、直す前から見分けられる', () => {
    expect([...town.chainByLand].sort((a, b) => a - b)).toEqual([...spread(awake()).repaired].sort((a, b) => a - b));
    // 起動基地のある一角でも、湖岸の1棟だけは、道の灯で延ばさないと届かない
    const own = town.blocks[town.blockAt(base)]!.members;
    expect(own.filter((building) => !town.chainByLand.has(building))).toHaveLength(1);
  });

  it('目印として直す天守には、まだ明かりが届かない', () => {
    const castle = map.labels.find(({ text }) => text === '松江城 天守')!;
    const keep = town.at(castle, 5)!;
    expect(buildings[keep]!.area).toBeGreaterThan(300);
    expect(spread(awake()).repaired.has(keep)).toBe(false);
  });
});
