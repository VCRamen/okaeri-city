// 国や地方の OpenStreetMap をまとめたファイルから、街ごとの元データを切り出す。
// 切り出した形は、tools/fetch-osm.ts が Overpass から取るものと同じ。街がいくつあっても、読むのは2回だけ。

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { gunzipSync, gzipSync } from 'node:zlib';
import { around, touches, type Frame } from './frame.ts';
import { KINDS, type KindName } from './osm-kinds.ts';
import { SCALE, openPbf, type Blob, type Tags } from './pbf.ts';
import type { Area, Chunk, FoundNode, FoundRelation, FoundWay, Job, Lines, Points } from './pbf-worker.ts';
import type { Bounds, MapPlan } from './plan.ts';

/** 並べて読む数。PCのほかの作業を止めないように、全部の芯は使わない。 */
const CREW = 6;

const PBF = new URL('../data/pbf/', import.meta.url);
const OSM = new URL('../data/osm/', import.meta.url);

/** 置いてある国や地方のファイル。範囲の広い（大きい）ものから並べる。 */
export const countryFiles = (): string[] => (existsSync(PBF) ? readdirSync(PBF, { recursive: true }) as string[] : [])
  .filter((name) => name.endsWith('.osm.pbf')).map((name) => fileURLToPath(new URL(name.replaceAll('\\', '/'), PBF))).sort((a, b) => statSync(b).size - statSync(a).size);

interface Spot { lat: number; lon: number }
interface Element {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: Spot;
  nodes?: number[];
  geometry?: Spot[];
  members?: { type: string; ref: number; role: string; geometry?: Spot[] }[];
  tags: Tags;
}

/** 1つの街の元データ。種類ごと。 */
export type TownData = Record<KindName, Element[]>;

/** 街の外の下調べ。どこに街を作れるかを、ファイルを読み直さずに調べるためのもの。 */
export interface Survey {
  readonly timestamp: string;
  readonly stations: readonly { readonly id: number; readonly lat: number; readonly lon: number; readonly tags: Tags }[];
  /** 都道府県と市区町村。lines は、borders の何番目を使うか。 */
  readonly areas: readonly { readonly id: number; readonly tags: Tags; readonly lines: readonly number[] }[];
  /** 境界の線。緯度と経度を交互に、はじめの点と、そこからの差で並べる。 */
  readonly borders: readonly (readonly number[])[];
  /** 0.001度のマスごとの、建物の数。[南から数えた段、[西から数えた列、数, …]] */
  readonly buildings: readonly (readonly [row: number, cells: readonly number[]])[];
}

const frameOf = ({ south, west, north, east }: Bounds): Frame => [south, west, north, east].map((value) => Math.round(value * SCALE)) as unknown as Frame;
const spotAt = (line: Int32Array, i: number): Spot => ({ lat: line[i * 2]! / SCALE, lon: line[i * 2 + 1]! / SCALE });
const spotsOf = (line: Int32Array): Spot[] => Array.from({ length: line.length / 2 }, (_, i) => spotAt(line, i));

/** 囲む四角の真ん中。Overpass の center と同じ決め方。 */
function centerOf(lines: readonly Int32Array[]): Spot {
  let [low, high, left, right] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const line of lines) {
    for (let i = 0; i < line.length; i += 2) {
      [low, high] = [Math.min(low, line[i]!), Math.max(high, line[i]!)];
      [left, right] = [Math.min(left, line[i + 1]!), Math.max(right, line[i + 1]!)];
    }
  }
  return { lat: Math.round((low + high) / 2) / SCALE, lon: Math.round((left + right) / 2) / SCALE };
}

/** 近い所のものが続けて並ぶ順の番号。Overpass の並べ方（qt）と同じ考え方で、読み込みと描画のまとまりがよくなる。 */
function orderOf({ lat, lon }: Spot): number {
  let [x, y, order] = [Math.floor((lon + 180) * 65536 / 360 * 16), Math.floor((lat + 90) * 65536 / 180 * 16), 0];
  for (let bit = 1; x > 0 || y > 0; bit *= 4) {
    order += bit * ((x & 1) + 2 * (y & 1));
    [x, y] = [x >> 1, y >> 1];
  }
  return order;
}

/** 1度に渡す塊の数。1つずつ渡すと、受け渡しの手間のほうが大きくなる。 */
const SHARE = 16;
const share = (blobs: readonly Blob[]): Blob[][] => Array.from({ length: Math.ceil(blobs.length / SHARE) }, (_, i) => blobs.slice(i * SHARE, (i + 1) * SHARE));

