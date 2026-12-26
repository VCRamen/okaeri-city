// 敷き直した線路に並ぶ灯と、その上を走る保守車両。

import { Group, Mesh, type BufferGeometry, type RawShaderMaterial } from 'three';
import { distance, type Point } from '../core/geo.ts';
import { alongPath, lengthOf } from '../core/rail-path.ts';
import type { RailwayShown } from '../core/railway.ts';
import type { Point3 } from './camera3.ts';
import { SPIN, SolidBuilder, solidMaterial } from './solid.ts';
import { Sparks, type Spark } from './sparks.ts';
import { Strokes, type Stroke } from './strokes.ts';
import { still } from './town-light.ts';

/** 線路ぞいの灯の間隔、線路の真ん中からの幅、高さ（m） */
const LAMP = { every: 21, aside: 2.7, high: 1.3 };
/** レールの真ん中からの幅（m） */
const GAUGE = 0.55;
/** 1つの工区の灯が、端までともりきる時間（秒） */
const RUN = 2.4;
/** 線を、地面に沿わせるために切る長さ（m） */
const STEP = 12;
const LONG_AGO = -1000;
/** 保守車両を、描いた寸法の何倍にするか */
const TRAIN_SIZE = 1.9;
const COLORS = { rail: [1.5, 0.92, 0.4], bed: [0.24, 0.135, 0.05], next: [0.10, 0.36, 0.66], around: [0.07, 0.24, 0.44], lamp: [4.6, 2.7, 1.15] } as const satisfies Record<string, Stroke['color']>;

export interface RailLightsParts {
  readonly order: { readonly solids: number; readonly lines: number; readonly sparks: number };
  /** 水面に映すものを分ける層 */
  readonly mirrored: number;
  onGround(point: Point, above?: number): Point3;
}

export class RailLights {
  readonly group = new Group();
  private readonly parts: RailLightsParts;
  private readonly laid: Strokes;
  /** 次に工事する工区と、着工までに直す範囲 */
  private readonly next: Strokes;
  private readonly around: Strokes;
  private lamps: Mesh | null = null;
  /** 工区ごとの、灯がともり始める時刻（秒） */
  private readonly since: number[] = [];
  private readonly spin = [0, 0, 0, 0];
  private readonly train: Mesh;

  constructor(parts: RailLightsParts) {
    this.parts = parts;
    const { solids, lines } = parts.order;
    this.laid = new Strokes({ order: lines + 1 });
    this.next = new Strokes({ hidden: 0.25, order: lines + 1 });
    this.around = new Strokes({ hidden: 0.25, order: lines + 1 });
    this.train = still(new Mesh(makeTrain(), solidMaterial({
      place: SPIN, uniforms: { uSpin: { value: this.spin }, uFoot: { value: 0 }, uLitAt: { value: LONG_AGO } },
      // 自分の灯りで、車体がいつも少し明るい
      flood: 'color += albedo * vec3(0.34, 0.31, 0.27) * (0.6 + 0.4 * normal.y);',
    })), solids);
    this.train.visible = false;
    this.train.layers.enable(parts.mirrored);
    this.group.add(this.train, ...[this.laid, this.next, this.around].flatMap(({ meshes }) => meshes));
  }

  /** now を渡すと、前に描いたときから増えた工区の灯を、駅の側から順にともす。 */
  show({ sections, done, isOpen, around }: RailwayShown, now = LONG_AGO): void {
    for (let i = this.since.length; i < done; i++) this.since.push(now);
    const strokes: Stroke[] = [];
    const lamps: (Spark & { at: number })[] = [];
    for (const [i, part] of sections.slice(0, done).entries()) {
      const length = lengthOf(part);
      const start = this.since[i]!;
      const pace = start === LONG_AGO ? 0 : RUN / length;
      strokes.push(...this.trace(part, 0, { color: COLORS.bed, width: 2.6, minWidth: 2.6 }, start, pace));
      for (const side of [-GAUGE, GAUGE]) strokes.push(...this.trace(part, side, { color: COLORS.rail, width: 0.14, minWidth: 0.8 }, start, pace));
      for (let far = LAMP.every / 2, k = 0; far < length; far += LAMP.every, k++) {
        const { at, heading } = alongPath(part, far);
        const side = k % 2 === 0 ? LAMP.aside : -LAMP.aside;
        lamps.push({ ...this.parts.onGround({ x: at.x - heading.y * side, y: at.y + heading.x * side }, LAMP.high), size: 0.42, minSize: 1.35, color: COLORS.lamp, at: start + far * pace });
      }
    }
    this.laid.set(strokes);
    this.next.set(isOpen ? this.trace(sections[done]!, 0, { color: COLORS.next, width: 1.6, minWidth: 2.6 }) : []);
    const ring = around && Array.from({ length: 73 }, (_, i) => ({ x: around.at.x + around.reach * Math.cos((i / 36) * Math.PI), y: around.at.y + around.reach * Math.sin((i / 36) * Math.PI) }));
    this.around.set(ring ? this.trace(ring, 0, { color: COLORS.around, width: 0.5, minWidth: 1.6 }) : []);
    this.light(lamps);
  }

