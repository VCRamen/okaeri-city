// 建物の見た目。窓は形として作らず、壁の上の位置からシェーダーで描く。直した建物の窓は、1つずつ少しずれてともる。

import { BufferAttribute, BufferGeometry, DataTexture, DoubleSide, FloatType, NearestFilter, RGBAFormat, type RawShaderMaterial } from 'three';
import type { Lighting } from '../core/lighting.ts';
import { makeMaterial } from './glsl.ts';
import type { HouseMesh } from './house-mesh.ts';
import { NEVER, RAISED, STATE_COLUMNS, raisedCode } from './town-light.ts';

/** 建物に付ける印 */
export const MARK = { none: 0, open: 1, hover: 2, chosen: 3 } as const;
export type Mark = (typeof MARK)[keyof typeof MARK];

/** 建物ごとの、明かりがともる時刻、付けた印、作業所か強化した店か。シェーダーが読む小さな絵として持つ。 */
export class HouseStates {
  readonly texture: DataTexture;
  private readonly data: Float32Array;
  private shown = -1;

  constructor(count: number) {
    this.data = new Float32Array(STATE_COLUMNS * Math.ceil(count / STATE_COLUMNS) * 4);
    for (let i = 0; i < this.data.length; i += 4) this.data[i] = this.data[i + 2] = NEVER;
    this.texture = new DataTexture(this.data, STATE_COLUMNS, this.data.length / 4 / STATE_COLUMNS, RGBAFormat, FloatType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
    this.texture.needsUpdate = true;
  }

  /** 明かりの時刻が変わっていれば、写し取る。 */
  follow(lighting: Lighting): void {
    if (this.shown === lighting.version) return;
    this.shown = lighting.version;
    lighting.houseTimes.forEach((at, house) => (this.data[house * 4] = at < Infinity ? at : NEVER));
    this.texture.needsUpdate = true;
  }

  mark(house: number, mark: Mark, from = -1000): void {
    this.data[house * 4 + 1] = mark;
    this.data[house * 4 + 2] = mark === MARK.none ? NEVER : from;
    this.texture.needsUpdate = true;
  }

  /** 作業所か、強化した店にする。sign は看板の色の番号で、作業所では null。 */
  raise(house: number, level: number, sign: number | null): void {
    this.data[house * 4 + 3] = raisedCode(level, sign);
    this.texture.needsUpdate = true;
  }
}

export function houseGeometry(mesh: HouseMesh): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.position, 3));
  geometry.setAttribute('normal', new BufferAttribute(mesh.normal, 4, true));
  geometry.setAttribute('facade', new BufferAttribute(mesh.facade, 4));
  geometry.setAttribute('info', new BufferAttribute(mesh.info, 4));
  geometry.setAttribute('house', new BufferAttribute(mesh.house, 1));
  geometry.setIndex(new BufferAttribute(mesh.index, 1));
  return geometry;
}

/** 壁や屋根にあたる、月と空と街の光。立体の素材で共通に使う。 */
export const SOLID_LIGHT = `
/** foot は、足元の地面からの高さ（m） */
vec3 lightOn(vec3 at, vec3 normal, float foot) {
  float moon = max(0.0, dot(normal, uMoon));
  float sky = 0.55 + 0.45 * normal.y;
  // 建物の足元は、まわりの建物にさえぎられて暗い
  float open = mix(openness(at.xz + normal.xz * 2.0).y, 1.0, smoothstep(0.0, 11.0, foot));
  vec3 near = townLight(at.xz + normal.xz * 2.4, 1.0).rgb * exp(-foot / 6.5) * (1.0 - 0.75 * max(0.0, normal.y));
  vec3 around = townLight(at.xz + normal.xz * 14.0, 5.2).rgb * exp(-foot / 26.0) * 0.55;
  return (MOONLIGHT * moon + SKYLIGHT * sky * open) * dimmed(near + around) + near * 0.66 + around * 0.6;
}
`;

const VERTEX = `
in vec3 position; in vec4 normal; in vec4 facade; in vec4 info; in float house;
uniform sampler2D uStates;
out vec3 vAt; out vec2 vUv; flat out vec3 vNormal; flat out vec2 vSpan; flat out vec3 vInfo; flat out vec4 vState; flat out float vHouse;
void main() {
  int i = int(house + 0.5);
  vState = texelFetch(uStates, ivec2(i % ${STATE_COLUMNS}, i / ${STATE_COLUMNS}), 0);
  vAt = position; vUv = facade.xy; vSpan = facade.zw; vNormal = normal.xyz; vInfo = info.xyz; vHouse = house;
  gl_Position = project(position);
}
`;

