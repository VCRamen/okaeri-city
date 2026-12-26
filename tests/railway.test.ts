// 駅の復旧、線路の工事、発車が、企画書（GAME_DESIGN.md 第9節）の決まりどおりに働くかを確かめる。

import { describe, expect, it } from 'vitest';
import { FIRST_KINDS, STATION } from '../src/content/matsue.ts';
import { distance } from '../src/core/geo.ts';
import { project } from '../src/core/map-file.ts';
import { Play } from '../src/core/play.ts';
import { alongPath, cutPath, lengthOf, railPath } from '../src/core/rail-path.ts';
import { AROUND, clockName, goalFor, sectionName, type SavedRailway } from '../src/core/railway.ts';
import { LAYING, type Job } from '../src/core/repair/job.ts';
import { fromText, toText } from '../src/core/save.ts';
import { rebuild, type Territory } from '../src/core/territory.ts';
import { canHost, type SavedWorks } from '../src/core/works.ts';
import { solve } from './helpers/repair.ts';
import { base, buildings, map, town } from './helpers/town.ts';

const START = Date.UTC(2026, 11, 26);
const station = town.find(STATION.building)!;
const around = new Play(town, FIRST_KINDS).railway!.around;
const others = around.filter((building) => building !== station);
/** 駅から離れた、作業所にできる小さな建物 */
const hall = [...buildings.keys()].find((building) => canHost(buildings[building]!) && buildings[building]!.area < 150 && !around.includes(building))!;

/** 駅と、まわりの建物を count 棟（駅も数える）直した街。部品は 0 個で、時計は止まっている。 */
const townWith = (count: number, more: readonly number[] = []): Territory => ({
  ...rebuild(town, { isAwake: true, parts: 0, repaired: [station, ...others.slice(0, count - 1), ...more], taken: [] }), taken: new Set([0]),
});
const steelOnly = (steel: number): SavedWorks => ({ steel, made: new Map(), since: new Map(), smaller: new Map(), levels: new Map(), loaded: new Set(), jobs: new Map() });
const railwayOf = (done: number, more: Partial<SavedRailway> = {}): SavedRailway => ({ isAwake: true, done, isLoaded: false, trips: 0, jobs: new Map(), ...more });
const open = (territory: Territory, { steel = 0, wp = 0, railway }: { steel?: number; wp?: number; railway?: SavedRailway } = {}) =>
  new Play(town, FIRST_KINDS, { territory, robot: base, jobs: new Map(), savedAt: START, power: { wp, at: START }, works: steelOnly(steel), railway }, () => START);
const textOf = (play: Play) => toText(town, 'v', play.progress(base, START));
const reopen = (play: Play, text = textOf(play)) => new Play(town, FIRST_KINDS, fromText(town, text), () => START);
const solveJob = (job: Job) => expect(solve(job.puzzle)).toBe(true);
const wake = (play: Play) => {
  solveJob(play.railway!.clockJob());
  return play.wakeStation();
};
const layByHand = (play: Play) => {
  expect(play.loadSection()).toBe(true);
  solveJob(play.railway!.sectionJob());
  return play.completeSection();
};

describe('松江駅を直す', () => {
  it('駅は、起動基地から建物づたいに明かりの届く、松江でいちばん駅の点に近い大きな建物', () => {
    const label = map.labels.find(({ text }) => text === STATION.name)!;
    expect(town.gapTo(station, label)).toBe(0);
    expect(town.chain.has(station)).toBe(true);
  });

  it('駅舎を直したあとに、時計と行先表示器を手で直す。何も使わない', () => {
    const { railway } = open(townWith(1));
    expect([railway!.isAwake, railway!.isClockStarted()]).toEqual([false, false]);
    const play = open(townWith(1));
    expect(play.wakeStation()).toBe(false);
    expect(wake(play)).toBe(true);
    expect([play.railway!.isAwake, play.works.steel, play.countWp(), play.territory.parts]).toEqual([true, 0, 0, 0]);
    expect(play.wakeStation()).toBe(false);
    // 駅舎が暗いままでは、時計は動かない
    const dark = open({ ...townWith(1), repaired: new Set(others.slice(0, 5)) });
    expect(wake(dark)).toBe(false);
  });

  it('駅は作業所にできない。前の版で作業所にしてあれば、使った鉄骨を全部戻して駅にする', () => {
    const works: SavedWorks = { ...steelOnly(3), made: new Map([[station, 2]]), since: new Map([[station, START - 3 * 3_600_000]]), levels: new Map([[station, 2]]) };
    const play = new Play(town, FIRST_KINDS, { territory: townWith(3), robot: base, jobs: new Map(), savedAt: START, power: { wp: 5, at: START }, works }, () => START);
    // 手持ち3本、強化に使った36本、ひとりでにできていた3本
    expect([play.works.workshops, play.works.steel, play.canHost(station), play.openWorkshop(station)]).toEqual([[], 42, false, false]);
    expect(play.countWp()).toBe(5);
  });
});

