// 空と、街を囲む遠くの山。

import { BufferAttribute, BufferGeometry, Mesh } from 'three';
import { scatter, type Point } from '../core/geo.ts';
import { makeMaterial } from './glsl.ts';
import { ORDER } from './scenery.ts';
import { still } from './town-light.ts';

/** 画面いっぱいに、見上げる向きから空の色を塗る。 */
export function makeSky(): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  return still(new Mesh(geometry, makeMaterial(
    `in vec2 position; out vec3 vToward;
    uniform mat4 uUnproject;
    void main() {
      vec4 far = uUnproject * vec4(position, 1.0, 1.0);
      vToward = far.xyz / far.w - uEye;
      gl_Position = vec4(position, 0.0, 1.0);
    }`,
    `in vec3 vToward; out vec4 outColor;
    void main() {
      vec3 toward = normalize(vToward);
      vec3 color = skyColor(toward);
      if (toward.y > 0.0) {
        // 星。街が明るくなるほど、低い空の星は見えにくくなる
        vec3 grid = toward * 210.0;
        vec3 cell = floor(grid);
        float pick = hash2(cell.xy + cell.z * 17.3);
        float star = step(0.9962, pick) * smoothstep(0.5, 0.1, length(fract(grid) - 0.5));
        float twinkle = 0.72 + 0.28 * sin(uTime * (1.0 + pick * 3.0) + pick * 900.0);
        color += vec3(0.75, 0.84, 1.0) * star * twinkle * smoothstep(0.02, 0.35, toward.y) * (0.55 - 0.35 * uShare) * (0.4 + 2.0 * hash(pick * 91.0));
        float moon = dot(toward, uMoon);
        color += vec3(1.0, 0.96, 0.86) * smoothstep(0.99985, 0.99991, moon) * 2.6;
        color += vec3(0.20, 0.25, 0.36) * (pow(max(0.0, moon), 900.0) * 0.55 + pow(max(0.0, moon), 60.0) * 0.10);
      }
      outColor = vec4(color, 1.0);
    }`,
    { uniforms: { uUnproject: { value: null } }, depthTest: false, depthWrite: false },
  )), ORDER.sky);
}

/** 見る人のまわりに立てる、山の影。高さは、街の真ん中から見上げた角度で決める。isHome は松江のあたりの山並み、ほかの街では、どこにでもある低い山にする。isSea は、その方角（北が0、時計回り、ラジアン）に海が開けているか。 */
export function makeMountains(center: Point, isHome = true, isSea: (angle: number) => boolean = () => false): Mesh {
  const [radius, steps] = [11_000, 360];
  const wave = (angle: number, count: number, seed: number) => {
    const at = (angle / (Math.PI * 2)) * count;
    const [i, t] = [Math.floor(at), at - Math.floor(at)];
    const smooth = t * t * (3 - 2 * t);
    return scatter((i % count) + seed) * (1 - smooth) + scatter(((i + 1) % count) + seed) * smooth;
  };
  /** 方角（北が0、時計回り、度）の近くだけを盛り上げる。 */
  const peak = (degrees: number, at: number, width: number, height: number) => {
    const gap = Math.abs(((degrees - at + 540) % 360) - 180);
    return height * Math.max(0, 1 - gap / width) ** 1.4;
  };
  /** 海の開けた方角では低くする。すぐ隣の方角とならして、山が急に切れないようにする。 */
  const openness = Array.from({ length: steps }, (_, i) => (isSea((i / steps) * Math.PI * 2) ? 1 : 0));
  const open = (angle: number) => {
    const at = Math.round((angle / (Math.PI * 2)) * steps);
    let sum = 0;
    for (let k = -8; k <= 8; k++) sum += openness[(at + k + steps) % steps]!;
    return sum / 17;
  };
  const height = (angle: number) => {
    if (!isHome) return (90 + 210 * wave(angle, 9, 11) + 90 * wave(angle, 31, 52) + 30 * wave(angle, 97, 40)) * (1 - open(angle)) + 4;
    const degrees = (angle * 180) / Math.PI;
    // 北は島根半島の山並み、西は湖が開けて低い、東北東に嵩山と和久羅山、南東の遠くに大山
    const range = 250 + 190 * Math.cos(angle) - peak(degrees, 262, 60, 190);
    const rough = 0.62 + 0.5 * wave(angle, 14, 3) + 0.24 * wave(angle, 37, 90) + 0.10 * wave(angle, 97, 40);
    return Math.max(40, range * rough) + peak(degrees, 62, 13, 430) + peak(degrees, 71, 9, 260) + peak(degrees, 118, 10, 420);
  };
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = ((i % steps) / steps) * Math.PI * 2;
    const [x, y] = [center.x + Math.sin(angle) * radius, center.y - Math.cos(angle) * radius];
    positions.push(x, -400, y, x, height(angle), y);
    if (i < steps) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(index);
  return still(new Mesh(geometry, makeMaterial(
    `in vec3 position; out vec3 vAt; void main() { vAt = position; gl_Position = project(position); }`,
    `in vec3 vAt; out vec4 outColor;
    void main() {
      vec3 toward = normalize(vAt - uEye);
      outColor = vec4(mist(toward) * mix(1.0, 0.66, smoothstep(0.0, 300.0, vAt.y)), 1.0);
    }`,
    { side: 2, depthTest: false, depthWrite: false },
  )), ORDER.backdrop);
}
