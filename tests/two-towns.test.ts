// 松江と乃木の2つの街が、部品と仲間を分け合い、行き来しても、どちらの続きも失わないかを確かめる。

import { describe, expect, it } from 'vitest';
import { MATSUE, STATION } from '../src/content/matsue.ts';
import { NOGI } from '../src/content/nogi.ts';
import { crewOf } from '../src/core/crew.ts';
import { farTown } from '../src/core/far-lights.ts';
import { distance } from '../src/core/geo.ts';
import { moveTo, project } from '../src/core/map-file.ts';
import { Play } from '../src/core/play.ts';
import { alongPath, headOf, lengthOf, railPath } from '../src/core/rail-path.ts';
import type { SavedRailway } from '../src/core/railway.ts';
import { fromText, hereIn, stationSpot, toText, untouched, type Neighbor, type Progress } from '../src/core/save.ts';
import { rebuild } from '../src/core/territory.ts';
import type { Town } from '../src/core/town.ts';
import { HOLD, canHost, isShop, type SavedWorks } from '../src/core/works.ts';
import { map as nogiMap, nogi } from './helpers/nogi.ts';
import { solve } from './helpers/repair.ts';
import { map, town } from './helpers/town.ts';

const START = Date.UTC(2026, 11, 26);
const HOUR = 3_600_000;
const station = town.find(STATION.building)!;
const nogiStation = nogi.find(NOGI.station!.building)!;
const joined: SavedRailway = { isAwake: true, done: STATION.sections.length, isLoaded: false, trips: 1, jobs: new Map() };
const worksOf = (more: Partial<SavedWorks> = {}): SavedWorks => ({ steel: 0, made: new Map(), since: new Map(), smaller: new Map(), levels: new Map(), loaded: new Set(), jobs: new Map(), ...more });
const halls = (own: Town, not: number) => [...own.buildings.keys()].filter((building) => building !== not && canHost(own.buildings[building]!));

/** 松江駅から線路がつながった街。部品も作業力も鉄骨もなく、時計は止まっている。 */
const near = [...town.starters.slice(0, 20), station];
const matsueWith = (more: Partial<Progress> = {}, taken: readonly number[] = []): Progress => ({
  territory: { ...rebuild(town, { isAwake: true, parts: 0, repaired: near, taken: [] }), taken: new Set(taken) },
  robot: town.base, jobs: new Map(), savedAt: START, power: { wp: 0, at: START }, works: worksOf(), railway: joined, ...more,
});
const playIn = (own: Town, text: string, other: Town, now = () => START): Play =>
  new Play(own, {}, fromText(own, text), now, [{ town: other, progress: fromText(other, text) ?? untouched(other) }]);
/** 松江から発車して、乃木に着いたところ */
const arriveAt = (progress = matsueWith()): Play => {
  const leaving = new Play(town, {}, progress, () => START, [{ town: nogi, progress: untouched(nogi) }]);
  expect(leaving.railway!.depart()).toBe(true);
  const text = toText(town, 'v', leaving.progress(town.base, START), leaving.neighbors, nogi);
  expect(hereIn(text)).toBe('nogi');
  return playIn(nogi, text, town);
};
const textFrom = (play: Play, own: Town, destination?: Town) => toText(own, 'v', play.progress(own.base, START), play.neighbors, destination);

describe('乃木の街', () => {
  it('松江と同じ市で、名札はどれも重ならない', () => {
    expect(NOGI.city).toEqual(MATSUE.city);
    const names = (own: Town) => [
      ...own.buildings.keys(), ...own.crossings.map((_, crossing) => own.siteOf(crossing)), ...own.stops.map((_, stop) => own.stopSite(stop)),
    ].map((site) => own.idOf(site)).concat(own.blocks.map((_, block) => own.keyOf(block)));
    const known = new Set(names(town));
    expect(names(nogi).filter((name) => known.has(name))).toEqual([]);
  });

  it('保守車両の明かりが駅舎に届き、そこから全部の建物まで、いちばん短い届く距離でつながる', () => {
    expect(nogi.starters).toContain(nogiStation);
    expect(nogi.starters.length).toBeGreaterThan(30);
    expect(nogi.chainAt(30).size).toBe(nogi.buildings.length);
    const label = nogiMap.labels.find(({ text }) => text === NOGI.station!.name)!;
    expect(nogi.gapTo(nogiStation, label)).toBeLessThan(5);
  });

  it('線路は、松江のほうへ、遊ぶ範囲の外まで続いている', () => {
    const { lat, lon } = NOGI.station!;
    const goal = project(nogiMap.projection, lat, lon);
    const path = railPath(nogiMap.rails, nogi.centerOf(nogiStation), goal);
    expect(distance(path[0]!, nogi.centerOf(nogiStation))).toBeLessThan(40);
    expect(distance(path.at(-1)!, goal)).toBeLessThan(150);
    const head = headOf(path, 900);
    expect(lengthOf(head)).toBeCloseTo(900, 3);
    expect(distance(head.at(-1)!, alongPath(path, 900).at)).toBeLessThan(1e-6);
    expect(lengthOf(headOf(path, 1e9))).toBeCloseTo(lengthOf(path), 3);
  });
});

