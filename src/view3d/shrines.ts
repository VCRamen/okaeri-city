// 神社の大仕事で、社殿から参道へ進む明かり。社殿の軒の釣灯籠、参道の石灯籠、鳥居の順にともる。
// 参道は、社殿のまわりで、建物や車道にぶつからずにいちばん長く空いている向きへ延ばす。歩く道は横切ってよい。地図のほかには、何も使わない。

import { Group, Mesh, type RawShaderMaterial } from 'three';
import { bounds, distance, isInside, toSegment, type Coords, type Point } from '../core/geo.ts';
import type { CityMap } from '../core/map-file.ts';
import type { Point3 } from './camera3.ts';
import { SolidBuilder, solidMaterial, type Paint } from './solid.ts';
import { Sparks, type Spark } from './sparks.ts';
import { still } from './town-light.ts';

/** 参道の、いちばん長い長さと、灯籠を並べられる短い長さ（m） */
const PATH = { most: 22, least: 5 };
/** 参道の両側に、灯籠を置くために空けておく幅（m） */
const HALF = 2.2;
/** 建物と車道から、これだけ手前で止める（m） */
const ROOM = { building: 1, road: 3 };
/** 歩く道の真ん中から、これより近くには灯籠を置かない（m） */
const OFF_PATH = 1.4;
const PAIRS_EVERY = 4.2;
/** 軒の釣灯籠の間（m） */
const EAVES_EVERY = 1.9;
/** 段を終えてから、ともりきるまでの時間（秒） */
const SPREAD = 1.6;
const DARK = 1e9;
const [STONE, PALE]: Paint[] = [{ color: 0x8f959b }, { color: 0xb4b8ba }];
const FIRE: Paint = { color: 0xffd08a, glow: 4 };
const PAPER: Paint = { color: 0xfff0d0, glow: 2.4 };
const LIGHT = [4.8, 2.9, 1.2] as const;

export interface Approach {
  /** 社殿の壁の前と、鳥居を立てる所 */
  readonly from: Point;
  readonly to: Point;
  /** 社殿から離れる向き（長さ1） */
  readonly out: Point;
  readonly length: number;
}

/** 社殿から延びる参道。空いている所がなければ null。 */
export function approachOf(map: CityMap, ring: Coords): Approach | null {
  const box = bounds(ring);
  const center = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  const near = <T extends { readonly box: ReturnType<typeof bounds> }>(all: readonly T[]) =>
    all.filter(({ box: own }) => own.left < box.right + 50 && own.right > box.left - 50 && own.top < box.bottom + 50 && own.bottom > box.top - 50);
  const walls = near(map.buildings.map(({ ring: own }) => ({ ring: own, box: bounds(own) }))).filter((one) => one.ring !== ring && !isSame(one.ring, ring));
  const water = near(map.water.flat().map((own) => ({ ring: own, box: bounds(own) })));
  const roads = segmentsNear(map, center, false);
  const isFree = (at: Point) => !roads.some(([a, b]) => toSegment(at, a, b).gap < ROOM.road) && !water.some(({ ring: own }) => isInside(at, own))
    && !walls.some(({ ring: own, box: wall }) => at.x > wall.left - ROOM.building && at.x < wall.right + ROOM.building && at.y > wall.top - ROOM.building && at.y < wall.bottom + ROOM.building && gapTo(at, own) < ROOM.building);
  let best: Approach | null = null;
  let widest = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const next = (i + 2) % ring.length;
    const [a, b] = [{ x: ring[i]!, y: ring[i + 1]! }, { x: ring[next]!, y: ring[next + 1]! }];
    const wide = distance(a, b);
    if (wide < 4) continue;
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const side = { x: (b.y - a.y) / wide, y: (a.x - b.x) / wide };
    const out = isInside({ x: middle.x + side.x * 0.3, y: middle.y + side.y * 0.3 }, ring) ? { x: -side.x, y: -side.y } : side;
    const at = (far: number, aside: number) => ({ x: middle.x + out.x * far - out.y * aside, y: middle.y + out.y * far + out.x * aside });
    let length = 0;
    while (length < PATH.most && [-HALF, 0, HALF].every((aside) => isFree(at(length + 1.5, aside)) && !isInside(at(length + 1.5, aside), ring))) length += 0.5;
    // 同じ長さだけ空いていれば、広い壁の前へ延ばす
    const isBetter = length > (best?.length ?? 0) || (length === best?.length && wide > widest);
    if (length < PATH.least || !isBetter) continue;
    widest = wide;
    best = { from: at(0, 0), to: at(length, 0), out, length };
  }
  return best;
}

