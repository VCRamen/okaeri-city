// 地図の層。同じ種類の図形を1つにまとめて GPU に渡し、色や太さは短いプログラム（シェーダー）で決める。
// 毎コマ変えるのは縮尺と時刻だけなので、建物が数千棟あっても負担はほとんど増えない。

import { Buffer, BufferUsage, Geometry, Mesh, Shader, UniformGroup, earcut } from 'pixi.js';
import type { Box, Coords, Point } from '../core/geo.ts';
import type { Light } from '../core/lamps.ts';

type LayerMesh = Mesh<Geometry, Shader>;

/** すべての層で共有する値 */
export const frame = new UniformGroup({
  /** 1 m あたりの画面のピクセル数（高精細な画面では、その倍率を掛けた値） */
  uScale: { value: 1, type: 'f32' },
  /** 高精細な画面の倍率。uResolution は PixiJS が別の値に使っている。 */
  uPixelRatio: { value: 1, type: 'f32' },
  /** ゲームを開いてからの秒数 */
  uTime: { value: 0, type: 'f32' },
});

const FRAME = `
uniform float uScale;
uniform float uPixelRatio;
uniform float uTime;
`;

const PLACE = `
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
vec4 place(vec2 position) {
  return vec4((uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(position, 1.0)).xy, 0.0, 1.0);
}
`;

const TINT = `
uniform vec4 uColor;
uniform vec4 uWorldColorAlpha;
out vec4 finalColor;
`;

function makeMesh(geometry: Geometry, vertex: string, fragment: string, resources: Record<string, unknown>): LayerMesh {
  const head = '#version 300 es\nprecision highp float;\n';
  const shader = Shader.from({
    gl: { vertex: head + FRAME + PLACE + vertex, fragment: head + FRAME + TINT + fragment },
    resources: { frame, ...resources },
  });
  return new Mesh({ geometry, shader });
}

const vertexBuffer = (data: Float32Array | Uint32Array) =>
  new Buffer({ data, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });

