// data/osm/ のデータから、ゲームが読む地図ファイル public/maps/<街>.json を作る。
// 使い方: npm run map:build            松江
//         npm run map:build -- nogi    乃木

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { distance, isInside, middle, type Box, type Point } from '../src/core/geo.ts';
import {
  BRIDGE, HIDDEN, ROAD_KINDS, WALKABLE, pack, project, unpack, type Label, type MapFile, type Road, type RoadKind,
} from '../src/core/map-file.ts';
import { WalkGraph } from '../src/core/walk-graph.ts';
import type { Bounds, DistrictPlan, LatLon } from './plan.ts';
import { clipLine, clipRing, joinRings, makeSea, makeShore, simplify } from './shapes.ts';
import { isGarbled } from './overpass.ts';
import { pickTown } from './towns.ts';

const { plan } = pickTown();
const { projection: PROJECTION } = plan;

interface OsmPoint {
  lat: number;
  lon: number;
}

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  nodes?: number[];
  geometry?: OsmPoint[];
  members?: { type: string; role: string; geometry?: OsmPoint[] }[];
}

function load(name: string): { timestamp: string; elements: OsmElement[] } {
  const file = new URL(`../data/osm/${plan.folder}${name}.json.gz`, import.meta.url);
  return JSON.parse(gunzipSync(readFileSync(file)).toString());
}

const at = ([lat, lon]: LatLon): Point => project(PROJECTION, lat, lon);
const points = (geometry: OsmPoint[]): Point[] => geometry.map((p) => at([p.lat, p.lon]));
const flat = (ring: Point[]): number[] => ring.flatMap((p) => [p.x, p.y]);
const fixName = (name = ''): string => plan.nameFixes[name] ?? name;

function toBox(bounds: Bounds): Box {
  const northWest = at([bounds.north, bounds.west]);
  const southEast = at([bounds.south, bounds.east]);
  const round = (value: number) => Math.round(value * 10) / 10 + 0; // + 0 は -0 を 0 にする
  return { left: round(northWest.x), top: round(northWest.y), right: round(southEast.x), bottom: round(southEast.y) };
}

const play = toBox(plan.play);
const scenery = toBox(plan.scenery);
const contains = (box: Box, p: Point) => p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom;

/** 水面や公園を [外側の輪, 中の島…] の形にし、box で切り抜く。 */
function toShapes(elements: OsmElement[], box: Box): Point[][][] {
  return elements.flatMap((element) => {
    if (element.type === 'way') {
      const line = points(element.geometry!);
      const isRing = distance(line[0]!, line.at(-1)!) === 0;
      return isRing ? [[line.slice(0, -1)]] : [];
    }
    const rings = (role: string) =>
      joinRings((element.members ?? []).filter((m) => m.role === role && m.geometry).map((m) => points(m.geometry!)));
    let outers: Point[][][];
    let inners: Point[][];
    try {
      [outers, inners] = [rings('outer').map((outer) => [outer]), rings('inner')];
    } catch (error) {
      if (!plan.isAuto) throw error;
      console.log(`  形の閉じていない水面か緑地を省きました（relation/${element.id}）`);
      return [];
    }
    for (const inner of inners) outers.find(([outer]) => isInside(inner[0]!, flat(outer!)))?.push(inner);
    return outers;
  }).map((shape) => shape.map((ring) => clipRing(ring, box)).filter((ring) => ring.length > 2))
    .filter((shape) => shape.length > 0);
}

// ---- 道 ----

const kindOf = (highway: string): RoadKind => {
  const kind = highway.replace(/_link$/, '');
  if ((ROAD_KINDS as readonly string[]).includes(kind)) return kind as RoadKind;
  return kind === 'living_street' || kind === 'pedestrian' ? 'residential' : kind === 'track' ? 'service' : 'path';
};

function canWalk(tags: Record<string, string>): boolean {
  if (['no', 'private', 'use_sidepath'].includes(tags.foot ?? '') || tags.motorroad === 'yes') return false;
  return !['no', 'private'].includes(tags.access ?? '') || ['yes', 'designated'].includes(tags.foot ?? '');
}

/** 県道は、データでは路線名だけなので番号を添える。 */
function roadName(tags: Record<string, string>): string {
  const name = tags.name ?? '';
  if (name.endsWith('橋')) return '';
  const isPrefectural = /^(primary|secondary)$/.test(tags.highway!) && /^\d+$/.test(tags.ref ?? '');
  return isPrefectural && !name.includes('号') ? `県道${tags.ref}号 ${name}`.trim() : name;
}

