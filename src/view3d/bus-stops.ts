// バス停の標識と屋根と、その間を走るバス。標識の灯は、バス停を直したときにともる。

import { Group, Mesh, type BufferGeometry, type RawShaderMaterial } from 'three';
import { bounds, isInside, type Coords, type Point } from '../core/geo.ts';
import type { Pole, Stop } from '../core/stops.ts';
import type { Point3 } from './camera3.ts';
import { SPIN, SolidBuilder, solidMaterial, type Paint } from './solid.ts';
import { still } from './town-light.ts';

const LONG_AGO = -1000;
/** バスを、実際の寸法の何倍にするか。夜の街でも見つけやすくする。 */
const BUS_SIZE = 1.25;
/** 屋根の、幅と奥行きの半分と、標識からの離れ方（m） */
const SHELTER = { wide: 1.9, deep: 0.75, behind: 1.15 };
const [POLE, FRAME, ROOF, BENCH]: Paint[] = [{ color: 0x9aa6b2 }, { color: 0x5d6b79 }, { color: 0x7f8f9e }, { color: 0x8a6a48 }];
const SIGN: Paint = { color: 0xffd08a, glow: 2.6 };
const BOARD: Paint = { color: 0xdfe9f2, glow: 1.1 };

export interface BusStopsParts {
  readonly stops: readonly Stop[];
  /** 街の全部の建物の輪郭。屋根が建物に重なる所では、標識だけを立てる。 */
  readonly rings: readonly Coords[];
  readonly order: number;
  /** 水面に映すものを分ける層 */
  readonly mirrored: number;
  onGround(point: Point, above?: number): Point3;
}

export class BusStops {
  readonly group = new Group();
  private readonly parts: BusStopsParts;
  private readonly signs: readonly Mesh[];
  private readonly spin = [0, 0, 0, 0];
  private readonly bus: Mesh;

  constructor(parts: BusStopsParts) {
    this.parts = parts;
    const walls = parts.rings.map((ring) => ({ ring, box: bounds(ring) }));
    const isFree = ({ x, y }: Point) => !walls.some(({ ring, box }) => x > box.left && x < box.right && y > box.top && y < box.bottom && isInside({ x, y }, ring));
    this.signs = parts.stops.map(({ poles, center }) => {
      const foot = parts.onGround(center).z;
      return still(new Mesh(this.makeStop(poles, isFree), solidMaterial({ uniforms: { uFoot: { value: foot } } })), parts.order);
    });
    this.bus = still(new Mesh(makeBus(), solidMaterial({
      place: SPIN, uniforms: { uSpin: { value: this.spin }, uFoot: { value: 0 }, uLitAt: { value: LONG_AGO } },
      // 自分の灯りで、車体がいつも少し明るい
      flood: 'color += albedo * vec3(0.30, 0.30, 0.29) * (0.6 + 0.4 * normal.y);',
    })), parts.order);
    this.bus.visible = false;
    for (const mesh of [...this.signs, this.bus]) mesh.layers.enable(parts.mirrored);
    this.group.add(...this.signs, this.bus);
  }

  /** 直したバス停の標識をともす。もうともっているものは、そのままにする。 */
  light(lit: Iterable<number>, now = LONG_AGO): void {
    for (const stop of lit) {
      const at = (this.signs[stop]!.material as RawShaderMaterial).uniforms.uLitAt!;
      at.value = Math.min(at.value, now);
    }
  }

  /** バスを道の上に置く。null でしまう。 */
  place(bus: { readonly at: Point; readonly heading: Point } | null): void {
    this.bus.visible = bus !== null;
    if (!bus) return;
    const { z } = this.parts.onGround(bus.at, 0.1);
    this.spin.splice(0, 4, bus.at.x, z, bus.at.y, Math.atan2(bus.heading.x, -bus.heading.y));
    (this.bus.material as RawShaderMaterial).uniforms.uFoot!.value = z;
  }