const rgb = (color: number) => new Float32Array([(color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255]);

/** ともることのない明かりの時刻（秒）や、果てのない長さ（m）に使う、十分に大きな値 */
export const FAR = 1e9;
/** 明かりがともるのにかかる時間（秒） */
const FADE = 0.6;

/** 時刻 at にともる明かりの明るさ（0〜1）と、ともった瞬間のまたたき（1 から 0 へ） */
const LIT = `
uniform float uFade;
float lit(float at) { return clamp((uTime - at) / uFade, 0.0, 1.0); }
float flash(float at) { return uTime > at ? exp((at - uTime) * 2.4) : 0.0; }
`;

/** 0xRRGGBB と不透明度を、バイト順が R, G, B, A の整数にする。 */
function packColor(color: number, alpha = 1): number {
  const r = (color >> 16) & 255;
  const g = (color >> 8) & 255;
  const b = color & 255;
  return ((Math.round(alpha * 255) << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

// ---- 面（水面、緑地） ----

export interface Area {
  /** [外側の輪, 中の島…] */
  shape: readonly Coords[];
  color: number;
}

export function makeAreas(areas: readonly Area[]): LayerMesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const { shape, color } of areas) {
    const first = positions.length / 2;
    const holes: number[] = [];
    const flat: number[] = [];
    for (const ring of shape) {
      if (flat.length > 0) holes.push(flat.length / 2);
      for (let i = 0; i < ring.length; i++) flat.push(ring[i]!);
    }
    for (const index of earcut(flat, holes)) indices.push(first + index);
    for (const value of flat) positions.push(value);
    for (let i = 0; i < flat.length / 2; i++) colors.push(packColor(color));
  }
  const geometry = new Geometry({
    attributes: {
      aPosition: { buffer: vertexBuffer(new Float32Array(positions)), format: 'float32x2' },
      aColor: { buffer: vertexBuffer(new Uint32Array(colors)), format: 'unorm8x4' },
    },
    indexBuffer: new Uint32Array(indices),
  });
  return makeMesh(
    geometry,
    `in vec2 aPosition; in vec4 aColor; out vec4 vColor;
     void main() { vColor = aColor; gl_Position = place(aPosition); }`,
    `in vec4 vColor;
     void main() { finalColor = vColor * uColor * uWorldColorAlpha; }`,
    {},
  );
}

// ---- 線（道、線路、輪郭、経路） ----

export interface Line {
  points: Coords;
  color: number;
  alpha?: number;
  /** 実際の幅（m） */
  width: number;
  /** 縮小しても、画面上でこれより細くしない（ピクセル） */
  minWidth: number;
  /** 両端を角のままにする。橋の縁のように、端で丸く膨らむと困るもの。 */
  square?: boolean;
}

export interface LineLayer {
  mesh: LayerMesh;
  set(lines: readonly Line[]): void;
  /** 点線にする。period は1周期の長さ（m）、filled はそのうち塗る割合、phase はずらす長さ（m）。 */
  dash(period: number, filled: number, phase?: number): void;
  /** 始点からこの長さ（m）までを隠す。 */
  hideUntil(walked: number): void;
  /** 線ごとに、暖色へ変わる時刻（秒）を決める。glow で明かりの色を渡した線だけに使える。 */
  light(when: (index: number) => number): void;
}

const LINE_FLOATS = 8;

/** glow は、明かりがともったときの色。 */
export function makeLines(lines: readonly Line[] = [], { glow }: { glow?: number } = {}): LineLayer {
  const style = new UniformGroup({
    uDash: { value: new Float32Array([0, 1, 0]), type: 'vec3<f32>' },
    uHidden: { value: 0, type: 'f32' },
    uLit: { value: rgb(glow ?? 0), type: 'vec3<f32>' },
    uFade: { value: FADE, type: 'f32' },
  });
  const buffer = vertexBuffer(new Float32Array(LINE_FLOATS));
  const times = vertexBuffer(new Float32Array([FAR]));
  const instance = { buffer, stride: LINE_FLOATS * 4, instance: true } as const;
  const geometry = new Geometry({
    attributes: {
      aCorner: { buffer: vertexBuffer(new Float32Array([0, -1, 0, 1, 1, -1, 1, 1])), format: 'float32x2' },
      aEnds: { ...instance, format: 'float32x4', offset: 0 },
      aShape: { ...instance, format: 'float32x3', offset: 16 },
      aColor: { ...instance, format: 'unorm8x4', offset: 28 },
      ...(glow === undefined ? {} : { aAt: { buffer: times, format: 'float32', instance: true } as const }),
    },
    indexBuffer: new Uint16Array([0, 1, 2, 2, 1, 3]),
    instanceCount: 0,
  });
  // 線分ごとに四角を1枚置き、線からの距離で縁をなめらかにする。端を丸くするので、折れ目に隙間ができない。
  const mesh = makeMesh(
    geometry,
    `in vec2 aCorner; in vec4 aEnds; in vec3 aShape; in vec4 aColor;
     out vec2 vAt; out vec4 vColor; flat out vec4 vLine;
     ${glow === undefined ? '' : `in float aAt; uniform vec3 uLit; ${LIT}`}
     void main() {
       vec2 along = aEnds.zw - aEnds.xy;
       float size = length(along);
       vec2 forward = size > 0.0 ? along / size : vec2(1.0, 0.0);
       float radius = max(abs(aShape.x), aShape.y * uPixelRatio / uScale);
       float reach = radius + 1.0 / uScale;
       vAt = vec2(mix(-reach, size + reach, aCorner.x), aCorner.y * reach);
       vLine = vec4(size, radius, aShape.z, aShape.x < 0.0 ? 1.0 : 0.0);
       vColor = ${glow === undefined ? 'aColor' : 'mix(aColor, vec4(uLit, 1.0), lit(aAt))'};
       gl_Position = place(aEnds.xy + forward * vAt.x + vec2(-forward.y, forward.x) * vAt.y);
     }`,
    `in vec2 vAt; in vec4 vColor; flat in vec4 vLine;
     uniform vec3 uDash; uniform float uHidden;
     void main() {
       float beyond = max(-vAt.x, vAt.x - vLine.x);
       float gap = vLine.w > 0.5 ? max(beyond + vLine.y, abs(vAt.y)) : length(vec2(max(beyond, 0.0), vAt.y));
       float walked = vLine.z + clamp(vAt.x, 0.0, vLine.x);
       float alpha = clamp((vLine.y - gap) * uScale + 0.5, 0.0, 1.0);
       if (uHidden > 0.0) alpha *= clamp((walked - uHidden) * uScale, 0.0, 1.0);
       if (uDash.x > 0.0) {
         float step = fract((walked - uDash.z) / uDash.x);
         float edge = 1.0 / (uDash.x * uScale);
         alpha *= smoothstep(0.0, edge, step) * (1.0 - smoothstep(uDash.y - edge, uDash.y, step));
       }
       alpha *= vColor.a;
       finalColor = vec4(vColor.rgb * alpha, alpha) * uColor * uWorldColorAlpha;
     }`,
    { style },
  );

  /** 線分が、何番目の線のものか */
  let owner: number[] = [];
  const layer: LineLayer = {
    mesh,
    set(next) {
      owner = next.flatMap((line, index) => Array<number>(Math.max(0, line.points.length / 2 - 1)).fill(index));
      const count = owner.length;
      const data = new Float32Array(Math.max(1, count) * LINE_FLOATS);
      const colors = new Uint32Array(data.buffer);
      let o = 0;
      for (const { points, color, alpha, width, minWidth, square } of next) {
        const packed = packColor(color, alpha);
        let start = 0;
        for (let i = 2; i < points.length; i += 2, o += LINE_FLOATS) {
          const [x1, y1, x2, y2] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
          data.set([x1, y1, x2, y2, square ? -width / 2 : width / 2, minWidth / 2, start], o);
          colors[o + 7] = packed;
          start += Math.hypot(x2 - x1, y2 - y1);
        }
      }
      buffer.data = data;
      if (glow !== undefined) times.data = new Float32Array(Math.max(1, count)).fill(FAR);
      geometry.instanceCount = count;
      mesh.visible = count > 0;
    },
    dash(period, filled, phase = 0) {
      style.uniforms.uDash.set([period, filled, phase]);
    },
    hideUntil(walked) {
      style.uniforms.uHidden = walked;
    },
    light(when) {
      const known: number[] = [];
      times.data.set(owner.map((index) => (known[index] ??= Math.min(when(index), FAR))));
      times.update();
    },
  };
  layer.set(lines);
  return layer;
}

/** 輪を、始点に戻る線にする。 */
export function outline(ring: Coords): Float64Array {
  const line = new Float64Array(ring.length + 2);
  line.set(ring);
  line[ring.length] = ring[0]!;
  line[ring.length + 1] = ring[1]!;
  return line;
}

// ---- 建物と窓の明かり ----

export interface House {
  ring: Coords;
  center: Point;
  /** 明かりが届く半径（m） */
  reach: number;
  /** 色をわずかに散らすための 0〜1 の値 */
  shade: number;
}

export interface HouseLayer {
  houses: LayerMesh;
  glow: LayerMesh;
  /**
   * 明かりのともる時刻（秒）を棟ごとに決める。暗いままの棟は Infinity。
   * 時刻は uTime と同じ数え方で、一度渡せば毎コマの更新は要らない。
   */
  light(when: (index: number) => number): void;
  /** 0 は広域で、屋根まで暖色にして形を見せる。1 は足元で、屋根を暗くして窓からもれる光を見せる。 */
  approach(near: number): void;
}

export function makeHouses(houses: readonly House[], colors: { dark: [number, number]; warm: [number, number]; roof: number; glow: number }): HouseLayer {
  const positions: number[] = [];
  const shades: number[] = [];
  const indices: number[] = [];
  /** 頂点が、どの建物のものか */
  const owner: number[] = [];
  houses.forEach((house, index) => {
    const first = positions.length / 2;
    const flat = Array.from(house.ring);
    for (const i of earcut(flat)) indices.push(first + i);
    for (let i = 0; i < flat.length; i += 2) {
      positions.push(flat[i]!, flat[i + 1]!);
      shades.push(house.shade);
      owner.push(index);
    }
  });

  const look = new UniformGroup({
    uFade: { value: FADE, type: 'f32' },
    uNear: { value: 0, type: 'f32' },
    uDarkA: { value: rgb(colors.dark[0]), type: 'vec3<f32>' },
    uDarkB: { value: rgb(colors.dark[1]), type: 'vec3<f32>' },
    uWarmA: { value: rgb(colors.warm[0]), type: 'vec3<f32>' },
    uWarmB: { value: rgb(colors.warm[1]), type: 'vec3<f32>' },
    uRoof: { value: rgb(colors.roof), type: 'vec3<f32>' },
    uGlow: { value: rgb(colors.glow), type: 'vec3<f32>' },
  });

  const wallTimes = vertexBuffer(new Float32Array(owner.length).fill(FAR));
  const wallGeometry = new Geometry({
    attributes: {
      aPosition: { buffer: vertexBuffer(new Float32Array(positions)), format: 'float32x2' },
      aShade: { buffer: vertexBuffer(new Float32Array(shades)), format: 'float32' },
      aAt: { buffer: wallTimes, format: 'float32' },
    },
    indexBuffer: new Uint32Array(indices),
  });
  const walls = makeMesh(
    wallGeometry,
    `in vec2 aPosition; in float aShade; in float aAt; out vec3 vColor;
     uniform vec3 uDarkA; uniform vec3 uDarkB; uniform vec3 uWarmA; uniform vec3 uWarmB; uniform vec3 uRoof; uniform float uNear;
     ${LIT}
     void main() {
       vec3 warm = mix(mix(uWarmA, uWarmB, aShade), uRoof * (0.85 + 0.3 * aShade), uNear);
       vColor = mix(mix(uDarkA, uDarkB, aShade), warm, lit(aAt));
       gl_Position = place(aPosition);
     }`,
    `in vec3 vColor;
     void main() { finalColor = vec4(vColor, 1.0) * uColor * uWorldColorAlpha; }`,
    { look },
  );

  const glowTimes = vertexBuffer(new Float32Array(houses.length).fill(FAR));
  const glowGeometry = new Geometry({
    attributes: {
      aCorner: { buffer: vertexBuffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])), format: 'float32x2' },
      aCenter: {
        buffer: vertexBuffer(new Float32Array(houses.flatMap((h) => [h.center.x, h.center.y, h.reach, h.shade]))),
        format: 'float32x4',
        instance: true,
      },
      aAt: { buffer: glowTimes, format: 'float32', instance: true },
    },
    indexBuffer: new Uint16Array([0, 1, 2, 2, 1, 3]),
    instanceCount: houses.length,
  });
  const glow = makeMesh(
    glowGeometry,
    `in vec2 aCorner; in vec4 aCenter; in float aAt; out vec2 vCorner; out float vPower;
     ${LIT}
     void main() {
       vCorner = aCorner;
       vPower = lit(aAt) * (0.8 + 0.4 * aCenter.w) * (1.0 + 0.9 * flash(aAt));
       gl_Position = place(aCenter.xy + aCorner * (vPower > 0.0 ? aCenter.z : 0.0));
     }`,
    `in vec2 vCorner; in float vPower;
     uniform vec3 uGlow;
     void main() {
       float near = max(0.0, 1.0 - length(vCorner));
       finalColor = vec4(uGlow * vPower * (near * near * near * 0.42 + near * near * 0.08), 0.0) * uColor * uWorldColorAlpha;
     }`,
    { look },
  );
  glow.visible = false;
  glow.blendMode = 'screen';

  return {
    houses: walls,
    glow,
    light(when) {
      const times = houses.map((_, index) => Math.min(when(index), FAR));
      glowTimes.data.set(times);
      glowTimes.update();
      owner.forEach((index, vertex) => (wallTimes.data[vertex] = times[index]!));
      wallTimes.update();
      glow.visible = times.some((time) => time < FAR);
    },
    approach(near) {
      look.uniforms.uNear = near;
    },
  };
}

