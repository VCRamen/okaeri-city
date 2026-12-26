// 直した建物から立ちのぼる暖かい光の粒と、鉄骨ができた作業所で散る溶接の火花。どちらも2秒ほどで消える。

import { type InstancedBufferAttribute, Mesh } from 'three';
import type { Coords, Point } from '../core/geo.ts';
import type { Point3 } from './camera3.ts';
import { BLENDS, makeMaterial } from './glsl.ts';
import { NEVER, instanced, still } from './town-light.ts';

/** 1棟から出る粒の数と、同時に光らせておく棟の数の上限 */
const EACH = 26;
const BURSTS = 6;

const VERTEX = `
in vec2 corner; in vec4 place; in vec2 toss; in float luck;
out vec2 vAt; flat out vec3 vTint;
void main() {
  // toss は、火花をはじく向き。立ちのぼる粒では 0
  bool isSpark = dot(toss, toss) > 0.0;
  float passed = uTime - place.w - hash(luck + 2.1) * 0.45;
  float life = passed / ((1.5 + 0.9 * hash(luck + 4.3)) * (isSpark ? 0.55 : 1.0));
  float rise = 1.0 - (1.0 - life) * (1.0 - life);
  vec2 aside = vec2(hash(luck + 5.1), hash(luck + 6.7)) - 0.5;
  vec3 center = place.xyz + vec3(aside.x, 0.0, aside.y) * (0.6 + 6.0 * life) + vec3(0.5 * sin(passed * 3.0 + luck), rise * (5.0 + 11.0 * hash(luck + 8.9)), 0.0);
  vec3 tint = vec3(4.6, 2.5, 0.95);
  if (isSpark) {
    // 手元からはじけて、落ちながら、白から赤へ冷める
    vec3 way = vec3(toss.x * (0.6 + 4.2 * hash(luck + 7.7)) + aside.x * 7.0, 2.5 + 6.0 * hash(luck + 8.9), toss.y * (0.6 + 4.2 * hash(luck + 9.3)) + aside.y * 7.0);
    center = place.xyz + way * passed - vec3(0.0, 5.2 * passed * passed, 0.0);
    tint = mix(vec3(7.0, 7.4, 8.0), vec3(6.0, 2.0, 0.5), clamp(life * 1.4, 0.0, 1.0));
  }
  float px = pixelsAt(center);
  float size = 0.13 + 0.13 * hash(luck + 1.7);
  float radius = max(size * 2.2 * px, 1.5);
  float on = life > 0.0 && life < 1.0 ? smoothstep(0.0, 0.10, life) * pow(1.0 - life, 1.4) * pow(min(1.0, size * 2.2 * px / 1.5), 0.6) : 0.0;
  vAt = corner;
  vTint = tint * on;
  vec4 clip = project(center);
  clip.xy += corner * radius * 2.0 / uSize * clip.w;
  gl_Position = on > 0.0 && clip.w > 0.5 ? clip : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const FRAGMENT = `
in vec2 vAt; flat in vec3 vTint; out vec4 outColor;
void main() {
  float gap = dot(vAt, vAt);
  if (gap > 1.0) discard;
  outColor = vec4(vTint * (exp(-gap * 7.0) + 0.14 * (1.0 - gap) * (1.0 - gap)), 0.0);
}
`;

export class Embers {
  readonly mesh: Mesh;
  private readonly places: InstancedBufferAttribute;
  private readonly tosses: InstancedBufferAttribute;
  private next = 0;

  constructor(order: number) {
    const count = EACH * BURSTS;
    const geometry = instanced({
      place: [Float32Array.from({ length: count * 4 }, () => NEVER), 4],
      toss: [new Float32Array(count * 2), 2],
      luck: [Float32Array.from({ length: count }, (_, i) => i * 1.713), 1],
    }, count);
    this.places = geometry.getAttribute('place') as InstancedBufferAttribute;
    this.tosses = geometry.getAttribute('toss') as InstancedBufferAttribute;
    this.mesh = still(new Mesh(geometry, makeMaterial(VERTEX, FRAGMENT, BLENDS.add)), order);
  }

  /** 建物の屋根の縁から、粒を放つ。top は、縁の高さ（m）。 */
  burst(ring: Coords, top: number, now: number): void {
    for (let i = 0; i < EACH; i++) {
      const corner = Math.floor((i / EACH) * (ring.length / 2)) * 2;
      const next = (corner + 2) % ring.length;
      const t = Math.random();
      const [x, y] = [ring[corner]! + (ring[next]! - ring[corner]!) * t, ring[corner + 1]! + (ring[next + 1]! - ring[corner + 1]!) * t];
      this.release({ x, y, z: top }, { x: 0, y: 0 }, now);
    }
  }

  /** 手元 at から、out の向き（長さ1）へ、溶接の火花を散らす。 */
  spray(at: Point3, out: Point, now: number): void {
    for (let i = 0; i < EACH; i++) this.release(at, out, now);
  }

  private release({ x, y, z }: Point3, toss: Point, now: number): void {
    this.places.set([x, z, y, now], this.next * 4);
    this.tosses.set([toss.x, toss.y], this.next * 2);
    this.next = (this.next + 1) % (EACH * BURSTS);
    this.places.needsUpdate = this.tosses.needsUpdate = true;
  }
}
