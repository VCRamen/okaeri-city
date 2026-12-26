// 小さな仲間ロボットたち。直した家の前に立ち、頼まれると走って行って働く。同じ立体を、1回でまとめて描く。

import { BufferAttribute, DynamicDrawUsage, GreaterDepth, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type BufferGeometry } from 'three';
import type { Point } from '../core/geo.ts';
import type { Doing, Figure } from '../core/mates.ts';
import type { Camera3 } from './camera3.ts';
import { BLENDS, makeMaterial } from './glsl.ts';
import { makeHelper } from './landmarks.ts';
import { solidMaterial } from './solid.ts';
import { QUAD_INDEX, still } from './town-light.ts';

/** 一度に描く数の上限 */
const MOST = 384;
/** 実際の高さ（m） */
const HEIGHT = 1.3;
/** 引いて見ても保つ、画面での高さ（ピクセル）。頼まれて動いている仲間は、街を引いて見ても、光の点として残る。 */
const BUSY = { near: 25, far: 7 };
const IDLE = 17;
/** 家の前に立つ仲間が見え始める縮尺と、はっきり見える縮尺 */
export const IDLE_FROM = 2.2;
const IDLE_FULL = 4.2;
/** 働いている仲間1体の手元から、一度に飛ぶ火花の数 */
const SPARKS = 8;
/** 動きごとの、灯りの種類。0 は灯りなし、1 は持って走る灯り、2 は働く手元の光と火花。3 も同じ光で、休み休み光る。 */
const LAMPS: Readonly<Record<Doing, number>> = { stand: 0, wake: 1, run: 1, cheer: 1, work: 2, weld: 3 };

const PLACE = `
in vec4 spot; in vec4 pose;
/** spot は位置と向き。pose は、大きさ、足元からの高さ、灯りの種類、ばらつき。 */
vec3 stand(vec3 at) {
  float idle = pose.z < 0.5 ? 1.0 - uCalm : 0.0;
  float turn = spot.w + idle * 0.32 * sin(uTime * 0.7 + pose.w * 40.0) * smoothstep(0.1, 0.6, sin(uTime * 0.31 + pose.w * 17.0));
  float c = cos(turn), s = sin(turn);
  return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c) * at;
}
`;

const GLOW_VERTEX = `
in vec3 corner; ${PLACE}
/** corner.z は、0 なら灯り、1 からは火花の番号 */
out vec2 vAt; flat out vec3 vTint;
void main() {
  bool isWork = pose.z > 1.5;
  // 走る間はアンテナの先に、働く間は手元に置く
  vec3 ahead = vec3(sin(spot.w), 0.0, -cos(spot.w));
  vec3 center = spot.xyz + vec3(0.0, pose.y, 0.0) + (isWork ? ahead * 0.52 + vec3(0.0, 0.4, 0.0) : vec3(0.0, 0.94, 0.0)) * pose.x;
  float tall = pose.x * pixelsAt(center);
  // 働いている間は、溶接のように、ちらちらと白く光る
  float flicker = uCalm > 0.5 ? 0.6 : 0.25 + 0.95 * step(0.42, hash(floor(uTime * 21.0) + pose.w * 71.0));
  // 作業所では、少し溶接しては手を止める
  bool rests = pose.z > 2.5 && uCalm < 0.5 && fract(uTime / 3.8 + pose.w * 5.0) > 0.55;
  vTint = isWork ? vec3(2.0, 2.3, 2.6) * flicker : vec3(1.5, 0.86, 0.36);
  // 近くでは体を隠さないように弱く、引いた景色では街灯に埋もれないように強くする
  vTint *= mix(1.0, 3.4, 1.0 - smoothstep(9.0, 20.0, tall));
  float radius = max(tall * (isWork ? 0.72 : 0.5), isWork ? 4.8 : 3.8);
  bool isOn = pose.z > 0.5 && !rests;
  if (corner.z > 0.5) {
    // 火花は、手元からはねて、落ちながら消える
    float seed = corner.z * 7.13 + pose.w * 97.0;
    float turns = uTime * (1.5 + hash(seed)) + hash(seed + 3.0);
    float life = fract(turns), luck = seed + floor(turns);
    vec3 toss = vec3(hash(luck) - 0.5, 0.35 + 0.9 * hash(luck + 1.0), hash(luck + 2.0) - 0.5) * 3.2 - ahead * 0.9;
    center += toss * life * pose.x;
    center.y = max(spot.y + 0.06, center.y - 3.4 * life * life * pose.x);
    isOn = isWork && !rests && uCalm < 0.5 && tall > 9.0;
    vTint = vec3(6.0, 3.6, 1.5) * (1.0 - life);
    radius = max(1.8, tall * 0.1);
  }
  vAt = corner.xy;
  vec4 clip = project(center + normalize(uEye - center) * pose.x * 0.6);
  clip.xy += corner.xy * radius * 2.0 / uSize * clip.w;
  gl_Position = isOn && clip.w > 0.5 ? clip : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const GLOW_FRAGMENT = `
