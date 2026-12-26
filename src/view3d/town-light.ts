// 街の明かりを上から見た地図。直した家の窓から道へこぼれる光、街灯の光、取った一角の色を、1枚の絵にまとめて描いておく。
// 地面も壁も屋根も木も、この絵から足元の明るさを読むので、明かりの数が増えても描く手間は変わらない。

import {
  AddEquation, BufferAttribute, BufferGeometry, CustomBlending, DataTexture, FloatType, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry,
  LinearFilter, LinearMipmapLinearFilter, MaxEquation, Mesh, NearestFilter, OneFactor, OrthographicCamera, RGBAFormat, RGFormat, Scene, ShapeUtils, Sphere,
  UnsignedByteType, Vector2, WebGLRenderTarget, ZeroFactor, type WebGLRenderer,
} from 'three';
import type { Box, Coords } from '../core/geo.ts';
import type { Lighting } from '../core/lighting.ts';
import type { Block } from '../core/blocks.ts';
import { SIGN_COLORS, lightOf } from '../view/shop-signs.ts';
import { makeMaterial, shared } from './glsl.ts';

/** ともることのない明かりの時刻（秒） */
export const NEVER = 1e9;
/** 建物の状態を並べた絵の、横の数 */
export const STATE_COLUMNS = 128;

/** 明かりの絵の1辺（ピクセル）と、遊ぶ範囲の外に取る余白（m） */
const SIZE = 2048;
const MARGIN = 120;
/** 月の影の絵の1辺（ピクセル） */
const SHADE_SIZE = 4096;
/** 窓の光が道へこぼれる距離（m） */
const SPILL = 24;
/** 取った一角へ、色が広がりきるまでの時間（秒） */
const SPREAD_SECONDS = 1.7;
/** 明かりがともり始めてから、落ち着くまでの時間（秒） */
const SETTLE = 3.2;

/** 取った一角。from から色が広がる。 */
export interface Own {
  readonly at: number;
  readonly from: { readonly x: number; readonly y: number };
  /** 全棟を直した時刻。まだなら NEVER。 */
  readonly filledAt: number;
}

/** 建物の状態の絵の、不透明度のところに入れておく値を読む。x は作業所か強化した店の Lv.（どちらでもなければ 0）、y は看板の色の番号で、作業所では -1。 */
export const RAISED = `
const vec3 SIGNS[${SIGN_COLORS.length}] = vec3[${SIGN_COLORS.length}](${SIGN_COLORS.map((color) => `vec3(${lightOf(color).map((part) => part.toFixed(4)).join(', ')})`).join(', ')});
ivec2 raisedOf(float value) {
  int code = int(value + 0.5);
  return code >= 100 ? ivec2(code - 100, -1) : ivec2(code % 10, code / 10 - 1);
}
`;

/** RAISED で読む値を作る。sign は看板の色の番号で、作業所では null。 */
export const raisedCode = (level: number, sign: number | null): number => (sign === null ? 100 + level : (sign + 1) * 10 + level);

const PLACE = `
vec4 onMap(vec2 at) { return vec4((at - uLightBox.xy) * uLightBox.zw * 2.0 - 1.0, 0.0, 1.0); }
`;

/** 明るさだけを書き込み、陣地の値はそのまま残す。 */
const KEEP_ALPHA = { blendEquationAlpha: AddEquation, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor, depthTest: false, depthWrite: false, transparent: true, side: 2 } as const;

/** 四角の4つの角。どれも -1〜1。 */
export function quad(): BufferAttribute {
  return new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2);
}
export const QUAD_INDEX = [0, 1, 2, 0, 2, 3];

export function instanced(attributes: Record<string, [Float32Array, number]>, count: number): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('corner', quad());
  geometry.setIndex(QUAD_INDEX);
  for (const [name, [data, size]] of Object.entries(attributes)) geometry.setAttribute(name, new InstancedBufferAttribute(data, size));
  geometry.instanceCount = count;
  return geometry;
}

export class TownLight {
  private readonly target: WebGLRenderTarget;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly lampTimes: InstancedBufferAttribute;
  private readonly owns: DataTexture;
  private readonly lighting: Lighting;
  private shown = -1;
  /** この時刻までは、明かりが変わり続けるので、毎コマ描き直す。 */
  private busyUntil = 0;
  private isStale = true;