// ---- 街灯 ----

export interface LampLayer {
  mesh: LayerMesh;
  light(when: (index: number) => number): void;
}

export interface LampLook {
  glow: number;
  bulb: number;
  /** 灯りの芯の半径（m）と、縮小したときの最小の半径（ピクセル） */
  size: readonly [number, number];
  /** 消えている間も、近づくと柱の頭が見えるようにする色 */
  post?: number;
}

/** 小さな灯りの集まり。ともると、まわりに光だまりができる。 */
export function makeLamps(lamps: readonly Light[], { glow, bulb, size, post }: LampLook): LampLayer {
  const look = new UniformGroup({
    uFade: { value: 0.25, type: 'f32' },
    uGlow: { value: rgb(glow), type: 'vec3<f32>' },
    uBulb: { value: rgb(bulb), type: 'vec3<f32>' },
    uSize: { value: new Float32Array(size), type: 'vec2<f32>' },
    uPost: { value: rgb(post ?? 0), type: 'vec3<f32>' },
  });
  const times = vertexBuffer(new Float32Array(lamps.length).fill(FAR));
  const geometry = new Geometry({
    attributes: {
      aCorner: { buffer: vertexBuffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])), format: 'float32x2' },
      aLamp: { buffer: vertexBuffer(new Float32Array(lamps.flatMap(({ x, y, reach }) => [x, y, reach]))), format: 'float32x3', instance: true },
      aAt: { buffer: times, format: 'float32', instance: true },
    },
    indexBuffer: new Uint16Array([0, 1, 2, 2, 1, 3]),
    instanceCount: lamps.length,
  });
  const mesh = makeMesh(
    geometry,
    `in vec2 aCorner; in vec3 aLamp; in float aAt;
     out vec2 vAt; out float vPower; flat out vec3 vSize;
     uniform vec2 uSize;
     ${LIT}
     void main() {
       float pixel = uPixelRatio / uScale;
       vPower = lit(aAt) * (1.0 + 1.6 * flash(aAt));
       float bulb = max(uSize.x, uSize.y * pixel);
       float reach = max(aLamp.z, bulb + 3.0 * pixel);
       // 消えている街灯は、柱の頭が見える縮尺でだけ描く
       float seen = ${post === undefined ? '0.0' : 'clamp(3.0 - 6.0 * pixel, 0.0, 1.0)'};
       vSize = vec3(reach, bulb, seen);
       vAt = aCorner * (vPower > 0.0 ? reach : seen > 0.0 ? bulb + pixel : 0.0);
       gl_Position = place(aLamp.xy + vAt);
     }`,
    `in vec2 vAt; in float vPower; flat in vec3 vSize;
     uniform vec3 uGlow; uniform vec3 uBulb; uniform vec3 uPost;
     void main() {
       float far = length(vAt);
       float near = max(0.0, 1.0 - far / vSize.x);
       float head = clamp((vSize.y - far) * uScale + 0.5, 0.0, 1.0);
       float on = min(vPower, 1.0);
       float post = head * vSize.z * (1.0 - on);
       vec3 light = uGlow * vPower * (near * near * 0.3 + near * near * near * near * 0.42) + uBulb * head * on * 0.85;
       finalColor = vec4(light + uPost * post, post) * uColor * uWorldColorAlpha;
     }`,
    { look },
  );
  // 光が重なっても、白く飛ばない混ぜ方
  mesh.blendMode = 'screen';
  return {
    mesh,
    light(when) {
      lamps.forEach((_, index) => (times.data[index] = Math.min(when(index), FAR)));
      times.update();
    },
  };
}

