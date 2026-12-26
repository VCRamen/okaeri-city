// 街の土台。地面、緑地、水面、道、線路、城山、木、街灯の柱、ベンチ、橋を組み立てる。

import {
  BufferAttribute, BufferGeometry, IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type Object3D, type RawShaderMaterial, type Texture,
} from 'three';
import { benchesIn, type Bench } from '../core/benches.ts';
import { area, bounds, distance, isInside, scatter, toSegment, type Box, type Coords, type Point } from '../core/geo.ts';
import type { Lamp } from '../core/lamps.ts';
import type { CityMap, RoadKind } from '../core/map-file.ts';
import type { Ground } from '../core/solids.ts';
import type { Bridges } from './bridges.ts';
import type { Point3 } from './camera3.ts';
import { FlatBuilder, subdivide, type FlatMesh, type Strip } from './flat-mesh.ts';
import { makeMaterial } from './glsl.ts';
import { SOLID_LIGHT } from './houses.ts';
import { SolidBuilder, solidMaterial } from './solid.ts';
import { still } from './town-light.ts';

/** 地面に敷くものの種類。シェーダーの番号と合わせる。 */
const KIND = { lot: 0, green: 1, road: 2, shore: 3, rail: 4 } as const;
/** 光の当たり方を計算するための、もとの色 */
const COLORS = { lot: 0x4c5052, green: 0x33473a, shore: 0x7a838b, ballast: 0x5a5550, rail: 0xa6adb5 };
const ROADS: Record<RoadKind, { width: number; minWidth: number; color: number }> = {
  path: { width: 2, minWidth: 0.5, color: 0x5f5d58 },
  service: { width: 3.5, minWidth: 0.5, color: 0x57595d },
  residential: { width: 5, minWidth: 0.7, color: 0x5b5f63 },
  unclassified: { width: 6, minWidth: 0.8, color: 0x5f6267 },
  tertiary: { width: 8, minWidth: 1.1, color: 0x65696f },
  secondary: { width: 10, minWidth: 1.4, color: 0x6b7077 },
  primary: { width: 12, minWidth: 1.7, color: 0x72787f },
  trunk: { width: 14, minWidth: 1.9, color: 0x72787f },
};
/** 地面を、街の外へどこまで続けるか（m） */
const FAR = 40_000;
/** 起動基地が木に隠れないように、木を植えずにおく広さ（m） */
const CLEARING = 13;
/** 湖のこの面積より広い水面は、景色の端で切らずに、かすむ所まで延ばす（㎡）。 */
const LAKE = 1e6;

/** 描く順。平らなものは、下から順に塗り重ねる。 */
export const ORDER = { sky: -100, backdrop: -99, ground: -90, water: -80, roads: -70, hill: -50, hillRoads: -40, solids: 0, sparks: 20, lines: 30, curtain: 26 } as const;

const pointsOf = (coords: Coords): Point[] => Array.from({ length: coords.length / 2 }, (_, i) => ({ x: coords[2 * i]!, y: coords[2 * i + 1]! }));

export interface Tree extends Point3 {
  readonly radius: number;
  readonly shade: number;
}

export interface Scenery {
  readonly meshes: Object3D[];
  /** 水面に映すもの */
  readonly mirrored: Object3D[];
  readonly trees: InstancedBufferGeometry;
  /** 街灯の、電球の位置 */
  readonly bulbs: Point3[];
  setReflection(texture: Texture): void;
}

function flatGeometry({ position, side, color, index }: FlatMesh): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('side', new BufferAttribute(side, 3));
  geometry.setAttribute('tint', new BufferAttribute(color, 4));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

const FLAT_VERTEX = `
in vec3 position; in vec3 side; in vec4 tint;
out vec3 vAt; flat out vec4 vTint;
void main() {
  // 遠くの道は、画面での最小の幅まで広げる
  float half2 = length(side.xy);
  float wide = max(half2, side.z / pixelsAt(position));
  vAt = position;
  if (half2 > 0.0) vAt.xz += side.xy / half2 * wide;
  vTint = tint;
  gl_Position = project(vAt);
}
`;

