// 3Dの街のシェーダーで共通に使う部分。世界の座標は x（東）、高さ、y（南）の順。

import { AddEquation, CustomBlending, GLSL3, OneFactor, RawShaderMaterial, Vector2, Vector3, Vector4, type IUniform, type ShaderMaterialParameters, type Texture } from 'three';

/** 同時に広がる光の輪の数の上限 */
export const WAVES = 4;

/** すべての立体で共有する値。ここを書き換えると、全部に効く。 */
export const shared = {
  uTime: { value: 0 },
  uEye: { value: new Vector3() },
  uForward: { value: new Vector3() },
  /** 奥行き 1 m の所で、1 m が画面の何ピクセルになるか */
  uZoom: { value: 1 },
  /** 描いている画面の大きさ（ピクセル） */
  uSize: { value: new Vector2(1, 1) },
  /** 1 でそのまま、-1 で水面に映った姿 */
  uMirror: { value: 1 },
  /** 上から見た街の明かり（rgb）と、陣地（a） */
  uLight: { value: null as Texture | null },
  uLightBox: { value: new Vector4(0, 0, 1, 1) },
  /** 月の影（r）と、建物の足元の暗さのもと（g） */
  uShade: { value: null as Texture | null },
  uShadeBox: { value: new Vector4(0, 0, 1, 1) },
  uMoon: { value: new Vector3(-0.5, 0.62, -0.35).normalize() },
  /** かすみ始める距離と、かすむ速さ */
  uHaze: { value: new Vector2(3000, 1 / 3000) },
  /** 街のうち、明かりが戻った割合（0〜1）。空のほの明るさに使う。 */
  uShare: { value: 0 },
  /** 直した所から広がる光の輪。x, y, 半径, 強さ。 */
  uWaves: { value: Array.from({ length: WAVES }, () => new Vector4(0, 0, 0, 0)) },
  /** 引いた景色ほど 1 に近い。陣地の色を濃くするのに使う。 */
  uFar: { value: 0 },
  /** 演出を控えめにするとき 1。またたきと、ともった瞬間の強い光を止める。 */
  uCalm: { value: 0 },
  /** 直せる建物の印の濃さ（0〜1）。引いた景色では 0 にして、夜景だけを見せる。 */
  uMarks: { value: 1 },
} satisfies Record<string, IUniform>;

const HEAD = `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform float uTime;
uniform vec3 uEye;
uniform vec3 uForward;
uniform float uZoom;
uniform vec2 uSize;
uniform float uMirror;
uniform sampler2D uLight;
uniform vec4 uLightBox;
uniform sampler2D uShade;
uniform vec4 uShadeBox;
uniform vec3 uMoon;
uniform vec2 uHaze;
uniform float uShare;
uniform vec4 uWaves[${WAVES}];
uniform float uFar;
uniform float uCalm;
uniform float uMarks;

const vec3 MOONLIGHT = vec3(0.180, 0.250, 0.400);
const vec3 SKYLIGHT = vec3(0.056, 0.080, 0.132);
const vec3 WARM = vec3(1.0, 0.56, 0.24);
const vec3 OWN = vec3(1.0, 0.40, 0.075);
const vec3 GOLD = vec3(1.0, 0.60, 0.17);

float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
/** sRGB の色を、光の量に直す。 */
vec3 linear(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }
`;

const VERTEX = `
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
/** その奥行きで、1 m が画面の何ピクセルになるか */
float pixelsAt(vec3 at) { return uZoom / max(0.5, dot(at - uEye, uForward)); }
vec4 project(vec3 at) { return projectionMatrix * viewMatrix * vec4(at.x, at.y * uMirror, at.z, 1.0); }
`;

const FRAGMENT = `
/** 上から見た街の明かり。lod を上げるほど、まわりを広くならした値になる。 */
vec4 townLight(vec2 at, float lod) {
  vec2 uv = (at - uLightBox.xy) * uLightBox.zw;
  vec2 inside = smoothstep(vec2(0.0), vec2(0.02), uv) * smoothstep(vec2(0.0), vec2(0.02), 1.0 - uv);
  return textureLod(uLight, uv, lod) * inside.x * inside.y;
}
/** 月の光が届く割合と、空の光が届く割合 */
vec2 openness(vec2 at) {
  vec2 uv = (at - uShadeBox.xy) * uShadeBox.zw;
  float shadow = textureLod(uShade, uv, 0.6).r;
  float near = textureLod(uShade, uv, 2.6).g * 0.6 + textureLod(uShade, uv, 4.2).g * 0.6;
  return vec2(1.0 - shadow, 1.0 - 0.72 * min(1.0, near));
}
vec3 waves(vec2 at) {
  float sum = 0.0;
  for (int i = 0; i < ${WAVES}; i++) {
    vec4 wave = uWaves[i];
    if (wave.w <= 0.0) continue;
    float gap = distance(at, wave.xy) - wave.z;
    float width = 1.6 + wave.z * 0.07;
    sum += wave.w * (exp(-gap * gap / (width * width)) + 0.16 * smoothstep(0.0, -wave.z, gap));
  }
  return vec3(1.0, 0.66, 0.34) * sum;
}
/** 街の明かりのある所では、目が慣れて、月明かりが弱く見える。 */
float dimmed(vec3 town) { return 1.0 / (1.0 + max(town.r, town.g) * 3.2); }
/** 遊ぶ範囲の外へ、どれだけ離れているか（m） */
float awayFromTown(vec2 at) {
  vec2 middle = uLightBox.xy + 0.5 / uLightBox.zw, half2 = 0.5 / uLightBox.zw - 120.0;
  return length(max(abs(at - middle) - half2, 0.0));
}
/** 真上から見た湖の色。街から遠い陸も、この色へ溶かして、地図の端が見えないようにする。 */
const vec3 DEEP = vec3(0.0022, 0.0042, 0.0072);
/** 陣地の色。1 で自分の一角、2 で全棟を直した一角。 */
vec3 ownedTint(float owned) { return mix(OWN, GOLD, clamp(owned - 1.0, 0.0, 1.0)) * min(owned, 1.6); }

/** 空の色。toward は、見上げる向き。 */
vec3 skyColor(vec3 toward) {
  float up = max(toward.y, 0.0);
  vec3 night = mix(vec3(0.0125, 0.0215, 0.0420), vec3(0.0026, 0.0050, 0.0125), pow(up, 0.42));
  vec3 glow = vec3(0.040, 0.027, 0.020) * uShare * exp(-up * 8.0);
  return night + glow;
}
/** 地平線の近くの、かすんだ陸の色。空より少し暗い。 */
vec3 mist(vec3 toward) { return skyColor(vec3(toward.x, 0.0, toward.z)) * 0.50; }
vec3 haze(vec3 color, vec3 at) {
  float far = max(0.0, distance(at, uEye) - uHaze.x) * uHaze.y;
  vec3 toward = normalize(at - uEye);
  return mix(mist(toward), color, exp(-far * far - far * 0.25));
}
`;

export const BLENDS = {
  /** 光を足す。 */
  add: { transparent: true, depthWrite: false, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor },
} as const satisfies Record<string, ShaderMaterialParameters>;

/** 共通の部分をつないで、素材を作る。uniforms には、共有の値に加えるものだけを渡す。 */
export function makeMaterial(vertex: string, fragment: string, options: ShaderMaterialParameters = {}): RawShaderMaterial {
  const { uniforms, ...rest } = options;
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: HEAD + VERTEX + vertex,
    fragmentShader: HEAD + FRAGMENT + fragment,
    uniforms: { ...shared, ...uniforms },
    ...rest,
  });
}
