// 駅名か緯度経度から足した街を、名札から開く。

import { readFileSync } from 'node:fs';
import { planFrom, type TownCard, type TownFile, type TownList } from '../../src/content/town-file.ts';
import type { TownPlan } from '../../src/content/plan.ts';
import { openBlocks, type BlocksFile } from '../../src/core/blocks.ts';
import { crossingsIn } from '../../src/core/crossings.ts';
import { openMap, project, type CityMap, type MapFile } from '../../src/core/map-file.ts';
import { openBuildings, type BuildingsFile } from '../../src/core/repair/buildings.ts';
import { stopsIn } from '../../src/core/stops.ts';
import { Town } from '../../src/core/town.ts';

export const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../public/maps/${name}`, import.meta.url), 'utf8'));
export const list = read('towns.json') as TownList;

export interface Added {
  readonly card: TownCard;
  readonly file: TownFile;
  readonly plan: TownPlan;
  readonly map: CityMap;
  readonly town: Town;
}

export function openAdded(card: TownCard): Added {
  const { id } = card;
  const file = read(`${id}-town.json`) as TownFile;
  const plan = planFrom(file);
  const map = openMap(read(`${id}.json`) as MapFile);
  const town = new Town(
    openBuildings(read(`${id}-buildings.json`) as BuildingsFile).buildings, openBlocks(read(`${id}-blocks.json`) as BlocksFile),
    project(map.projection, plan.base.lat, plan.base.lon), crossingsIn(map, plan.bridges), plan.city.code, null, stopsIn(map), id,
  );
  return { card, file, plan, map, town };
}