const GROUND_FRAGMENT = `
in vec3 vAt; flat in vec4 vTint; out vec4 outColor;
/** 長く手入れされていない舗装。割れ目の濃さ（x）と、そこに生えた草の濃さ（y）。grain は、1画素の幅（m）。 */
vec2 worn(vec2 p, float grain) {
  // 大きく曲げてから細かく折って、ひびらしくする
  vec2 bent = p + 0.8 * vec2(noise(p * 1.1), noise(p * 1.1 + 19.0)) + 0.30 * vec2(noise(p * 4.3 + 5.0), noise(p * 4.3 + 27.0)) + 0.10 * vec2(noise(p * 13.0), noise(p * 13.0 + 9.0));
  // むらの値が半分になる所を線にする。傾きで割って、どこでも同じ太さにそろえる
  vec2 q = bent * 0.5 + 7.0;
  float level = noise(q);
  vec2 slope = vec2(noise(q + vec2(0.04, 0.0)), noise(q + vec2(0.0, 0.04))) - level;
  float gap = abs(level - 0.5) * 2.0 / max(length(slope) / 0.04, 0.12);
  float aged = smoothstep(0.44, 0.60, noise(p * 0.085 + 3.0));
  float weeds = smoothstep(0.46, 0.66, noise(p * 0.32 + 41.0)) * smoothstep(0.30, 0.70, noise(p * 9.0));
  return vec2(1.0 - smoothstep(0.006, 0.022 + grain * 0.7, gap), (1.0 - smoothstep(0.03, 0.17, gap)) * weeds) * aged;
}
void main() {
  int kind = int(vTint.a + 0.5);
  vec3 albedo = linear(vTint.rgb / 255.0);
  // 近くで見たときの、舗装や草のむら
  float grain = fwidth(vAt.x) + fwidth(vAt.z);
  float detail = 1.0 - smoothstep(0.10, 0.9, grain);
  float rough = noise(vAt.xz * (kind == 1 ? 1.7 : 3.1)) - 0.5;
  float patchy = noise(vAt.xz * 0.045) - 0.5;
  albedo *= 1.0 + patchy * (kind == 2 ? 0.12 : 0.26) + rough * detail * (kind == 1 ? 0.55 : 0.16);
  if (kind == 2 && grain < 0.4) {
    vec2 old = worn(vAt.xz, grain) * (1.0 - smoothstep(0.08, 0.4, grain));
    albedo = mix(mix(albedo, albedo * 0.16, old.x), vec3(0.050, 0.085, 0.036), old.y * 0.9);
  }
  vec2 open = openness(vAt.xz);
  vec4 town = townLight(vAt.xz, 0.0);
  vec3 night = (MOONLIGHT * uMoon.y * open.x + SKYLIGHT * open.y) * dimmed(town.rgb);
  vec3 color = albedo * (night + town.rgb * 0.66 + townLight(vAt.xz, 5.0).rgb * 0.12);
  color += ownedTint(town.a) * (kind == 2 ? 0.012 : 0.017) * mix(1.0, 3.4, uFar);
  color += waves(vAt.xz) * (0.16 + albedo);
  // 外側には建物のデータがないので、離れるほど夜の闇に溶かす
  float away = awayFromTown(vAt.xz);
  color = mix(color * mix(0.34, 1.0, exp(-away / 520.0)), DEEP, smoothstep(500.0, 2600.0, away));
  outColor = vec4(haze(color, vAt), 1.0);
}
`;

