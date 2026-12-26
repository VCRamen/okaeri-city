// data/osm/ と <街>.json から、建物の高さと形、城山の起伏 public/maps/<街>-solids.json を作る。
// 階数か高さが元データにあれば、それを使う。なければ、用途、広さ、中心街への近さから見積もる。同じ建物は、いつも同じ高さになる。
// 使い方: npm run map:solids            松江
//         npm run map:solids -- nogi    乃木

import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { area, bounds, distance, isInside, middle, scatter, toSegment, type Coords, type Point } from '../src/core/geo.ts';
import { openMap } from '../src/core/map-file.ts';
import { FORMS, type Form, type SolidsFile } from '../src/core/solids.ts';
import { pickTown } from './towns.ts';

const { plan } = pickTown();

interface OsmBuilding {
  type: string;
  id: number;
  tags: Record<string, string>;
}

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const map = openMap(JSON.parse(read(`public/maps/${plan.id}.json`).toString()));
const osm: { elements: OsmBuilding[] } = JSON.parse(gunzipSync(read(`data/osm/${plan.folder}buildings.json.gz`)).toString());
const ways = osm.elements.filter(({ type }) => type === 'way');
if (ways.length !== map.buildings.length) throw new Error(`${plan.id}.json と元データの建物の数が合いません。先に npm run map:build を実行してください`);

const KEEP = plan.keep === null ? null : map.labels.find(({ text }) => text === plan.keep)!;

/** 0（住宅地）〜1（中心街） */
const urbanAt = (point: Point) => Math.max(0, ...plan.centers.map((center) => Math.exp(-((distance(point, center) / center.reach) ** 2))));

function formOf({ building = '', amenity = '', religion = '', levels = '' }: Record<string, string>, tags: Record<string, string>, size: number, urban: number, luck: number): Form {
  if (['roof', 'shelter', 'carport'].includes(building) || amenity === 'shelter') return 'canopy';
  if (building !== 'church' && religion !== 'christian' && (religion || ['temple', 'shrine'].includes(building) || amenity === 'place_of_worship')) return 'temple';
  if (['warehouse', 'garage', 'garages', 'hut', 'shed', 'service', 'farm_auxiliary', 'gatehouse'].includes(building)) return 'shed';
  if (Number(levels) >= 3) return 'block';
  if (['house', 'detached', 'residential', 'terrace', 'farm'].includes(building)) return 'house';
  if (building === 'apartments' || size >= 150) return 'block';
  const isBusiness = Boolean(tags.shop || tags.office || amenity || tags.tourism);
  return luck < urban * 0.55 + (isBusiness ? 0.2 : 0) ? 'block' : 'house';
}

/** 階数の見積もり */
function levelsOf(tags: Record<string, string>, size: number, urban: number, luck: number): number {
  const { building = '', amenity = '' } = tags;
  if (building === 'apartments') return size < 200 ? 2 + Math.floor(luck * 2) : 3 + Math.floor(luck * (3 + urban * 4));
  if (building === 'hotel' || /^(hotel|guest_house)$/.test(tags.tourism ?? '')) return size < 200 ? 2 + Math.floor(luck * 2) : 4 + Math.floor(luck * (3 + urban * 4));
  if (building === 'hospital') return 3 + Math.floor(luck * 3);
  if (['school', 'college', 'university'].includes(building) || ['school', 'college', 'university'].includes(amenity)) return size < 300 ? 2 : 3 + (luck > 0.7 ? 1 : 0);
  if (building === 'kindergarten' || amenity === 'kindergarten') return 1 + (luck > 0.6 ? 1 : 0);
  if (building === 'train_station') return 3;
  if (size < 150) return 2 + (luck < urban * 0.8 ? 1 : 0) + (luck < urban * 0.35 ? 1 : 0);
  if (size < 600) return 2 + Math.floor(luck * (1.2 + urban * 3.4));
  if (tags.shop) return 1 + Math.floor(luck * 2.2);
  return 2 + Math.floor(luck * (1.6 + urban * 3.4));
}

function heightOf(form: Form, tags: Record<string, string>, size: number, urban: number, luck: number): number {
  const tagged = Number.parseFloat(tags.height ?? '');
  if (tagged > 0) return tagged;
  const levels = Number.parseFloat(tags['building:levels'] ?? '');
  if (levels > 0) return form === 'house' ? 2.8 * levels : 3.4 * levels + 0.8;
  switch (form) {
    case 'canopy': return 4.2;
    case 'shed': return size < 40 ? 2.6 : size < 300 ? 4.2 : 6.5;
    case 'temple': return size < 60 ? 3.2 : 4.6 + luck;
    case 'house': return size < 35 || (size < 60 && luck < 0.35) ? 2.8 : luck > 0.94 ? 8 : 5.1 + luck * 0.9;
    default: return 3.4 * levelsOf(tags, size, urban, luck) + 0.6 + luck * 0.6;
  }
}