describe('列車で行き来する', () => {
  it('部品も作業力も鉄骨も0で、時計が止まっていても、乃木へ着いて、駅を直す前に戻れる', () => {
    const play = arriveAt();
    expect([play.territory.parts, play.countWp(), play.works.steel]).toEqual([0, 0, 0]);
    expect([play.territory.isAwake, play.territory.repaired.size, play.territory.open.has(nogiStation)]).toEqual([true, 0, true]);
    expect([play.isConnected, play.railway!.isAwake]).toEqual([false, false]);
    expect(play.railway!.depart()).toBe(true);
    const back = playIn(town, textFrom(play, nogi, town), nogi);
    expect([...back.territory.repaired].sort()).toEqual([...near].sort());
    expect([back.railway!.isJoined, back.railway!.trips]).toEqual([true, 2]);
    expect([back.territory.parts, back.countWp(), back.works.steel]).toEqual([0, 0, 0]);
  });

  it('着いた街の駅から始まる', () => {
    const text = textFrom(arriveAt(), nogi, town);
    expect(hereIn(text)).toBe('matsue');
    expect(distance(fromText(town, text)!.robot, stationSpot(town))).toBeLessThan(1);
    expect(stationSpot(town)).toEqual(town.centerOf(station));
  });

  it('乃木駅と時計を手で直すと開通し、どちらの街からも、開通したまま続けられる', () => {
    const play = arriveAt();
    const job = play.jobOf(nogiStation);
    expect(solve(job.puzzle)).toBe(true);
    expect(play.complete(nogiStation)).not.toBeNull();
    expect(play.isConnected).toBe(false);
    expect(solve(play.railway!.clockJob().puzzle)).toBe(true);
    expect(play.wakeStation()).toBe(true);
    expect(play.isConnected).toBe(true);
    const back = playIn(town, textFrom(play, nogi, town), nogi);
    expect([back.isConnected, back.railway!.isJoined]).toEqual([true, true]);
    expect(playIn(nogi, textFrom(back, town, nogi), town).isConnected).toBe(true);
  });

  it('線路がつながっていなければ発車できず、開通もしない', () => {
    const play = new Play(town, {}, matsueWith({ railway: { ...joined, done: 3 } }), () => START, [{ town: nogi, progress: untouched(nogi) }]);
    expect([play.railway!.depart(), play.isConnected]).toEqual([false, false]);
    // 隣の街のない版では、つながっていても開通とは言わない
    expect(new Play(town, {}, matsueWith(), () => START).isConnected).toBe(false);
  });
});

describe('2つの街の続きを、1つに残す', () => {
  const hall = halls(town, station).find((building) => !near.includes(building))!;
  const shop = [...town.buildings.keys()].find((building) => isShop(town.buildings[building]!) && !near.includes(building))!;
  const rich = (): Progress => {
    const started = new Play(town, {}, matsueWith(), () => START);
    const open = [...started.territory.open][0]!;
    const job = started.jobOf(open);
    job.change();
    return matsueWith({
      territory: rebuild(town, { isAwake: true, parts: 7, repaired: [...near, hall, shop], taken: [0, 1], crossings: [0], stops: [0] }),
      jobs: new Map([[open, job.save()!]]), power: { wp: 40, at: START },
      works: worksOf({ steel: 9, made: new Map([[hall, 2]]), since: new Map([[hall, START - 3 * HOUR]]), levels: new Map([[shop, 2]]) }),
      beacon: { done: 1, isLoaded: false, jobs: new Map() },
    });
  };

  it('乃木で遊んでから書いても、松江の建物、橋、バス停、作業所、強化、解きかけのパズルが残る', () => {
    const before = rich();
    const play = arriveAt(before);
    // 部品、作業力、鉄骨、届く距離は、乃木でもそのまま使える
    expect([play.territory.parts, Math.floor(play.countWp()), play.works.steel, play.territory.reach]).toEqual([7, 40, 9, 45]);
    solve(play.jobOf(nogiStation).puzzle);
    play.complete(nogiStation);
    const after = fromText(town, textFrom(play, nogi))!;
    expect([...after.territory.repaired]).toEqual([...before.territory.repaired]);
    expect([after.territory.taken, after.territory.litCrossings, after.territory.litStops]).toEqual([before.territory.taken, before.territory.litCrossings, before.territory.litStops]);
    expect(after.jobs).toEqual(before.jobs);
    expect([after.works!.made, after.works!.since, after.works!.levels]).toEqual([before.works!.made, before.works!.since, before.works!.levels]);
    expect([after.railway!.done, after.railway!.isAwake]).toEqual([4, true]);
    // 乃木の建物は、松江の続きには混ざらない
    expect(fromText(nogi, textFrom(play, nogi))!.territory.repaired).toEqual(new Set([nogiStation]));
  });

  it('街が1つだった頃の記録は、松江の続きとして、そのまま読める', () => {
    const file = JSON.parse(toText(town, 'v', rich())) as Record<string, unknown>;
    delete file.here;
    const text = JSON.stringify(file);
    expect(hereIn(text)).toBeNull();
    expect([...fromText(town, text)!.territory.repaired]).toEqual([...rich().territory.repaired]);
    expect(fromText(nogi, text)!.territory.repaired.size).toBe(0);
    for (const broken of ['', '{', 'null', '{"here":"nogi"}']) expect(hereIn(broken), broken).toBeNull();
  });
});