// ---- 自分のものになった一角の色 ----

/** 一角の色が広がり始める時刻（秒）と、広がりの中心 */
export interface Spread {
  readonly at: number;
  readonly from: Point;
}

export interface TerritoryLayer {
  mesh: LayerMesh;
  /** 一角ごとに、色の広がり方を決める。まだ取っていない一角は null。 */
  take(when: (index: number) => Spread | null): void;
  /** 広がりきったあとの濃さ（0〜1） */
  deepen(alpha: number): void;
}

/** shapes は一角ごとの形。seconds は、中心からいちばん遠い所まで色が届くのにかかる時間。 */
export function makeTerritory(shapes: readonly (readonly (readonly Coords[])[])[], color: number, seconds: number): TerritoryLayer {
  const positions: number[] = [];
  const indices: number[] = [];
  /** 頂点が、どの一角のものか */
  const owner: number[] = [];
  shapes.forEach((shape, index) => {
    for (const rings of shape) {
      const first = positions.length / 2;
      const holes: number[] = [];
      const flat: number[] = [];
      for (const ring of rings) {
        if (flat.length > 0) holes.push(flat.length / 2);
        for (let i = 0; i < ring.length; i++) flat.push(ring[i]!);
      }
      for (const i of earcut(flat, holes)) indices.push(first + i);
      for (const value of flat) positions.push(value);
      for (let i = 0; i < flat.length / 2; i++) owner.push(index);
    }
  });
  const spreads = vertexBuffer(new Float32Array(owner.length * 4));
  const geometry = new Geometry({
    attributes: {
      aPosition: { buffer: vertexBuffer(new Float32Array(positions)), format: 'float32x2' },
      /** 広がりの中心、いちばん遠い所までの距離、広がり始める時刻 */
      aSpread: { buffer: spreads, format: 'float32x4' },
    },
    indexBuffer: new Uint32Array(indices),
  });
  const look = new UniformGroup({
    uFill: { value: rgb(color), type: 'vec3<f32>' },
    uDepth: { value: 0.2, type: 'f32' },
    uSpread: { value: seconds, type: 'f32' },
  });
  const mesh = makeMesh(
    geometry,
    `in vec2 aPosition; in vec4 aSpread; out vec2 vAt; flat out vec4 vSpread;
     void main() {
       vAt = aPosition;
       vSpread = aSpread;
       gl_Position = aSpread.w < uTime ? place(aPosition) : vec4(2.0, 2.0, 2.0, 1.0);
     }`,
    `in vec2 vAt; flat in vec4 vSpread;
     uniform vec3 uFill; uniform float uDepth; uniform float uSpread;
     void main() {
       float passed = (uTime - vSpread.w) / uSpread;
       // 色の縁は12 mの幅でぼかし、縁のすぐ後ろだけを明るくする
       float ahead = passed * (vSpread.z + 12.0) - distance(vAt, vSpread.xy);
       float inside = clamp(ahead / 12.0, 0.0, 1.0);
       float crest = inside * exp(-max(ahead - 12.0, 0.0) / 26.0) * clamp(1.6 - passed, 0.0, 1.0);
       float alpha = min(inside * uDepth + crest * 0.42, 1.0);
       finalColor = vec4(uFill * alpha, alpha) * uColor * uWorldColorAlpha;
     }`,
    { look },
  );
  const layer: TerritoryLayer = {
    mesh,
    take(when) {
      const known = shapes.map((shape, index) => {
        const spread = when(index);
        if (!spread) return [0, 0, 0, FAR];
        const { at, from } = spread;
        let far = 1;
        for (const [outer] of shape) for (let i = 0; i < outer!.length; i += 2) far = Math.max(far, Math.hypot(outer![i]! - from.x, outer![i + 1]! - from.y));
        return [from.x, from.y, far, at];
      });
      owner.forEach((index, vertex) => spreads.data.set(known[index]!, vertex * 4));
      spreads.update();
      mesh.visible = known.some(([, , , at]) => at! < FAR);
    },
    deepen(alpha) {
      look.uniforms.uDepth = alpha;
    },
  };
  layer.take(() => null);
  return layer;
}

