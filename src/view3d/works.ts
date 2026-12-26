// 作業所と、強化した店の、夜の目印。作業所の屋根には赤い灯のついたクレーンが立ち、店には色の看板と提灯の明かりが入る。
// どれも数が少なく、めったに変わらないので、変わるたびに全部を作り直す。

import { BufferAttribute, BufferGeometry, Group, Mesh, type RawShaderMaterial } from 'three';
import { bounds, distance, isInside, toSegment, type Coords, type Point } from '../core/geo.ts';
import { sizeOf, type Size } from '../core/repair/job.ts';
import type { Town } from '../core/town.ts';
import type { Front, Level, WorksShown } from '../core/works.ts';
import { SIGN_COLORS, lightOf, signOf } from '../view/shop-signs.ts';
import type { Point3 } from './camera3.ts';
import { makeMaterial } from './glsl.ts';
import { makeCrane } from './landmarks.ts';
import { SPIN, solidMaterial } from './solid.ts';
import { Sparks, type Spark } from './sparks.ts';
import { QUAD_INDEX, still } from './town-light.ts';

/** 戸口の立つ所から、壁までの距離（m） */
const TO_WALL = 1.5;
/** クレーンの大きさの倍率 */
const CRANE: Readonly<Record<Size, number>> = { small: 0.8, medium: 1.1, large: 1.6 };
/** 看板の幅、いちばん低い高さと高い高さ（m） */
const BOARD = { 2: { wide: 0.9, least: 1.7, most: 3.4 }, 3: { wide: 1.2, least: 2.6, most: 6.8 }, 4: { wide: 1.4, least: 3.1, most: 8.4 }, 5: { wide: 1.6, least: 3.6, most: 10 } } as const;
/** クレーンの腕に付けられる、投光器の数 */
const FLOODS = 4;
/** 看板の字1つ分の高さと、看板の厚み、壁との隙間（m） */
const LETTER = 0.85;
const THICK = 0.18;
const GAP = 0.12;
/** 提灯の間と、戸口から左右へ並べる長さ（m） */
const LANTERNS = { every: 1.35, reach: 4.8 };
const LANTERN_LIGHT = [5.2, 1.35, 0.38] as const;
const RED = [4.6, 0.34, 0.16] as const;
const FLOOD = [2.3, 3.0, 3.6] as const;

export interface WorksParts {
  readonly town: Town;
  /** 建物の足元と、壁の上の縁の高さ（m） */
  spanOf(building: number): { bottom: number; top: number };
  /** 屋上にある、機械室や水槽の輪郭 */
  roofBoxesOf(building: number): Coords[];
  readonly order: { solids: number; sparks: number };
  /** 水面に映すものを分ける層 */
  readonly mirrored: number;
}

/** 壁から道へ張り出した、縦長の看板 */
interface Board {
  /** 壁に付く側の、下の端 */
  readonly foot: Point3;
  readonly out: Point;
  readonly wide: number;
  readonly tall: number;
  readonly color: readonly [number, number, number];
  readonly luck: number;
  /** 明かりが入る時刻（秒） */
  readonly at: number;
}

export class WorksLights {
  readonly group = new Group();
  private readonly parts: WorksParts;
  private cranes: { building: number; height: number; spin: number[]; yaw: number }[] = [];
  /** 見せている Lv. と、それに変わった時刻（秒） */
  private readonly since = new Map<number, { level: Level; at: number }>();

  constructor(parts: WorksParts) {
    this.parts = parts;
  }

  /** 描き直す。前に描いたときから変わった分は、now からともる。 */
  show({ workshops, shops }: WorksShown, now: number): void {
    for (const { building, level } of [...workshops, ...shops]) if (this.since.get(building)?.level !== level) this.since.set(building, { level, at: now });
    for (const mesh of this.group.children as Mesh[]) {
      mesh.geometry.dispose();
      (mesh.material as RawShaderMaterial).dispose();
    }
    this.group.clear();
    this.cranes = [];
    const { solids, sparks } = this.parts.order;
    const lights: (Spark & { at: number })[] = [];
    const boards: Board[] = [];
    for (const front of workshops) this.group.add(this.crane(front, lights));
    for (const front of shops) boards.push(this.board(front, lights));
    if (boards.length > 0) this.group.add(still(new Mesh(boardGeometry(boards), makeMaterial(BOARD_VERTEX, BOARD_FRAGMENT, { side: 2 })), solids));
    if (lights.length > 0) {
      const dots = new Sparks(lights, sparks);
      dots.light((i) => lights[i]!.at);
      this.group.add(dots.mesh);
    }
    for (const mesh of this.group.children) mesh.layers.enable(this.parts.mirrored);
  }

  /** 屋根から、クレーンのいちばん上の灯りまでの高さ（m）。作業所でなければ 0。 */
  craneOf(building: number): number {
    return this.cranes.find((crane) => crane.building === building)?.height ?? 0;
  }

