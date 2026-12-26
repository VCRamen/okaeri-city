// 地図と建物の一覧から、一角の区分け public/maps/<街>-blocks.json を作る。
// 歩行者用の細い道を除いた道、水際、地区の境で囲まれた建物のまとまりを一角とし、3棟以下のものは隣と合わせる。
// 使い方: npm run map:blocks            松江
//         npm run map:blocks -- nogi    乃木

import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import type { BlocksFile } from '../src/core/blocks.ts';
import { openMap, pack } from '../src/core/map-file.ts';
import { openBuildings } from '../src/core/repair/buildings.ts';
import { housesIn } from '../src/core/town.ts';
import { barriersOf, divide, SMALL } from './blocks.ts';
import { pickTown } from './towns.ts';

const { plan } = pickTown();

const read = (path: string) => JSON.parse(readFileSync(new URL(`../public/maps/${path}`, import.meta.url), 'utf8'));
const map = openMap(read(`${plan.id}.json`));
const { buildings } = openBuildings(read(`${plan.id}-buildings.json`));

const roads = barriersOf(map);

const file: BlocksFile = {
  format: 1,
  version: map.version,
  license: 'ODbL-1.0 https://opendatacommons.org/licenses/odbl/1-0/',
  attribution: map.attribution,
  source: map.source,
  of: Array<number>(buildings.length).fill(-1),
  blocks: [],
};

const houses = housesIn(map);
map.districts.forEach(({ name, ring }, i) => {
  const inDistrict = buildings.map((_, index) => index).filter((index) => map.buildings[houses[index]!]!.district === i + 1);
  const blocks = divide(ring, map.water, roads, inDistrict.map((index) => buildings[index]!.ring));
  // 北から南へ、同じ高さなら西から東へ番号を付ける
  blocks.sort((a, b) => a.middle.y - b.middle.y || a.middle.x - b.middle.x);
  for (const { members, shape, middle: { x, y } } of blocks) {
    const towns = members.map((member) => buildings[inDistrict[member]!]!.town);
    const count = (town: string) => towns.filter((t) => t === town).length;
    for (const member of members) file.of[inDistrict[member]!] = file.blocks.length;
    file.blocks.push({ district: i + 1, town: towns.reduce((best, town) => (count(town) > count(best) ? town : best)), x, y, shape: shape.map((rings) => rings.map(pack)) });
  }
  const sizes = blocks.map(({ members }) => members.length).sort((a, b) => a - b);
  console.log(`${name}　一角 ${sizes.length}か所、まん中 ${sizes[sizes.length >> 1]}棟、最小 ${sizes[0]}棟、最大 ${sizes.at(-1)}棟（${SMALL}棟以下は隣と合わせた）`);
});
if (file.of.includes(-1)) throw new Error('一角に入っていない建物があります');

const text = JSON.stringify(file);
writeFileSync(new URL(`../public/maps/${plan.id}-blocks.json`, import.meta.url), text);
const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
console.log(`合わせて ${file.blocks.length}か所、${kb(Buffer.byteLength(text))}（圧縮時 ${kb(gzipSync(text).length)}）`);