const WATER_FRAGMENT = `
in vec3 vAt; flat in vec4 vTint; out vec4 outColor;
uniform sampler2D uReflection;
vec2 ripple(vec2 p, float time) {
  float e = 0.35;
  float a = noise(p + vec2(time * 0.35, time * 0.21));
  return vec2(noise(p + vec2(e + time * 0.35, time * 0.21)) - a, noise(p + vec2(time * 0.35, e + time * 0.21)) - a) / e;
}
void main() {
  vec3 toward = normalize(vAt - uEye);
  float far = distance(vAt, uEye);
  // 遠くの細かい波は、つぶれて平らに見える
  vec2 slope = ripple(vAt.xz * 0.9, uTime * 1.5) * 0.10 / (1.0 + far / 90.0) + ripple(vAt.xz * 0.16 + 7.0, uTime * 0.8) * 0.075 / (1.0 + far / 700.0) + ripple(vAt.xz * 0.030, uTime * 0.35) * 0.035;
  vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));
  float facing = max(0.0, dot(-toward, normal));
  float fresnel = 0.06 + 0.94 * pow(1.0 - facing, 4.0);
  vec3 mirror = reflect(toward, normal);
  mirror.y = abs(mirror.y);
  vec3 sky = skyColor(mirror);
  // 月の光の帯
  float glint = pow(max(0.0, dot(mirror, uMoon)), 220.0) * 1.6 + pow(max(0.0, dot(mirror, uMoon)), 28.0) * 0.05;
  sky += vec3(0.62, 0.72, 0.90) * glint;

  // 映り込みは、波で縦に伸びる
  vec2 uv = gl_FragCoord.xy / uSize;
  float reach = 0.030 + 0.045 * (1.0 - facing);
  vec4 sum = vec4(0.0);
  float jitter = hash2(gl_FragCoord.xy);
  for (int i = 0; i < 7; i++) {
    float t = (float(i) + jitter) / 7.0 - 0.32;
    vec2 at = uv + vec2(slope.x * 0.16 * (0.3 + abs(t)), t * reach + slope.y * 0.14);
    sum += textureLod(uReflection, clamp(at, vec2(0.001), vec2(0.999)), 0.0) * (1.0 - 0.55 * abs(t));
  }
  sum /= 5.6;
  vec3 image = sum.rgb * (0.26 + 0.74 * fresnel) * 0.85;
  vec3 color = DEEP + sky * fresnel * (1.0 - min(1.0, sum.a)) + image;
  color += waves(vAt.xz) * 0.05;
  outColor = vec4(haze(color, vAt), 1.0);
}
`;

/** 湖だけを、景色の端からかすむ所まで延ばす。 */
function stretched(ring: Coords, { left, top, right, bottom }: Box, hasSea = false): Coords {
  if (area(ring) < LAKE) return ring;
  // 海は、どの向きの端でも、その先まで続ける
  if (hasSea) return Array.from(ring, (value, i) => (i % 2 === 0 ? (value <= left + 1.5 ? left - FAR : value >= right - 1.5 ? right + FAR : value) : value <= top + 1.5 ? top - FAR : value >= bottom - 1.5 ? bottom + FAR : value));
  return Array.from(ring, (value, i) => (i % 2 === 0 ? (value <= left + 1.5 ? left - FAR : value) : value >= bottom - 1.5 ? bottom + FAR : value));
}

/** 水際の線。湖と川の境目のように、水面どうしが接する辺には引かない。 */
function shoreLines(map: CityMap): Point[][] {
  const segments = new Map<string, Point[] | null>();
  const { left, top, right, bottom } = map.scenery;
  const isEdge = ({ x, y }: Point) => x <= left + 1.5 || x >= right - 1.5 || y <= top + 1.5 || y >= bottom - 1.5;
  for (const ring of map.water.flat()) {
    const points = pointsOf(ring);
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length]!;
      if (isEdge(a) && isEdge(b)) return;
      const key = a.x < b.x || (a.x === b.x && a.y < b.y) ? `${a.x},${a.y},${b.x},${b.y}` : `${b.x},${b.y},${a.x},${a.y}`;
      segments.set(key, segments.has(key) ? null : [a, b]);
    });
  }
  return [...segments.values()].filter((segment) => segment !== null);
}

