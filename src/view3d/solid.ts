// 建物のほかの、単純な立体（木、街灯の柱、橋、天守、ロボット）に使う素材と、形を組み立てる道具。

import { BufferAttribute, BufferGeometry, DoubleSide, type RawShaderMaterial, type ShaderMaterialParameters } from 'three';
import { makeMaterial } from './glsl.ts';
import { SOLID_LIGHT } from './houses.ts';

type Vertex = readonly [x: number, height: number, y: number];

/** 面の質感。明かりがともると光る面には、光の強さを付ける。 */
export interface Paint {
  /** sRGB の色 */
  readonly color: number;
  /** 明かりがともったときの光の強さ */
  readonly glow?: number;
}

/** 色の付いた面を集めて、1つの立体にする。 */
export class SolidBuilder {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly paint: number[] = [];
  private readonly index: number[] = [];

  get isEmpty(): boolean {
    return this.index.length === 0;
  }

  face(corners: readonly Vertex[], { color, glow = 0 }: Paint): void {
    const first = this.position.length / 3;
    const [a, b, c] = corners as [Vertex, Vertex, Vertex];
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
    const length = Math.hypot(...n) || 1;
    for (const corner of corners) {
      this.position.push(...corner);
      this.normal.push(n[0] / length, n[1] / length, n[2] / length);
      this.paint.push(((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255, glow);
    }
    for (let i = 2; i < corners.length; i++) this.index.push(first, first + i - 1, first + i);
  }

  /** 上へ行くほど細くなってもよい、四角い塊。half は底の、top は上面の、幅と奥行きの半分（m）。 */
  block({ x, y, z, angle = 0 }: { x: number; y: number; z: number; angle?: number }, half: readonly [number, number], height: number, paint: Paint, top: readonly [number, number] = half, roof: Paint = paint): void {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const at = (across: number, along: number, h: number): Vertex => [x + across * cos - along * sin, z + h, y + across * sin + along * cos];
    const low = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, k]) => at(i! * half[0], k! * half[1], 0));
    const high = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, k]) => at(i! * top[0], k! * top[1], height));
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.face([low[i]!, high[i]!, high[j]!, low[j]!], paint);
    }
    this.face([high[0]!, high[3]!, high[2]!, high[1]!], roof);
  }

  /** 多角形の柱。r0 は底の、r1 は上面の半径（m）。0 なら、とがる。 */
  prism({ x, y, z }: { x: number; y: number; z: number }, sides: number, r0: number, r1: number, height: number, paint: Paint, roof: Paint = paint): void {
    const ring = (radius: number, h: number) => Array.from({ length: sides }, (_, i): Vertex => {
      const angle = ((i + 0.5) / sides) * Math.PI * 2;
      return [x + Math.cos(angle) * radius, z + h, y + Math.sin(angle) * radius];
    });
    const [low, high] = [ring(r0, 0), ring(r1, height)];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (r1 < 0.001) this.face([low[i]!, high[i]!, low[j]!], paint);
      else if (r0 < 0.001) this.face([low[i]!, high[i]!, high[j]!], paint);
      else this.face([low[i]!, high[i]!, high[j]!, low[j]!], paint);
    }
    if (r1 > 0.001) this.face([...high].reverse(), roof);
  }

  /** 棟が x の向きに走る切妻の屋根。half は、棟の長さと奥行きの半分（m）。 */
  gable({ x, y, z, angle = 0 }: { x: number; y: number; z: number; angle?: number }, half: readonly [number, number], rise: number, tiles: Paint, wall: Paint, inset = 0): void {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const at = (along: number, across: number, h: number): Vertex => [x + along * cos - across * sin, z + h, y + along * sin + across * cos];
    const [a, b] = half;
    for (const side of [1, -1]) {
      this.face([at(-a * side, b * side, 0), at(a * side, b * side, 0), at(a * side, 0, rise), at(-a * side, 0, rise)], tiles);
      const end = (a - inset) * side;
      this.face([at(end, b * side, 0), at(end, -b * side, 0), at(end, 0, rise)], wall);
    }
  }

  done(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
    geometry.setAttribute('paint', new BufferAttribute(new Float32Array(this.paint), 4));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** 原点のまわりに作った立体を、uSpin の xyz に置き、真上から見て w だけ回す。 */
export const SPIN = `uniform vec4 uSpin;
void place(inout vec3 at, inout vec3 facing) {
  float c = cos(uSpin.w), s = sin(uSpin.w);
  at = uSpin.xyz + vec3(at.x * c - at.z * s, at.y, at.x * s + at.z * c);
  facing = vec3(facing.x * c - facing.z * s, facing.y, facing.x * s + facing.z * c);
}`;

/**
 * 色の付いた立体の素材。uLitAt は、明かりがともる時刻（秒）。place は、頂点を街の座標へ移す短いプログラムで、位置 at と面の向き facing を決める。
 * 足元の地面の高さは uFoot で渡す。立体ごとに違うときは、place の中で floorAt に入れる。
 * flood は、光を足す短いプログラムで、ともり具合 on も書き換えられる。head は、flood で使う変数の宣言。
 */
export function solidMaterial(options: ShaderMaterialParameters & { place?: string; flood?: string; head?: string } = {}): RawShaderMaterial {
  const { place = '', flood = '', head = '', ...rest } = options;
  return makeMaterial(
    `in vec3 position; in vec3 normal; in vec4 paint;
    uniform float uFoot;
    out vec3 vAt; out vec3 vNormal; out vec4 vPaint; out vec3 vLocal; out float vFoot;
    float floorAt = 0.0;
    ${place || 'void place(inout vec3 at, inout vec3 facing) {}'}
    void main() {
      vec3 at = position, facing = normal;
      floorAt = uFoot;
      place(at, facing);
      vFoot = max(0.0, at.y - floorAt);
      vAt = at; vNormal = facing; vPaint = paint; vLocal = position;
      gl_Position = project(at);
    }`,
    `${SOLID_LIGHT}
    in vec3 vAt; in vec3 vNormal; in vec4 vPaint; in vec3 vLocal; in float vFoot;
    uniform float uLitAt;
    ${head}
    out vec4 outColor;
    void main() {
      vec3 normal = normalize(vNormal);
      if (dot(normal, vAt - uEye) * uMirror > 0.0 && uMirror > 0.0) normal = -normal;
      float passed = uTime - uLitAt;
      float on = passed > 0.0 ? smoothstep(0.0, 1.1, passed) : 0.0;
      vec3 albedo = linear(vPaint.rgb);
      vec3 color = albedo * lightOn(vAt, normal, vFoot);
      ${flood}
      color += vPaint.rgb * vPaint.rgb * vPaint.a * on * (1.0 + 1.2 * exp(-max(passed, 0.0) * 1.6));
      color += albedo * waves(vAt.xz) * 1.4;
      outColor = vec4(haze(color, vAt), 1.0);
    }`,
    { side: DoubleSide, ...rest, uniforms: { uLitAt: { value: 1e9 }, uFoot: { value: 0 }, ...rest.uniforms } },
  );
}