/** 近くの道の、1本ずつの線分。isPath なら歩く道だけ、そうでなければ車道だけ。 */
const segmentsNear = (map: CityMap, center: Point, isPath: boolean) =>
  map.roads.filter(({ isHidden, kind }) => !isHidden && (kind === 'path') === isPath)
    .flatMap(({ nodes }) => nodes.slice(1).map((node, i) => [map.nodes[nodes[i]!]!, map.nodes[node]!] as const))
    .filter(([a, b]) => toSegment(center, a, b).gap < 80);

const isSame = (a: Coords, b: Coords) => a.length === b.length && a[0] === b[0] && a[1] === b[1];

function gapTo(at: Point, ring: Coords): number {
  if (isInside(at, ring)) return 0;
  let gap = Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const next = (i + 2) % ring.length;
    gap = Math.min(gap, toSegment(at, { x: ring[i]!, y: ring[i + 1]! }, { x: ring[next]!, y: ring[next + 1]! }).gap);
  }
  return gap;
}

export interface ShrineParts {
  readonly map: CityMap;
  /** 社殿の輪郭と、壁の足元と上の縁の高さ（m） */
  readonly ring: Coords;
  readonly span: { readonly bottom: number; readonly top: number };
  readonly order: { solids: number; sparks: number };
  readonly mirrored: number;
  onGround(point: Point, above?: number): Point3;
}

/** 1社分の明かり。段ごとに、ともる時刻を持つ。 */
export class ShrineLights {
  readonly group = new Group();
  private readonly times = [DARK, DARK, DARK];
  private readonly solids: { readonly stage: number; readonly after: number; readonly mesh: Mesh }[] = [];
  private readonly sparks: { readonly stage: number; readonly after: readonly number[]; readonly dots: Sparks }[] = [];
  private readonly parts: ShrineParts;

  constructor(parts: ShrineParts) {
    this.parts = parts;
    const approach = approachOf(parts.map, parts.ring);
    this.hangLanterns();
    if (approach) {
      this.placeLanterns(approach);
      this.raiseGate(approach);
    }
    for (const mesh of this.group.children) mesh.layers.enable(parts.mirrored);
    this.light();
  }

  /** 終えた段までをともす。now は、新しく終えた段がともり始める時刻。 */
  show(done: number, now: number): void {
    this.times.forEach((at, stage) => {
      if (stage < done && at >= DARK) this.times[stage] = now;
    });
    this.light();
  }

  private light(): void {
    for (const { stage, after, mesh } of this.solids) (mesh.material as RawShaderMaterial).uniforms.uLitAt!.value = this.times[stage]! + after;
    for (const { stage, after, dots } of this.sparks) dots.light((i) => this.times[stage]! + after[i]!);
  }

  private addSparks(stage: number, spots: readonly (Point3 & { readonly after: number })[], size: number): void {
    const dots = new Sparks(spots.map(({ x, y, z }): Spark => ({ x, y, z, size, minSize: 1.4, color: LIGHT })), this.parts.order.sparks);
    this.sparks.push({ stage, after: spots.map(({ after }) => after), dots });
    this.group.add(dots.mesh);
  }

  private addSolid(stage: number, after: number, builder: SolidBuilder, foot: number, flood = ''): void {
    const mesh = still(new Mesh(builder.done(), solidMaterial({ flood, uniforms: { uFoot: { value: foot } } })), this.parts.order.solids);
    this.solids.push({ stage, after, mesh });
    this.group.add(mesh);
  }

