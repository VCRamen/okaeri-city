// data/osm/ のデータから、直す建物の一覧 public/maps/<街>-buildings.json を作る。
// 地区と建物の形は <街>.json と同じになる。<街>.json は書き換えない。
// 使い方: npm run map:buildings            松江
//         npm run map:buildings -- nogi    乃木

import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { distance, middle } from '../src/core/geo.ts';
import { openMap, pack, project } from '../src/core/map-file.ts';
import { USES, type BuildingsFile, type Use } from '../src/core/repair/buildings.ts';
import { pickTown } from './towns.ts';

const { plan } = pickTown();

interface OsmBuilding {
  type: string;
  id: number;
  tags: Record<string, string>;
  geometry: { lat: number; lon: number }[];
}

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const map = openMap(JSON.parse(read(`public/maps/${plan.id}.json`).toString()));
const osm: { elements: OsmBuilding[] } = JSON.parse(gunzipSync(read(`data/osm/${plan.folder}buildings.json.gz`)).toString());
const towns = map.labels.filter(({ kind }) => kind === 'town');

/** 元データのタグから、建物の呼び方を決める。店や個人の名前は持ち出さない。 */
function useOf(tags: Record<string, string>): Use {
  const { amenity = '', building = '' } = tags;
  const has = (...words: string[]) => words.includes(amenity) || words.includes(building);
  if (has('restaurant', 'cafe', 'pub', 'bar', 'fast_food', 'nightclub', 'biergarten')) return '飲食店';
  if (has('place_of_worship', 'temple', 'shrine', 'church') || tags.religion) return '寺社';
  if (has('hospital', 'clinic', 'doctors', 'dentist', 'pharmacy', 'veterinary') || tags.healthcare) return '医院';
  if (has('school', 'kindergarten', 'college', 'prep_school', 'childcare', 'university')) return '学校';
  if (has('hotel') || /^(hotel|guest_house|hostel|motel)$/.test(tags.tourism ?? '')) return '宿';
  if (has('community_centre', 'library', 'social_facility', 'townhall', 'public')) return '集会所';
  if (tags.shop || tags.craft || has('retail')) return '店';
  if (tags.office || has('office', 'commercial', 'bank')) return '事務所';
  if (has('house', 'apartments', 'detached', 'residential', 'terrace')) return '住まい';
  if (has('warehouse', 'garage', 'garages', 'hut', 'shed', 'farm_auxiliary', 'service')) return '倉庫';
  if (has('roof', 'shelter')) return '屋根';
  return '建物';
}

const file: BuildingsFile = {
  format: 1,
  version: map.version,
  license: 'ODbL-1.0 https://opendatacommons.org/licenses/odbl/1-0/',
  attribution: map.attribution,
  source: map.source,
  towns: towns.map(({ text }) => text),
  ids: [],
  buildings: [],
};
const ways = osm.elements.filter(({ type }) => type === 'way');
if (ways.length !== map.buildings.length) throw new Error(`${plan.id}.json と元データの建物の数が合いません。先に npm run map:build を実行してください`);
for (const [i, { id, tags, geometry }] of ways.entries()) {
  // 地区の外か、直す対象から外した建物
  if (map.buildings[i]!.district === 0) continue;
  const ring = geometry.map(({ lat, lon }) => project(map.projection, lat, lon)).slice(0, -1);
  const center = middle(ring.flatMap(({ x, y }) => [x, y]));
  const nearest = towns.reduce((best, town, i) => (distance(town, center) < distance(towns[best]!, center) ? i : best), 0);
  file.ids.push(id);
  file.buildings.push([nearest, USES.indexOf(useOf(tags)), ...pack(ring)]);
}

const text = JSON.stringify(file);
writeFileSync(new URL(`../public/maps/${plan.id}-buildings.json`, import.meta.url), text);
const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
console.log(`建物 ${file.ids.length}棟、${kb(Buffer.byteLength(text))}（圧縮時 ${kb(gzipSync(text).length)}）`);
console.log(USES.map((use, i) => `${use} ${file.buildings.filter((b) => b[1] === i).length}`).join('、'));
