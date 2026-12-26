// 地図ファイル（public/maps/*.json）の形。作る側の tools/build-map.ts と、読む側のゲームが同じ定義を使う。

import type { Box, Coords, Point } from './geo.ts';

/** 頂点を 0.1 m 単位の整数にし、直前の頂点との差を x, y, x, y … と並べたもの。 */
export type Packed = number[];

/** 細い道から順に並べる。この順に描くと、広い道が上に重なる。 */
export const ROAD_KINDS = ['path', 'service', 'residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk'] as const;
export type RoadKind = (typeof ROAD_KINDS)[number];

export type LabelKind = 'water' | 'bridge' | 'town' | 'station' | 'landmark' | 'park';

export interface Label {
  kind: LabelKind;
  text: string;
  x: number;
  y: number;
  /** 1 は広域から、2 は街区から、3 は近づいたときだけ表示する。 */
  rank: 1 | 2 | 3;
}

/** 緯度・経度と、地図の座標（m）の換算。原点は遊ぶ範囲の北西の角。 */
export interface Projection {
  lat: number;
  lon: number;
  metersPerLat: number;
  metersPerLon: number;
}

export const WALKABLE = 1;
export const BRIDGE = 2;
/** 地下道と、データの途切れを補った接続。歩けるが、地図には描かない。 */
export const HIDDEN = 4;

export interface MapFile {
  format: 1;
  id: string;
  name: string;
  /** 元データの日付。地図の版として扱う。 */
  version: string;
  license: string;
  attribution: string;
  source: string;
  /** 海辺の街か。海は water の中にあり、景色の端で切れているので、その先まで続けて描く。 */
  hasSea?: true;
  projection: Projection;
  /** 歩ける範囲 */
  play: Box;
  /** 景色として描く範囲 */
  scenery: Box;
  /** x, y は名前を置く位置 */
  districts: { id: string; name: string; x: number; y: number; ring: Packed }[];
  labels: Label[];
  /** 道と橋の名前の表。roads からは番号で指す。0 番は「名前なし」。 */
  names: string[];
  /** 遊ぶ範囲の道の頂点 */
  nodes: Packed;
  /** [ROAD_KINDS の番号, 道の名前, 橋の名前, 旗, 頂点の番号…]。頂点の番号は直前との差。 */
  roads: number[][];
  /** [ROAD_KINDS の番号, 頂点…]。遊ぶ範囲の外へ続く道で、描くだけ。 */
  outerRoads: number[][];
  rails: Packed[];
  /** それぞれ [外側の輪, 中の島…] */
  water: Packed[][];
  green: Packed[][];
  /** 遊ぶ範囲のバス停。[OpenStreetMap の node の番号, 名前, x, y]。名前の分からないものは空の文字。 */
  stops?: [id: number, name: string, x: number, y: number][];
  /** [地区の番号, 頂点…]。地区の番号は districts の順に 1 から始まり、0 は地区の外。 */
  buildings: number[][];
}

export interface District extends Point {
  id: string;
  name: string;
  ring: Coords;
}

export interface Road {
  kind: RoadKind;
  name: string;
  bridgeName: string;
  isBridge: boolean;
  isWalkable: boolean;
  isHidden: boolean;
  /** CityMap.nodes の番号 */
  nodes: number[];
}

/** バス停の標識1本。道の両側などに、同じ名前のものがいくつも立つ。 */
export interface BusPole extends Point {
  id: number;
  name: string;
}

export interface Building {
  district: number;
  ring: Coords;
}

/** 地図ファイルを、描画と経路計算で使いやすい形に開いたもの。 */
export interface CityMap extends Pick<MapFile, 'id' | 'name' | 'version' | 'attribution' | 'source' | 'hasSea' | 'projection' | 'play' | 'scenery' | 'labels'> {
  districts: District[];
  nodes: Point[];
  roads: Road[];
  outerRoads: { kind: RoadKind; line: Coords }[];
  rails: Coords[];
  water: Coords[][];
  green: Coords[][];
  stops: BusPole[];
  buildings: Building[];
}

export function pack(points: readonly Point[]): Packed {
  const packed: Packed = [];
  let lastX = 0;
  let lastY = 0;
  for (const point of points) {
    const x = Math.round(point.x * 10);
    const y = Math.round(point.y * 10);
    packed.push(x - lastX, y - lastY);
    lastX = x;
    lastY = y;
  }
  return packed;
}

/** skip は、頂点の前に置いた番号などを読み飛ばす個数。 */
export function unpack(packed: Packed, skip = 0): Float64Array {
  const coords = new Float64Array(packed.length - skip);
  let x = 0;
  let y = 0;
  for (let i = 0; i < coords.length; i += 2) {
    x += packed[skip + i]!;
    y += packed[skip + i + 1]!;
    coords[i] = x / 10;
    coords[i + 1] = y / 10;
  }
  return coords;
}

export function openMap(file: MapFile): CityMap {
  if (file.format !== 1) throw new Error(`この地図ファイルの形式（${file.format}）には対応していません`);
  const nodes = unpack(file.nodes);
  return {
    ...file,
    districts: file.districts.map((d) => ({ ...d, ring: unpack(d.ring) })),
    nodes: Array.from({ length: nodes.length / 2 }, (_, i) => ({ x: nodes[2 * i]!, y: nodes[2 * i + 1]! })),
    roads: file.roads.map(([kind, name, bridge, flags, ...steps]) => {
      let node = 0;
      return {
        kind: ROAD_KINDS[kind!]!,
        name: file.names[name!]!,
        bridgeName: file.names[bridge!]!,
        isWalkable: (flags! & WALKABLE) !== 0,
        isBridge: (flags! & BRIDGE) !== 0,
        isHidden: (flags! & HIDDEN) !== 0,
        nodes: steps.map((step) => (node += step)),
      };
    }),
    outerRoads: file.outerRoads.map((road) => ({ kind: ROAD_KINDS[road[0]!]!, line: unpack(road, 1) })),
    rails: file.rails.map((line) => unpack(line)),
    water: file.water.map((shape) => shape.map((ring) => unpack(ring))),
    green: file.green.map((shape) => shape.map((ring) => unpack(ring))),
    stops: (file.stops ?? []).map(([id, name, x, y]) => ({ id, name, x, y })),
    buildings: file.buildings.map((building) => ({ district: building[0]!, ring: unpack(building, 1) })),
  };
}

export function project(projection: Projection, lat: number, lon: number): Point {
  return { x: (lon - projection.lon) * projection.metersPerLon, y: (projection.lat - lat) * projection.metersPerLat };
}

/** 地図 from の座標を、同じ地点を表す、地図 to の座標に直す。 */
export function moveTo(from: Projection, to: Projection, { x, y }: Point): Point {
  return project(to, from.lat - y / from.metersPerLat, from.lon + x / from.metersPerLon);
}