  /** 社殿の軒を、ぐるりと釣灯籠で囲む。 */
  private hangLanterns(): void {
    const { ring, span } = this.parts;
    const z = span.bottom + Math.min(3, (span.top - span.bottom) * 0.62);
    const spots: (Point3 & { after: number })[] = [];
    let far = 0;
    const whole = Array.from({ length: ring.length / 2 }, (_, i) => distance({ x: ring[2 * i]!, y: ring[2 * i + 1]! }, { x: ring[(2 * i + 2) % ring.length]!, y: ring[(2 * i + 3) % ring.length]! })).reduce((sum, one) => sum + one, 0);
    for (let i = 0; i < ring.length; i += 2) {
      const next = (i + 2) % ring.length;
      const [a, b] = [{ x: ring[i]!, y: ring[i + 1]! }, { x: ring[next]!, y: ring[next + 1]! }];
      const length = distance(a, b);
      const side = { x: (b.y - a.y) / length, y: (a.x - b.x) / length };
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const out = isInside({ x: middle.x + side.x * 0.3, y: middle.y + side.y * 0.3 }, ring) ? -0.5 : 0.5;
      const count = Math.floor(length / EAVES_EVERY);
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) / count;
        spots.push({ x: a.x + (b.x - a.x) * t + side.x * out, y: a.y + (b.y - a.y) * t + side.y * out, z, after: ((far + length * t) / whole) * SPREAD });
      }
      far += length;
    }
    if (spots.length > 0) this.addSparks(0, spots, 0.42);
  }

  /** 参道の両側に、石灯籠を並べる。社殿に近いほうからともる。 */
  private placeLanterns({ from, out, length }: Approach): void {
    const pairs = Math.max(1, Math.floor((length - 2) / PAIRS_EVERY));
    const fires: (Point3 & { after: number })[] = [];
    const paths = segmentsNear(this.parts.map, from, true);
    for (let i = 0; i < pairs; i++) {
      const far = 2 + ((length - 3.5) * i) / Math.max(1, pairs - 1);
      const after = (i / pairs) * SPREAD;
      const builder = new SolidBuilder();
      let foot = Infinity;
      for (const side of [HALF - 0.4, 0.4 - HALF]) {
        const place = { x: from.x + out.x * far - out.y * side, y: from.y + out.y * far + out.x * side };
        if (paths.some(([a, b]) => toSegment(place, a, b).gap < OFF_PATH)) continue;
        const spot = this.parts.onGround(place);
        const at = (height: number) => ({ ...spot, z: spot.z + height });
        foot = Math.min(foot, spot.z);
        builder.prism(at(-0.1), 6, 0.42, 0.36, 0.3, STONE!);
        builder.prism(at(0.2), 8, 0.15, 0.13, 0.75, PALE!);
        builder.prism(at(0.95), 6, 0.16, 0.34, 0.16, STONE!);
        builder.prism(at(1.11), 6, 0.23, 0.23, 0.32, FIRE, STONE!);
        builder.prism(at(1.43), 6, 0.47, 0.1, 0.27, STONE!);
        builder.prism(at(1.7), 8, 0.09, 0, 0.17, PALE!);
        fires.push({ ...at(1.27), after });
      }
      if (foot < Infinity) this.addSolid(1, after, builder, foot);
    }
    if (fires.length > 0) this.addSparks(1, fires, 0.6);
  }

  /** 参道の端に、鳥居を立てる。足元からの光で浮かび上がる。 */
  private raiseGate({ to, out }: Approach): void {
    const ground = this.parts.onGround(to);
    const angle = Math.atan2(out.y, out.x) + Math.PI / 2;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const at = (across: number, height: number) => ({ x: to.x + across * cos, y: to.y + across * sin, z: ground.z + height, angle });
    const builder = new SolidBuilder();
    for (const side of [1.75, -1.75]) builder.block(at(side, -0.3), [0.24, 0.24], 4.1, PALE!, [0.2, 0.2]);
    builder.block(at(0, 2.75), [2.2, 0.13], 0.3, PALE!);
    builder.block(at(0, 3.05), [0.16, 0.12], 0.72, PALE!);
    builder.block(at(0, 3.77), [2.5, 0.2], 0.26, STONE!, [2.6, 0.22]);
    builder.block(at(0, 4.03), [2.7, 0.27], 0.28, PALE!, [2.9, 0.3]);
    // 貫に下げた、紙の飾りの白さが、ともったあとに浮かぶ
    for (const across of [-1.1, -0.37, 0.37, 1.1]) builder.block(at(across, 2.3), [0.09, 0.03], 0.42, PAPER);
    this.addSolid(2, 0.3, builder, ground.z, 'color += albedo * vec3(1.0, 0.76, 0.48) * on * (0.35 + 0.65 * (1.0 - max(0.0, normal.y))) * (1.9 * exp(-vFoot / 3.2) + 0.35);');
    this.addSparks(2, [2.3, -2.3].map((side) => ({ ...at(side, 0.35), after: 0.2 })), 0.7);
  }
}
