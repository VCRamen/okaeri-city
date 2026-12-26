// バス停を直して、離れた所へバスで行き、そこを新しい起点にできること。

import { describe, expect, it } from 'vitest';
import { FIRST_KINDS, landmarksOf } from '../src/content/matsue.ts';
import { BusRoads, busSeconds } from '../src/core/bus.ts';
import { distance, isInside } from '../src/core/geo.ts';
import { lengthOf } from '../src/core/rail-path.ts';
import { Lighting } from '../src/core/lighting.ts';
import { Play } from '../src/core/play.ts';
import { fromText, toText } from '../src/core/save.ts';
import { BUS_REACH, STOP_REACH, stopGoalFor, stopsIn } from '../src/core/stops.ts';
import { asleep, rebuild, repair, repairStop, stopCount, toLight, wake, without, type Territory } from '../src/core/territory.ts';
import { WalkGraph } from '../src/core/walk-graph.ts';
import { solve } from './helpers/repair.ts';
import { base, buildings, map, town } from './helpers/town.ts';

const numberOf = (name: string) => town.stops.findIndex((stop) => stop.name === name);
const CITY_HALL = numberOf('市役所前');
const awake = () => wake(town, asleep(town));
const all = [...town.stops.keys()];
/** 市役所前のバス停に明かりが届くまで直した街 */
const near = rebuild(town, { isAwake: true, parts: 0, repaired: [town.besideStop(CITY_HALL).find((building) => town.starters.includes(building))!], taken: [] });
/** stop のまわりを、あと left 棟で働き出すところまで、明かりの届く順に直す */
function restore(territory: Territory, stop: number, left = 0): Territory {
  while (stopCount(town, territory, stop).rest > left) {
    const next = town.besideStop(stop).find((building) => territory.open.has(building));
    if (next === undefined) throw new Error(`${town.stops[stop]!.name}のまわりに、直せる建物がない`);
    ({ territory } = repair(town, territory, next, 0));
  }
  return territory;
}
const start = (territory: Territory = near, wp = 0) => new Play(town, FIRST_KINDS, { territory, robot: base, jobs: new Map(), savedAt: 0, power: { wp, at: 0 } }, () => 0);
const reopen = (play: Play, edit: (file: Record<string, unknown>) => void = () => {}) => {
  const file = JSON.parse(toText(town, 'v', play.progress(base, 0)));
  edit(file);
  return new Play(town, FIRST_KINDS, fromText(town, JSON.stringify(file)), () => 0);
};

describe('地図から取り出すバス停', () => {
  it('松江では、133本の標識から、まわりに直せる建物のある38か所ができる', () => {
    expect([map.stops.length, town.stops.length]).toEqual([133, 38]);
    expect(new Set(town.stops.map(({ id }) => id)).size).toBe(38);
    for (const { name, poles } of town.stops) {
      expect(name).not.toBe('');
      expect(poles.length).toBeGreaterThan(0);
    }
    for (const stop of all) expect(town.besideStop(stop).length).toBeGreaterThan(0);
  });

  it('標識は建物の中に立たず、道のほうを向く', () => {
    const inside = town.stops.flatMap(({ name, poles }) => poles.filter((pole) => map.buildings.some(({ ring }) => isInside(pole, ring))).map(() => name));
    expect(inside).toEqual([]);
    for (const { poles } of town.stops) for (const { toRoad } of poles) expect(Math.hypot(toRoad.x, toRoad.y)).toBeCloseTo(1);
  });

  it('同じ名前でも離れていれば別の、名前がなければ町名の付いたバス停になる', () => {
    const at = (id: number, name: string, x: number) => ({ id, name, x, y: 0 });
    const ring = [0, 10, 10, 10, 10, 20, 0, 20];
    const made = stopsIn({
      stops: [at(5, '中央', 0), at(3, '中央', 100), at(9, '中央', 700), at(7, '', 20), at(1, '遠い', 5000)],
      roads: [], nodes: [], labels: [{ kind: 'town', text: '本町', x: 0, y: 0, rank: 2 }],
      buildings: [0, 100, 700].map((x) => ({ district: 1, ring: Float64Array.from(ring, (value, i) => (i % 2 === 0 ? value + x : value)) })),
    });
    expect(made.map(({ id, name, poles }) => [id, name, poles.length])).toEqual([['stop/3', '中央', 2], ['stop/9', '中央', 1], ['stop/7', '本町', 1]]);
  });

  it('バス停の情報がない地図でも、街を作れる', () => {
    expect(stopsIn({ ...map, stops: [] })).toEqual([]);
  });
});

