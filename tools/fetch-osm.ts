// OpenStreetMap から街のデータを取得し、data/osm/ に圧縮して保存する。
// 使い方: npm run map:fetch            松江の、まだ無いものだけ取得する
//         npm run map:fetch -- nogi    乃木の、まだ無いものだけ取得する（足した街は、その名札）
//         npm run map:fetch -- --force  すべて取り直す（地図の版が変わる）
//         npm run map:fetch -- water    名前を指定して取り直す

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { SERVERS, ask, sleep, type OverpassResult } from './overpass.ts';
import type { Bounds } from './plan.ts';
import { pickTown } from './towns.ts';

const { plan: { play: PLAY, scenery: SCENERY, folder, isAuto = false }, rest: args } = pickTown();
const OUT = new URL(`../data/osm/${folder}`, import.meta.url);
const MAX_ATTEMPTS = 12;

const box = (b: Bounds) => `(${b.south},${b.west},${b.north},${b.east})`;

/** 件数の多いものは一度に頼むと断られやすいので、範囲を縦横に分ける。 */
function split(b: Bounds, rows: number, columns: number): Bounds[] {
  const height = (b.north - b.south) / rows;
  const width = (b.east - b.west) / columns;
  return Array.from({ length: rows * columns }, (_, i) => {
    const south = b.south + Math.floor(i / columns) * height;
    const west = b.west + (i % columns) * width;
    return { south, west, north: south + height, east: west + width };
  });
}

/** 1辺がおよそ 1.6 km のマスに分ける。 */
const cells = (b: Bounds) => split(b, Math.round(((b.north - b.south) * 111) / 1.6), Math.round(((b.east - b.west) * 90.7) / 1.6));

const p = box(PLAY);
const s = box(SCENERY);

const QUERIES: Record<string, string[]> = {
  // 歩ける道。遊ぶ範囲だけ
  roads: [`way[highway]["highway"!~"^(motorway|motorway_link|construction|proposed|raceway)$"]${p};out body geom qt;`],
  // 窓の明かりに使う建物。遊ぶ範囲だけ
  buildings: split(PLAY, 2, 2).map((q) => `(way[building]${box(q)};rel[building]${box(q)};);out body geom qt;`),
  // 公園と緑地
  green: [
    `(way[~"^(leisure|landuse|natural)$"~"^(park|garden|playground|pitch|grass|forest|wood|scrub|cemetery|recreation_ground)$"]${p};` +
      `rel[~"^(leisure|landuse|natural)$"~"^(park|garden|grass|forest|wood)$"]${p};);out body geom qt;`,
  ],
  // 町名
  places: [`node[place~"^(quarter|neighbourhood)$"]${p};out body qt;`],
  // バス停。国によって付け方が違うので、よく使われる2通りを見る
  bus_stops: [`(node[highway=bus_stop]${p};node[public_transport=platform][bus=yes]${p};);out body qt;`],
  // ここから下は、画面の端まで続く景色
  water: [
    `way[natural=water]${s};out body geom qt;`,
    `rel[natural=water]${s};out body geom qt;`,
    `(way[waterway=riverbank]${s};way[natural=coastline]${s};);out body geom qt;`,
  ],
  rail: [`way[railway=rail]${s};out body geom qt;`],
  scenery_roads: cells(SCENERY).map(
    (q) => `way[highway~"^(trunk|primary|secondary|tertiary|unclassified|residential)(_link)?$"]${box(q)};out tags geom qt;`,
  ),
  // 自動で作る街だけ。地名と目印に使う公共の場所と、地区を分ける川
  ...(isAuto && {
    features: [
      `(nwr[name][amenity~"^(townhall|library|hospital|university|school|place_of_worship|ferry_terminal)$"]${p};nwr[name][tourism=museum]${p};nwr[name][historic=castle]${p};` +
        `nwr[name][railway=station]${p};nwr[name][natural~"^(bay|strait)$"]${s};);out tags center qt;`,
    ],
    rivers: [`way[waterway~"^(river|canal)$"]${s};out body geom qt;`],
  }),
};