  private light(lamps: readonly (Spark & { at: number })[]): void {
    if (this.lamps) {
      this.group.remove(this.lamps);
      this.lamps.geometry.dispose();
      (this.lamps.material as RawShaderMaterial).dispose();
      this.lamps = null;
    }
    if (lamps.length === 0) return;
    const sparks = new Sparks(lamps, this.parts.order.sparks);
    sparks.light((i) => lamps[i]!.at);
    this.lamps = sparks.mesh;
    this.lamps.layers.enable(this.parts.mirrored);
    this.group.add(this.lamps);
  }

  /** 道筋に沿った線。aside だけ横へずらす。pace は、1 m 先が光り始めるまでの秒数。 */
  private trace(path: readonly Point[], aside: number, look: Pick<Stroke, 'color' | 'width' | 'minWidth'>, start = LONG_AGO, pace = 0): Stroke[] {
    const strokes: Stroke[] = [];
    let from = 0;
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1]!, path[i]!];
      const length = distance(a, b);
      if (length === 0) continue;
      const [ox, oy] = [(-(b.y - a.y) / length) * aside, ((b.x - a.x) / length) * aside];
      const steps = Math.ceil(length / STEP);
      const spot = (t: number) => this.parts.onGround({ x: a.x + (b.x - a.x) * t + ox, y: a.y + (b.y - a.y) * t + oy }, 0.32);
      for (let k = 0; k < steps; k++) {
        const far = from + (length * k) / steps;
        strokes.push({ a: spot(k / steps), b: spot((k + 1) / steps), ...look, from: far, at: start + far * pace });
      }
      from += length;
    }
    return strokes;
  }

  /** 保守車両を置く。null でしまう。 */
  place(train: { readonly at: Point; readonly heading: Point } | null): void {
    this.train.visible = train !== null;
    if (!train) return;
    const { at, heading } = train;
    const { z } = this.parts.onGround(at, 0.25);
    this.spin.splice(0, 4, at.x, z, at.y, Math.atan2(heading.x, -heading.y));
    (this.train.material as RawShaderMaterial).uniforms.uFoot!.value = z;
  }

  /** 引いた景色でも、点線の目が細かくなりすぎないようにする。 */
  update(scale: number): void {
    this.next.dash.set(Math.max(6, 18 / scale), 0.6);
    this.around.dash.set(Math.max(8, 14 / scale), 0.55);
  }
}

/** 線路の保守車両。線路の上を原点に、-y を正面に向ける。夜の街でも見つけやすいように、長さ約17 mと、大きめにする。 */
function makeTrain(): BufferGeometry {
  const builder = new SolidBuilder();
  const [dark, body, stripe, roof] = [{ color: 0x232c36 }, { color: 0xf0ab3c }, { color: 0xf3f6f8 }, { color: 0x8a97a3 }];
  const [window, lamp, tail] = [{ color: 0xffdca0, glow: 1.5 }, { color: 0xfff1d0, glow: 7 }, { color: 0xff5a48, glow: 3 }];
  for (const y of [-2.7, 2.7]) for (const x of [-0.62, 0.62]) builder.block({ x, y, z: 0 }, [0.12, 0.75], 0.62, dark);
  builder.block({ x: 0, y: 0, z: 0.55 }, [1.25, 4.4], 0.36, dark);
  // 前の運転室と、後ろの荷台
  builder.block({ x: 0, y: -1.3, z: 0.9 }, [1.3, 2.9], 1.95, body, [1.22, 2.75], roof);
  builder.block({ x: 0, y: -1.3, z: 1.12 }, [1.315, 2.915], 0.2, stripe);
  builder.block({ x: 0, y: 2.95, z: 0.9 }, [1.28, 1.35], 0.55, body, [1.28, 1.35], dark);
  for (const side of [1, -1]) {
    for (const y of [-3.1, -1.6, -0.1]) builder.block({ x: 1.285 * side, y, z: 1.65 }, [0.02, 0.52], 0.72, window);
    builder.block({ x: 0.85 * side, y: -4.2, z: 1.0 }, [0.17, 0.05], 0.26, lamp);
    builder.block({ x: 0.95 * side, y: 4.31, z: 1.05 }, [0.12, 0.04], 0.18, tail);
  }
  builder.block({ x: 0, y: -4.12, z: 1.62 }, [1.0, 0.04], 0.8, window);
  builder.block({ x: 0, y: 1.62, z: 1.7 }, [0.8, 0.04], 0.6, window);
  builder.prism({ x: 0, y: -1.3, z: 2.85 }, 8, 0.2, 0.14, 0.26, { color: 0xffa632, glow: 4 });
  // 荷台に積んだ、敷き直し用の鉄骨
  for (const x of [-0.7, -0.25, 0.25, 0.7]) builder.block({ x, y: 2.95, z: 1.45 }, [0.11, 1.25], 0.16, roof);
  return builder.done().scale(TRAIN_SIZE, TRAIN_SIZE, TRAIN_SIZE);
}
