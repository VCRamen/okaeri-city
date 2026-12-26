// 頼まれた仲間が、近くの家から走り、働き、帰るまでの段取りを、松江の地図で確かめる。

import { describe, expect, it } from 'vitest';
import { distance, isInside } from '../src/core/geo.ts';
import { Mates, type Figure } from '../src/core/mates.ts';
import { sizeOf } from '../src/core/repair/job.ts';
import { rebuild } from '../src/core/territory.ts';
import { WalkGraph } from '../src/core/walk-graph.ts';
import { buildings, map, town } from './helpers/town.ts';

const graph = new WalkGraph(map);
/** 起動基地のまわりから、隣へ隣へと直した count 棟 */
const lit = (count: number): number[] => [...new Set((function* () {
  const seen = new Set(town.starters);
  for (const building of seen) {
    yield building;
    for (const other of town.near(building)) seen.add(other);
  }
})())].slice(0, count);
const openAfter = (homes: readonly number[]) => [...rebuild(town, { isAwake: true, parts: 0, repaired: homes, taken: [] }).open];
const size = (building: number) => sizeOf(buildings[building]!.area);
/** 0.05秒ごとの姿 */
function watch(mates: Mates, from: number, until: number, see: (figures: Figure[], time: number) => void): void {
  for (let time = from; time <= until; time += 0.05) see(mates.moving(time), time);
}

describe('家の前', () => {
  it('仲間は、自分の家の壁のすぐ外に立ち、ほとんどは隣の建物に重ならない', () => {
    const mates = new Mates(town, graph);
    const some = buildings.map((_, building) => building).filter((building) => building % 7 === 0);
    let overlapping = 0;
    for (const building of some) {
      const door = mates.doorOf(building);
      expect(Math.hypot(door.out.x, door.out.y)).toBeCloseTo(1);
      expect(town.gapTo(building, door), buildings[building]!.id).toBeLessThan(1.6);
      if (town.at(door, 0) !== null) overlapping++;
    }
    expect(overlapping / some.length).toBeLessThan(0.02);
  });
});

