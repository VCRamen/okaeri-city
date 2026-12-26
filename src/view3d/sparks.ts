// 光の粒。街灯や、屋上の赤い灯りのように、遠くからでも点として見える光を描く。

import { InstancedBufferAttribute, Mesh, type InstancedBufferGeometry } from 'three';
import { BLENDS, makeMaterial } from './glsl.ts';
import { NEVER, instanced, still } from './town-light.ts';

export interface Spark {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** 半径（m）と、画面での最小の半径（ピクセル） */
  readonly size: number;
  readonly minSize: number;
  readonly color: readonly [number, number, number];
  /** 0 でなければ、この周期（秒）でゆっくり明滅する。 */
  readonly blink?: number;
}

const VERTEX = `
in vec2 corner; in vec4 place; in vec4 tint; in vec2 more; in float at;
out vec2 vAt; flat out vec3 vTint;
void main() {
  float passed = uTime - at;
  float px = pixelsAt(place.xyz);
  float radius = max(place.w * px, more.x);
  // 柱の頭に隠れないように、少しだけ手前で描く
  vec3 center = vec3(place.x, place.y * uMirror, place.z);
  vec4 clip = projectionMatrix * viewMatrix * vec4(center + normalize(uEye - center) * 0.7, 1.0);
  // 小さく見えるはずの光を大きく描く分、暗くする。遠くの街灯が、近くと同じ明るさで並ばないように
  float shrink = pow(min(1.0, place.w * px / more.x), 0.62);
  float beat = more.y > 0.0 ? 0.08 + 0.92 * smoothstep(0.35, 0.65, 0.5 + 0.5 * sin(uTime * 6.2832 / more.y + place.x)) : 1.0;
  float on = passed > 0.0 ? min(1.0, passed * 6.0) * (1.0 + 3.0 * exp(-passed * 2.6)) : 0.0;
  float far = max(0.0, distance(place.xyz, uEye) - uHaze.x) * uHaze.y;
  vTint = tint.rgb * on * shrink * beat * exp(-far * far - far * 0.25);
  vAt = corner;
  clip.xy += corner * radius * 2.0 / uSize * clip.w;
  clip.z -= 0.0004 * clip.w;
  gl_Position = on > 0.0 && clip.w > 0.5 ? clip : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const FRAGMENT = `
in vec2 vAt; flat in vec3 vTint; out vec4 outColor;
void main() {
  float gap = dot(vAt, vAt);
  if (gap > 1.0) discard;
  float core = exp(-gap * 9.0) + 0.16 * (1.0 - gap) * (1.0 - gap);
  outColor = vec4(vTint * core, 0.0);
}
`;

export class Sparks {
  readonly mesh: Mesh;
  private readonly times: InstancedBufferAttribute;

  constructor(sparks: readonly Spark[], order: number) {
    const count = sparks.length;
    const geometry: InstancedBufferGeometry = instanced({
      place: [new Float32Array(sparks.flatMap(({ x, y, z, size }) => [x, z, y, size])), 4],
      tint: [new Float32Array(sparks.flatMap(({ color }) => [...color, 1])), 4],
      more: [new Float32Array(sparks.flatMap(({ minSize, blink = 0 }) => [minSize, blink])), 2],
      at: [new Float32Array(count).fill(NEVER), 1],
    }, count);
    this.times = geometry.getAttribute('at') as InstancedBufferAttribute;
    this.mesh = still(new Mesh(geometry, makeMaterial(VERTEX, FRAGMENT, BLENDS.add)), order);
  }

  /** それぞれの光がともる時刻（秒）を決める。ともらないものは Infinity。 */
  light(when: (index: number) => number): void {
    const data = this.times.array as Float32Array;
    for (let i = 0; i < data.length; i++) {
      const at = when(i);
      data[i] = at < Infinity ? at : NEVER;
    }
    this.times.needsUpdate = true;
  }
}
