// 描いた景色を画面に出す仕上げ。明るい所から光をにじませ、明るさを画面の範囲に収める。

import {
  BufferAttribute, BufferGeometry, HalfFloatType, LinearFilter, Mesh, OrthographicCamera, RGBAFormat, Scene, Vector2, WebGLRenderTarget, type RawShaderMaterial, type Texture, type WebGLRenderer,
} from 'three';
import { BLENDS, makeMaterial } from './glsl.ts';
import { still } from './town-light.ts';

/** 光のにじみを作る、縮めた絵の数。多いほど広くにじむ。 */
const LEVELS = 6;

const VERTEX = `in vec2 position; out vec2 vUv; void main() { vUv = position * 0.5 + 0.5; gl_Position = vec4(position, 0.0, 1.0); }`;

/** 半分の大きさに縮める。最初の1回だけ、暗い所を除く。 */
const SHRINK = `
in vec2 vUv; out vec4 outColor;
uniform sampler2D uImage; uniform vec2 uTexel; uniform float uFirst;
vec3 pick(float x, float y) {
  vec3 color = min(textureLod(uImage, vUv + vec2(x, y) * uTexel, 0.0).rgb, vec3(24.0));
  if (uFirst < 0.5) return color;
  float light = max(color.r, max(color.g, color.b));
  float soft = clamp(light - 0.32, 0.0, 0.9);
  // 1点だけ飛び抜けて明るい画素がちらつかないように、明るいほど重みを下げる
  return color * max(soft * soft / 1.8, light - 0.80) / max(light, 1e-4) / (1.0 + light * 0.12);
}
void main() {
  vec3 center = pick(0.0, 0.0);
  vec3 inner = pick(-1.0, -1.0) + pick(1.0, -1.0) + pick(-1.0, 1.0) + pick(1.0, 1.0);
  vec3 cross = pick(-2.0, 0.0) + pick(2.0, 0.0) + pick(0.0, -2.0) + pick(0.0, 2.0);
  vec3 corners = pick(-2.0, -2.0) + pick(2.0, -2.0) + pick(-2.0, 2.0) + pick(2.0, 2.0);
  outColor = vec4(center * 0.125 + inner * 0.125 + cross * 0.0625 + corners * 0.03125, 1.0);
}`;

/** ぼかしながら倍に広げて、1つ大きい絵に足す。 */
const SPREAD = `
in vec2 vUv; out vec4 outColor;
uniform sampler2D uImage; uniform vec2 uTexel; uniform float uWeight;
void main() {
  vec3 sum = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    sum += textureLod(uImage, vUv + vec2(x, y) * uTexel, 0.0).rgb * float((2 - abs(x)) * (2 - abs(y)));
  outColor = vec4(sum / 16.0 * uWeight, 0.0);
}`;

const FINISH = `
in vec2 vUv; out vec4 outColor;
uniform sampler2D uImage; uniform sampler2D uBloom; uniform float uExposure; uniform float uBloomPower;
vec3 tone(vec3 x) { return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec3 color = textureLod(uImage, vUv, 0.0).rgb + textureLod(uBloom, vUv, 0.0).rgb * uBloomPower;
  vec2 edge = vUv - 0.5;
  color *= uExposure * (1.0 - 0.42 * dot(edge, edge));
  color = tone(color);
  color = mix(color * 12.92, 1.055 * pow(max(color, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color));
  // 暗い空や湖に縞が出ないように、1段階より小さなざらつきを足す
  float grain = hash2(gl_FragCoord.xy + fract(uTime) * 61.0) + hash2(gl_FragCoord.yx + fract(uTime) * 17.0 + 7.0) - 1.0;
  outColor = vec4(color + grain / 255.0, 1.0);
}`;

export class Finish {
  /** 景色を描き込む絵 */
  readonly scene: WebGLRenderTarget;
  private readonly levels: WebGLRenderTarget[];
  private readonly stage = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly screen: Mesh;
  private readonly shrink: RawShaderMaterial;
  private readonly spread: RawShaderMaterial;
  readonly finish: RawShaderMaterial;

  constructor(samples: number) {
    const target = (options = {}) => new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, ...options });
    this.scene = target({ samples, depthBuffer: true });
    this.levels = Array.from({ length: LEVELS }, () => target());
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
    const plain = { depthTest: false, depthWrite: false };
    const image = () => ({ uImage: { value: null as Texture | null }, uTexel: { value: new Vector2() } });
    this.shrink = makeMaterial(VERTEX, SHRINK, { uniforms: { ...image(), uFirst: { value: 0 } }, ...plain });
    this.spread = makeMaterial(VERTEX, SPREAD, { uniforms: { ...image(), uWeight: { value: 1 } }, ...BLENDS.add, ...plain });
    this.finish = makeMaterial(VERTEX, FINISH, { uniforms: { ...image(), uBloom: { value: null as Texture | null }, uExposure: { value: 1.12 }, uBloomPower: { value: 0.34 } }, ...plain });
    this.screen = new Mesh(geometry, this.finish);
    still(this.screen);
    this.stage.add(this.screen);
  }

  resize(width: number, height: number): void {
    this.scene.setSize(width, height);
    this.levels.forEach((level, i) => level.setSize(Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))));
  }

  /** 描き終えた景色に、光のにじみを足して画面に出す。 */
  show(renderer: WebGLRenderer): void {
    let from = this.scene;
    this.levels.forEach((level, i) => {
      this.shrink.uniforms.uFirst!.value = i === 0 ? 1 : 0;
      this.draw(renderer, this.shrink, from, level);
      from = level;
    });
    for (let i = LEVELS - 1; i > 0; i--) {
      this.spread.uniforms.uWeight!.value = 0.86;
      this.draw(renderer, this.spread, this.levels[i]!, this.levels[i - 1]!);
    }
    this.finish.uniforms.uBloom!.value = this.levels[0]!.texture;
    this.draw(renderer, this.finish, this.scene, null);
  }

  private draw(renderer: WebGLRenderer, material: RawShaderMaterial, from: WebGLRenderTarget, to: WebGLRenderTarget | null): void {
    material.uniforms.uImage!.value = from.texture;
    material.uniforms.uTexel!.value.set(1 / from.width, 1 / from.height);
    this.screen.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.stage, this.camera);
  }
}
