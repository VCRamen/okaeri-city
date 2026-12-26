// 明かりのともる場所が、企画書（docs/history/GAME_DESIGN_v0.4.md 第5節、第8節）のとおりかを確かめる。

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACILITIES, RECORDS, landmarksOf } from '../src/content/matsue.ts';
import { distance, isInside, middle, type Point } from '../src/core/geo.ts';
import { moatAround } from '../src/core/lamps.ts';
import { LANDMARK_AFTER, Lighting } from '../src/core/lighting.ts';
import { openMap, project, type MapFile } from '../src/core/map-file.ts';
import { WalkGraph, type Spot } from '../src/core/walk-graph.ts';

const map = openMap(JSON.parse(readFileSync(new URL('../public/maps/matsue.json', import.meta.url), 'utf8')) as MapFile);
const graph = new WalkGraph(map);
const spotOf = (id: string): Spot => {
  const { lat, lon } = [...FACILITIES, ...RECORDS].find((place) => place.id === id)!;
  return graph.nearestNode(project(map.projection, lat, lon));
};
const labelAt = (text: string): Point => map.labels.find((label) => label.text === text)!;
const fresh = () => new Lighting(map, graph, landmarksOf(map));
const [CASTLE, STATION] = [1, 2];
const lit = (times: Float64Array) => [...times.keys()].filter((i) => times[i]! < Infinity);
const isOnWater = (point: Point) =>
  map.water.some(([shore, ...islands]) => isInside(point, shore!) && !islands.some((island) => isInside(point, island)));

describe('街灯の位置', () => {
  const { lamps } = fresh();

  it('水面の上には立てない', () => {
    // 岸の道に沿う灯りは、道幅の分だけ水際からはみ出すことがある
    const wet = lamps.filter((lamp) => lamp.district > 0 && isOnWater(lamp));
    expect(wet.length / lamps.length).toBeLessThan(0.01);
  });

  it('城の堀の岸を、すき間なく囲む', () => {
    const moat = moatAround(map, labelAt('松江城 天守'))!;
    const along = lamps.filter((lamp) => lamp.road === null);
    for (let i = 0; i < moat.length; i += 2) {
      const shore = { x: moat[i]!, y: moat[i + 1]! };
      if (!isInside(shore, map.districts[0]!.ring)) continue;
      expect(Math.min(...along.map((lamp) => distance(lamp, shore)))).toBeLessThan(40);
    }
  });
});

describe('城下地区の完成', () => {
  const lighting = fresh();
  const park = spotOf('park');
  lighting.lightDistrict(CASTLE, park, 100);
  const { lamps, lampTimes, houseTimes } = lighting;
  const keep = map.buildings.findIndex(({ ring }) => isInside(labelAt('松江城 天守'), ring));

  it('城下地区の家がすべてともり、対岸と地区の外は1棟もともらない', () => {
    map.buildings.forEach(({ district }, i) => expect(houseTimes[i]! < Infinity).toBe(district === CASTLE));
    expect(lit(houseTimes).length).toBeGreaterThan(2000);
  });

  it('街灯も、地区の境界で止まる', () => {
    lamps.forEach(({ district }, i) => expect(lampTimes[i]! < Infinity).toBe(district === CASTLE));
    const substation = spotOf('substation');
    const nearest = Math.min(...lit(lampTimes).map((i) => distance(lamps[i]!, substation)));
    // 大橋川の川幅より近くには、明かりが届かない
    expect(nearest).toBeGreaterThan(130);
  });

  it('大手前の街灯、街路、堀端、天守の順にともる', () => {
    const first = lit(lampTimes).reduce((best, i) => (lampTimes[i]! < lampTimes[best]! ? i : best));
    expect(distance(lamps[first]!, park)).toBeLessThan(40);

    const timesOf = (wanted: (i: number) => boolean) => lit(lampTimes).filter(wanted).map((i) => lampTimes[i]! - 100);
    const moat = timesOf((i) => lamps[i]!.road === null);
    const streets = timesOf((i) => lamps[i]!.road !== null && distance(lamps[i]!, labelAt('松江城 天守')) > 450);
    const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(average(moat)).toBeGreaterThan(average(streets));
    expect(Math.max(...moat)).toBeLessThan(LANDMARK_AFTER);
    expect(houseTimes[keep]).toBe(100 + LANDMARK_AFTER);
    expect(Math.max(...lit(houseTimes).map((i) => houseTimes[i]!))).toBeLessThan(100 + LANDMARK_AFTER + 1);
  });

  it('とばすと、残りの明かりがすべてその場でともる', () => {
    const skipped = fresh();
    skipped.lightDistrict(CASTLE, park, 100);
    const count = lit(skipped.houseTimes).length;
    skipped.finish(102);
    expect(lit(skipped.houseTimes)).toHaveLength(count);
    expect(Math.max(...lit(skipped.houseTimes).map((i) => skipped.houseTimes[i]!))).toBe(102);
  });
});