/** 係を並べて、塊を順に配る。 */
class Crew {
  private readonly workers: readonly Worker[];

  constructor(path: string, areas: readonly Area[], isSurvey: boolean) {
    this.workers = Array.from({ length: CREW }, () => new Worker(new URL('./pbf-worker.ts', import.meta.url), { workerData: { path, areas, isSurvey } }));
  }

  private ask<T>(worker: Worker, job: Job): Promise<T> {
    return new Promise((done, fail) => {
      const finish = () => {
        worker.off('message', take);
        worker.off('error', stop);
      };
      const take = (result: T) => { finish(); done(result); };
      const stop = (error: unknown) => { finish(); fail(error instanceof Error ? error : new Error(String(error))); };
      worker.on('message', take);
      worker.on('error', stop);
      worker.postMessage(job);
    });
  }

  async each<T>(jobs: readonly Job[], take: (result: T) => void): Promise<void> {
    let next = 0;
    await Promise.all(this.workers.map(async (worker) => {
      while (next < jobs.length) {
        const job = jobs[next++]!;
        take(await this.ask<T>(worker, job));
      }
    }));
  }

  tell(job: Job): Promise<unknown> {
    return Promise.all(this.workers.map((worker) => this.ask(worker, job)));
  }

  close(): Promise<unknown> {
    return Promise.all(this.workers.map((worker) => worker.terminate()));
  }
}

/** ファイルを読んで、範囲ごとの元データを返す。needsSurvey なら、国じゅうの駅、境界、建物の数も調べる。 */
export async function readCountry(path: string, plans: readonly Pick<MapPlan, 'play' | 'scenery'>[], needsSurvey = false): Promise<{ timestamp: string; towns: TownData[]; survey: Survey | null }> {
  const { timestamp, blobs } = openPbf(path);
  const areas = plans.map(({ play, scenery }): Area => ({ play: frameOf(play), scenery: frameOf(scenery) }));
  const crew = new Crew(path, areas, needsSurvey);
  try {
    const chunks: Chunk[] = [];
    const nodes: FoundNode[] = [];
    const stations: FoundNode[] = [];
    const relations: FoundRelation[] = [];
    const wayBlobs: Blob[] = [];
    await crew.each<Points>(share(blobs).map((own) => ({ step: 'points', blobs: own })), (found) => {
      chunks.push(...found.chunks);
      nodes.push(...found.nodes);
      stations.push(...found.stations);
      relations.push(...found.relations);
      wayBlobs.push(...found.wayBlobs);
    });
    chunks.sort((a, b) => a.first - b.first);
    const wanted = new Set(relations.flatMap(({ members }) => members.filter(({ type }) => type === 'way').map(({ ref }) => ref)));
    await crew.tell({ step: 'table', chunks, members: Float64Array.from(wanted) });

    const ways: FoundWay[] = [];
    const lines = new Map<number, Int32Array>();
    const rows = new Map<number, Map<number, number>>();
    await crew.each<Lines>(share(wayBlobs).map((own) => ({ step: 'lines', blobs: own })), (found) => {
      ways.push(...found.ways);
      for (const [id, line] of found.parts) lines.set(id, line);
      for (const cell of found.cells) {
        const [row, column] = [Math.floor(cell / 1e6), cell % 1e6];
        const counts = rows.get(row) ?? new Map<number, number>();
        rows.set(row, counts.set(column, (counts.get(column) ?? 0) + 1));
      }
    });
    const towns = gather(areas, nodes, ways, relations, lines);
    return { timestamp, towns, survey: needsSurvey ? surveyOf(timestamp, stations, relations, lines, rows) : null };
  } finally {
    await crew.close();
  }
}