interface Job {
  name: string;
  /** その名前の中の、何番目の問い合わせか */
  index: number;
  query: string;
  attempts: number;
}

const force = args.includes('--force');
const names = args.filter((a) => !a.startsWith('--'));
mkdirSync(OUT, { recursive: true });

/** 1つの名前を何回かに分けて頼むときの、途中の置き場。全部がそろったら消す。 */
const partFile = (name: string, index: number) => new URL(`${name}.part${index}.json.gz`, OUT);
const queue: Job[] = [];
const results = new Map<string, OverpassResult[]>();
for (const [name, queries] of Object.entries(QUERIES)) {
  if (names.length > 0 && !names.includes(name)) continue;
  if (existsSync(new URL(`${name}.json.gz`, OUT)) && !force && !names.includes(name)) {
    console.log(`${name}: 保存済み`);
    continue;
  }
  results.set(name, []);
  for (const [index, query] of queries.entries()) {
    const part = partFile(name, index);
    // 前に途中まで取れていれば、足りない分だけを頼む
    if (!force && existsSync(part)) results.get(name)!.push(JSON.parse(gunzipSync(readFileSync(part)).toString()) as OverpassResult);
    else queue.push({ name, index, query, attempts: 0 });
  }
}

function save(name: string, parts: OverpassResult[]): void {
  const elements = new Map(parts.flatMap((part) => part.elements).map((e) => [`${e.type}/${e.id}`, e]));
  // 分けて取得した場合は、いちばん古い時刻を版の日付にする
  const timestamp = parts.map((part) => part.osm3s.timestamp_osm_base).sort()[0]!;
  const json = JSON.stringify({ timestamp, elements: [...elements.values()] });
  writeFileSync(new URL(`${name}.json.gz`, OUT), gzipSync(json, { level: 9 }));
  parts.forEach((_, index) => rmSync(partFile(name, index), { force: true }));
  console.log(`${name}: ${elements.size}件（${timestamp}）`);
}

/** 続けてこれだけつながらなければ、そのサーバーを使うのをやめる。最後の1つは使い続ける。 */
const DEAD = 3;
let alive = SERVERS.length;
/** まだ終わっていない問い合わせの数 */
let left = 0;

/** サーバーごとに1件ずつ順に頼む。断られたものは列の後ろに回し、もう一方のサーバーにも頼めるようにする。 */
async function lane(server: string): Promise<void> {
  let lost = 0;
  while (left > 0) {
    const job = queue.shift();
    // もう一方に頼んでいる分が、断られて戻ってくるかもしれない
    if (!job) {
      await sleep(500);
      continue;
    }
    try {
      const parts = results.get(job.name)!;
      const part = await ask(server, job.query, job.attempts < 3);
      lost = 0;
      parts.push(part);
      left--;
      if (QUERIES[job.name]!.length > 1) writeFileSync(partFile(job.name, job.index), gzipSync(JSON.stringify(part)));
      if (parts.length === QUERIES[job.name]!.length) save(job.name, parts);
    } catch (error) {
      // つながりもしなかったときは、頼んだ回数に数えない
      const isLost = error instanceof TypeError;
      lost = isLost ? lost + 1 : 0;
      if (isLost && lost >= DEAD && alive > 1) {
        alive--;
        queue.push(job);
        console.log(`  ${new URL(server).host} につながらないので、もう一方だけで続けます`);
        return;
      }
      if (!isLost || alive === 1) job.attempts++;
      const reason = error instanceof Error ? error.message : String(error);
      console.log(`  ${job.name}: ${new URL(server).host} ${reason}（${job.attempts}回目）`);
      if (job.attempts < MAX_ATTEMPTS) queue.push(job);
      else left--;
      await sleep(3000 + job.attempts * 1000);
    }
  }
}

for (const [name, parts] of results) if (parts.length === QUERIES[name]!.length) save(name, parts);
left = queue.length;
await Promise.all(SERVERS.map(lane));
for (const [name, parts] of results) {
  if (parts.length === QUERIES[name]!.length) continue;
  process.exitCode = 1;
  console.error(`${name}: 取得できませんでした。時間をおいてもう一度実行してください。`);
}