/** 緑地の中に散らした木。道、建物、水面の上と、起動基地とベンチのまわりには置かない。 */
function plant(map: CityMap, ground: Ground, home: Point, benches: readonly Bench[]): Tree[] {
  const spots: Tree[] = [];
  const boxes = map.buildings.map(({ ring }) => ({ ring, box: bounds(ring) }));
  const waters = map.water.flatMap(([ring]) => (ring ? [{ ring, box: bounds(ring) }] : []));
  const covers = ({ box, ring }: { box: Box; ring: Coords }, p: Point, room: number) =>
    p.x > box.left - room && p.x < box.right + room && p.y > box.top - room && p.y < box.bottom + room && isInside(p, ring);
  const cells = new Map<string, [Point, Point, number][]>();
  for (const { kind, nodes } of map.roads) {
    for (let i = 1; i < nodes.length; i++) {
      const [a, b] = [map.nodes[nodes[i - 1]!]!, map.nodes[nodes[i]!]!];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 20);
      const seen = new Set<string>();
      for (let k = 0; k <= steps; k++) seen.add(`${Math.floor((a.x + ((b.x - a.x) * k) / steps) / 40)},${Math.floor((a.y + ((b.y - a.y) * k) / steps) / 40)}`);
      for (const key of seen) cells.set(key, [...(cells.get(key) ?? []), [a, b, ROADS[kind].width / 2]]);
    }
  }
  const isOnRoad = (p: Point, room: number) => {
    const [column, row] = [Math.floor(p.x / 40), Math.floor(p.y / 40)];
    return [-1, 0, 1].some((c) => [-1, 0, 1].some((r) => cells.get(`${column + c},${row + r}`)?.some(([a, b, half]) => toSegment(p, a, b).gap < half + room)));
  };
  const seen = new Set<string>();
  map.green.forEach(([ring], which) => {
    const { left, top, right, bottom } = bounds(ring!);
    const size = 9;
    let seed = which * 1000;
    const near = boxes.filter(({ box }) => box.left < right && box.right > left && box.top < bottom && box.bottom > top);
    const pools = waters.filter(({ box }) => box.left < right && box.right > left && box.top < bottom && box.bottom > top);
    for (let y = top; y < bottom; y += size) {
      for (let x = left; x < right; x += size) {
        const at = { x: x + scatter(++seed) * size, y: y + scatter(seed + 0.5) * size };
        const radius = 1.9 + 2.4 * scatter(seed + 0.2);
        // 緑地が重なっている所で、木を二重に植えない
        const key = `${Math.floor(at.x / 6)},${Math.floor(at.y / 6)}`;
        if (scatter(seed + 0.7) < 0.22 || seen.has(key) || !isInside(at, ring!) || distance(at, home) < CLEARING) continue;
        if (near.some((building) => covers(building, at, 0)) || pools.some((pool) => covers(pool, at, 0)) || isOnRoad(at, radius * 0.55)) continue;
        if (benches.some((bench) => distance(at, bench) < radius + 1)) continue;
        seen.add(key);
        spots.push({ ...at, z: ground.at(at), radius, shade: scatter(seed + 0.9) });
      }
    }
  });
  return spots;
}