/** 窓の並び方。順番は house-mesh.ts の LOOKS と同じで、家、事務所、集合住宅、店、寺社、倉庫、学校、病院。 */
const PLANS = `
/** 窓の間隔（m）、階の高さ（m）、明かりのつく割合、明るさ */
const vec4 PLANS[8] = vec4[8](
  vec4(2.7, 2.8, 0.66, 1.00), vec4(1.9, 3.5, 0.56, 1.05), vec4(3.3, 3.1, 0.60, 1.00), vec4(2.3, 3.5, 0.55, 1.05),
  vec4(1.9, 4.2, 0.72, 0.72), vec4(5.0, 4.6, 0.34, 0.80), vec4(2.5, 3.6, 0.52, 1.00), vec4(2.4, 3.6, 0.70, 0.95));
/** 1区画の中で窓の占める範囲。左、右、下、上。 */
const vec4 PANES[8] = vec4[8](
  vec4(0.22, 0.78, 0.33, 0.76), vec4(0.06, 0.94, 0.27, 0.80), vec4(0.17, 0.83, 0.10, 0.76), vec4(0.10, 0.90, 0.27, 0.78),
  vec4(0.10, 0.90, 0.14, 0.72), vec4(0.24, 0.76, 0.62, 0.82), vec4(0.06, 0.94, 0.28, 0.80), vec4(0.16, 0.84, 0.28, 0.76));
/** 明かりの色。左の色から右の色まで、窓ごとにばらつく。 */
const vec3 WARMS[8] = vec3[8](
  vec3(1.0, 0.50, 0.17), vec3(1.0, 0.72, 0.42), vec3(1.0, 0.54, 0.21), vec3(1.0, 0.62, 0.28),
  vec3(1.0, 0.47, 0.14), vec3(1.0, 0.62, 0.30), vec3(1.0, 0.70, 0.40), vec3(1.0, 0.74, 0.46));
const vec3 COOLS[8] = vec3[8](
  vec3(1.0, 0.74, 0.43), vec3(0.92, 0.94, 0.96), vec3(1.0, 0.82, 0.58), vec3(1.0, 0.86, 0.66),
  vec3(1.0, 0.60, 0.26), vec3(0.94, 0.95, 0.92), vec3(0.95, 0.95, 0.90), vec3(0.95, 0.96, 0.95));
`;