  /** states は、建物ごとの状態の絵。powers は、建物ごとの、こぼれる光の強さ。 */
  constructor(play: Box, rings: readonly Coords[], powers: ArrayLike<number>, states: DataTexture, blocks: readonly Block[], lighting: Lighting) {
    this.lighting = lighting;
    this.target = new WebGLRenderTarget(SIZE, SIZE, {
      type: HalfFloatType, format: RGBAFormat, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
    });
    const [left, top] = [play.left - MARGIN, play.top - MARGIN];
    shared.uLightBox.value.set(left, top, 1 / (play.right + MARGIN - left), 1 / (play.bottom + MARGIN - top));
    shared.uLight.value = this.target.texture;

    this.owns = new DataTexture(new Float32Array(blocks.length * 4).fill(NEVER), blocks.length, 1, RGBAFormat, FloatType);
    this.owns.minFilter = this.owns.magFilter = NearestFilter;
    this.owns.needsUpdate = true;

    this.scene.add(this.makeBlocks(blocks), this.makeSpill(rings, powers, states));
    const { mesh, times } = this.makeLamps();
    this.lampTimes = times;
    this.scene.add(mesh);
  }

  /** 一角ごとの、取った時刻、色の広がり始める所、全棟を直した時刻 */
  get ownTexture(): DataTexture {
    return this.owns;
  }

  /** 陣地を書き直す。 */
  setOwns(owns: ReadonlyMap<number, Own>): void {
    const data = this.owns.image.data as Float32Array;
    data.fill(NEVER);
    for (const [block, { at, from, filledAt }] of owns) data.set([at, from.x, from.y, filledAt], block * 4);
    this.owns.needsUpdate = true;
    const latest = Math.max(-Infinity, ...[...owns.values()].flatMap(({ at, filledAt }) => (filledAt < NEVER ? [at, filledAt] : [at])));
    this.busyUntil = Math.max(this.busyUntil, latest + SPREAD_SECONDS + SETTLE);
    this.isStale = true;
  }

  /** 建物の状態の絵が変わったので、次のコマで描き直す。 */
  touch(): void {
    this.isStale = true;
  }