function treeGeometry(trees: readonly Tree[]): InstancedBufferGeometry {
  // 大小の葉のかたまりを重ねて、木の形にする
  const clumps = [[0, 0, 0, 1], [0.58, -0.28, 0.22, 0.66], [-0.46, -0.34, 0.42, 0.62], [-0.12, -0.30, -0.62, 0.64], [0.16, 0.62, -0.08, 0.62]] as const;
  const [ball, positions, normals] = [new IcosahedronGeometry(1, 1).getAttribute('position'), [] as number[], [] as number[]];
  for (const [dx, dy, dz, size] of clumps) {
    for (let i = 0; i < ball.count; i++) {
      positions.push(ball.getX(i) * size + dx, ball.getY(i) * size + dy, ball.getZ(i) * size + dz);
      normals.push(ball.getX(i) * 0.75 + dx * 0.6, ball.getY(i) * 0.75 + dy * 0.6 + 0.12, ball.getZ(i) * 0.75 + dz * 0.6);
    }
  }
  // 幹。地面より下へ出た分は、置くときに切りそろえる
  const leaves = positions.length / 3;
  for (let side = 0; side < 5; side++) {
    for (const [corner, height] of [[0, -1.8], [0, -0.4], [1, -0.4], [0, -1.8], [1, -0.4], [1, -1.8]] as const) {
      const angle = ((side + corner) / 5) * Math.PI * 2;
      positions.push(Math.cos(angle) * 0.075, height, Math.sin(angle) * 0.075);
      normals.push(Math.cos(angle), 0, Math.sin(angle));
    }
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute('bark', new BufferAttribute(new Float32Array(positions.length / 3).fill(1, leaves), 1));
  geometry.setAttribute('tree', new InstancedBufferAttribute(new Float32Array(trees.flatMap(({ x, y, z, radius }) => [x, z, y, radius])), 4));
  geometry.setAttribute('shade', new InstancedBufferAttribute(new Float32Array(trees.map(({ shade }) => shade)), 1));
  geometry.instanceCount = trees.length;
  return geometry;
}

/** 木の頂点を、街の座標へ移す。葉のかたまりらしく、丸い形を少しゆがめる。tree.w は、葉の広がりの半径（m）。 */
export const PLACE_TREE = `
in vec3 position; in vec4 tree; in float shade;
vec3 place() {
  float bump = 0.80 + 0.14 * hash(dot(position, vec3(3.1, 7.7, 5.3)) + shade * 31.0);
  float c = cos(shade * 40.0), s = sin(shade * 40.0);
  vec3 turned = vec3(position.x * c - position.z * s, position.y, position.x * s + position.z * c);
  vec3 at = tree.xyz + vec3(0.0, tree.w * 1.5, 0.0) + turned * vec3(1.0, 1.1 + 0.4 * shade, 1.0) * tree.w * bump;
  return vec3(at.x, max(at.y, tree.y), at.z);
}
`;

function treeMaterial(): RawShaderMaterial {
  return makeMaterial(
    `${PLACE_TREE}
    in vec3 normal; in float bark; out vec3 vAt; out vec3 vNormal; flat out vec3 vTree;
    void main() { vAt = place(); vNormal = normal; vTree = vec3(tree.y, shade, bark); gl_Position = project(vAt); }`,
    `${SOLID_LIGHT}
    in vec3 vAt; in vec3 vNormal; flat in vec3 vTree; out vec4 outColor;
    void main() {
      vec3 normal = normalize(vNormal);
      float foot = max(0.0, vAt.y - vTree.x);
      vec3 leaf = vTree.z > 0.5 ? vec3(0.105, 0.080, 0.058) : mix(vec3(0.042, 0.085, 0.050), vec3(0.080, 0.105, 0.046), vTree.y);
      float fine = 1.0 - smoothstep(0.05, 0.4, fwidth(vAt.x) + fwidth(vAt.z));
      float clump = 0.86 + fine * 0.5 * (noise(vAt.xz * 2.6 + vec2(vAt.y * 2.1, -vAt.y * 1.7)) - 0.35);
      vec3 color = leaf * clump * lightOn(vAt, normal, foot) * (0.45 + 0.55 * smoothstep(0.5, 6.0, foot));
      color += leaf * waves(vAt.xz) * 1.5;
      outColor = vec4(haze(color, vAt), 1.0);
    }`,
  );
}

/** 街灯の柱の高さ（m）。広い道ほど高い。 */
const postHeight = ({ reach, road, height }: Lamp) => height ?? (road ? 3.6 + reach * 0.13 : reach > 40 ? 5.2 : 3.2);

function postGeometry(lamps: readonly Lamp[], footOf: (point: Point) => number): InstancedBufferGeometry {
  const post = new SolidBuilder();
  post.block({ x: 0, y: 0, z: 0 }, [0.07, 0.07], 1, { color: 0x8a94a0 });
  post.block({ x: 0, y: 0, z: 0.975 }, [0.26, 0.26], 0.05, { color: 0x9aa4b0 });
  return repeated(post, 'post', lamps.map((lamp) => [lamp.x, footOf(lamp), lamp.y, postHeight(lamp)]));
}

/** 同じ立体を並べる。spots の4つの値は、name の名前で place に渡る。 */
function repeated(solid: SolidBuilder, name: string, spots: readonly (readonly [number, number, number, number])[]): InstancedBufferGeometry {
  const base = solid.done();
  const geometry = new InstancedBufferGeometry();
  for (const part of ['position', 'normal', 'paint']) geometry.setAttribute(part, base.getAttribute(part));
  geometry.setIndex(base.getIndex());
  geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(spots.flat()), 4));
  geometry.instanceCount = spots.length;
  return geometry;
}