describe('着工までに直す棟数', () => {
  it('駅から300 m以内の20%で、多くても50棟', () => {
    expect([0, 1, 5, 100, 248, 250, 285, 4000].map(goalFor)).toEqual([0, 1, 1, 20, 50, 50, 50, 50]);
    const center = town.centerOf(station);
    expect(around.every((building) => distance(town.centerOf(building), center) <= AROUND)).toBe(true);
    expect([around.length, around[0], open(townWith(1)).railway!.goal]).toEqual([285, station, 50]);
    // 橋を渡れば、建物づたいに十分な数へ届く
    expect(around.filter((building) => town.chain.has(building)).length).toBeGreaterThan(200);
  });

  it('49棟では着工できず、50棟でできる。遠くの建物は数えない', () => {
    const far = [...buildings.keys()].filter((building) => !around.includes(building)).slice(0, 100);
    const early = open(townWith(49, far), { steel: 100, wp: 999, railway: railwayOf(0) });
    expect([early.railway!.nearCount(early.territory.repaired), early.canBuild, early.loadSection(), early.askSection(), early.works.steel]).toEqual([49, false, false, null, 100]);
    const ready = open(townWith(50), { steel: 100, railway: railwayOf(0) });
    expect([ready.canBuild, ready.loadSection()]).toEqual([true, true]);
  });

  it('時計が止まっている間は、50棟を超えていても着工できない', () => {
    const play = open(townWith(80), { steel: 100, wp: 999 });
    expect([play.canBuild, play.loadSection(), play.askSection()]).toEqual([false, false, null]);
    wake(play);
    expect(play.canBuild).toBe(true);
  });
});

describe('乃木への線路を工事する', () => {
  it('鉄骨を1度だけ運び入れ、手で敷く。途中でやめても、別の問題にしても、二重には減らない', () => {
    const { steel } = STATION.sections[0]!;
    const play = open(townWith(50), { steel, railway: railwayOf(0) });
    expect(open(townWith(50), { steel: steel - 1, railway: railwayOf(0) }).loadSection()).toBe(false);
    expect([play.loadSection(), play.works.steel, play.loadSection(), play.works.steel]).toEqual([true, 0, true, 0]);
    expect(play.completeSection()).toBe(null);
    const job = play.railway!.sectionJob();
    expect([job.kind, job.size]).toEqual([LAYING, 'small']);
    job.change();
    solveJob(play.railway!.sectionJob());
    expect([play.completeSection(), play.railway!.done, play.railway!.isLoaded, play.completeSection()]).toEqual([1, 1, false, null]);
  });

  it('仲間に頼むと、鉄骨と作業力がかかる。運び入れてあれば、作業力だけで済む', () => {
    const play = open(townWith(200), { steel: 10, wp: 140, railway: railwayOf(0) });
    expect([play.askSection(), play.works.steel, play.countWp()]).toEqual([1, 6, 100]);
    expect([play.loadSection(), play.works.steel]).toEqual([true, 0]);
    expect([play.askSection(), play.works.steel, play.countWp()]).toEqual([2, 0, 0]);
    // 鉄骨か作業力が足りなければ、何も減らない
    expect([play.askSection(), play.countWp()]).toEqual([null, 0]);
    const poor = open(townWith(50), { steel: 10, wp: 39, railway: railwayOf(0) });
    expect([poor.askSection(), poor.works.steel, poor.railway!.isLoaded]).toEqual([null, 10, false]);
  });

  it('部品1個で、1マスを正しく敷ける。部品がなければ使えない', () => {
    const play = open({ ...townWith(50), parts: 1 }, { steel: 10, railway: railwayOf(0) });
    expect(play.easeSection()).toBe(false);
    play.loadSection();
    expect([play.easeSection(), play.territory.parts, play.easeSection(), play.territory.parts]).toEqual([true, 0, false, 0]);
  });

  it('作業力も鉄骨も部品も0で、時計が止まっていても、手だけで発車までたどり着ける', () => {
    let play = open(townWith(50, [hall]));
    wake(play);
    play.openWorkshop(hall);
    expect(play.railway!.depart()).toBe(false);
    let made = 0;
    while (!play.railway!.isJoined) {
      while (!play.loadSection()) {
        solveJob(play.works.makingOf(hall));
        expect(play.works.takeMade(hall)).toBe(2);
        made++;
      }
      layByHand(play);
      // 工区ごとに閉じても、続きから進められる
      play = reopen(play);
    }
    expect([play.countWp(), play.territory.parts, play.works.steel]).toEqual([0, 0, 0]);
    expect(made).toBe(STATION.sections.reduce((sum, { steel }) => sum + steel, 0) / 2);
    expect([play.railway!.work, play.loadSection(), play.askSection()]).toEqual([null, false, null]);
    // 何度でも乗れて、何も使わない
    expect([play.railway!.depart(), play.railway!.depart(), play.railway!.trips]).toEqual([true, true, 2]);
    expect([play.countWp(), play.works.steel]).toEqual([0, 0]);
  });
});