  /** 明かりが変わっているときだけ、描き直す。 */
  update(renderer: WebGLRenderer, time: number): void {
    const { lighting } = this;
    if (this.shown !== lighting.version) {
      this.shown = lighting.version;
      const times = this.lampTimes.array as Float32Array;
      lighting.lampTimes.forEach((at, i) => (times[i] = at < Infinity ? at : NEVER));
      this.lampTimes.needsUpdate = true;
      for (const list of [lighting.lampTimes, lighting.houseTimes]) for (const at of list) if (at < Infinity) this.busyUntil = Math.max(this.busyUntil, at + SETTLE);
      this.isStale = true;
    }
    if (!this.isStale && time > this.busyUntil) return;
    this.isStale = false;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0, 0);
    renderer.clear(true, false, false);
    renderer.render(this.scene, this.camera);
  }

  /** 取った一角の色。上から見た絵の、不透明度のところへ書く。 */
  private makeBlocks(blocks: readonly Block[]): Mesh {
    const positions: number[] = [];
    const owner: number[] = [];
    const index: number[] = [];
    blocks.forEach(({ shape }, block) => {
      for (const rings of shape) {
        const points = rings.map((ring) => Array.from({ length: ring.length / 2 }, (_, i) => new Vector2(ring[2 * i]!, ring[2 * i + 1]!)));
        const triangles = ShapeUtils.triangulateShape(points[0]!, points.slice(1));
        const first = positions.length / 2;
        for (const { x, y } of points.flat()) {
          positions.push(x, y);
          owner.push(block);
        }
        for (const corner of triangles.flat()) index.push(first + corner);
      }
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 2));
    geometry.setAttribute('block', new BufferAttribute(new Float32Array(owner), 1));
    geometry.setIndex(index);
    return still(new Mesh(geometry, makeMaterial(
      `${PLACE}
      in vec2 position; in float block;
      uniform sampler2D uOwns;
      flat out vec4 vOwn; out vec2 vAt;
      void main() { vOwn = texelFetch(uOwns, ivec2(int(block + 0.5), 0), 0); vAt = position; gl_Position = vOwn.x < 1e8 ? onMap(position) : vec4(2.0, 2.0, 2.0, 1.0); }`,
      `flat in vec4 vOwn; in vec2 vAt; out vec4 outColor;
      void main() {
        float passed = uTime - vOwn.x;
        float front = passed * 260.0 / ${SPREAD_SECONDS.toFixed(1)};
        float gap = front - distance(vAt, vOwn.yz);
        float own = smoothstep(0.0, 14.0, gap);
        // 広がる色の先端だけ、金色に明るくする
        float edge = passed < ${(SPREAD_SECONDS * 2).toFixed(1)} ? exp(-gap * gap / 260.0) : 0.0;
        outColor = vec4(0.0, 0.0, 0.0, own * (1.0 + smoothstep(0.0, 1.2, uTime - vOwn.w)) + edge);
      }`,
      {
        uniforms: { uOwns: { value: this.owns } }, blending: CustomBlending, blendEquation: AddEquation, blendSrc: ZeroFactor, blendDst: OneFactor,
        blendEquationAlpha: AddEquation, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor, depthTest: false, depthWrite: false, transparent: true, side: 2,
      },
    )), 0);
  }

  /** 窓からこぼれる光。壁の1面ごとに、外側へ帯を敷く。重なる所では、明るいほうを残す。 */
  private makeSpill(rings: readonly Coords[], powers: ArrayLike<number>, states: DataTexture): Mesh {
    const walls: number[] = [];
    const looks: number[] = [];
    rings.forEach((ring, house) => {
      for (let i = 0; i < ring.length; i += 2) {
        const next = (i + 2) % ring.length;
        if (Math.hypot(ring[next]! - ring[i]!, ring[next + 1]! - ring[i + 1]!) < 0.6) continue;
        walls.push(ring[i]!, ring[i + 1]!, ring[next]!, ring[next + 1]!);
        looks.push(house, powers[house]!);
      }
    });
    const count = walls.length / 4;
    const geometry = instanced({ wall: [new Float32Array(walls), 4], look: [new Float32Array(looks), 2] }, count);
    return still(new Mesh(geometry, makeMaterial(
      `${PLACE}
      ${RAISED}
      in vec2 corner; in vec4 wall; in vec2 look;
      uniform sampler2D uStates;
      out vec2 vAt; flat out float vLength; flat out vec3 vLit;
      void main() {
        int house = int(look.x + 0.5);
        vec4 state = texelFetch(uStates, ivec2(house % ${STATE_COLUMNS}, house / ${STATE_COLUMNS}), 0);
        float passed = uTime - state.r;
        float on = smoothstep(0.0, 0.7, passed) * (1.0 + 1.3 * (1.0 - uCalm) * exp(-max(0.0, passed - 0.2) * 2.0));
        vec2 along = wall.zw - wall.xy;
        vLength = length(along);
        along /= vLength;
        vec2 across = vec2(along.y, -along.x);
        vAt = vec2(corner.x < 0.0 ? -${SPILL.toFixed(1)} : vLength + ${SPILL.toFixed(1)}, corner.y * ${SPILL.toFixed(1)});
        vLit = mix(vec3(1.0, 0.54, 0.25), vec3(1.0, 0.68, 0.40), hash(look.x + 0.7)) * on * look.y * (0.65 + 0.7 * hash(look.x * 3.1 + wall.x));
        // 作業所からは白い光が、強化した店からは看板の色の光が、道へこぼれる
        ivec2 raised = raisedOf(state.a);
        if (raised.y >= 0) vLit = (vLit * 0.6 + SIGNS[raised.y] * on * 0.8) * (0.85 + 0.25 * float(raised.x));
        else if (raised.x > 0) vLit = vec3(0.60, 0.82, 1.0) * on * (1.0 + 0.2 * float(raised.x));
        gl_Position = on > 0.0 ? onMap(wall.xy + along * vAt.x + across * vAt.y) : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
      `in vec2 vAt; flat in float vLength; flat in vec3 vLit; out vec4 outColor;
      void main() {
        float gap = length(vec2(max(0.0, max(-vAt.x, vAt.x - vLength)), vAt.y));
        float light = (0.95 * exp(-gap / 2.6) + 0.42 * exp(-gap / 8.0)) * (1.0 - smoothstep(${(SPILL * 0.55).toFixed(1)}, ${SPILL.toFixed(1)}, gap));
        outColor = vec4(vLit * light, 0.0);
      }`,
      { uniforms: { uStates: { value: states } }, blending: CustomBlending, blendEquation: MaxEquation, blendSrc: OneFactor, blendDst: OneFactor, ...KEEP_ALPHA },
    )), 1);
  }

  private makeLamps(): { mesh: Mesh; times: InstancedBufferAttribute } {
    const { lamps } = this.lighting;
    const places = new Float32Array(lamps.flatMap(({ x, y, reach }) => [x, y, reach]));
    const geometry = instanced({ lamp: [places, 3], at: [new Float32Array(lamps.length).fill(NEVER), 1] }, lamps.length);
    const mesh = still(new Mesh(geometry, makeMaterial(
      `${PLACE}
      in vec2 corner; in vec3 lamp; in float at;
      out vec2 vAt; flat out float vOn;
      void main() {
        float passed = uTime - at;
        vOn = passed > 0.0 ? min(1.0, passed * 5.0) * (1.0 + 1.6 * exp(-passed * 2.4)) : 0.0;
        vAt = corner;
        gl_Position = vOn > 0.0 ? onMap(lamp.xy + corner * lamp.z * 1.25) : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
      `in vec2 vAt; flat in float vOn; out vec4 outColor;
      void main() {
        float gap = dot(vAt, vAt);
        float light = (1.0 - smoothstep(0.35, 1.0, sqrt(gap))) / (1.0 + gap * 14.0);
        outColor = vec4(vec3(1.0, 0.62, 0.32) * light * vOn * 1.22, 0.0);
      }`,
      { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, ...KEEP_ALPHA },
    )), 2);
    return { mesh, times: geometry.getAttribute('at') as InstancedBufferAttribute };
  }
}