const PLACE_POST = `
in vec4 post;
void place(inout vec3 at, inout vec3 facing) {
  floorAt = post.y;
  // 遠くて1画素にも満たない柱は、描かない
  at = 0.14 * pixelsAt(post.xyz) < 0.3 ? vec3(0.0, -1e5, 0.0) : post.xyz + vec3(at.x, at.y * post.w, at.z);
}
`;

/** 空のベンチ。座る人が -y（北）を向く形に組み立ててから、それぞれの向きへ回す。 */
function benchGeometry(benches: readonly Bench[], ground: Ground): InstancedBufferGeometry {
  const [wood, metal] = [{ color: 0xa08a6c }, { color: 0x59606a }];
  const bench = new SolidBuilder();
  for (const x of [-0.62, 0.62]) {
    bench.block({ x, y: 0, z: 0 }, [0.04, 0.2], 0.4, metal);
    bench.block({ x, y: 0.21, z: 0 }, [0.04, 0.03], 0.86, metal);
  }
  for (const y of [-0.15, 0, 0.15]) bench.block({ x: 0, y, z: 0.4 }, [0.85, 0.062], 0.045, wood);
  for (const z of [0.54, 0.71]) bench.block({ x: 0, y: 0.165, z }, [0.85, 0.02], 0.13, wood);
  return repeated(bench, 'bench', benches.map((spot) => [spot.x, ground.at(spot), spot.y, Math.atan2(spot.face.x, -spot.face.y)]));
}

const PLACE_BENCH = `
in vec4 bench;
void place(inout vec3 at, inout vec3 facing) {
  float c = cos(bench.w), s = sin(bench.w);
  mat3 turn = mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
  floorAt = bench.y;
  at = 1.7 * pixelsAt(bench.xyz) < 1.5 ? vec3(0.0, -1e5, 0.0) : bench.xyz + turn * at;
  facing = turn * facing;
}
`;