describe('同じ市の街で分け合う', () => {
  const [mine, yours] = [halls(nogi, nogiStation)[0]!, halls(town, station)[0]!];
  const play = (now = () => START, taken = 10) => {
    const matsue: Neighbor = { town, progress: matsueWith({
      territory: { ...rebuild(town, { isAwake: true, parts: 0, repaired: [...near, yours], taken: [] }), taken: new Set(Array.from({ length: taken }, (_, i) => i)) },
      works: worksOf({ made: new Map([[yours, 0]]), since: new Map([[yours, START - 5 * HOUR]]) }),
    }) };
    const progress: Progress = {
      territory: rebuild(nogi, { isAwake: true, parts: 0, repaired: [nogiStation, mine], taken: [] }), robot: nogi.base, jobs: new Map(), savedAt: START, power: { wp: 0, at: START }, works: worksOf({ steel: 1 }),
    };
    return new Play(nogi, {}, progress, now, [matsue]);
  };

  it('仲間と、作業力の上限と、戻る速さは、両方の街の合計になる', () => {
    const own = play();
    const [a, b] = [crewOf(nogi, own.territory.repaired), crewOf(town, own.neighbors[0]!.progress.territory.repaired)];
    expect(own.crew.mates).toBe(a.mates + b.mates);
    expect(own.crew.pace).toBeCloseTo(a.pace + b.pace - crewOf(nogi, []).pace);
    expect(own.crew.limit).toBeGreaterThanOrEqual(b.limit);
  });

  it('作業所は、市の全部の一角で数えた軒数まで作れる', () => {
    const own = play();
    expect([own.elsewhere, own.room, own.openWorkshop(mine), own.room]).toEqual([{ taken: 10, workshops: 1 }, 1, true, 0]);
    expect([play(undefined, 1).room, play(undefined, 1).openWorkshop(mine)]).toEqual([0, false]);
  });

  it('松江の作業所にたまった鉄骨も、乃木で受け取れる。同じ分は、2度は受け取れない', () => {
    const own = play();
    expect([own.readySteel(), own.collectSteel(), own.works.steel, own.readySteel(), own.collectSteel()]).toEqual([5, 5, 6, 0, 0]);
    const back = playIn(town, textFrom(own, nogi, town), nogi, () => START + 2 * HOUR);
    expect([back.works.steel, back.readySteel()]).toEqual([6, 2]);
    expect(play(() => START + 100 * HOUR).readySteel()).toBe(HOLD);
  });
});

describe('遠くに見える隣の街', () => {
  it('同じ地点は、どちらの地図でも同じ緯度と経度になる', () => {
    const at = project(map.projection, 35.464, 133.0639);
    const moved = moveTo(map.projection, nogiMap.projection, at);
    expect(distance(moved, project(nogiMap.projection, 35.464, 133.0639))).toBeLessThan(0.01);
  });

  it('直した建物の数だけ灯が見え、松江駅の方角の、2 kmほど先にある', () => {
    const far = farTown(town, { repaired: new Set([station]) }, map.projection, nogiMap.projection);
    expect(far.lights.length).toBeGreaterThan(1);
    expect(distance(far.center!, project(nogiMap.projection, STATION_AT!.lat, STATION_AT!.lon))).toBeLessThan(80);
    expect(distance(far.center!, nogi.base)).toBeGreaterThan(2000);
    expect(farTown(town, { repaired: new Set() }, map.projection, nogiMap.projection)).toEqual({ lights: [], glows: [], center: null });
  });
});

/** 乃木の側から見た、松江駅の位置 */
const STATION_AT = NOGI.station;
