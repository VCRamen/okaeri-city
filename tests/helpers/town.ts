// 陣取りのテストで共通に使う、松江の街。

import { readFileSync } from 'node:fs';
import { CITY, FACILITIES, STATION, TRIALS } from '../../src/content/matsue.ts';
import { openBlocks, type BlocksFile } from '../../src/core/blocks.ts';
import { crossingsIn } from '../../src/core/crossings.ts';
import { openMap, project, type MapFile } from '../../src/core/map-file.ts';
import { openBuildings, type BuildingsFile } from '../../src/core/repair/buildings.ts';
import { stopsIn } from '../../src/core/stops.ts';
import { Town } from '../../src/core/town.ts';

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../public/maps/${name}`, import.meta.url), 'utf8'));

export const map = openMap(read('matsue.json') as MapFile);
export const buildingsFile = read('matsue-buildings.json') as BuildingsFile;
export const blocksFile = read('matsue-blocks.json') as BlocksFile;
export const { buildings } = openBuildings(buildingsFile);
const { lat, lon } = FACILITIES.find(({ id }) => id === 'base')!;
export const base = project(map.projection, lat, lon);
export const town = new Town(buildings, openBlocks(blocksFile), base, crossingsIn(map), CITY.code, STATION, stopsIn(map), 'matsue', TRIALS);
