// 光る線。建物の輪郭、一角の境目、歩く道に使う。奥行きで細くなっても、画面での最小の幅を守る。

import { Mesh, Sphere, Vector2, type InstancedBufferGeometry } from 'three';
import type { Point3 } from './camera3.ts';
import { BLENDS, makeMaterial } from './glsl.ts';
import { instanced, still } from './town-light.ts';

export interface Stroke {
  readonly a: Point3;
  readonly b: Point3;
  /** 明るさを掛けた色（光の量で表す）。 */
  readonly color: readonly [number, number, number];
  /** 幅（m）と、画面での最小の幅（ピクセル） */
  readonly width: number;
  readonly minWidth: number;
  /** 光り始める時刻（秒） */
  readonly at?: number;
  /** 光ったあとに消えていく速さ。0 なら、光り続ける。 */
  readonly fade?: number;
  /** 線の始まりからの長さ（m）。点線と、歩いた分を隠すのに使う。 */
  readonly from?: number;
}

export interface StrokeOptions {
  /** 手前の建物に隠れた分も、薄く見せる。その明るさ（0〜1）。 */
  hidden?: number;
  order: number;
}

const FLOATS = 16;

const VERTEX = `
in vec2 corner; in vec4 start; in vec4 end; in vec4 tint; in vec4 look;
uniform float uPull;
uniform vec2 uDash;
out vec2 vAcross; flat out vec4 vTint; flat out vec2 vWhen; out float vAlong;
void main() {
  // start.w と end.w は線の始まりからの長さ、look は 幅, 最小の幅, 光り始める時刻, 消えていく速さ
  vec3 a = start.xyz, b = end.xyz;
  // カメラの後ろへ回り込む線は、手前で切る
  float da = dot(a - uEye, uForward), db = dot(b - uEye, uForward);
  if (da < 0.6 && db < 0.6) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (da < 0.6) a = mix(a, b, (0.6 - da) / (db - da));
  if (db < 0.6) b = mix(b, a, (0.6 - db) / (da - db));
  vec4 pa = project(a), pb = project(b);
  vec2 sa = pa.xy / pa.w * uSize * 0.5, sb = pb.xy / pb.w * uSize * 0.5;
  vec2 along = sb - sa;
  float length2 = max(length(along), 1e-4);
  along /= length2;
  vec2 across = vec2(-along.y, along.x);
  bool isEnd = corner.x > 0.0;
  vec4 here = isEnd ? pb : pa;
  float wide = max(look.x * pixelsAt(isEnd ? b : a), look.y);
  // 縁をなめらかにするために、1ピクセルずつ広げる
  float half2 = wide * 0.5 + 1.0;
  // 点線は、つなぎ目で模様がずれないように、端を延ばさない
  vec2 shift = across * corner.y * half2 + along * corner.x * (uDash.x > 0.0 ? 0.0 : half2);
  here.xy += shift / uSize * 2.0 * here.w;
  // 壁と同じ位置に引いた線が、壁に埋もれないように、少しだけ手前へ寄せる
  here.z -= uPull * here.w * (here.w < 30.0 ? 0.4 : 1.0);
  vAcross = vec2(corner.y * half2, wide * 0.5);
  vAlong = mix(start.w, end.w, isEnd ? 1.0 : 0.0);
  vTint = tint; vWhen = look.zw;
  gl_Position = here;
}
`;

const FRAGMENT = `
in vec2 vAcross; flat in vec4 vTint; flat in vec2 vWhen; in float vAlong;
uniform float uAlpha;
/** 点線の1周期（m）と、塗る割合 */
uniform vec2 uDash;
uniform vec2 uHidden;
out vec4 outColor;
void main() {
  float passed = uTime - vWhen.x;
  if (passed <= 0.0 || vAlong < uHidden.x) discard;
  float edge = clamp(vAcross.y - abs(vAcross.x) + 0.5, 0.0, 1.0);
  float dash = 1.0;
  if (uDash.x > 0.0) {
    float at = fract((vAlong - uHidden.y) / uDash.x);
    float blur = fwidth(vAlong / uDash.x) + 1e-4;
    dash = clamp(at / blur, 0.0, 1.0) * clamp((uDash.y - at) / blur, 0.0, 1.0);
  }
  float on = vWhen.y > 0.0 ? min(1.0, passed * 9.0) * exp(-passed * vWhen.y) : min(1.0, passed * 3.0) * (1.0 + 1.8 * exp(-passed * 2.2));
  outColor = vec4(vTint.rgb * edge * dash * on * uAlpha, 0.0);
}
`;

export class Strokes {
  /** 見えている分と、隠れた分の、2つの立体 */
  readonly meshes: Mesh[] = [];
  /** 点線の1周期（m）と、塗る割合。周期を 0 にすると、つながった線になる。 */
  readonly dash = new Vector2(0, 1);
  /** 隠しておく、始まりからの長さ（m）と、点線をずらす長さ（m） */
  readonly hidden = new Vector2(-1, 0);
  private readonly alphas: { value: number; full: number }[] = [];
  private count = 0;

  constructor({ hidden = 0, order }: StrokeOptions) {
    const geometry = makeGeometry(0, new Float32Array(FLOATS));
    for (const [alpha, isBehind] of [[1, false], [hidden, true]] as const) {
      if (alpha === 0) continue;
      const uniforms = {
        uAlpha: { value: alpha }, uDash: { value: this.dash }, uHidden: { value: this.hidden },
        uPull: { value: 0.0006 },
      };
      this.alphas.push(Object.assign(uniforms.uAlpha, { full: alpha }));
      this.meshes.push(still(new Mesh(geometry, makeMaterial(VERTEX, FRAGMENT, { uniforms, ...BLENDS.add, depthTest: !isBehind, side: 2 })), order + (isBehind ? 0 : 0.5)));
    }
    this.show();
  }

  set(strokes: readonly Stroke[]): void {
    const data = new Float32Array(Math.max(1, strokes.length) * FLOATS);
    strokes.forEach(({ a, b, color, width, minWidth, at = -1000, fade = 0, from = 0 }, i) => {
      const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      data.set([a.x, a.z, a.y, from, b.x, b.z, b.y, from + length, ...color, 1, width, minWidth, at, fade], i * FLOATS);
    });
    this.count = strokes.length;
    const geometry = makeGeometry(strokes.length, data);
    this.meshes[0]!.geometry.dispose();
    for (const mesh of this.meshes) mesh.geometry = geometry;
    this.show();
  }

  /** 明るさを変える。0 にすると、描くのをやめる。 */
  fade(alpha: number): void {
    for (const uniform of this.alphas) uniform.value = uniform.full * alpha;
    this.show();
  }

  private show(): void {
    this.meshes.forEach((mesh, i) => (mesh.visible = this.count > 0 && this.alphas[i]!.value > 0));
  }
}

function makeGeometry(count: number, data: Float32Array): InstancedBufferGeometry {
  const parts: Record<string, [Float32Array, number]> = {};
  ['start', 'end', 'tint', 'look'].forEach((name, k) => {
    const part = new Float32Array(Math.max(1, count) * 4);
    for (let i = 0; i < count; i++) for (let c = 0; c < 4; c++) part[i * 4 + c] = data[i * FLOATS + k * 4 + c]!;
    parts[name] = [part, 4];
  });
  const geometry = instanced(parts, count);
  geometry.boundingSphere = new Sphere();
  return geometry;
}
