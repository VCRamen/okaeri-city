// 街を足す。緯度経度か駅名を渡すと、元データの切り出しから、ゲームの設定、街の一覧への登録までをまとめてする。
// 元データは、国や地方のファイル（data/pbf/）から切り出す。なければ Overpass から取る。
// 使い方: npm run town:add -- 函館                                      駅名から
//         npm run town:add -- 尾道 倉敷 尾鷲                             いくつもまとめて（読むのは1度で済む）
//         npm run town:add -- 香川県/高松 松山市=松山                    同じ名前の駅は都道府県を付ける。街の名前は = の後ろ
//         npm run town:add -- 24.3400,124.1560 --name 石垣 --id ishigaki   緯度経度から
//         npm run town:build -- hakodate                                 切り出したデータから作り直す
//         npm run town:build -- hakodate ishigaki --cut                  元データも、いまのファイルから切り出し直す

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { TOWNS } from '../src/content/towns.ts';
import { planFrom, type TownCard, type TownFile, type TownList } from '../src/content/town-file.ts';
import { openBlocks, type BlocksFile } from '../src/core/blocks.ts';
import { crossingsIn } from '../src/core/crossings.ts';
import { distance } from '../src/core/geo.ts';
import { openMap, project, type MapFile } from '../src/core/map-file.ts';
import { openBuildings, type BuildingsFile } from '../src/core/repair/buildings.ts';
import { stopsIn } from '../src/core/stops.ts';
import { Town } from '../src/core/town.ts';
import { allPlaces, chooseBase, draftPlan, firstKindsOf, framePlan, namesOf, openingOf, placeFile, placeSea, planFile, readPlace, unreachable, type Place } from './auto.ts';
import { countryFiles, openSurvey, readCountry, saveTown } from './country.ts';
import type { Bounds, LatLon, MapPlan } from './plan.ts';
import { OVERPASS, surveyorOf, type District, type Surveyor } from './survey.ts';

/** 遊ぶ範囲の1辺（km）の候補と、範囲に入れる建物の数 */
const SIZES = [1.2, 1.5, 1.8, 2.1, 2.3, 2.8, 3.4];
const USUAL = 2.3;
const MOST = 4200;
const FEW = 600;
const LEAST = 300;

const args = process.argv.slice(2);
const take = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const options = { id: take('--id'), name: take('--name') };
const isBuild = args.includes('--build');
const isCut = args.includes('--cut');
/** buildAll から、街1つ分だけを頼まれた */
const isOne = args.includes('--one');
const targets = args.filter((arg) => !arg.startsWith('--'));

interface Found {
  type: string;
  id: number;
}

const slug = (text = '') => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(city|town|village|station)\b/g, '').trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** 市区町村の番号。日本の境界には、検査数字の付いた6桁で入っている。 */
const codeOf = ({ id, tags: { ref = '' } }: District) => (/^\d{6}$/.test(ref) ? ref.slice(0, 5) : `osm-${id}`);
/** その点の市区町村と都道府県。東京の区は市と同じ段、政令指定都市の区は市より細かい段にある。 */
function belongs(areas: readonly District[]): { city: District | undefined; prefecture: string } {
  const levelOf = (level: string) => areas.find(({ tags }) => tags.admin_level === level);
  return { city: levelOf('7') ?? levelOf('8') ?? levelOf('6'), prefecture: levelOf('4')?.tags.name ?? '' };
}

/** 渡された言葉から、街の真ん中の点を決める。 */
async function locate(word: string, surveyor: Surveyor): Promise<{ at: LatLon; station: string | null; tags: Readonly<Record<string, string>> } | null> {
  const pair = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(word);
  if (pair) return { at: [Number(pair[1]), Number(pair[2])], station: null, tags: {} };
  const [, wanted = '', bare = ''] = /^(?:([^/]+)\/)?(.+?)駅?$/.exec(word) ?? [];
  let found = await surveyor.stations(bare);
  if (wanted) {
    const kept = [];
    for (const one of found) if (belongs((await surveyor.look([one.lat, one.lon], [])).areas).prefecture === wanted) kept.push(one);
    found = kept;
  }
  const [first] = found;
  if (!first) return null;
  // 同じ駅に、路線ごとの点があることがある。離れた所にもあれば、どれかを決められない
  const far = found.filter(({ lat, lon }) => Math.hypot((lat - first.lat) * 111, (lon - first.lon) * 90) > 1);
  if (far.length > 0) {
    const lines: string[] = [];
    for (const { lat, lon } of found) {
      const { city, prefecture } = belongs((await surveyor.look([lat, lon], [])).areas);
      lines.push(`  ${lat},${lon}　${prefecture}${city?.tags.name ?? ''}`);
    }
    throw new Error(`「${word}」という駅がいくつもあります。${bare === word ? `「都道府県/${bare}」か、` : ''}どれかの緯度経度で渡してください\n${lines.join('\n')}`);
  }
  return { at: [first.lat, first.lon], station: `${bare}駅`, tags: first.tags };
}