/** 城山の起伏。平らな地面の上に、緑の山を重ねる。 */
function hillGeometry(ground: Ground): BufferGeometry {
  const step = 4.5;
  const [columns, rows] = [Math.round((ground.right - ground.left) / step), Math.round((ground.bottom - ground.top) / step)];
  const positions: number[] = [];
  const index: number[] = [];
  const number = new Map<number, number>();
  const at = (c: number, r: number) => ({ x: ground.left + c * step, y: ground.top + r * step });
  const height = (c: number, r: number) => ground.at(at(Math.min(columns - 0.01, Math.max(0.01, c)), Math.min(rows - 0.01, Math.max(0.01, r))));
  const vertex = (c: number, r: number) => {
    const key = r * (columns + 1) + c;
    const known = number.get(key);
    if (known !== undefined) return known;
    const { x, y } = at(c, r);
    number.set(key, positions.length / 3);
    positions.push(x, height(c, r), y);
    return positions.length / 3 - 1;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const corners = [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]] as const;
      if (corners.every(([i, k]) => height(i, k) < 0.05)) continue;
      const [a, b, d, e] = corners.map(([i, k]) => vertex(i, k)) as [number, number, number, number];
      index.push(a, d, b, a, e, d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function hillMaterial(): RawShaderMaterial {
  return makeMaterial(
    `in vec3 position; in vec3 normal; out vec3 vAt; out vec3 vNormal;
    void main() { vAt = position; vNormal = normal; gl_Position = project(position); }`,
    `${SOLID_LIGHT}
    in vec3 vAt; in vec3 vNormal; out vec4 outColor;
    void main() {
      vec3 normal = normalize(vNormal);
      vec3 grass = mix(vec3(0.050, 0.072, 0.046), vec3(0.075, 0.082, 0.056), noise(vAt.xz * 0.12));
      vec2 open = openness(vAt.xz);
      vec4 town = townLight(vAt.xz, 0.0);
      vec3 light = (MOONLIGHT * max(0.0, dot(normal, uMoon)) * mix(1.0, open.x, 0.7) + SKYLIGHT * open.y) * dimmed(town.rgb) + town.rgb * 0.62;
      vec3 color = grass * light + ownedTint(town.a) * 0.014 * mix(1.0, 3.4, uFar) + waves(vAt.xz) * 0.16;
      outColor = vec4(haze(color, vAt), 1.0);
    }`,
    { side: 2 },
  );
}

/** 弧を描く橋の、路面、欄干、橋脚 */
function bridgeGeometry(bridges: Bridges): BufferGeometry | null {
  const builder = new SolidBuilder();
  const [deck, stone, rail] = [{ color: 0x7d838b }, { color: 0x8b9096 }, { color: 0x9aa2ab }];
  for (const arch of bridges.arches) {
    for (const { road, line } of arch.roads) {
      const half = ROADS[road.kind].width / 2 + 0.8;
      const points = subdivide(line, 7);
      const edges = points.map((p, i) => {
        const [a, b] = [points[Math.max(0, i - 1)]!, points[Math.min(points.length - 1, i + 1)]!];
        const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const [nx, ny] = [(-(b.y - a.y) / length) * half, ((b.x - a.x) / length) * half];
        return { height: bridges.heightOn(arch, p) + 0.12, sides: [{ x: p.x + nx, y: p.y + ny }, { x: p.x - nx, y: p.y - ny }] as const };
      });
      edges.slice(1).forEach((to, i) => {
        const from = edges[i]!;
        const [a, b] = [from.sides, to.sides];
        builder.face([[a[0].x, from.height, a[0].y], [b[0].x, to.height, b[0].y], [b[1].x, to.height, b[1].y], [a[1].x, from.height, a[1].y]], deck);
        for (const k of [0, 1] as const) {
          builder.face([[a[k].x, from.height - 1.3, a[k].y], [a[k].x, from.height, a[k].y], [b[k].x, to.height, b[k].y], [b[k].x, to.height - 1.3, b[k].y]], stone);
          builder.face([[a[k].x, from.height + 0.72, a[k].y], [a[k].x, from.height + 1.02, a[k].y], [b[k].x, to.height + 1.02, b[k].y], [b[k].x, to.height + 0.72, b[k].y]], rail);
        }
      });
      const angle = Math.atan2(arch.u.y, arch.u.x);
      const count = Math.max(1, Math.round(arch.length / 34));
      for (let i = 1; i < count; i++) {
        const at = points[Math.round((points.length - 1) * (i / count))]!;
        const height = bridges.heightOn(arch, at) - 1;
        if (height > 0.5) builder.block({ x: at.x, y: at.y, z: 0, angle }, [1.1, half * 0.72], height, stone);
      }
    }
  }
  return builder.isEmpty ? null : builder.done();
}

export function buildScenery(map: CityMap, ground: Ground, bridges: Bridges, lamps: readonly Lamp[], home: Point): Scenery {
  const { scenery } = map;
  const base = new FlatBuilder();
  base.box({ left: scenery.left - FAR, top: scenery.top - FAR, right: scenery.right + FAR, bottom: scenery.bottom + FAR }, COLORS.lot, KIND.lot);
  for (const shape of map.green) base.area(shape, COLORS.green, KIND.green);

  const water = new FlatBuilder();
  for (const shape of map.water) water.area(shape.map((ring) => stretched(ring, scenery, map.hasSea)), 0, 0);

  const flat = new FlatBuilder();
  const steep = new FlatBuilder((point) => ground.at(point) + 0.12);
  for (const line of shoreLines(map)) flat.strip({ line, width: 1.3, minWidth: 0.9, color: COLORS.shore }, KIND.shore);
  const roads: { strip: Strip; width: number }[] = [
    ...map.outerRoads.map(({ kind, line }) => ({ strip: { line: pointsOf(line), ...ROADS[kind] }, width: ROADS[kind].width })),
    ...map.roads.filter((road) => !road.isHidden && !bridges.isRaised(road)).map((road) => ({
      strip: { line: road.nodes.map((n) => map.nodes[n]!), ...ROADS[road.kind], square: road.isBridge }, width: ROADS[road.kind].width,
    })),
  ].sort((a, b) => a.width - b.width);
  for (const { strip } of roads) {
    flat.strip(strip, KIND.road);
    // 城山の道は、起伏に沿わせて、山の上にもう一度描く
    if (strip.line.some((point) => ground.at(point) > 0.05)) steep.strip({ ...strip, line: subdivide(strip.line, 3) }, KIND.road);
  }
  for (const line of map.rails) flat.strip({ line: pointsOf(line), width: 3.6, minWidth: 0.8, color: COLORS.ballast, square: true }, KIND.rail);
  for (const line of map.rails) {
    const points = pointsOf(line);
    for (const side of [-0.55, 0.55]) flat.strip({ line: beside(points, side), width: 0.13, minWidth: 0.35, color: COLORS.rail, square: true }, KIND.rail);
  }

  const painted = { depthTest: false, depthWrite: false, side: 2 as const };
  const groundMaterial = makeMaterial(FLAT_VERTEX, GROUND_FRAGMENT, painted);
  const reflection = { value: null as Texture | null };
  const waterMaterial = makeMaterial(FLAT_VERTEX, WATER_FRAGMENT, { ...painted, uniforms: { uReflection: reflection } });
  const steepMaterial = makeMaterial(FLAT_VERTEX, GROUND_FRAGMENT, { side: 2, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });

  const benches = benchesIn(map);
  const trees = treeGeometry(plant(map, ground, home, benches));
  const treeMesh = still(new Mesh(trees, treeMaterial()), ORDER.solids);
  const hill = still(new Mesh(hillGeometry(ground), hillMaterial()), ORDER.hill);
  const footOf = (point: Point) => Math.max(ground.at(point), bridges.at(point));
  const posts = still(new Mesh(postGeometry(lamps, footOf), solidMaterial({ place: PLACE_POST })), ORDER.solids);
  const seats = still(new Mesh(benchGeometry(benches, ground), solidMaterial({ place: PLACE_BENCH })), ORDER.solids);
  const arches = bridgeGeometry(bridges);
  const bridgeMeshes = arches ? [still(new Mesh(arches, solidMaterial()), ORDER.solids)] : [];
  return {
    meshes: [
      still(new Mesh(flatGeometry(base.done()), groundMaterial), ORDER.ground),
      still(new Mesh(flatGeometry(water.done()), waterMaterial), ORDER.water),
      still(new Mesh(flatGeometry(flat.done()), groundMaterial), ORDER.roads),
      hill,
      ...(steep.isEmpty ? [] : [still(new Mesh(flatGeometry(steep.done()), steepMaterial), ORDER.hillRoads)]),
      treeMesh, posts, seats, ...bridgeMeshes,
    ],
    mirrored: [hill, treeMesh, posts, ...bridgeMeshes],
    trees,
    bulbs: lamps.map((lamp) => ({ x: lamp.x, y: lamp.y, z: footOf(lamp) + postHeight(lamp) - 0.05 })),
    setReflection: (texture) => (reflection.value = texture),
  };
}

/** 線を、進む向きに対して右へ side メートルずらす。 */
function beside(line: readonly Point[], side: number): Point[] {
  return line.map((p, i) => {
    const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: p.x - ((b.y - a.y) / length) * side, y: p.y + ((b.x - a.x) / length) * side };
  });
}
