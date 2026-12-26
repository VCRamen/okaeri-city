// 足した街で、途中で行き止まりにならず、最後まで直せることを確かめる。街を足すと、その街も自動で調べる。
// 街が多いので、tests/added/ のファイルに分けて、同時に走らせる。

import { describe, expect, it } from 'vitest';
import { distance, isInside, toWall } from '../../src/core/geo.ts';
import { planLamps } from '../../src/core/lamp-roads.ts';
import { Play } from '../../src/core/play.ts';
import { fromText, toText } from '../../src/core/save.ts';
import { asleep, countOf } from '../../src/core/territory.ts';
import { WalkGraph } from '../../src/core/walk-graph.ts';
import { list, openAdded } from './added.ts';
import { solve } from './repair.ts';

/** 分ける数。tests/added/part-1.test.ts から、この数だけ並べる。 */
export const PARTS = 12;
const START = Date.UTC(2026, 11, 26);

export const checkPart = (part: number) => describe.each(list.towns.filter((_, i) => i % PARTS === part).map((card) => [card.name, card] as const))('%s', (_, card) => {
  const { file, plan, map, town } = openAdded(card);
  const graph = new WalkGraph(map);
  /** 部品も作業力も0で、時計も止まったまま、はじめから遊ぶ。 */
  const fresh = () => new Play(town, plan.firstKinds, { territory: asleep(town), robot: town.base, jobs: new Map(), savedAt: START, power: { wp: 0, at: START } }, () => START);
  const byHand = (play: Play, site: number) => {
    expect(solve(play.jobOf(site).puzzle), town.idOf(site)).toBe(true);
    return play.complete(site)!;
  };

  it('一覧の数と、地図の中身が合う', () => {
    expect([card.buildings, card.blocks]).toEqual([town.buildings.length, town.blocks.length]);
    expect(card.buildings).toBeGreaterThanOrEqual(300);
    expect([file.version, card.hasSea]).toEqual([map.version, map.hasSea === true]);
    expect(map.buildings.filter(({ district }) => district > 0)).toHaveLength(town.buildings.length);
    expect(plan.names.every(({ of }) => map.labels.some(({ text }) => text === of))).toBe(true);
    // 眺める所は、地図の中にある
    expect(plan.opening.x > map.play.left && plan.opening.x < map.play.right && plan.opening.y > map.play.top && plan.opening.y < map.play.bottom).toBe(true);
  });

  it('起動基地は、陸の上の道沿いで、どの建物とも重ならない', () => {
    const { base } = town;
    expect(map.water.some(([outer, ...islands]) => isInside(base, outer!) && !islands.some((island) => isInside(base, island)))).toBe(false);
    expect(Math.min(...map.buildings.map(({ ring }) => (isInside(base, ring) ? 0 : toWall(base, ring))))).toBeGreaterThan(7);
    expect(graph.nearest(base, 20)).not.toBeNull();
    expect(town.starters.length).toBeGreaterThanOrEqual(8);
  });

  it('近い3棟で、3種類のパズルに出会う', () => {
    const play = fresh();
    const kinds = Object.keys(plan.firstKinds).map((id) => play.kindOf(town.find(id)!));
    expect([...kinds].sort()).toEqual(['leaks', 'units', 'wiring']);
    for (const id of Object.keys(plan.firstKinds)) expect(town.starters.slice(0, 12)).toContain(town.find(id)!);
  });

  it('何も持たずに始めて、最初の一角、作業所、鉄骨、起動基地の強化まで、手で直すだけで進める', () => {
    const play = fresh();
    play.wake();
    expect([play.territory.parts, play.countWp(), play.works.steel]).toEqual([0, 0, 0]);
    let count = 0;
    let hall: number | undefined;
    while (hall === undefined || play.room === 0) {
      // 近い建物から順に直す
      const next = [...play.territory.open].sort((a, b) => distance(town.centerOf(a), town.base) - distance(town.centerOf(b), town.base))[0]!;
      byHand(play, next);
      hall ??= play.canHost(next) ? next : undefined;
      expect(++count).toBeLessThan(150);
    }
    expect(play.territory.taken.size).toBeGreaterThan(0);
    const [block] = play.territory.taken;
    expect(countOf(town, play.territory, block!).isTaken).toBe(true);
    expect(play.openWorkshop(hall)).toBe(true);
    while (play.works.steel < play.beacon.next!.steel) {
      expect(solve(play.works.makingOf(hall).puzzle)).toBe(true);
      expect(play.works.takeMade(hall)).toBeGreaterThan(0);
    }
    expect(play.loadStretch()).toBe(true);
    expect(solve(play.beacon.job().puzzle)).toBe(true);
    expect(play.completeStretch()).toBe(45);
    // 閉じて開いても、同じ所から続けられる
    const kept = fromText(town, toText(town, map.version, play.progress(town.base, START)))!;
    expect([kept.territory.repaired.size, kept.territory.taken.size, kept.territory.reach]).toEqual([count, play.territory.taken.size, 45]);
  }, 60_000);

  it('手で直すだけで、全部の建物を直し、全部の一角を取れる', () => {
    const play = fresh();
    play.wake();
    const finish = (site: number) => {
      play.jobOf(site).puzzle.finish();
      return play.complete(site);
    };
    const { buildings, crossings, stops } = town;
    const isDone = () => play.territory.repaired.size === buildings.length;
    let lamps = 0;
    for (;;) {
      const { open, openCrossings, openStops } = play.territory;
      const sites = [...open, ...[...openCrossings].map((crossing) => town.siteOf(crossing)), ...[...openStops].map((stop) => town.stopSite(stop))];
      for (const site of sites) expect(finish(site)).not.toBeNull();
      if (sites.length > 0) continue;
      if (isDone()) break;
      if (play.beacon.next) {
        // 作業所を作って鉄骨を組み立て、明かりの届く距離を延ばす
        if (play.works.workshops.length === 0) expect(play.openWorkshop([...play.territory.repaired].find((building) => play.canHost(building))!)).toBe(true);
        const [workshop] = play.works.workshops as [number];
        while (play.works.steel < play.beacon.next.steel) play.works.add(workshop, 1);
        expect(play.loadStretch()).toBe(true);
        play.beacon.job().puzzle.finish();
        expect(play.completeStretch()).not.toBeNull();
        continue;
      }
      // 建物づたいに届かない所へは、道の灯を延ばす
      const road = [...buildings.keys()].filter((building) => !play.territory.repaired.has(building)).map((building) => planLamps(town, graph, map.roads, play.territory, building)).find((one) => one?.isInReach)?.road;
      expect(road, `${buildings.length - play.territory.repaired.size}棟に届きません`).toBeDefined();
      play.lampJob(road!).puzzle.finish();
      expect(play.completeLamp(road!)).not.toBeNull();
      expect(++lamps).toBeLessThan(200);
    }
    expect(play.territory.taken.size).toBe(town.blocks.length);
    expect([play.territory.litCrossings.size <= crossings.length, play.territory.litStops.size <= stops.length]).toEqual([true, true]);
  }, 120_000);
});