/** 市区町村と都道府県を調べ、建物の数から範囲の広さを決める。このファイルにない場所なら null。 */
async function survey(order: string, surveyor: Surveyor, taken: readonly Place[]): Promise<Place | null> {
  const [word = '', called] = order.split('=');
  const found = await locate(word, surveyor);
  if (!found) return null;
  const { at: [lat, lon], station, tags } = found;
  const boxes = SIZES.map((size): Bounds => {
    const [along, across] = [size / 2 / 111, size / 2 / (111.32 * Math.cos((lat * Math.PI) / 180))];
    return { south: lat - along, west: lon - across, north: lat + along, east: lon + across };
  });
  const { areas, counts } = await surveyor.look([lat, lon], boxes);
  const { city, prefecture } = belongs(areas);
  // 地方のファイルの端では、都道府県の境界が途中で切れていて分からないことがある。ほかで調べ直す
  if (!city || (!prefecture && surveyor !== OVERPASS)) return null;
  const code = codeOf(city);
  // 同じ市区町村の街は続きを分け合うが、行き来する手段がまだないので、1つに限る
  const own = [...TOWNS, ...taken].find((one) => one.city.code === code);
  if (own) throw new Error(`${city.tags.name}には、もう「${own.name}」があります。いまは、1つの市区町村に1つの街だけを作れます`);
  const usual = SIZES.indexOf(USUAL);
  const fits = [...SIZES.keys()].filter((i) => i <= usual && counts[i]! <= MOST).at(-1) ?? 0;
  const size = counts[fits]! >= FEW || fits < usual ? fits : [...SIZES.keys()].find((i) => i > usual && counts[i]! >= FEW) ?? SIZES.length - 1;
  if (counts[size]! < LEAST) throw new Error(`この場所では街を作れません。${SIZES[size]} km四方に、登録された建物が${counts[size]}棟しかありません（${LEAST}棟から作れます）`);
  const name = options.name ?? called ?? station?.replace(/駅$/, '') ?? city.tags.name!.replace(/(.)[市区町村]$/, '$1');
  // 街の名前を駅と別に付けたら、名札も駅ではなく市区町村から取る
  const plain = options.id ?? slug((called ? undefined : tags['name:en'] ?? tags['name:ja-Latn'] ?? tags['name:ja_rm']) ?? city.tags['name:en']);
  // 府中市のように、よその街と名札がぶつかるときは、市区町村の番号を付ける
  const id = !options.id && plain && ['matsue', 'nogi', 'towns', ...taken.map((one) => one.id)].includes(plain) ? `${plain}-${code}` : plain;
  if (!/^[a-z][a-z0-9-]*$/.test(id) || ['matsue', 'nogi', 'towns'].includes(id)) throw new Error(`街の名札「${id}」は使えません。--id hakodate のように、英小文字で付けてください`);
  console.log(`${prefecture}${city.tags.name}　${SIZES[size]} km四方、建物 ${counts[size]}棟`);
  return { id, name, prefecture, city: { code, name: city.tags.name! }, at: [lat, lon], station, size: SIZES[size]! };
}