describe('白潟・駅前地区の完成', () => {
  const lantern = (lighting: Lighting) => lighting.lamps.findIndex(({ x, y }) => distance({ x, y }, labelAt('青柳楼の大灯籠')) < 1);

  it.each(['station', 'workshop', 'substation'])('%s を最後に直しても、街の明かりが行きわたってから大灯籠がともる', (last) => {
    const lighting = fresh();
    lighting.lightDistrict(STATION, spotOf(last), 100);
    const { lamps, lampTimes, houseTimes } = lighting;
    map.buildings.forEach(({ district }, i) => expect(houseTimes[i]! < Infinity).toBe(district === STATION));
    lamps.forEach(({ district }, i) => expect(lampTimes[i]! < Infinity).toBe(district === STATION));
    expect(lampTimes[lantern(lighting)]).toBe(100 + LANDMARK_AFTER);
    const others = lit(lampTimes).filter((i) => i !== lantern(lighting));
    expect(Math.max(...others.map((i) => lampTimes[i]!))).toBeLessThan(100 + LANDMARK_AFTER);
  });

  it('大灯籠は、湖岸に電気を送っても、前を通って配電所を直しても、地区が完成するまでともらない', () => {
    const lighting = fresh();
    const lakeside = graph.route(spotOf('depot'), spotOf('substation'), spotOf('lantern'))!;
    expect(Math.min(...lakeside.points.map((p) => distance(p, labelAt('青柳楼の大灯籠'))))).toBeLessThan(30);
    lighting.lightAlong(lakeside, 0, 2);
    lighting.lightAround(spotOf('lantern'), 150, 0);
    lighting.lightDistrict(CASTLE, spotOf('park'), 0);
    expect(lighting.lampTimes[lantern(lighting)]).toBe(Infinity);
  });

  it.each([[CASTLE, STATION], [STATION, CASTLE]])('地区%iを先に、地区%iを後に直しても、最後は同じ明かりになる', (first, second) => {
    const lighting = fresh();
    lighting.lightDistrict(first, spotOf(first === CASTLE ? 'park' : 'station'), 0);
    expect(lit(lighting.houseTimes).every((i) => map.buildings[i]!.district === first)).toBe(true);
    lighting.lightDistrict(second, spotOf(second === CASTLE ? 'park' : 'station'), 60);
    map.buildings.forEach(({ district }, i) => expect(lighting.houseTimes[i]! < Infinity).toBe(district > 0));
    lighting.lamps.forEach(({ district }, i) => expect(lighting.lampTimes[i]! < Infinity).toBe(district > 0));
  });
});

describe('途中の明かり', () => {
  it('起動基地は、すぐ近くの一灯から始めて、まわりの道だけを照らす', () => {
    const lighting = fresh();
    const base = spotOf('base');
    lighting.lightAround(base, 150, 0);
    expect(lit(lighting.houseTimes)).toEqual([]);
    const lamps = lit(lighting.lampTimes);
    expect(lamps.length).toBeGreaterThan(12);
    for (const i of lamps) expect(distance(lighting.lamps[i]!, base)).toBeLessThanOrEqual(150);
    const [first, ...rest] = lamps.sort((a, b) => lighting.lampTimes[a]! - lighting.lampTimes[b]!);
    expect(lighting.lampTimes[first!]).toBe(0);
    expect(distance(lighting.lamps[first!]!, base)).toBeLessThan(40);
    expect(Math.min(...rest.map((i) => lighting.lampTimes[i]!))).toBeGreaterThan(1);
  });

  it('送電した道の両側だけ、接続元から順に窓がともる', () => {
    const lighting = fresh();
    const route = graph.route(spotOf('base'), spotOf('depot'))!;
    lighting.lightAlong(route, 0, 2);
    const houses = lit(lighting.houseTimes);
    expect(houses.length).toBeGreaterThan(15);
    expect(houses.length).toBeLessThan(150);
    for (const i of houses) {
      const center = middle(map.buildings[i]!.ring);
      expect(Math.min(...route.points.map((p) => distance(p, center)))).toBeLessThan(120);
    }
    const early = houses.filter((i) => distance(middle(map.buildings[i]!.ring), route.from) < 80).map((i) => lighting.houseTimes[i]!);
    const late = houses.filter((i) => distance(middle(map.buildings[i]!.ring), route.to) < 80).map((i) => lighting.houseTimes[i]!);
    expect(Math.min(...early)).toBeLessThan(Math.min(...late));
  });

  it('先にともった明かりは、あとの演出で遅れたり消えたりしない', () => {
    const lighting = fresh();
    lighting.lightAround(spotOf('base'), 150, 0);
    const before = lit(lighting.lampTimes).map((i) => [i, lighting.lampTimes[i]!] as const);
    lighting.lightDistrict(CASTLE, spotOf('park'), 50);
    for (const [i, time] of before) expect(lighting.lampTimes[i]).toBe(time);
  });
});