describe('バスで行ける所', () => {
  it('400 m以内のバス停どうしは、どちらからも行ける。たどれば、どのバス停にも着く', () => {
    for (const a of all) for (const b of town.stopsAround(a)) {
      expect(town.stopGap(a, b)).toBeLessThanOrEqual(BUS_REACH);
      expect(town.stopsAround(b)).toContain(a);
    }
    let territory = near;
    for (let next = [...territory.openStops][0]; next !== undefined; next = [...territory.openStops][0]) {
      ({ territory } = repairStop(town, territory, next, 0));
      // どのバス停も、まわりの建物だけを順に直して、働き出させられる
      territory = restore(territory, next);
      expect(territory.runningStops.has(next)).toBe(true);
    }
    expect([territory.litStops.size, territory.runningStops.size]).toEqual([town.stops.length, town.stops.length]);
  });

  it('バスは、地図の車道の上を走る。どの組も、道だけでつながっている', () => {
    const roads = new BusRoads(map);
    for (const a of all) for (const b of town.stopsAround(a)) {
      if (b < a) continue;
      const path = roads.between(town.stops[a]!, town.stops[b]!);
      const [from, to] = [path[0]!, path.at(-1)!];
      expect(Math.min(...town.stops[a]!.poles.map((pole) => distance(pole, from)))).toBeLessThan(60);
      expect(Math.min(...town.stops[b]!.poles.map((pole) => distance(pole, to)))).toBeLessThan(60);
      expect(path.length).toBeGreaterThan(1);
      expect(lengthOf(path)).toBeLessThan(1000);
    }
  });

  it('乗っている時間は、遠くへ行くときも6秒まで。車道のない地図では、まっすぐ走る', () => {
    expect([busSeconds(10), busSeconds(5000)]).toEqual([2.6, 6]);
    const [a, b] = [town.stops[0]!, town.stops[1]!];
    expect(new BusRoads({ nodes: map.nodes, roads: [] }).between(a, b)).toEqual([a.center, b.center]);
  });

  it('まわりの建物を直すと直せるようになり、直して、まわりの建物も直すと、近くのバス停が起点になる', () => {
    expect(awake().openStops.size).toBe(0);
    expect(near.openStops.has(CITY_HALL)).toBe(true);
    const lit = repairStop(town, near, CITY_HALL, 1);
    expect([lit.found, lit.openedStops, lit.startedStops]).toEqual([1, [], []]);
    const almost = restore(lit.territory, CITY_HALL, 1);
    expect([almost.runningStops.size, [...almost.openStops].every((stop) => town.besideStop(stop).some((building) => almost.repaired.has(building)))]).toEqual([0, true]);
    const last = repair(town, almost, town.besideStop(CITY_HALL).find((building) => almost.open.has(building))!, 0);
    expect(last.startedStops).toEqual([CITY_HALL]);
    const { opened } = lit;
    const { territory, openedStops } = last;
    expect(territory.litStops).toEqual(new Set([CITY_HALL]));
    expect(openedStops.length).toBeGreaterThan(2);
    for (const building of opened) expect(toLight(town, territory, building)).toBeLessThanOrEqual(STOP_REACH);
    // 着いた先のバス停を直すと、離れた町の建物を、建物づたいでなくても直せる
    const far = openedStops.reduce((best, stop) => (town.stopGap(CITY_HALL, stop) > town.stopGap(CITY_HALL, best) ? stop : best));
    const there = repairStop(town, territory, far, 0);
    expect(there.opened.length).toBeGreaterThan(0);
    const [first] = there.opened;
    expect(first).toBeDefined();
    expect(repair(town, there.territory, first!, 0).territory.repaired.has(first!)).toBe(true);
  });

  it('働き出すまでの棟数は、60 m以内の3割で、5棟から10棟。それより建物が少なければ、全部', () => {
    expect([0, 1, 5, 6, 17, 20, 34, 119].map(stopGoalFor)).toEqual([0, 1, 5, 5, 6, 6, 10, 10]);
    for (const stop of all) expect(town.stopGoal(stop)).toBeGreaterThan(0);
  });

  it('着いた先のバス停は、隣の町をいくら直してあっても、そのまわりを直すまで働き出さない', () => {
    const next = numberOf('県庁南入口');
    const away = [...town.chainByLand].filter((building) => !town.besideStop(next).includes(building));
    const territory = rebuild(town, { isAwake: true, parts: 0, repaired: away, taken: [], stops: [next] });
    expect([territory.runningStops.has(next), stopCount(town, territory, next).repaired]).toEqual([false, 0]);
    expect(restore(territory, next).runningStops.has(next)).toBe(true);
  });

  it('まわりを先に直してあるバス停は、直したらすぐに働き出す。開き直しても同じ', () => {
    let territory = near;
    while (stopCount(town, territory, CITY_HALL).rest > 0) ({ territory } = repair(town, territory, town.besideStop(CITY_HALL).find((building) => territory.open.has(building))!, 0));
    const done = repairStop(town, territory, CITY_HALL, 0);
    expect(done.startedStops).toEqual([CITY_HALL]);
    expect(done.openedStops.length).toBeGreaterThan(0);
    const again = reopen(start(done.territory)).territory;
    for (const key of ['runningStops', 'openStops', 'litStops'] as const) expect([...again[key]].sort(), key).toEqual([...done.territory[key]].sort());
  });

  it('遠いバス停は直せず、直したバス停は二度直せない', () => {
    const dark = all.find((stop) => !near.openStops.has(stop))!;
    expect(repairStop(town, near, dark, 1).territory).toBe(near);
    const { territory } = repairStop(town, near, CITY_HALL, 1);
    expect(repairStop(town, territory, CITY_HALL, 1).territory).toBe(territory);
  });

  it('灯りがともるのを待っている間は、まわりの建物も、次のバス停も、まだ見せない', () => {
    const { territory } = repairStop(town, near, CITY_HALL, 1);
    const shown = without(town, territory, new Map([[town.stopSite(CITY_HALL), { taken: null, found: 1 }]]));
    expect([shown.litStops, shown.runningStops, shown.openStops, shown.open, shown.parts]).toEqual([near.litStops, near.runningStops, near.openStops, new Set(near.open), 0]);
  });
});

