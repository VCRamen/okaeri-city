// 2つめの街を使うテストで共通に使う、乃木の街。

import { readFileSync } from 'node:fs';
import { NOGI } from '../../src/content/nogi.ts';
import { openBlocks, type BlocksFile } from '../../src/core/blocks.ts';
import { crossingsIn } from '../../src/core/crossings.ts';
import { openMap, project, type MapFile } from '../../src/core/map-file.ts';
import { openBuildings, type BuildingsFile } from '../../src/core/repair/buildings.ts';
import { stopsIn } from '../../src/core/stops.ts';
import { Town } from '../../src/core/town.ts';

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../public/maps/${name}`, import.meta.url), 'utf8'));

export const map = openMap(read('nogi.json') as MapFile);
const { base, city, station } = NOGI;
export const nogi = new Town(
  openBuildings(read('nogi-buildings.json') as BuildingsFile).buildings, openBlocks(read('nogi-blocks.json') as BlocksFile),
  project(map.projection, base.lat, base.lon), crossingsIn(map, NOGI.bridges), city.code, station, stopsIn(map), NOGI.id,
);