/** 動かさない立体。画面の外にあるかどうかも、奥行きの順も、毎コマ調べない。 */
export function still(mesh: Mesh, order = 0): Mesh {
  mesh.geometry.boundingSphere ??= new Sphere();
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = order;
  return mesh;
}

/**
 * 月の光がさえぎられる所と、建物の足元を、上から見た絵に焼き付ける。建物も月も動かないので、始めに一度だけ行う。
 * place は、頂点の位置を at に入れる短いプログラム。
 */
export function bakeShade(renderer: WebGLRenderer, play: Box, casters: readonly { geometry: BufferGeometry; place: string }[]): void {
  const size = Math.min(SHADE_SIZE, renderer.capabilities.maxTextureSize);
  const target = new WebGLRenderTarget(size, size, {
    type: UnsignedByteType, format: RGFormat, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
  });
  const [left, top] = [play.left - MARGIN, play.top - MARGIN];
  shared.uShadeBox.value.set(left, top, 1 / (play.right + MARGIN - left), 1 / (play.bottom + MARGIN - top));
  const scene = new Scene();
  for (const { geometry, place } of casters) {
    for (const isShadow of [true, false]) {
      scene.add(still(new Mesh(geometry, makeMaterial(
        `${place}
        void main() {
          vec3 at = place();
          vec2 ground = at.xz${isShadow ? ' - uMoon.xz * (max(0.0, at.y) / uMoon.y)' : ''};
          gl_Position = vec4((ground - uShadeBox.xy) * uShadeBox.zw * 2.0 - 1.0, 0.0, 1.0);
        }`,
        `out vec4 outColor; void main() { outColor = vec4(${isShadow ? '1.0, 0.0' : '0.0, 1.0'}, 0.0, 1.0); }`,
        { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, depthTest: false, depthWrite: false, transparent: true, side: 2 },
      ))));
    }
  }
  renderer.setRenderTarget(target);
  renderer.setClearColor(0, 0);
  renderer.clear(true, false, false);
  renderer.render(scene, new OrthographicCamera());
  renderer.setRenderTarget(null);
  shared.uShade.value = target.texture;
  scene.traverse((object) => object instanceof Mesh && object.material.dispose());
}
