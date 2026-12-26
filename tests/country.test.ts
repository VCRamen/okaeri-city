import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readCountry, type Survey, type TownData } from '../tools/country.ts';
import { surveyorOf } from '../tools/survey.ts';
import { tinyPbf, type TinyNode } from './helpers/tiny-pbf.ts';

const PLAY = { south: 35, west: 135, north: 35.02, east: 135.02 };
const SCENERY = { south: 34.99, west: 134.98, north: 35.03, east: 135.04 };
/** 番号は、いまの OpenStreetMap と同じく32ビットに収まらない */
const FAR = 12_000_000_000;

const nodes: TinyNode[] = [
  // 建物
  { id: 1, lat: 35.01, lon: 135.01 }, { id: 2, lat: 35.01, lon: 135.0101 }, { id: 3, lat: 35.0101, lon: 135.0101 },
  // 範囲の外の建物
  { id: 4, lat: 36, lon: 136 }, { id: 5, lat: 36, lon: 136.0001 }, { id: 6, lat: 36.0001, lon: 136.0001 },
  // 市の境界（南西、南東、北東、北西）
  { id: 10, lat: 34.9, lon: 134.9 }, { id: 11, lat: 34.9, lon: 135.1 }, { id: 12, lat: 35.1, lon: 135.1 }, { id: 13, lat: 35.1, lon: 134.9 },
  // 遊ぶ範囲を、点を置かずに横切る道
  { id: FAR, lat: 35.015, lon: 134.99 }, { id: FAR + 5, lat: 35.015, lon: 135.03 },
  { id: FAR + 6, lat: 35.012, lon: 135.012, tags: { railway: 'station', name: '東', 'name:en': 'Higashi' } },
  { id: FAR + 7, lat: 35.013, lon: 135.013, tags: { highway: 'bus_stop', name: '東駅前' } },
  // 景色の範囲だけに入るバス停
  { id: FAR + 8, lat: 35.025, lon: 135.013, tags: { highway: 'bus_stop', name: '外' } },
  // 日本の外（南半球、西半球）
  { id: FAR + 9, lat: -33.5, lon: -70.25, tags: { railway: 'station', name: '南' } },
];
const ring = [{ type: 'way' as const, ref: 200, role: 'outer' }, { type: 'way' as const, ref: 201, role: 'outer' }];
const pbf = tinyPbf({
  seconds: Date.UTC(2026, 11, 25, 1, 2, 3) / 1000,
  nodes,
  ways: [
    { id: 100, refs: [1, 2, 3, 1], tags: { building: 'yes', 'building:levels': '3' } },
    { id: 101, refs: [4, 5, 6, 4], tags: { building: 'yes' } },
    { id: 102, refs: [FAR, FAR + 5], tags: { highway: 'primary', name: '国道' } },
    { id: 103, refs: [FAR, FAR + 5], tags: { highway: 'motorway' } },
    // 市の境界は、2本に分かれている。印はない
    { id: 200, refs: [10, 11, 12] },
    { id: 201, refs: [12, 13, 10] },
  ],
  relations: [
    { id: 300, members: ring, tags: { type: 'boundary', boundary: 'administrative', admin_level: '7', name: '東市', ref: '123455' } },
    // 片方の線がファイルにない、隣の県
    { id: 301, members: [ring[0]!, { type: 'way', ref: 999, role: 'outer' }], tags: { boundary: 'administrative', admin_level: '4', name: '隣県' } },
    { id: 302, members: ring, tags: { natural: 'water', name: '湖' } },
  ],
});

describe('国や地方のファイルからの切り出し', () => {
  const folder = mkdtempSync(join(tmpdir(), 'country-'));
  let town: TownData;
  let survey: Survey;
  let timestamp: string;
  beforeAll(async () => {
    const file = join(folder, 'tiny.osm.pbf');
    writeFileSync(file, pbf);
    const read = await readCountry(file, [{ play: PLAY, scenery: SCENERY }], true);
    [town, survey, timestamp] = [read.towns[0]!, read.survey!, read.timestamp];
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it('データの日付を読む', () => expect(timestamp).toBe('2026-12-25T01:02:03Z'));

  it('範囲の中の建物だけを、全部の印を付けて取り出す', () => {
    expect(town.buildings).toEqual([{
      type: 'way', id: 100, nodes: [1, 2, 3, 1], tags: { building: 'yes', 'building:levels': '3' },
      geometry: [{ lat: 35.01, lon: 135.01 }, { lat: 35.01, lon: 135.0101 }, { lat: 35.0101, lon: 135.0101 }, { lat: 35.01, lon: 135.01 }],
    }]);
  });

  it('点が範囲の中になくても、横切る道は取り出し、高速道路は除く', () => {
    expect(town.roads.map(({ id }) => id)).toEqual([102]);
    expect(town.roads[0]!.nodes).toEqual([FAR, FAR + 5]);
    expect(town.scenery_roads.map(({ id }) => id)).toEqual([102]);
  });

  it('バス停は遊ぶ範囲だけ、駅は目印に入れる', () => {
    expect(town.bus_stops.map(({ tags }) => tags.name)).toEqual(['東駅前']);
    expect(town.features.map(({ tags }) => tags.name)).toEqual(['東']);
  });

  it('範囲を囲むだけで、線がかからない水面は取り出さない', () => expect(town.water).toEqual([]));

  it('下調べから、駅、市区町村、建物の数が分かる', async () => {
    const surveyor = surveyorOf(survey);
    expect((await surveyor.stations('東')).map(({ lat, lon }) => [lat, lon])).toEqual([[35.012, 135.012]]);
    expect((await surveyor.stations('南')).map(({ lat, lon }) => [lat, lon])).toEqual([[-33.5, -70.25]]);
    const { areas, counts } = await surveyor.look([35.01, 135.01], [PLAY, { south: 34, west: 134, north: 37, east: 137 }]);
    // 境界が途中で切れている県は、中か外かを決められないので答えない
    expect(areas.map(({ tags }) => tags.name)).toEqual(['東市']);
    expect(counts).toEqual([1, 2]);
    expect((await surveyor.look([35.2, 135], [])).areas).toEqual([]);
  });

  it('途中で切れたファイルは、読まずに止める', async () => {
    const file = join(folder, 'broken.osm.pbf');
    writeFileSync(file, pbf.subarray(0, -10));
    await expect(readCountry(file, [])).rejects.toThrow('途中で切れています');
  });
});