in vec2 vAt; flat in vec3 vTint; out vec4 outColor;
void main() {
  float gap = dot(vAt, vAt);
  if (gap > 1.0) discard;
  outColor = vec4(vTint * (0.9 * exp(-gap * 14.0) + 0.11 * (1.0 - gap) * (1.0 - gap)), 0.0);
}
`;

export class Crowd {
  readonly meshes: Mesh[];
  private readonly spots = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage);
  private readonly poses = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage);
  private readonly shapes: InstancedBufferGeometry[];

  constructor(order: { solids: number; sparks: number }) {
    const body = this.repeated(makeHelper());
    const glow = lights();
    this.shapes = [body, glow];
    for (const shape of this.shapes) {
      shape.setAttribute('spot', this.spots);
      shape.setAttribute('pose', this.poses);
      shape.instanceCount = 0;
    }
    const ghost = makeMaterial(
      `in vec3 position; ${PLACE}
      void main() { gl_Position = pose.z > 0.5 ? project(spot.xyz + vec3(0.0, pose.y, 0.0) + stand(position) * pose.x) : vec4(2.0, 2.0, 2.0, 1.0); }`,
      `out vec4 outColor; void main() { outColor = vec4(0.075, 0.05, 0.024, 0.0); }`,
      { ...BLENDS.add, transparent: false, depthFunc: GreaterDepth },
    );
    const solid = solidMaterial({
      place: `${PLACE}
      void place(inout vec3 at, inout vec3 facing) {
        floorAt = spot.y;
        at = spot.xyz + vec3(0.0, pose.y, 0.0) + stand(at) * pose.x;
        facing = stand(facing);
      }`,
      // 自分の灯りで、体が少し明るい
      flood: 'color += albedo * vec3(0.23, 0.20, 0.16) * (0.55 + 0.45 * normal.y);',
      uniforms: { uLitAt: { value: -1000 } },
    });
    this.meshes = [
      still(new Mesh(body, ghost), order.solids + 1), still(new Mesh(body, solid), order.solids + 2),
      still(new Mesh(glow, makeMaterial(GLOW_VERTEX, GLOW_FRAGMENT, { ...BLENDS.add, side: 2 })), order.sparks),
    ];
    this.show(0);
  }

  /** 仲間を、いまいる所に置く。heightAt は、その点の地面の高さ（m）。 */
  place(figures: readonly Figure[], camera: Camera3, heightAt: (point: Point) => number, isCalm: boolean): void {
    let count = 0;
    for (const figure of figures) {
      if (count === MOST) break;
      const z = heightAt(figure);
      const size = sizeOf(figure.doing, camera.scaleAt(figure, z));
      if (size <= 0) continue;
      this.spots.setXYZW(count, figure.x, z, figure.y, Math.atan2(figure.toward.x, -figure.toward.y));
      // 同じ作業所で並んで働く仲間が、そろって光らないように、立つ所も混ぜる
      const luck = figure.doing === 'weld' ? Math.round(figure.x * 7 + figure.y * 11) : figure.home;
      this.poses.setXYZW(count, size, (isCalm ? 0.04 : liftOf(figure)) * size, LAMPS[figure.doing], (luck % 97) / 97);
      count++;
    }
    this.show(count);
    if (count === 0) return;
    for (const values of [this.spots, this.poses]) {
      values.clearUpdateRanges();
      values.addUpdateRange(0, count * 4);
      values.needsUpdate = true;
    }
  }

  private show(count: number): void {
    for (const shape of this.shapes) shape.instanceCount = count;
    for (const mesh of this.meshes) mesh.visible = count > 0;
  }

  private repeated(base: BufferGeometry): InstancedBufferGeometry {
    const geometry = new InstancedBufferGeometry();
    for (const part of ['position', 'normal', 'paint']) geometry.setAttribute(part, base.getAttribute(part));
    geometry.setIndex(base.getIndex());
    return geometry;
  }
}

/** 仲間1体の、灯りと火花を描く四角 */
function lights(): InstancedBufferGeometry {
  const corners: number[] = [];
  const index: number[] = [];
  for (let part = 0; part <= SPARKS; part++) {
    corners.push(-1, -1, part, 1, -1, part, 1, 1, part, -1, 1, part);
    index.push(...QUAD_INDEX.map((corner) => part * 4 + corner));
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('corner', new BufferAttribute(new Float32Array(corners), 3));
  geometry.setIndex(index);
  return geometry;
}

/** 体の高さ（m）。px は、そこで 1 m が画面の何ピクセルになるか。0 なら描かない。 */
function sizeOf(doing: Doing, px: number): number {
  if (px <= 0) return 0;
  if (doing !== 'stand') return Math.max(HEIGHT, (BUSY.far + (BUSY.near - BUSY.far) * Math.min(1, px / IDLE_FULL)) / px);
  const shown = Math.min(1, (px - IDLE_FROM) / (IDLE_FULL - IDLE_FROM));
  return shown > 0 ? Math.max(HEIGHT, IDLE / px) * shown : 0;
}

/** 足元が地面から浮く高さ。体の高さを1とする。 */
function liftOf({ doing, since, home }: Figure): number {
  if (doing === 'run') return 0.04 + 0.13 * Math.abs(Math.sin(since * 11 + home));
  if (doing === 'work') return 0.04 + 0.05 * Math.abs(Math.sin(since * 17 + home));
  if (doing === 'cheer') return 0.04 + 0.42 * Math.abs(Math.sin(since * Math.PI * 3.3));
  if (doing === 'wake') return 0.04 + 0.5 * Math.sin(Math.min(1, since / 0.8) * Math.PI);
  return 0.04;
}
