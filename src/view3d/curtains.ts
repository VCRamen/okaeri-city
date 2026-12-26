// 取った一角を囲む、光のとばり。境目に沿って薄い光の壁を立てて、低い角度から見ても、どこが自分の街か分かるようにする。

import { Mesh, type DataTexture } from 'three';
import type { Block } from '../core/blocks.ts';
import type { Ground } from '../core/solids.ts';
import { subdivide } from './flat-mesh.ts';
import { BLENDS, makeMaterial } from './glsl.ts';
import { toPoints } from './roofs.ts';
import { ORDER } from './scenery.ts';
import { instanced, still } from './town-light.ts';

/** とばりの高さ（m）と、引いて見ても保つ、画面での高さ（ピクセル） */
const HEIGHT = { real: 5, least: 13 };

export interface Curtains {
  readonly mesh: Mesh;
}

/** owns は、一角ごとの、取った時刻と、色の広がり始める所の絵 */
export function makeCurtains(blocks: readonly Block[], ground: Ground, owns: DataTexture): Curtains {
  const walls: number[] = [];
  const looks: number[] = [];
  blocks.forEach(({ shape }, block) => {
    for (const ring of shape.flat()) {
      const points = toPoints(ring);
      const line = subdivide([...points, points[0]!], 16);
      line.slice(1).forEach((b, i) => {
        const a = line[i]!;
        walls.push(a.x, a.y, b.x, b.y);
        looks.push(block, ground.at(a), ground.at(b));
      });
    }
  });
  const count = walls.length / 4;
  const geometry = instanced({ wall: [new Float32Array(walls), 4], look: [new Float32Array(looks), 3] }, count);
  const mesh = still(new Mesh(geometry, makeMaterial(
    `in vec2 corner; in vec4 wall; in vec3 look;
    uniform sampler2D uOwns;
    out float vUp; out vec3 vAt; flat out vec2 vOwn;
    void main() {
      vec4 own = texelFetch(uOwns, ivec2(int(look.x + 0.5), 0), 0);
      if (own.x > 1e8) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      bool isEnd = corner.x > 0.0;
      vec2 at = isEnd ? wall.zw : wall.xy;
      vec3 foot = vec3(at.x, isEnd ? look.z : look.y, at.y);
      // 色が届いた所から、下から上へ伸びる
      float reached = uTime - own.x - distance(at, own.yz) / 150.0;
      float tall = max(${HEIGHT.real.toFixed(1)}, ${HEIGHT.least.toFixed(1)} / pixelsAt(foot)) * smoothstep(0.0, 0.7, reached);
      vUp = corner.y * 0.5 + 0.5;
      vAt = foot + vec3(0.0, 0.1 + vUp * tall, 0.0);
      vOwn = vec2(reached, uTime - own.w);
      gl_Position = project(vAt);
    }`,
    `in float vUp; in vec3 vAt; flat in vec2 vOwn; out vec4 outColor;
    void main() {
      float filled = smoothstep(0.0, 1.0, vOwn.y);
      vec3 tint = mix(OWN, GOLD, filled);
      float fall = pow(clamp(1.0 - vUp, 0.0, 1.0), 2.4);
      float flash = 1.0 + 2.2 * exp(-max(0.0, vOwn.x) * 1.7) + 1.6 * filled * exp(-max(0.0, vOwn.y) * 1.4);
      float shimmer = 0.86 + 0.14 * noise(vec2((vAt.x + vAt.z) * 0.22, uTime * 0.6));
      outColor = vec4(tint * fall * flash * shimmer * mix(0.22, 0.30, filled) * step(0.0, vOwn.x), 0.0);
    }`,
    { uniforms: { uOwns: { value: owns } }, ...BLENDS.add, side: 2 },
  )), ORDER.curtain);
  return { mesh };
}