  /** クレーンの腕を、ゆっくり左右へ振る。 */
  turn(time: number, isCalm: boolean): void {
    for (const { spin, yaw } of this.cranes) spin[3] = yaw + (isCalm ? 0 : 0.75 * Math.sin(time * 0.21 + yaw * 3));
  }

  /** 作業所の屋根に立つクレーン。Lv. が上がると背が高くなり、投光器もふえる。 */
  private crane({ building, level, door }: Front, lights: (Spark & { at: number })[]): Mesh {
    const { town, spanOf, roofBoxesOf } = this.parts;
    const { ring, area } = town.buildings[building]!;
    const { bottom, top } = spanOf(building);
    const at = this.since.get(building)!.at;
    const scale = CRANE[sizeOf(area)] * (1 + 0.16 * (level - 1));
    const { geometry, height } = makeCrane(scale, Math.min(level, FLOODS));
    const { x, y } = deepestIn(ring, roofBoxesOf(building));
    const yaw = Math.atan2(door.out.y, door.out.x);
    const spin = [x, top, y, yaw];
    this.cranes.push({ building, height, spin, yaw });
    lights.push({ x, y, z: top + height + 0.25, size: 0.62, minSize: 2.2, color: RED, blink: 2.6, at });
    lights.push({ x, y, z: top + height * 0.72, size: 0.75 * scale, minSize: 1.7, color: FLOOD, at });
    return still(new Mesh(geometry, solidMaterial({ place: SPIN, uniforms: { uSpin: { value: spin }, uFoot: { value: bottom }, uLitAt: { value: at } } })), this.parts.order.solids);
  }

  /** 店の戸口の上へ、看板を張り出す。Lv.3 からは、軒に提灯も並べる。 */
  private board({ building, level, door }: Front, lights: (Spark & { at: number })[]): Board {
    const { town, spanOf } = this.parts;
    const { id, ring } = town.buildings[building]!;
    const { bottom, top } = spanOf(building);
    const { wide, least, most } = BOARD[level === 1 ? 2 : level];
    const at = this.since.get(building)!.at;
    const sign = signOf(id);
    const color = lightOf(SIGN_COLORS[sign]!, 3.4);
    const wall = { x: door.x - door.out.x * TO_WALL, y: door.y - door.out.y * TO_WALL };
    const height = top - bottom;
    const low = Math.min(2.8, height * 0.6);
    const tall = Math.min(most, Math.max(least, height - low + (level >= 3 ? 0.9 + 0.7 * (level - 3) : 0.3)));
    const middle = { x: wall.x + door.out.x * (GAP + wide / 2), y: wall.y + door.out.y * (GAP + wide / 2), z: bottom + low + tall / 2 };
    lights.push({ ...middle, size: 0.8 + 0.12 * tall, minSize: level >= 3 ? 2.1 + 0.3 * (level - 3) : 1.6, color: lightOf(SIGN_COLORS[sign]!, level >= 3 ? 3.2 : 2.3), at });
    if (level >= 3) for (const spot of eaves(ring, wall, door.out)) lights.push({ ...spot, z: bottom + Math.min(2.5, height * 0.52), size: 0.34, minSize: 1.15, color: LANTERN_LIGHT, at });
    return { foot: { ...wall, z: bottom + low }, out: door.out, wide, tall, color, luck: (building % 89) + 0.31, at };
  }
}

/** 戸口のある壁に沿って、軒下に提灯を下げる所 */
function eaves(ring: Coords, wall: Point, out: Point): Point[] {
  const edges = Array.from({ length: ring.length / 2 }, (_, i) => {
    const next = (2 * i + 2) % ring.length;
    const [a, b] = [{ x: ring[2 * i]!, y: ring[2 * i + 1]! }, { x: ring[next]!, y: ring[next + 1]! }];
    return { a, b, ...toSegment(wall, a, b) };
  });
  const { a, b, ratio } = edges.reduce((best, edge) => (edge.gap < best.gap ? edge : best));
  const length = distance(a, b);
  const [from, until] = [Math.max(0.4, ratio * length - LANTERNS.reach), Math.min(length - 0.4, ratio * length + LANTERNS.reach)];
  const count = Math.max(1, Math.floor((until - from) / LANTERNS.every) + 1);
  return Array.from({ length: count }, (_, i) => {
    const t = (from + (count === 1 ? (until - from) / 2 : ((until - from) * i) / (count - 1))) / length;
    return { x: a.x + (b.x - a.x) * t + out.x * 0.5, y: a.y + (b.y - a.y) * t + out.y * 0.5 };
  });
}

/** 壁からも、屋上にある boxes からもいちばん離れた、建物の内側の点。へこんだ形の建物でも、屋根の上に立てられる。 */
export function deepestIn(ring: Coords, boxes: readonly Coords[] = []): Point {
  const STEPS = 14;
  const { left, top, right, bottom } = bounds(ring);
  let best = { x: (left + right) / 2, y: (top + bottom) / 2, gap: -1 };
  for (let row = 0; row < STEPS; row++) {
    for (let column = 0; column < STEPS; column++) {
      const spot = { x: left + ((column + 0.5) / STEPS) * (right - left), y: top + ((row + 0.5) / STEPS) * (bottom - top) };
      if (!isInside(spot, ring) || boxes.some((box) => isInside(spot, box))) continue;
      const gap = Math.min(...[ring, ...boxes].map((line) => gapTo(spot, line)));
      if (gap > best.gap) best = { ...spot, gap };
    }
  }
  return best;
}