let measured = 0;
const solids = ways.map(({ id, tags }, i) => {
  const { ring } = map.buildings[i]!;
  const [size, center] = [area(ring), middle(ring)];
  if (KEEP && isInside(KEEP, ring)) return { form: 'keep' as const, height: 30 };
  const known = map.labels.find((label) => label.kind === 'landmark' && plan.publicLevels[label.text] !== undefined && isInside(label, ring));
  const all = known && !tags['building:levels'] ? { ...tags, 'building:levels': String(plan.publicLevels[known.text]) } : tags;
  if (tags.height || tags['building:levels']) measured++;
  const [urban, luck] = [urbanAt(center), scatter((id % 99_991) + 0.37)];
  const form = formOf({ ...all, levels: all['building:levels'] ?? '' }, all, size, urban, luck);
  return { form, height: Math.min(90, heightOf(form, all, size, urban, scatter((id % 99_991) + 0.71))) };
});

// ---- 城山。公園の縁と堀から内側へ入るほど高くなり、天守のある本丸のあたりで平らになる ----

const HILL = { step: 9, height: 26, foot: 7, plateau: 72 };
const toRing = (point: Point, ring: Coords) => {
  let gap = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    gap = Math.min(gap, toSegment(point, { x: ring[j]!, y: ring[j + 1]! }, { x: ring[i]!, y: ring[i + 1]! }).gap);
  }
  return gap;
};
/** 城山のある街だけ、起伏を作る。 */
function makeHill(keep: Point): SolidsFile['hill'] {
  const park = map.green.find(([ring]) => isInside(keep, ring!))![0]!;
  const box = bounds(park);
  const moats = map.water.flat().filter((ring) => {
    const { left, top, right, bottom } = bounds(ring);
    return left < box.right && right > box.left && top < box.bottom && bottom > box.top;
  });
  const [left, top] = [Math.floor(box.left - HILL.step), Math.floor(box.top - HILL.step)];
  const columns = Math.ceil((box.right + HILL.step - left) / HILL.step) + 1;
  const rows = Math.ceil((box.bottom + HILL.step - top) / HILL.step) + 1;
  const heights = Array.from({ length: columns * rows }, (_, i) => {
    const point = { x: left + (i % columns) * HILL.step, y: top + Math.floor(i / columns) * HILL.step };
    if (!isInside(point, park) || moats.some((ring) => isInside(point, ring))) return 0;
    const inset = Math.min(toRing(point, park), ...moats.map((ring) => toRing(point, ring)));
    const t = Math.min(1, Math.max(0, (inset - HILL.foot) / (HILL.plateau - HILL.foot)));
    return Math.round(HILL.height * t * t * (3 - 2 * t) * 10);
  });
  return { left, top, step: HILL.step, columns, heights };
}

const hill: SolidsFile['hill'] = KEEP ? makeHill(KEEP) : { left: 0, top: 0, step: HILL.step, columns: 2, heights: [0, 0, 0, 0] };

const file: SolidsFile = {
  format: 1,
  version: map.version,
  license: 'ODbL-1.0 https://opendatacommons.org/licenses/odbl/1-0/',
  attribution: map.attribution,
  source: map.source,
  measured,
  forms: solids.map(({ form }) => FORMS.indexOf(form)),
  heights: solids.map(({ height }) => Math.round(height * 10)),
  hill,
};
const text = JSON.stringify(file);
writeFileSync(new URL(`../public/maps/${plan.id}-solids.json`, import.meta.url), text);
const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
console.log(`建物 ${solids.length}棟、${kb(Buffer.byteLength(text))}（圧縮時 ${kb(gzipSync(text).length)}）。高さか階数が元データにあるのは ${measured}棟`);
console.log(FORMS.map((form) => `${form} ${solids.filter((solid) => solid.form === form).length}`).join('、'));
const heights = solids.map(({ height }) => height).sort((a, b) => a - b);
console.log(`壁の高さ まん中 ${heights[heights.length >> 1]!.toFixed(1)} m、高いほうから ${heights.slice(-6).reverse().map((h) => h.toFixed(0)).join('、')} m。起伏 ${hill.columns}×${hill.heights.length / hill.columns} マス、最高 ${Math.max(...hill.heights) / 10} m`);