describe('頼まれて走る', () => {
  it('いちばん近い仲間が自分の家の前から走り、頼まれた建物の前で働き、窓がともると家へ帰る', () => {
    const mates = new Mates(town, graph);
    const homes = lit(12);
    const target = openAfter(homes).find((building) => size(building) === 'small')!;
    const [litAt] = mates.send([target], homes, 10) as [number];
    expect(litAt).toBeGreaterThanOrEqual(10 + 0.7 + 1.1 - 1e-9);
    expect(litAt).toBeLessThanOrEqual(10 + 2.4 + 1.1 + 1e-9);
    const seen = new Set<string>();
    let [first, last]: (Figure | null)[] = [null, null];
    watch(mates, 10, litAt + 4, (figures, time) => {
      expect(figures.length).toBeLessThanOrEqual(1);
      const [one] = figures;
      if (!one) return;
      first ??= one;
      last = one;
      seen.add(one.doing);
      if (one.doing === 'work') {
        expect(time).toBeLessThan(litAt);
        expect(town.gapTo(target, one)).toBeLessThan(1.6);
      }
      if (one.doing === 'cheer') expect(time).toBeGreaterThanOrEqual(litAt);
    });
    expect([...seen]).toEqual(['run', 'work', 'cheer']);
    const home = mates.doorOf(first!.home);
    expect(homes).toContain(first!.home);
    expect(distance(first!, home)).toBeLessThan(0.5);
    expect(distance(last!, home)).toBeLessThan(2);
    expect(mates.moving(litAt + 10)).toEqual([]);
  });

  it('大きい建物ほど、大勢で働く。仲間が足りなければ、いる分だけで行く', () => {
    const homes = lit(40);
    const open = openAfter(homes);
    for (const [kind, count] of [['small', 1], ['medium', 2], ['large', 3]] as const) {
      const target = open.find((building) => size(building) === kind) ?? [...buildings.keys()].find((building) => size(building) === kind && !homes.includes(building))!;
      for (const [own, expected] of [[homes, count], [homes.slice(0, 1), 1]] as const) {
        const mates = new Mates(town, graph);
        const [litAt] = mates.send([target], own, 0) as [number];
        expect(mates.moving(litAt - 0.05).map(({ doing }) => doing)).toEqual(Array(expected).fill('work'));
      }
    }
  });

  it('まとめて頼むと、1棟ずつ順にともり、同じ仲間が同時に2か所へは行かない', () => {
    const homes = lit(60);
    const targets = openAfter(homes).slice(0, 25);
    const mates = new Mates(town, graph);
    const times = mates.send(targets, homes, 0);
    expect(times.length).toBe(targets.length);
    const spread = [...times].sort((a, b) => a - b);
    expect(spread.at(-1)! - spread[0]!).toBeGreaterThan(3);
    expect(spread.at(-1)!).toBeLessThan(6 + 2.4 + 1.1);
    let most = 0;
    watch(mates, 0, 20, (figures) => {
      expect(new Set(figures.map(({ home }) => home)).size).toBe(figures.length);
      most = Math.max(most, figures.length);
    });
    expect(most).toBeGreaterThan(5);
  });

  it('仲間が1体だけのときは、帰ってから続けて行く', () => {
    const homes = town.starters.slice(0, 1);
    const targets = town.starters.filter((building) => size(building) === 'small').slice(1, 5);
    const mates = new Mates(town, graph);
    const times = mates.send(targets, homes, 0);
    for (let i = 1; i < times.length; i++) expect(times[i]!).toBeGreaterThan(times[i - 1]! + 1.5);
    watch(mates, 0, times.at(-1)! + 5, (figures) => expect(figures.length).toBeLessThanOrEqual(1));
    // 続けて別に頼んでも、いまの仕事が終わってから行く
    const again = new Mates(town, graph);
    const [one] = again.send(targets.slice(0, 1), homes, 0) as [number];
    const [two] = again.send(targets.slice(1, 2), homes, 0.5) as [number];
    expect(two).toBeGreaterThan(one + 1.5);
  });

  it('目を覚ましている途中の仲間に頼むと、家の前へ出てきてから走る', () => {
    const [home] = town.starters as [number];
    const target = town.starters.find((building) => building !== home && size(building) === 'small')!;
    const mates = new Mates(town, graph);
    mates.wake(home, 0.5);
    const [litAt] = mates.send([target], [home], 0.1) as [number];
    const order: string[] = [];
    watch(mates, 0, litAt + 4, (figures) => {
      expect(figures.length).toBeLessThanOrEqual(1);
      const doing = figures[0]?.doing;
      if (doing && doing !== order.at(-1)) order.push(doing);
    });
    expect(order).toEqual(['wake', 'run', 'work', 'cheer', 'run']);
  });

  // ふつうは0.1秒もかからない。ほかのテストと同時に走らせると何倍にも延びるので、けた違いに遅くなったときだけ落とす
  it('一度に大勢を送っても、決めるのに時間はかからない', () => {
    const homes = lit(1500);
    const targets = [...town.chain].filter((building) => !homes.includes(building)).slice(0, 80);
    const mates = new Mates(town, graph);
    const start = performance.now();
    mates.send(targets, homes, 0);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('作業所で働く', () => {
  const homes = lit(60);
  const [workshop, other] = [homes[0]!, homes[8]!];
  const workshops = new Map([[workshop, 1], [other, 3]]);
  const range = { at: town.centerOf(workshop), within: 5000 };

  it('作業所の仲間は、どの見せ方でも戸口で溶接を続け、家の前に立つ仲間とは重ならない', () => {
    const mates = new Mates(town, graph);
    for (let i = 0; i < 4; i++) mates.appear(range, homes, i, workshops);
    const { moving, standing, welding } = mates.appear(range, homes, 5, workshops);
    expect([moving.length, standing.length, welding.length]).toEqual([0, 58, 4]);
    expect(standing.some(({ home }) => workshops.has(home))).toBe(false);
    expect(welding.map(({ home, doing }) => [home, doing])).toEqual([[workshop, 'weld'], [other, 'weld'], [other, 'weld'], [other, 'weld']]);
    for (const figure of welding) {
      const door = mates.doorOf(figure.home);
      expect(distance(figure, door)).toBeLessThan(3);
      expect([figure.toward.x, figure.toward.y]).toEqual([-door.out.x, -door.out.y]);
    }
    // 上から見た地図でも、作業所の光だけは見える
    expect(mates.appear(null, homes, 6, workshops)).toEqual({ moving: [], standing: [], welding: welding.map((figure) => ({ ...figure, since: 6 })) });
  });

  it('作業所の仲間が頼まれて出かけている間は、戸口から抜け、帰ると続きを始める', () => {
    const mates = new Mates(town, graph);
    const target = openAfter(homes).find((building) => size(building) === 'small')!;
    const [litAt] = mates.send([target], [workshop], 0) as [number];
    expect(mates.welding(workshops, 0.1).map(({ home }) => home)).toEqual([other, other, other]);
    expect(mates.welding(workshops, litAt + 9).map(({ home }) => home)).toEqual([workshop, other, other, other]);
  });

  it('強化を頼むと、作業所の仲間が鉄骨を運び、その店の仲間と並んで取り付ける', () => {
    const mates = new Mates(town, graph);
    const shop = homes.find((building) => size(building) === 'small' && !workshops.has(building))!;
    const doneAt = mates.fit(shop, workshops.keys(), 0);
    const seen = new Map<number, Set<string>>();
    watch(mates, 0, doneAt + 6, (figures, time) => {
      for (const { home, doing } of figures) seen.set(home, (seen.get(home) ?? new Set()).add(doing));
      if (time > doneAt - 0.5 && time < doneAt) expect(figures.map(({ doing }) => doing)).toEqual(['work', 'work']);
    });
    expect(seen.has(shop)).toBe(true);
    expect([...seen.keys()].filter((home) => home !== shop).every((home) => workshops.has(home))).toBe(true);
    expect(seen.size).toBe(2);
    // 家の前へ帰ると、また立つ
    expect(mates.moving(doneAt + 6)).toEqual([]);
    expect(mates.standing(range, 99, homes, doneAt + 6).some(({ home }) => home === shop)).toBe(true);
  });
});

describe('家の前に立つ', () => {
  it('近い順に、決めた数まで。出かけている仲間と、まだ出てきていない仲間は数えない', () => {
    const homes = lit(80);
    const mates = new Mates(town, graph);
    const at = town.centerOf(homes[0]!);
    const all = mates.standing({ at, within: 500 }, 30, homes, 0);
    expect(all.length).toBe(30);
    expect(all.every(({ doing }) => doing === 'stand')).toBe(true);
    const gaps = all.map(({ home }) => distance(town.centerOf(home), at));
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b));
    expect(mates.standing({ at, within: 40 }, 30, homes, 0).every(({ home }) => distance(town.centerOf(home), at) <= 40)).toBe(true);

    const target = openAfter(homes)[0]!;
    const [litAt] = mates.send([target], homes, 0) as [number];
    const away = new Set(mates.moving(0.5).map(({ home }) => home));
    expect(away.size).toBeGreaterThan(0);
    expect(mates.standing({ at, within: 5000 }, 200, homes, 0.5).some(({ home }) => away.has(home))).toBe(false);
    expect(mates.standing({ at, within: 5000 }, 200, homes, litAt + 9).length).toBe(80);
  });

  it('立つ所を新しく調べる数を、1回ごとに抑えられる', () => {
    const homes = lit(20);
    const mates = new Mates(town, graph);
    const at = town.centerOf(homes[0]!);
    expect([1, 2, 3].map(() => mates.standing({ at, within: 5000 }, 50, homes, 0, 8).length)).toEqual([8, 16, 20]);
  });

  it('仲間が出かけたり帰ったりしたコマで、すぐに入れ替わり、消えも重なりもしない', () => {
    const homes = lit(20);
    const mates = new Mates(town, graph);
    const range = { at: town.centerOf(homes[0]!), within: 5000 };
    mates.appear(range, homes, 0);
    const [litAt] = mates.send(openAfter(homes).slice(0, 1), homes, 0.05) as [number];
    for (let time = 0.05; time < litAt + 5; time += 0.016) {
      const { moving, standing } = mates.appear(range, homes, time);
      expect(new Set([...moving, ...standing].map(({ home }) => home)).size).toBe(20);
      expect(moving.length + standing.length).toBe(20);
    }
    expect(mates.appear(null, homes, 99)).toEqual({ moving: [], standing: [], welding: [] });
  });

  it('目を覚ました仲間は、家の中から前へ出てきて、そのまま立つ', () => {
    const mates = new Mates(town, graph);
    const [home] = town.starters as [number];
    mates.wake(home, 5);
    const near = { at: town.base, within: 500 };
    expect([mates.moving(4.9), mates.standing(near, 9, [home], 4.9)]).toEqual([[], []]);
    const [figure] = mates.moving(5.01);
    expect(figure!.doing).toBe('wake');
    expect(isInside(figure!, buildings[home]!.ring)).toBe(true);
    expect(mates.moving(6)).toEqual([]);
    expect(mates.standing(near, 9, [home], 6).length).toBe(1);
  });
});