// ---- 遊ぶ範囲の外を暗くする幕 ----

export function makeVeil(play: Box, scenery: Box, color: number): LayerMesh {
  const { left, top, right, bottom } = scenery;
  const geometry = new Geometry({
    attributes: { aPosition: { buffer: vertexBuffer(new Float32Array([left, top, right, top, left, bottom, right, bottom])), format: 'float32x2' } },
    indexBuffer: new Uint16Array([0, 1, 2, 2, 1, 3]),
  });
  const veil = new UniformGroup({
    uPlay: { value: new Float32Array([play.left, play.top, play.right, play.bottom]), type: 'vec4<f32>' },
    uVeil: { value: rgb(color), type: 'vec3<f32>' },
  });
  return makeMesh(
    geometry,
    `in vec2 aPosition; out vec2 vAt;
     void main() { vAt = aPosition; gl_Position = place(aPosition); }`,
    `in vec2 vAt;
     uniform vec4 uPlay; uniform vec3 uVeil;
     void main() {
       vec2 outside = max(max(uPlay.xy - vAt, vAt - uPlay.zw), 0.0);
       float alpha = 0.9 * smoothstep(0.0, 1100.0, length(outside));
       // 暗い色の濃淡は段が縞に見えるので、画素ごとにわずかな差を付けて散らす
       float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
       finalColor = vec4(uVeil * alpha + grain / 255.0, alpha) * uColor * uWorldColorAlpha;
     }`,
    { veil },
  );
}