  private makeStop(poles: readonly Pole[], isFree: (at: Point) => boolean): BufferGeometry {
    const builder = new SolidBuilder();
    for (const { x, y, toRoad } of poles) {
      const { z } = this.parts.onGround({ x, y });
      const angle = Math.atan2(-toRoad.x, toRoad.y);
      /** 標識から、道に沿って across、道のほうへ along だけ離れた所 */
      const at = (across: number, along: number, h: number) => ({ x: x + across * toRoad.y + along * toRoad.x, y: y - across * toRoad.x + along * toRoad.y, z: z + h, angle });
      builder.block(at(0, 0, 0), [0.05, 0.05], 2.5, POLE!);
      builder.block(at(0, 0, 1.95), [0.36, 0.06], 0.66, SIGN);
      builder.block(at(0, 0, 0.95), [0.27, 0.05], 0.72, BOARD);
      const [center, w, d] = [-SHELTER.behind - SHELTER.deep, SHELTER.wide, SHELTER.deep];
      const corners = [[-w, -d], [w, -d], [w, d], [-w, d]] as const;
      if (!corners.every(([a, b]) => isFree(at(a, center + b, 0)))) continue;
      for (const [a, b] of corners) builder.block(at(a * 0.94, center + b * 0.88, 0), [0.05, 0.05], 2.45, FRAME!);
      builder.block(at(0, center, 2.45), [w, d], 0.13, ROOF!);
      builder.block(at(0, center + d * 0.55, 2.38), [w * 0.8, 0.08], 0.07, SIGN);
      builder.block(at(0, center - d * 0.88, 0.5), [w * 0.9, 0.03], 1.6, BOARD);
      builder.block(at(0, center - d * 0.3, 0.42), [w * 0.72, 0.2], 0.07, BENCH!);
    }
    return builder.done();
  }
}

/** 路線バス。道の上を原点に、-y を正面に向ける。 */
function makeBus(): BufferGeometry {
  const builder = new SolidBuilder();
  const [dark, body, stripe, roof] = [{ color: 0x20272f }, { color: 0xe9ecea }, { color: 0x2f8fa3 }, { color: 0xb9c3cb }];
  const [window, board, lamp, tail] = [{ color: 0xffdca0, glow: 1.5 }, { color: 0xffb04a, glow: 4 }, { color: 0xfff1d0, glow: 7 }, { color: 0xff5a48, glow: 3 }];
  for (const y of [-3.1, 2.7]) for (const x of [-1.05, 1.05]) builder.block({ x, y, z: 0 }, [0.17, 0.5], 0.95, dark);
  builder.block({ x: 0, y: 0, z: 0.35 }, [1.25, 5.1], 2.5, body, [1.18, 5], roof);
  builder.block({ x: 0, y: 0, z: 0.75 }, [1.262, 5.112], 0.3, stripe);
  builder.block({ x: 0, y: 0.8, z: 2.85 }, [0.75, 1.6], 0.22, roof);
  for (const side of [1, -1]) {
    for (const y of [-3.9, -2.4, -0.9, 0.6, 2.1, 3.6]) builder.block({ x: 1.232 * side, y, z: 1.4 }, [0.02, 0.62], 0.86, window);
    builder.block({ x: 0.9 * side, y: -5.11, z: 0.72 }, [0.2, 0.04], 0.26, lamp);
    builder.block({ x: 0.95 * side, y: 5.11, z: 0.9 }, [0.14, 0.04], 0.3, tail);
  }
  builder.block({ x: 0, y: -5.07, z: 1.2 }, [1.02, 0.04], 1.05, window);
  builder.block({ x: 0, y: -5.05, z: 2.35 }, [0.8, 0.05], 0.32, board);
  builder.block({ x: 0, y: 5.07, z: 1.5 }, [0.9, 0.04], 0.75, window);
  return builder.done().scale(BUS_SIZE, BUS_SIZE, BUS_SIZE);
}