const FRAGMENT = `
${PLANS}
${RAISED}
${SOLID_LIGHT}
in vec3 vAt; in vec2 vUv; flat in vec3 vNormal; flat in vec2 vSpan; flat in vec3 vInfo; flat in vec4 vState; flat in float vHouse;
out vec4 outColor;

/** 4×4の規則正しい網目。0〜1のしきい値を返す。 */
float mesh4(vec2 pixel) {
  ivec2 p = ivec2(pixel) & 3;
  int q = p.x ^ p.y;
  return (float(((q & 1) << 3) | ((p.y & 1) << 2) | (q & 2) | ((p.y & 2) >> 1)) + 0.5) / 16.0;
}

/** x が low から high の間なら 1。境目は、1画素の幅でなめらかにする。 */
float band(float x, float low, float high, float blur) { return clamp((x - low) / blur + 0.5, 0.0, 1.0) * clamp((high - x) / blur + 0.5, 0.0, 1.0); }

/** ともってからの秒数から、窓の明るさを決める。つき始めに少しだけまたたき、強く光ってから落ち着く。 */
float turnOn(float passed, float luck) {
  if (passed <= 0.0) return 0.0;
  float flicker = passed < 0.26 && luck > 0.55 && uCalm < 0.5 ? step(0.42, hash(floor(passed * 22.0) + luck * 57.0)) : 1.0;
  return min(1.0, passed * 9.0) * flicker * (1.0 + 2.2 * (1.0 - uCalm) * exp(-passed * 1.9));
}

void main() {
  vec3 toward = normalize(vAt - uEye);
  vec3 normal = normalize(vNormal);
  // 屋上の立ち上がりは、裏側からも見える
  if (dot(normal, toward) * uMirror > 0.0 && uMirror > 0.0) normal = -normal;
  int surface = int(vInfo.x + 0.5);
  int look = int(vInfo.y + 0.5);
  float seed = vInfo.z;
  float luck = hash(vHouse + 0.37);
  float foot = surface == 0 || surface == 3 ? max(0.0, vUv.y) : max(3.0, vAt.y);
  float litFor = uTime - vState.r;
  float lit = smoothstep(0.0, 1.0, litFor);
  // ともった瞬間は、建物の全体が暖かく照らされる
  float flash = litFor > 0.0 ? min(1.0, litFor * 8.0) * exp(-litFor * 2.4) * (1.0 - uCalm) : 0.0;

  // すぐ手前の建物は、視界をふさがないように、網目状に抜く
  float near = distance(vAt, uEye);
  if (uMirror > 0.0 && near < 15.0 && mesh4(gl_FragCoord.xy) > smoothstep(5.0, 15.0, near)) discard;

  // 窓の細かさ。小さくなりすぎた窓は、ならした明るさに置き換える
  vec4 plan = PLANS[look], pane = PANES[look];
  float floors = max(1.0, floor(vSpan.y / plan.y + 0.5));
  float columns = max(1.0, floor((vSpan.x - 0.4) / plan.x));
  vec2 cell = vec2((vUv.x - (vSpan.x - columns * plan.x) * 0.5) / plan.x, vUv.y / vSpan.y * floors);
  vec2 blur = max(fwidth(cell), vec2(1e-4));
  float coarse = smoothstep(0.30, 0.85, max(blur.x, blur.y));

  vec3 albedo; vec3 emit = vec3(0.0); float glass = 0.0;
  if (surface == 1) {
    // 石州瓦の赤茶と、いぶし瓦の灰色
    float kind = hash(vHouse * 1.9 + 4.1);
    vec3 tile = kind < 0.34 ? vec3(0.170, 0.092, 0.068) : kind < 0.80 ? vec3(0.145, 0.155, 0.175) : vec3(0.105, 0.100, 0.100);
    vec2 course = vec2(vUv.x / 0.42, vUv.y / 0.36);
    vec2 fine = fwidth(course);
    float rib = 0.62 + 0.38 * smoothstep(0.0, 0.5, abs(fract(course.x) - 0.5)) - 0.20 * step(0.86, fract(course.y));
    albedo = tile * (0.8 + 0.4 * luck) * mix(rib, 0.80, smoothstep(0.25, 0.7, max(fine.x, fine.y)));
  } else if (surface == 2 || surface == 4) {
    albedo = vec3(0.185, 0.190, 0.200) * (0.75 + 0.5 * luck);
  } else {
    float kind = hash(vHouse * 2.3 + 1.7);
    vec3 paint = kind < 0.30 ? vec3(0.42, 0.40, 0.36) : kind < 0.55 ? vec3(0.33, 0.31, 0.29) : kind < 0.72 ? vec3(0.24, 0.21, 0.18) : kind < 0.88 ? vec3(0.36, 0.38, 0.40) : vec3(0.17, 0.13, 0.10);
    albedo = look == 4 ? vec3(0.34, 0.30, 0.25) : paint;
  }

  bool hasWindows = surface == 0 && vSpan.x > 1.8 && cell.x > 0.0 && cell.x < columns && cell.y > 0.0 && cell.y < floors;
  if (hasWindows) {
    vec2 id = floor(cell), at = fract(cell);
    float key = vHouse * 0.713 + seed * 1.37 + id.x * 7.77 + id.y * 23.1;
    bool isShopfront = look == 3 && id.y < 0.5;
    // 家や店では、窓のない所もある
    float there = columns * floors < 3.5 ? 1.0 : look == 0 ? step(0.24, hash(key + 3.3)) : look == 5 ? step(0.30, hash(key + 3.3)) : 1.0;
    // 窓の少ない壁では、どれもともす。隣の家にはさまれた家も、ともったことが分かるように
    float share = mix(1.0, plan.z, smoothstep(2.0, 9.0, columns * floors)), power = plan.w;
    if (isShopfront) { pane = vec4(0.03, 0.97, 0.05, 0.82); there = 1.0; share = 0.86; power = 1.45; }
    vec3 warm = WARMS[look], cool = COOLS[look];
    ivec2 raised = raisedOf(vState.a);
    // 作業所では、どの窓にも、昼のような白い明かりがつく。強化した店は、店先が明るくなる
    if (raised.y >= 0) power *= 0.9 + 0.15 * float(raised.x);
    else if (raised.x > 0) { warm = vec3(0.55, 0.78, 1.0); cool = vec3(0.88, 0.95, 1.0); share = 1.0; power *= 0.78 + 0.10 * float(raised.x); }
    // 事務所は、階ごとにまとまって明かりがつく
    float wake = look == 1 || look == 6 ? mix(hash(key + 9.1), hash(vHouse + id.y * 5.3 + 2.2), 0.55) : hash(key + 9.1);
    float shape = band(at.x, pane.x, pane.y, blur.x) * band(at.y, pane.z, pane.w, blur.y);
    glass = shape * there;
    float on = step(wake, share) * turnOn(litFor - hash(key + 5.7) * (0.30 + min(0.9, floors * 0.11)) - id.y * 0.05, hash(key + 6.1));
    vec3 tint = mix(warm, cool, pow(hash(key + 8.4), 2.2));
    // 部屋の中は、天井に近いほど明るい。カーテンの合わせ目が、細く暗く見える
    float inside = 0.72 + 0.42 * smoothstep(pane.z, pane.w, at.y);
    float seam = 1.0 - 0.45 * band(at.x, (pane.x + pane.y) * 0.5 - 0.012, (pane.x + pane.y) * 0.5 + 0.012, blur.x);
    vec3 pattern = tint * on * glass * inside * seam * (0.30 + 1.15 * pow(hash(key + 7.9), 1.6));
    // 窓のまわりの壁が、ほんのり明るむ
    vec2 gap = max(vec2(pane.x - at.x, pane.z - at.y), vec2(at.x - pane.y, at.y - pane.w)) * vec2(plan.x, vSpan.y / floors);
    pattern += tint * on * there * (1.0 - glass) * exp(-length(max(gap, 0.0)) * 3.2) * 0.07;
    float average = (pane.y - pane.x) * (pane.w - pane.z) * (look == 0 ? 0.76 : look == 5 ? 0.70 : 1.0) * share;
    float slowly = clamp(litFor / 1.2, 0.0, 1.0) * (1.0 + 2.2 * flash);
    vec3 even = mix(warm, cool, 0.30) * average * slowly * (0.75 + 0.5 * hash(vHouse + seed));
    emit = mix(pattern, even * 0.72, coarse) * power * 2.3;
    // 店先の上に、横に長い看板が光る
    if (raised.y >= 0 && id.y < 0.5) emit += SIGNS[raised.y] * lit * mix(band(at.y, 0.86, raised.x > 2 ? 0.99 : 0.95, blur.y) * 2.8, 0.30, coarse);
    glass *= 1.0 - coarse * 0.6;
  }

  vec3 color = albedo * lightOn(vAt, normal, foot);
  // 暗い窓ガラスには、空が映る
  vec3 mirror = reflect(toward, normal);
  float facing = 1.0 - max(0.0, dot(-toward, normal));
  color = mix(color, vec3(0.0035, 0.0055, 0.0090) + skyColor(vec3(mirror.x, abs(mirror.y), mirror.z)) * (0.35 + 1.2 * facing * facing * facing), glass);
  color += emit;

  vec4 town = townLight(vAt.xz, 1.0);
  // 屋根は、明かりの戻った建物ほど、ほのかに暖かい。取った一角では、その色に染まる
  if (surface == 1 || surface == 2) color += albedo * WARM * lit * 0.26 + albedo * ownedTint(town.a) * mix(0.07, 0.30, uFar);
  color += (albedo * 1.5 + 0.10) * WARM * flash * (0.45 + 0.55 * exp(-foot / 9.0));
  color += waves(vAt.xz) * (0.10 + 0.55 * max(0.0, normal.y)) * exp(-foot / 18.0);

  // 印。直せる建物は、窓の明かりより暗い青に、選んだ建物は少し明るい青に染まる
  if (vState.g > 0.5) {
    float appear = smoothstep(0.0, 0.7, uTime - vState.b);
    bool isOpen = vState.g < 1.5;
    vec3 tint = isOpen ? vec3(0.16, 0.48, 1.0) : vState.g < 2.5 ? vec3(0.40, 0.62, 0.90) : vec3(0.34, 0.64, 1.0);
    float rim = pow(facing, 3.0) * (isOpen ? 0.05 : 0.12);
    float body = isOpen ? 0.036 : vState.g < 2.5 ? 0.050 : 0.075;
    color += tint * appear * (isOpen ? uMarks : 1.0) * (body + rim + (isOpen ? 0.02 : 0.05) * exp(-foot / 1.4)) * (normal.y > 0.3 ? 1.35 : 1.0);
  }
  outColor = vec4(haze(color, vAt), 1.0);
}
`;

export function houseMaterial(states: HouseStates): RawShaderMaterial {
  return makeMaterial(VERTEX, FRAGMENT, { uniforms: { uStates: { value: states.texture } }, side: DoubleSide });
}