/** 道具を1つ動かす。いくつもの街を同時に作るときは、表示が混ざらないように、log にためる。 */
const run = async (script: string, id: string, log?: string[], ...rest: string[]): Promise<void> => {
  const child = spawn(process.execPath, [fileURLToPath(new URL(`./${script}.ts`, import.meta.url)), id, ...rest], { stdio: log ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
  for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', (text: string) => log!.push(text.trimEnd()));
  const [code] = (await once(child, 'close')) as [number | null];
  if (code !== 0) throw new Error(`${script} が途中で止まりました。やり直すときは npm run town:build -- ${id}`);
};
const mapUrl = (name: string) => new URL(`../public/maps/${name}`, import.meta.url);
const read = (name: string): unknown => JSON.parse(readFileSync(mapUrl(name), 'utf8'));

async function build(place: Place): Promise<void> {
  const { id, name, fix } = place;
  const write = (plan: MapPlan) => writeFileSync(planFile(id), JSON.stringify(plan));
  let plan = draftPlan(place);
  write(plan);
  await run('build-map', id);

  const ids = (JSON.parse(gunzipSync(readFileSync(new URL(`../data/osm/${id}/buildings.json.gz`, import.meta.url))).toString()) as { elements: Found[] }).elements.filter(({ type }) => type === 'way').map((way) => way.id);
  const draft = openMap(read(`${id}.json`) as MapFile);
  const center = project(draft.projection, ...place.at);
  const base = fix?.base ? project(draft.projection, ...fix.base) : chooseBase(draft, ids, center);
  const lost = unreachable(draft, ids, base);
  console.log(`起動基地 ${Math.round(base.x)}, ${Math.round(base.y)}（渡した点から ${Math.round(distance(base, center))} m）。明かりの届きようがない ${lost.length}棟は、景色にしました`);
  plan = { ...placeSea(plan, draft), outside: lost.map((house) => ids[house]!) };
  write(plan);
  await run('build-map', id);
  await run('build-buildings', id);
  await Promise.all([run('build-blocks', id), run('build-solids', id)]);

  const file = read(`${id}.json`) as MapFile;
  const map = openMap(file);
  const { projection } = map;
  const spot = { lat: Math.round((projection.lat - base.y / projection.metersPerLat) * 1e7) / 1e7, lon: Math.round((projection.lon + base.x / projection.metersPerLon) * 1e7) / 1e7 };
  const own = openMap(file);
  const buildings = openBuildings(read(`${id}-buildings.json`) as BuildingsFile).buildings;
  const blocks = openBlocks(read(`${id}-blocks.json`) as BlocksFile);
  const town = new Town(buildings, blocks, project(projection, spot.lat, spot.lon), crossingsIn(own, `${id}/`), place.city.code, null, stopsIn(own), id);
  const near = town.blocks[town.blockAt(town.base)]!.town;
  const setting: TownFile = {
    format: 1, version: map.version, license: file.license, attribution: file.attribution, source: file.source,
    id, name, title: fix?.title ?? (place.station ? `${place.station}周辺` : `${name}の街`), prefecture: place.prefecture, city: place.city, station: place.station, hasSea: map.hasSea === true,
    buildings: buildings.length, blocks: blocks.length,
    base: { id: 'base', name: '起動基地', place: fix?.basePlace ?? (place.station && distance(town.base, center) < 350 ? `${place.station}の近く` : near), ...spot },
    firstKinds: firstKindsOf(town), opening: fix?.opening ?? openingOf(town), names: fix?.names ?? namesOf(file, place.station),
  };
  planFrom(setting);
  writeFileSync(mapUrl(`${id}-town.json`), JSON.stringify(setting));
  console.log(`${setting.title}　建物 ${buildings.length}棟、一角 ${blocks.length}か所。始めから直せる ${town.starters.length}棟、強化しなくても届く ${town.chain.size}棟`);
}

/** できている街の一覧を書き直す。読む側は、これを見て街を選ぶ画面を作る。 */
function writeList(): void {
  const files = allPlaces().map(({ id }) => `${id}-town.json`).filter((name) => existsSync(mapUrl(name))).map((name) => read(name) as TownFile);
  const towns = files.map(({ id, name, title, prefecture, city, station, hasSea, buildings, blocks }): TownCard => ({ id, name, title, prefecture, city, station, hasSea, buildings, blocks }))
    // 北から南へ並べる
    .sort((a, b) => a.city.code.localeCompare(b.city.code) || a.id.localeCompare(b.id));
  const list: TownList = { format: 1, license: 'ODbL-1.0 https://opendatacommons.org/licenses/odbl/1-0/', attribution: '© OpenStreetMap contributors', source: 'https://www.openstreetmap.org/copyright', towns };
  writeFileSync(mapUrl('towns.json'), `${JSON.stringify(list, null, 1)}\n`);
}

/** 足すのをやめた街の、途中までできたものを片付ける。 */
function discard(id: string): void {
  rmSync(placeFile(id), { force: true });
  rmSync(new URL(`../data/osm/${id}/`, import.meta.url), { recursive: true, force: true });
  const own = new RegExp(`^${id}(-(buildings|blocks|solids|town))?\\.json$`);
  for (const name of readdirSync(mapUrl('')).filter((one) => own.test(one))) rmSync(mapUrl(name));
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 街を1つずつ下調べする。ファイルを広いほうから見て、どれにもなければ Overpass に尋ねる。 */
async function search(files: readonly string[]): Promise<{ place: Place; file: string | null }[]> {
  const opened = new Map<string, Surveyor>();
  /** 下調べは大きいので、要るときに1度だけ開く。 */
  const surveyorFor = async (file: string | null): Promise<Surveyor> => {
    if (!file) return OVERPASS;
    if (!opened.has(file)) opened.set(file, surveyorOf(await openSurvey(file)));
    return opened.get(file)!;
  };
  const found: { place: Place; file: string | null }[] = [];
  for (const word of targets) {
    try {
      let place: Place | null = null;
      for (const file of [...files, null]) {
        if (!file) console.log(`「${word}」は data/pbf/ のファイルにないので、Overpass に尋ねます`);
        place = await survey(word, await surveyorFor(file), [...allPlaces(), ...found.map((one) => one.place)]);
        if (!place) continue;
        if (existsSync(placeFile(place.id))) throw new Error(`${place.id} は、もうあります。作り直すときは npm run town:build -- ${place.id}`);
        found.push({ place, file });
        break;
      }
      if (!place) throw new Error(`「${word}」の場所か市区町村が分かりません。駅名か、陸の上の緯度経度（例: 41.7737,140.7265）で渡してください`);
    } catch (error) {
      fail(word, error);
    }
  }
  return found;
}

/** 街をいくつか同時に、それぞれ別の流れで作る。PCのほかの作業を止めないように、3つまで。 */
async function buildAll(places: readonly Place[], failed: (place: Place) => void = () => {}): Promise<void> {
  const queue = [...places];
  await Promise.all([1, 2, 3].map(async () => {
    for (let place = queue.shift(); place; place = queue.shift()) {
      const log: string[] = [];
      try {
        await run('add-town', place.id, log, '--one');
        console.log(`---- ${place.name}\n${log.join('\n')}`);
      } catch (error) {
        console.log(`---- ${place.name}\n${log.join('\n')}`);
        failed(place);
        fail(place.name, error);
      }
    }
  }));
  writeList();
}

function fail(word: string, error: unknown): void {
  console.error(`${word}: ${reasonOf(error)}`);
  process.exitCode = 1;
}

/** まとめて切り出す。読むのは、街の数によらず1つのファイルに1度だけ。 */
async function cut(file: string, places: readonly Place[]): Promise<void> {
  const { timestamp, towns } = await readCountry(file, places.map(framePlan));
  for (const [i, data] of towns.entries()) {
    if (data.buildings.length === 0) throw new Error(`${places[i]!.name}は、${file} にありません`);
    saveTown(`${places[i]!.id}/`, timestamp, data);
  }
  console.log(`元データを切り出しました（${timestamp.slice(0, 10)}、${places.length}街）`);
}

const files = countryFiles();
if (targets.length === 0) fail('街を足す', new Error('駅名か緯度経度を渡してください。例: npm run town:add -- 函館'));
else if (targets.length > 1 && (options.id || options.name)) fail('街を足す', new Error('--name と --id は、街を1つだけ足すときに使えます'));
else if (isOne) await build(readPlace(targets[0]!)).catch((error: unknown) => fail(targets[0]!, error));
else if (isBuild) {
  const places = targets.map(readPlace);
  if (isCut) {
    if (!files[0]) throw new Error('data/pbf/ に、国か地方のファイルがありません');
    await cut(files[0], places);
  }
  for (const { id } of places) if (!existsSync(new URL(`../data/osm/${id}/rivers.json.gz`, import.meta.url))) await run('fetch-osm', id);
  await buildAll(places);
} else {
  const found = await search(files);
  mkdirSync(new URL('./places/', import.meta.url), { recursive: true });
  for (const { place } of found) {
    mkdirSync(new URL(`../data/osm/${place.id}/`, import.meta.url), { recursive: true });
    writeFileSync(placeFile(place.id), `${JSON.stringify(place, null, 2)}\n`);
  }
  for (const file of new Set(found.map((one) => one.file))) if (file) await cut(file, found.filter((one) => one.file === file).map(({ place }) => place));
  for (const { place, file } of found) if (!file) await run('fetch-osm', place.id);
  // 切り出しはすぐにやり直せるので、作れなかった街は残さない。Overpass から取った分は、続きから取れるように残す
  if (found.length > 0) await buildAll(found.map(({ place }) => place), ({ id }) => {
    if (found.some(({ place, file }) => place.id === id && file)) discard(id);
  });
}