function bridgeName(tags: Record<string, string>): string {
  const name = tags['bridge:name'] ?? tags.name ?? '';
  return name.endsWith('橋') ? fixName(name) : '';
}

const names = [''];
const nameIndex = (name: string): number => {
  if (!names.includes(name)) names.push(name);
  return names.indexOf(name);
};

const { timestamp: roadDate, elements: roadWays } = load('roads');
const nodes: Point[] = [];
const nodeIndex = new Map<number, number>();
const roads = roadWays.map((way) => {
  const line = points(way.geometry!);
  const tags = way.tags!;
  const isBridge = tags.bridge !== undefined && tags.bridge !== 'no';
  const isTunnel = tags.tunnel === 'yes';
  return {
    kind: kindOf(tags.highway!),
    name: roadName(tags),
    bridge: isBridge ? bridgeName(tags) : '',
    flags: (canWalk(tags) ? WALKABLE : 0) | (isBridge ? BRIDGE : 0) | (isTunnel ? HIDDEN : 0),
    nodes: way.nodes!.map((id, i) => {
      if (!nodeIndex.has(id)) {
        nodeIndex.set(id, nodes.length);
        nodes.push(line[i]!);
      }
      return nodeIndex.get(id)!;
    }),
  };
});

/** 歩ける道のうち、互いにつながったいちばん大きなまとまりの頂点。離れ小島の道は歩けない扱いにする。 */
function mainland(): Set<number> {
  const next = new Map<number, number[]>();
  for (const road of roads) {
    if (!(road.flags & WALKABLE)) continue;
    road.nodes.forEach((node, i) => {
      const around = [road.nodes[i - 1], road.nodes[i + 1]].filter((n) => n !== undefined);
      next.set(node, [...(next.get(node) ?? []), ...around]);
    });
  }
  let largest = new Set<number>();
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const group = new Set([start]);
    for (const node of group) for (const neighbor of next.get(node)!) group.add(neighbor);
    for (const node of group) seen.add(node);
    if (group.size > largest.size) largest = group;
  }
  return largest;
}

const reachable = mainland();
for (const road of roads) if (!reachable.has(road.nodes[0]!)) road.flags &= ~WALKABLE;

const nearestNode = (point: Point) =>
  [...reachable].reduce((best, node) => (distance(nodes[node]!, point) < distance(nodes[best]!, point) ? node : best));
for (const link of plan.extraLinks) {
  roads.push({ kind: 'path', name: '', bridge: '', flags: WALKABLE | HIDDEN, nodes: [nearestNode(at(link.from)), nearestNode(at(link.to))] });
}

const roadIds = new Set(roadWays.map((way) => way.id));
const outerRoads = load('scenery_roads')
  .elements.filter((way) => !roadIds.has(way.id))
  .flatMap((way) => clipLine(points(way.geometry!), scenery).map((line) => [ROAD_KINDS.indexOf(kindOf(way.tags!.highway!)), ...pack(line)]));

// ---- 地区と建物 ----

const round = ({ x, y }: Point): Point => ({ x: Math.round(x), y: Math.round(y) });
const waters = load('water').elements;
const isCoast = ({ tags }: OsmElement) => tags?.natural === 'coastline';
/** 海。海岸線から作る。海のない街では空。 */
const sea = makeSea(waters.filter(isCoast).map((way) => points(way.geometry!)), scenery);
const water = [...sea, ...toShapes(waters.filter((element) => !isCoast(element)), scenery)];
const alongShore = makeShore(water);
const allRoads = new WalkGraph({ nodes, roads: roads.map((road) => ({ ...road, isWalkable: true }) as unknown as Road) });
const alongRoad = (from: Point, to: Point) => [...allRoads.route(allRoads.nearestNode(from), allRoads.nearestNode(to))!.points];

/** 角と角の間を、水際か道に沿わせて、地区の輪にする。 */
function traceBorder(border: DistrictPlan['border']): Point[] {
  const line = border.flatMap(([lat, lon, along], i) => {
    const [from, to] = [at([lat, lon]), at(border[(i + 1) % border.length]!.slice(0, 2) as unknown as LatLon)];
    return along === 'shore' ? alongShore(from, to) : along === 'road' ? alongRoad(from, to) : [];
  });
  const ring = simplify([...line, line[0]!], 0.4).slice(0, -1);
  return ring.filter((p, i) => distance(p, ring.at(i - 1)!) > 0.1);
}