/** 輪までのいちばん短い距離（m） */
function gapTo(spot: Point, ring: Coords): number {
  let gap = Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const next = (i + 2) % ring.length;
    gap = Math.min(gap, toSegment(spot, { x: ring[i]!, y: ring[i + 1]! }, { x: ring[next]!, y: ring[next + 1]! }).gap);
  }
  return gap;
}

const BOARD_VERTEX = `
in vec3 position; in vec3 tint; in vec4 look;
out vec3 vAt; out vec2 vUv; flat out vec3 vTint; flat out float vLuck; flat out float vOn;
void main() {
  // look は、横の位置、下から数えた字の数、ばらつき、明かりが入る時刻
  float passed = uTime - look.w;
  // 明かりが入るときに、少しだけまたたく
  float flicker = passed < 0.7 && uCalm < 0.5 ? step(0.45, hash(floor(passed * 14.0) + look.z)) : 1.0;
  vOn = passed > 0.0 ? min(1.0, passed * 5.0) * flicker * (1.0 + 1.6 * (1.0 - uCalm) * exp(-passed * 1.6)) : 0.0;
  vAt = position; vUv = look.xy; vTint = tint; vLuck = look.z;
  gl_Position = project(position);
}
`;

const BOARD_FRAGMENT = `
in vec3 vAt; in vec2 vUv; flat in vec3 vTint; flat in float vLuck; flat in float vOn;
out vec4 outColor;
void main() {
  // 縦に並んだ、字のような白い模様。小さく見えるときは、色だけにする
  vec2 at = vec2(vUv.x, fract(vUv.y));
  vec2 part = floor((at - vec2(0.2, 0.16)) / vec2(0.6, 0.68) * 5.0);
  bool isInside = part.x >= 0.0 && part.x < 5.0 && part.y >= 0.0 && part.y < 5.0;
  float key = vLuck + floor(vUv.y) * 7.7;
  float ink = isInside && (hash(key + part.x * 3.1) < 0.45 || hash(key + 5.0 + part.y * 4.3) < 0.45) ? 1.0 : 0.0;
  float shown = vUv.x < 0.0 ? 0.0 : 1.0 - smoothstep(0.05, 0.16, fwidth(vUv.y));
  float rim = vUv.x < 0.0 ? 0.0 : smoothstep(0.06, 0.02, min(vUv.x, 1.0 - vUv.x));
  vec3 lit = mix(vTint, mix(vTint * 0.75, vec3(4.2, 4.0, 3.6), max(ink, rim * 0.6)), shown);
  outColor = vec4(haze(lit * vOn + vec3(0.012, 0.014, 0.018), vAt), 1.0);
}
`;

function boardGeometry(boards: readonly Board[]): BufferGeometry {
  const [position, tint, look, index]: [number[], number[], number[], number[]] = [[], [], [], []];
  for (const { foot, out, wide, tall, color, luck, at } of boards) {
    const letters = Math.max(1, Math.round(tall / LETTER));
    const aside = { x: -out.y * (THICK / 2), y: out.x * (THICK / 2) };
    /** 壁から far だけ離れた、side の側の、高さ h の角 */
    const corner = (far: number, side: number, h: number) => [foot.x + out.x * far + aside.x * side, foot.z + h, foot.y + out.y * far + aside.y * side] as const;
    const [near, end] = [GAP, GAP + wide];
    const face = (corners: readonly (readonly [number, number, number])[], shade: number, hasLetters: boolean) => {
      const first = position.length / 3;
      corners.forEach((spot, i) => {
        position.push(...spot);
        tint.push(...color.map((part) => part * shade));
        look.push(hasLetters ? (i === 1 || i === 2 ? 1 : 0) : -1, i > 1 ? letters : 0, luck, at);
      });
      index.push(...QUAD_INDEX.map((k) => first + k));
    };
    face([corner(near, 1, 0), corner(end, 1, 0), corner(end, 1, tall), corner(near, 1, tall)], 1, true);
    face([corner(end, -1, 0), corner(near, -1, 0), corner(near, -1, tall), corner(end, -1, tall)], 1, true);
    face([corner(end, 1, 0), corner(end, -1, 0), corner(end, -1, tall), corner(end, 1, tall)], 0.7, false);
    face([corner(near, -1, 0), corner(near, 1, 0), corner(near, 1, tall), corner(near, -1, tall)], 0.35, false);
    face([corner(near, 1, tall), corner(end, 1, tall), corner(end, -1, tall), corner(near, -1, tall)], 0.45, false);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('tint', new BufferAttribute(new Float32Array(tint), 3));
  geometry.setAttribute('look', new BufferAttribute(new Float32Array(look), 4));
  geometry.setIndex(index);
  return geometry;
}