describe('バス停の修理', () => {
  const site = town.stopSite(CITY_HALL);

  it('部品も作業力も0のまま、どのバス停も、小さなパズルを1つ解けば直せる', () => {
    const play = start({ ...near, openStops: new Set(all) });
    const { crew } = play;
    for (const stop of all) {
      const own = town.stopSite(stop);
      expect([play.sizeOf(own), play.askPriceOf(own), play.ask(own)]).toEqual(['small', null, null]);
      expect(solve(play.jobOf(own).puzzle), town.stops[stop]!.name).toBe(true);
      // 仲間は加わらず、手で直した分の作業力だけが増える
      expect(play.complete(own)?.wp).toBe(10);
    }
    expect([play.territory.litStops.size, play.crew]).toEqual([town.stops.length, crew]);
  });

  it('直したバス停の近くの建物は、仲間に頼む作業力が減る。どの建物も、高くはならない', () => {
    const play = start();
    const before = buildings.map((_, building) => play.askPriceOf(building)!);
    solve(play.jobOf(site).puzzle);
    play.complete(site);
    const after = buildings.map((_, building) => play.askPriceOf(building)!);
    expect(after.every((price, i) => price <= before[i]!)).toBe(true);
    const station = numberOf('松江駅');
    const lit = start({ ...near, litStops: new Set([station]) });
    const beside = town.besideStop(station).filter((building) => buildings[building]!.area < 100);
    expect(beside.length).toBeGreaterThan(0);
    for (const building of beside) {
      expect(lit.askPriceOf(building)).toBeLessThanOrEqual(23);
      expect(before[building]).toBeGreaterThan(40);
    }
  });

  it('解きかけも、直したバス停も、開き直すと残っている', () => {
    const play = start();
    play.jobOf(site).change();
    const again = reopen(play);
    expect(again.isStarted(site)).toBe(true);
    solve(again.jobOf(site).puzzle);
    again.complete(site);
    const last = reopen(again);
    expect(last.territory.litStops).toEqual(new Set([CITY_HALL]));
    for (const key of ['open', 'openStops'] as const) expect([...last.territory[key]].sort()).toEqual([...again.territory[key]].sort());
    expect(last.isStarted(site)).toBe(false);
  });

  it('バスに乗れなかった頃の続きも、壊れた記録も、街の続きを残して読める', () => {
    for (const edit of [(file: Record<string, unknown>) => delete file.stops, ...[null, 3, ['stop/0', 4], ['way/1']].map((value) => (file: Record<string, unknown>) => (file.stops = value))]) {
      const play = reopen(start(), edit);
      expect([play.territory.litStops.size, play.territory.repaired.size, play.territory.openStops.has(CITY_HALL)]).toEqual([0, 1, true]);
    }
  });

  it('バス停の灯りは、そのバス停を直したときにだけともる', () => {
    const lighting = new Lighting(map, new WalkGraph(map), landmarksOf(map));
    lighting.lightStop(CITY_HALL, 5);
    const lit = lighting.lamps.filter((_, i) => lighting.lampTimes[i]! < Infinity);
    expect(lit).toHaveLength(town.stops[CITY_HALL]!.poles.length);
    for (const lamp of lit) expect(Math.min(...town.stops[CITY_HALL]!.poles.map((pole) => distance(pole, lamp)))).toBeLessThan(5);
  });
});
