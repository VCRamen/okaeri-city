// tools/country.ts が動かす、並べて読むときの1人分。渡された塊を1つずつ読んで返す。

import { openSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { KEYS, isBorder, nodePicks, relationPicks, wayPicks, type Pick } from './osm-kinds.ts';
import { around, isIn, touches, type Frame } from './frame.ts';
import { readBlock, unpackBlob, type Blob, type Member, type Tags } from './pbf.ts';

export interface Area {
  readonly play: Frame;
  readonly scenery: Frame;
}
/** 点の番号と位置。番号は first からの差で持つ。buffer の offset から、番号、緯度、経度の順に count 個ずつ並ぶ。 */
export interface Chunk {
  readonly first: number;
  readonly last: number;
  readonly count: number;
  readonly buffer: SharedArrayBuffer;
  readonly offset: number;
}
export interface FoundNode { readonly id: number; readonly lat: number; readonly lon: number; readonly tags: Tags; readonly hits: Hit[] }
export interface FoundWay { readonly id: number; readonly tags: Tags; readonly nodes: number[]; readonly line: Int32Array; readonly hits: Hit[] }
export interface FoundRelation { readonly id: number; readonly tags: Tags; readonly members: Member[]; readonly picks: Pick[]; readonly isBorder: boolean }
/** 何番目の範囲に、どの種類として入るか */
export type Hit = readonly [area: number, name: Pick[0]];

export type Job =
  | { readonly step: 'points'; readonly blobs: readonly Blob[] }
  | { readonly step: 'table'; readonly chunks: readonly Chunk[]; readonly members: Float64Array }
  | { readonly step: 'lines'; readonly blobs: readonly Blob[] };
export interface Points { readonly chunks: Chunk[]; readonly nodes: FoundNode[]; readonly stations: FoundNode[]; readonly relations: FoundRelation[]; readonly wayBlobs: Blob[] }
export interface Lines { readonly ways: FoundWay[]; readonly parts: [id: number, line: Int32Array][]; readonly cells: Float64Array }

const { path, areas, isSurvey } = workerData as { path: string; areas: readonly Area[]; isSurvey: boolean };
const file = openSync(path, 'r');

/** 建物を数えるマスの細かさ。0.001度 */
const CELL = 1e4;
/** 建物は小さいので、はじめの1点がこれより遠ければ、範囲にかからない。0.03度 */
const FAR = 3e5;
/** 道や水面でも、これより遠くから届くものはない。1.5度（およそ150 km） */
const VERY_FAR = 1.5e7;
const isNear = (spot: readonly [number, number] | null, room: number) => spot !== null && areas.some(({ scenery }) => isIn(scenery, ...spot, room));

/** 点の置き場。細かく確保すると遅いので、大きく取って切り分ける。 */
const ROOM = 4 * 1024 * 1024;
let store = new SharedArrayBuffer(0);
let used = 0;
function place(size: number): { buffer: SharedArrayBuffer; offset: number } {
  if (used + size > store.byteLength) [store, used] = [new SharedArrayBuffer(Math.max(ROOM, size)), 0];
  used += size;
  return { buffer: store, offset: used - size };
}

function readPoints(blobs: readonly Blob[]): Points {
  const result: Points = { chunks: [], nodes: [], stations: [], relations: [], wayBlobs: [] };
  for (const blob of blobs) readBlock(unpackBlob(file, blob), KEYS, {
    nodes(ids, lats, lons) {
      for (let start = 0; start < ids.length; ) {
        const first = ids[start]!;
        let end = start + 1;
        while (end < ids.length && ids[end]! - first < 2 ** 32) end++;
        const count = end - start;
        const { buffer, offset } = place(count * 12);
        const steps = new Uint32Array(buffer, offset, count);
        for (let i = 0; i < count; i++) steps[i] = ids[start + i]! - first;
        new Int32Array(buffer, offset + count * 4, count).set(lats.subarray(start, end));
        new Int32Array(buffer, offset + count * 8, count).set(lons.subarray(start, end));
        result.chunks.push({ first, last: ids[end - 1]!, count, buffer, offset });
        start = end;
      }
    },
    node(id, lat, lon, tags, full) {
      const picks = nodePicks(tags);
      const hits = areas.flatMap(({ play, scenery }, area) => picks.filter(([, isWide]) => isIn(isWide ? scenery : play, lat, lon)).map(([name]): Hit => [area, name]));
      if (hits.length > 0) result.nodes.push({ id, lat, lon, tags: full(), hits });
      if (isSurvey && tags.railway === 'station' && tags.name !== undefined) result.stations.push({ id, lat, lon, tags: full(), hits: [] });
    },
    hasWays() {
      if (result.wayBlobs.at(-1) !== blob) result.wayBlobs.push(blob);
    },
    relation(id, tags, members, full) {
      const picks = relationPicks(tags);
      const border = isSurvey && isBorder(tags);
      if (picks.length > 0 || border) result.relations.push({ id, tags: full(), members: members(), picks, isBorder: border });
    },
  });
  return result;
}

let table: { chunk: Chunk; ids: Uint32Array; lats: Int32Array; lons: Int32Array }[] = [];
let members = new Set<number>();
let last = 0;

/** 点の位置を引く。隣り合う点は同じ塊にあることが多いので、前に見た塊から見る。 */
function find(id: number): readonly [lat: number, lon: number] | null {
  let entry = table[last];
  if (!entry || id < entry.chunk.first || id > entry.chunk.last) {
    let [low, high] = [0, table.length - 1];
    while (low < high) {
      const half = (low + high + 1) >> 1;
      if (table[half]!.chunk.first <= id) low = half;
      else high = half - 1;
    }
    entry = table[(last = low)];
    if (!entry || id < entry.chunk.first || id > entry.chunk.last) return null;
  }
  const step = id - entry.chunk.first;
  let [low, high] = [0, entry.chunk.count - 1];
  while (low < high) {
    const half = (low + high) >> 1;
    if (entry.ids[half]! < step) low = half + 1;
    else high = half;
  }
  return entry.ids[low] === step ? [entry.lats[low]!, entry.lons[low]!] : null;
}

/** 線のはじめの点。地方ごとのファイルの端では、欠けていることがあるので、ある点まで進む。 */
function firstOf(refs: readonly number[]): readonly [lat: number, lon: number] | null {
  for (const ref of refs) {
    const spot = find(ref);
    if (spot) return spot;
  }
  return null;
}

/** 線の点を並べる。地方ごとのファイルの端では、点が欠けていることがあるので、ある分だけにする。 */
function lineOf(refs: readonly number[]): { nodes: number[]; line: Int32Array } {
  const nodes: number[] = [];
  const line = new Int32Array(refs.length * 2);
  for (const ref of refs) {
    const spot = find(ref);
    if (!spot) continue;
    line.set(spot, nodes.length * 2);
    nodes.push(ref);
  }
  return { nodes, line: line.slice(0, nodes.length * 2) };
}

function readLines(blobs: readonly Blob[]): Lines {
  const ways: FoundWay[] = [];
  const parts: [number, Int32Array][] = [];
  const cells: number[] = [];
  for (const blob of blobs) readBlock(unpackBlob(file, blob), KEYS, {
    way(id, tags, refs, full) {
      const picks = wayPicks(tags);
      const isMember = members.has(id);
      if (picks.length === 0 && !isMember) return;
      const list = refs();
      // 国じゅうの線の点を引くと遅いので、はじめの1点で、遠いものを省く。下調べでは、境界の線を遠くても読む
      const isBuilding = tags.building !== undefined;
      const spot = firstOf(list);
      if (!spot) return;
      if (isBuilding && isSurvey) cells.push(Math.floor(spot[0] / CELL) * 1e6 + Math.floor(spot[1] / CELL));
      if (!(isMember && isSurvey) && !isNear(spot, isBuilding && !isMember ? FAR : VERY_FAR)) return;
      const { nodes, line } = lineOf(list);
      if (isMember) parts.push([id, line]);
      if (nodes.length < 2) return;
      const box = around(line);
      const hits = areas.flatMap(({ play, scenery }, area) => picks.filter(([, isWide]) => touches(line, isWide ? scenery : play, box)).map(([name]): Hit => [area, name]));
      if (hits.length > 0) ways.push({ id, tags: full(), nodes, line, hits });
    },
  });
  return { ways, parts, cells: Float64Array.from(cells) };
}

parentPort?.on('message', (job: Job) => {
  if (job.step === 'table') {
    table = job.chunks.map((chunk) => ({
      chunk, ids: new Uint32Array(chunk.buffer, chunk.offset, chunk.count),
      lats: new Int32Array(chunk.buffer, chunk.offset + chunk.count * 4, chunk.count), lons: new Int32Array(chunk.buffer, chunk.offset + chunk.count * 8, chunk.count),
    }));
    members = new Set(job.members);
    parentPort!.postMessage(null);
  } else parentPort!.postMessage(job.step === 'points' ? readPoints(job.blobs) : readLines(job.blobs));
});