const districts = plan.districts.map((d) => ({ id: d.id, name: d.name, ...round(at(d.at)), ring: pack(d.ring ?? traceBorder(d.border)) }));
const districtRings = districts.map((d) => unpack(d.ring));

const outside = new Set(plan.outside);
const buildings = load('buildings')
  .elements.filter((way) => way.type === 'way')
  .map((way) => {
    const ring = points(way.geometry!).slice(0, -1);
    const center = middle(flat(ring));
    return [outside.has(way.id) ? 0 : districtRings.findIndex((district) => isInside(center, district)) + 1, ...pack(ring)];
  });

// ---- 地名 ----

const labels: Label[] = plan.labels.map(({ kind, text, at: position, rank }) => ({ kind, text, rank, ...at(position) }));

for (const place of load('places').elements) {
  if (!place.tags!.name || isGarbled(place.tags!.name)) continue;
  const rank = place.tags!.place === 'quarter' ? 2 : 3;
  labels.push({ kind: 'town', text: fixName(place.tags!.name), rank, ...at([place.lat!, place.lon!]) });
}

const bridges = new Map<string, { length: number; middle: Point }>();
for (const road of roads) {
  if (!road.bridge) continue;
  const line = road.nodes.map((node) => nodes[node]!);
  const a = line[0]!;
  const b = line.at(-1)!;
  const length = distance(a, b);
  if (length > (bridges.get(road.bridge)?.length ?? 0)) {
    bridges.set(road.bridge, { length, middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
  }
}
for (const [name, bridge] of bridges) {
  if (!contains(play, bridge.middle)) continue;
  const rank = plan.wideBridges.includes(name) ? 1 : bridge.length > 15 ? 2 : 3;
  labels.push({ kind: 'bridge', text: name, rank, ...bridge.middle });
}
for (const label of labels) Object.assign(label, round(label));

// ---- バス停 ----

const stops = load('bus_stops').elements.filter(({ type }) => type === 'node').map(({ id, tags, lat, lon }): NonNullable<MapFile['stops']>[number] => {
  const { x, y } = at([lat!, lon!]);
  return [id, tags?.name ?? '', Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}).sort(([a], [b]) => a - b);

// ---- 書き出し ----

const green = toShapes(load('green').elements, play).map((shape) => shape.map(pack));
const rails = load('rail').elements.flatMap((way) => clipLine(points(way.geometry!), scenery).map(pack));

const map: MapFile = {
  format: 1,
  id: plan.id,
  name: plan.name,
  // 経路に影響するのは道のデータなので、その日付を版にする
  version: roadDate.slice(0, 10),
  license: 'ODbL-1.0 https://opendatacommons.org/licenses/odbl/1-0/',
  attribution: '© OpenStreetMap contributors',
  source: 'https://www.openstreetmap.org/copyright',
  ...(sea.length > 0 && { hasSea: true as const }),
  projection: PROJECTION,
  play,
  scenery,
  districts,
  labels,
  names: [],
  nodes: pack(nodes),
  roads: roads.map((road) => [
    ROAD_KINDS.indexOf(road.kind),
    nameIndex(road.name),
    nameIndex(road.bridge),
    road.flags,
    ...road.nodes.map((node, i) => node - (road.nodes[i - 1] ?? 0)),
  ]),
  outerRoads,
  rails,
  water: water.map((shape) => shape.map(pack)),
  green,
  stops,
  buildings,
};
map.names = names;

const json = JSON.stringify(map);
const out = new URL('../public/maps/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL(`${plan.id}.json`, out), json);

const inDistrict = (n: number) => buildings.filter((b) => b[0] === n).length;
console.log(`${plan.id}.json: ${Math.round(json.length / 1000)} KB（圧縮すると ${Math.round(gzipSync(json).length / 1000)} KB）、${map.version} 版`);
console.log(`建物 ${buildings.length}棟（${districts.map((d, i) => `${d.name} ${inDistrict(i + 1)}`).join('、')}、地区の外 ${inDistrict(0)}）`);
console.log(`道 ${roads.length}本、頂点 ${nodes.length}、歩ける頂点 ${reachable.size}`);
console.log(`外へ続く道 ${outerRoads.length}本、線路 ${rails.length}本、水面 ${water.length}、緑地 ${green.length}、地名 ${labels.length}、バス停 ${stops.length}`);
