// 街を作るのに使う元データの種類。tools/fetch-osm.ts が Overpass に頼むものと、同じ選び方にする。

import type { Tags } from './pbf.ts';

export const KINDS = ['roads', 'buildings', 'green', 'places', 'bus_stops', 'water', 'rail', 'scenery_roads', 'features', 'rivers'] as const;
export type KindName = (typeof KINDS)[number];

/** 画面の端まで続く景色。ほかは、遊ぶ範囲だけを取り出す。 */
const WIDE: ReadonlySet<KindName> = new Set(['water', 'rail', 'scenery_roads', 'rivers']);

/** 種類を見分けるのに使う印 */
export const KEYS: ReadonlySet<string> = new Set([
  'highway', 'building', 'leisure', 'landuse', 'natural', 'place', 'public_transport', 'bus', 'waterway', 'railway', 'name', 'amenity', 'tourism', 'historic', 'boundary', 'admin_level',
]);

const NOT_ROADS = /^(motorway|motorway_link|construction|proposed|raceway)$/;
const SCENERY_ROADS = /^(trunk|primary|secondary|tertiary|unclassified|residential)(_link)?$/;
const GREEN_WAYS = /^(park|garden|playground|pitch|grass|forest|wood|scrub|cemetery|recreation_ground)$/;
const GREEN_RELATIONS = /^(park|garden|grass|forest|wood)$/;
const AMENITIES = /^(townhall|library|hospital|university|school|place_of_worship|ferry_terminal)$/;
const isGreen = ({ leisure = '', landuse = '', natural = '' }: Tags, words: RegExp) => words.test(leisure) || words.test(landuse) || words.test(natural);

/** 取り出す種類と、景色の範囲まで見るか */
export type Pick = readonly [name: KindName, isWide: boolean];

function picksOf(names: readonly (KindName | false)[], tags: Tags): Pick[] {
  const picks = names.filter((name) => name !== false).map((name): Pick => [name, WIDE.has(name)]);
  // 地名と目印に使う、名前のある公共の場所。湾と海峡だけは、景色の範囲から拾う
  if (tags.name === undefined) return picks;
  if (AMENITIES.test(tags.amenity ?? '') || tags.tourism === 'museum' || tags.historic === 'castle' || tags.railway === 'station') picks.push(['features', false]);
  if (/^(bay|strait)$/.test(tags.natural ?? '')) picks.push(['features', true]);
  return picks;
}

export const nodePicks = (tags: Tags): Pick[] => picksOf([
  /^(quarter|neighbourhood)$/.test(tags.place ?? '') && 'places',
  (tags.highway === 'bus_stop' || (tags.public_transport === 'platform' && tags.bus === 'yes')) && 'bus_stops',
], tags);

export const wayPicks = (tags: Tags): Pick[] => picksOf([
  tags.highway !== undefined && !NOT_ROADS.test(tags.highway) && 'roads',
  tags.building !== undefined && 'buildings',
  isGreen(tags, GREEN_WAYS) && 'green',
  (tags.natural === 'water' || tags.natural === 'coastline' || tags.waterway === 'riverbank') && 'water',
  tags.railway === 'rail' && 'rail',
  SCENERY_ROADS.test(tags.highway ?? '') && 'scenery_roads',
  /^(river|canal)$/.test(tags.waterway ?? '') && 'rivers',
], tags);

export const relationPicks = (tags: Tags): Pick[] => picksOf([
  tags.building !== undefined && 'buildings',
  isGreen(tags, GREEN_RELATIONS) && 'green',
  tags.natural === 'water' && 'water',
], tags);

/** 市区町村と都道府県の境界 */
export const isBorder = ({ boundary, admin_level: level = '', name }: Tags) => boundary === 'administrative' && name !== undefined && /^[4678]$/.test(level);