function gather(areas: readonly Area[], nodes: readonly FoundNode[], ways: readonly FoundWay[], relations: readonly FoundRelation[], lines: ReadonlyMap<number, Int32Array>): TownData[] {
  const towns = areas.map(() => Object.fromEntries(KINDS.map((name) => [name, [] as [order: number, element: Element][]])) as Record<KindName, [number, Element][]>);
  for (const { id, lat, lon, tags, hits } of nodes) {
    const spot = { lat: lat / SCALE, lon: lon / SCALE };
    for (const [area, name] of hits) towns[area]![name].push([orderOf(spot), { type: 'node', id, ...spot, tags }]);
  }
  for (const { id, tags, nodes: refs, line, hits } of ways) {
    const center = centerOf([line]);
    for (const [area, name] of hits) {
      const shape = name === 'features' ? { center } : name === 'scenery_roads' ? { geometry: spotsOf(line) } : { nodes: refs, geometry: spotsOf(line) };
      towns[area]![name].push([orderOf(center), { type: 'way', id, ...shape, tags }]);
    }
  }
  for (const { id, tags, members, picks } of relations) {
    const own = members.flatMap(({ type, ref }) => (type === 'way' ? lines.get(ref) ?? [] : []));
    if (own.length === 0) continue;
    const boxes = own.map(around);
    for (const [area, { play, scenery }] of areas.entries()) {
      for (const [name, isWide] of picks) {
        if (!own.some((line, i) => touches(line, isWide ? scenery : play, boxes[i]))) continue;
        const center = centerOf(own);
        const shape = name === 'features' ? { center } : {
          members: members.map((member) => {
            const line = member.type === 'way' ? lines.get(member.ref) : undefined;
            return { ...member, ...(line && { geometry: spotsOf(line) }) };
          }),
        };
        towns[area]![name].push([orderOf(center), { type: 'relation', id, ...shape, tags }]);
      }
    }
  }
  const RANK = { node: 0, way: 1, relation: 2 };
  return towns.map((kinds) => Object.fromEntries(KINDS.map((name) => [name,
    kinds[name].sort(([a, one], [b, other]) => RANK[one.type] - RANK[other.type] || a - b || one.id - other.id).map(([, element]) => element),
  ])) as TownData);
}

/** 境界が、切れ目なく閉じているか。地方のファイルでは、隣の地方の境界が途中で切れていて、中か外かを決められない。 */
function isClosed(members: FoundRelation['members'], lines: ReadonlyMap<number, Int32Array>): boolean {
  const ends = new Set<string>();
  for (const { type, ref } of members) {
    if (type !== 'way') continue;
    const line = lines.get(ref);
    if (!line || line.length < 4) return false;
    // 端の点は、2本ずつ出会えば消える
    for (const end of [`${line[0]},${line[1]}`, `${line.at(-2)},${line.at(-1)}`]) if (!ends.delete(end)) ends.add(end);
  }
  return ends.size === 0;
}

function surveyOf(timestamp: string, stations: readonly FoundNode[], relations: readonly FoundRelation[], lines: ReadonlyMap<number, Int32Array>, rows: ReadonlyMap<number, ReadonlyMap<number, number>>): Survey {
  const borders: number[][] = [];
  const indexes = new Map<number, number>();
  const areas = relations.filter(({ isBorder, members }) => isBorder && isClosed(members, lines)).map(({ id, tags, members }) => ({
    id, tags, lines: members.flatMap(({ type, ref }) => {
      const line = type === 'way' ? lines.get(ref) : undefined;
      if (!line) return [];
      if (!indexes.has(ref)) {
        indexes.set(ref, borders.length);
        borders.push(Array.from(line, (value, i) => (i < 2 ? value : value - line[i - 2]!)));
      }
      return [indexes.get(ref)!];
    }),
  }));
  return {
    timestamp, areas: areas.sort((a, b) => a.id - b.id), borders,
    stations: stations.map(({ id, lat, lon, tags }) => ({ id, lat: lat / SCALE, lon: lon / SCALE, tags })).sort((a, b) => a.id - b.id),
    buildings: [...rows].sort(([a], [b]) => a - b).map(([row, cells]) => [row, [...cells].sort(([a], [b]) => a - b).flat()] as const),
  };
}

const surveyFile = (path: string) => `${path.replace(/\.osm\.pbf$/, '')}.survey.json.gz`;

/** 下調べの結果。はじめの1回だけファイルを読み、あとは残したものを使う。 */
export async function openSurvey(path: string): Promise<Survey> {
  const file = surveyFile(path);
  if (existsSync(file) && statSync(file).mtimeMs > statSync(path).mtimeMs) return JSON.parse(gunzipSync(readFileSync(file)).toString()) as Survey;
  console.log('駅と、市区町村の境界と、建物の数を調べます（はじめの1回だけ）');
  const { survey } = await readCountry(path, [], true);
  writeFileSync(file, gzipSync(JSON.stringify(survey)));
  return survey!;
}

/** 元データを、街の置き場に書く。 */
export function saveTown(folder: string, timestamp: string, data: TownData): void {
  const out = new URL(folder, OSM);
  mkdirSync(out, { recursive: true });
  for (const name of KINDS) writeFileSync(new URL(`${name}.json.gz`, out), gzipSync(JSON.stringify({ timestamp, elements: data[name] }), { level: 9 }));
}