describe('駅と線路の保存', () => {
  it('駅も線路も、解きかけの盤面も、開き直して続けられる', () => {
    const play = open(townWith(50), { steel: 30 });
    play.railway!.clockJob().change();
    play.railway!.clockJob();
    const half = reopen(play);
    expect([half.railway!.isAwake, half.railway!.clockJob().attempt]).toEqual([false, 1]);
    wake(half);
    half.loadSection();
    half.railway!.sectionJob().change();
    const board = half.railway!.sectionJob();
    board.ease(1);
    const again = reopen(half);
    expect([again.railway!.isAwake, again.railway!.isLoaded, again.railway!.done, again.works.steel]).toEqual([true, true, 0, 26]);
    expect([again.railway!.sectionJob().attempt, again.railway!.save().jobs.get(sectionName(STATION, 0))!.board]).toEqual([1, half.railway!.save().jobs.get(sectionName(STATION, 0))!.board]);
    expect(textOf(again)).toBe(textOf(half));
  });

  it('駅と線路のない、前の版の記録も読める', () => {
    const file = JSON.parse(textOf(open(townWith(60), { steel: 7 })));
    delete file.railway;
    const play = reopen(open(townWith(1)), JSON.stringify(file));
    expect([play.railway!.isAwake, play.railway!.done, play.works.steel, play.territory.repaired.size]).toEqual([false, 0, 7, 60]);
  });

  it('壊れた所は、ないものとして扱い、街の続きは残す', () => {
    const saved = JSON.parse(textOf(open(townWith(50), { steel: 9, railway: railwayOf(2, { isLoaded: true }) })));
    const read = (railway: unknown) => reopen(open(townWith(1)), JSON.stringify({ ...saved, railway: { [town.city]: railway } }));
    for (const broken of [null, 3, 'x', [], {}, { awake: 1, lines: 2, jobs: 3 }, { awake: [], lines: [['nogi', 4, 1, 9]] }]) {
      const play = read(broken);
      expect([play.railway!.isAwake, play.railway!.done, play.railway!.isLoaded, play.railway!.trips, play.territory.repaired.size, play.works.steel], JSON.stringify(broken)).toEqual([false, 0, false, 0, 50, 9]);
    }
    const awake = [STATION.building];
    expect(read({ awake, lines: [['nogi', 99, 1, 3]] }).railway!.save()).toEqual(railwayOf(4, { trips: 3 }));
    expect(read({ awake, lines: [['nogi', -1, 1, 3]] }).railway!.save()).toEqual(railwayOf(0, { isLoaded: true }));
    expect(read({ awake, lines: [['ほか', 2, 1, 3]], jobs: [[clockName(STATION), 0, [1]], [sectionName(STATION, 0), 0, [1]], [3], 4] }).railway!.save()).toEqual(railwayOf(0));
  });

  it('駅舎を直していない記録に、時計や線路だけが残っていても、使わない', () => {
    const file = JSON.parse(textOf(open(townWith(50), { railway: railwayOf(4, { trips: 1 }) })));
    file.repaired = file.repaired.filter((id: string) => id !== STATION.building);
    expect(reopen(open(townWith(1)), JSON.stringify(file)).railway!.isJoined).toBe(false);
  });
});

describe('線路の道筋', () => {
  const path = railPath(map.rails, town.centerOf(station), project(map.projection, STATION.lat, STATION.lon));

  it('松江駅のホームから、地図の線路をたどって、乃木の方角へ景色の端まで延びる', () => {
    expect(distance(path[0]!, town.centerOf(station))).toBeLessThan(30);
    expect(path.at(-1)!.y).toBeGreaterThan(map.play.bottom + 300);
    expect(path.at(-1)!.x).toBeLessThan(path[0]!.x - 900);
    const spots = new Set(map.rails.flatMap((rail) => Array.from({ length: rail.length / 2 }, (_, i) => `${rail[2 * i]},${rail[2 * i + 1]}`)));
    expect(path.every(({ x, y }) => spots.has(`${x},${y}`))).toBe(true);
    expect(new Set(path.map(({ x, y }) => `${x},${y}`)).size).toBe(path.length);
  });

  it('同じ長さの工区に分かれ、すき間なくつながる', () => {
    const parts = cutPath(path, STATION.sections.length);
    expect(parts.length).toBe(4);
    for (const part of parts) expect(lengthOf(part)).toBeCloseTo(lengthOf(path) / 4, 3);
    for (let i = 1; i < parts.length; i++) expect(distance(parts[i - 1]!.at(-1)!, parts[i]![0]!)).toBeLessThan(1e-6);
    expect([parts[0]![0], parts.at(-1)!.at(-1)]).toEqual([path[0], path.at(-1)]);
  });

  it('進んだ長さから、線路の上の位置と向きを求める。端を越えたら止まる', () => {
    const line = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }];
    expect(alongPath(line, 4)).toEqual({ at: { x: 4, y: 0 }, heading: { x: 1, y: 0 } });
    expect(alongPath(line, 15)).toEqual({ at: { x: 10, y: 5 }, heading: { x: 0, y: 1 } });
    expect([alongPath(line, -3).at, alongPath(line, 99).at]).toEqual([{ x: 0, y: 0 }, { x: 10, y: 20 }]);
  });
});
