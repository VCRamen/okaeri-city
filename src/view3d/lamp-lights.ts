// 直した道の灯。道に沿って低い灯籠が並び、明かりに近い端から順にともる。

import { Group, Mesh, type RawShaderMaterial } from 'three';
import type { Point } from '../core/geo.ts';
import type { LampRoad } from '../core/lamp-roads.ts';
import { alongPath } from '../core/rail-path.ts';
import type { Point3 } from './camera3.ts';
import { SolidBuilder, solidMaterial, type Paint } from './solid.ts';
import { Sparks, type Spark } from './sparks.ts';
import { still } from './town-light.ts';

/** 灯籠の間と、道の真ん中からの離れ方、火袋の高さ（m） */
const LAMPS = { every: 9, aside: 2.1, height: 1.05 };
/** 端から端までともる時間（秒） */
export const LAMP_ROAD_SECONDS = 2.2;
const [POST, CAP]: Paint[] = [{ color: 0x59636d }, { color: 0x3c4652 }];
const GLASS: Paint = { color: 0xffcf8c, glow: 3 };
const LIGHT = [4.6, 2.7, 1.05] as const;

export interface LampLightsParts {
  readonly order: { solids: number; sparks: number };
  /** 水面に映すものを分ける層 */
  readonly mirrored: number;
  onGround(point: Point, above?: number): Point3;
}

export class LampLights {
  readonly group = new Group();
  private readonly parts: LampLightsParts;
  /** もう置いてある道の灯の名札 */
  private readonly shown = new Set<string>();

  constructor(parts: LampLightsParts) {
    this.parts = parts;
  }

  /** 新しく直した分だけを置き、now から順にともす。 */
  show(roads: readonly LampRoad[], now: number): void {
    for (const road of roads) if (!this.shown.has(road.id)) this.add(road, now);
  }

  private add({ id, line, length }: LampRoad, now: number): void {
    this.shown.add(id);
    const { onGround, order, mirrored } = this.parts;
    const count = Math.max(2, Math.round(length / LAMPS.every) + 1);
    const lamps = Array.from({ length: count }, (_, i) => {
      const far = (length * i) / (count - 1);
      const { at, heading } = alongPath(line, far);
      const side = i % 2 === 0 ? LAMPS.aside : -LAMPS.aside;
      return { ...onGround({ x: at.x - heading.y * side, y: at.y + heading.x * side }), angle: Math.atan2(heading.y, heading.x), at: now + (far / Math.max(1, length)) * LAMP_ROAD_SECONDS };
    });
    const sparks = new Sparks(lamps.map(({ x, y, z }): Spark => ({ x, y, z: z + LAMPS.height + 0.16, size: 0.62, minSize: 1.7, color: LIGHT })), order.sparks);
    sparks.light((i) => lamps[i]!.at);
    this.group.add(sparks.mesh);
    for (const { x, y, z, angle, at } of lamps) {
      const builder = new SolidBuilder();
      builder.block({ x, y, z, angle }, [0.11, 0.11], LAMPS.height, POST!);
      builder.block({ x, y, z: z + LAMPS.height, angle }, [0.17, 0.17], 0.32, GLASS);
      builder.block({ x, y, z: z + LAMPS.height + 0.32, angle }, [0.27, 0.27], 0.16, CAP!, [0.05, 0.05]);
      this.group.add(still(new Mesh(builder.done(), solidMaterial({ uniforms: { uFoot: { value: z }, uLitAt: { value: at } } })), order.solids));
    }
    for (const mesh of this.group.children) mesh.layers.enable(mirrored);
  }

  /** 使っている素材の数。見え方の確認に使う。 */
  get count(): number {
    return (this.group.children as Mesh[]).filter(({ material }) => (material as RawShaderMaterial).uniforms.uFoot).length;
  }
}
