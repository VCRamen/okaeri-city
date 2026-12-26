// 遠くからでも見分けられる目印。松江城の天守、青柳楼の大灯籠、架空の復興設備である起動基地と、作業所のクレーン。

import type { BufferGeometry } from 'three';
import type { Point3 } from './camera3.ts';
import { SolidBuilder, type Paint } from './solid.ts';

const STONE: Paint = { color: 0x9a9184 };
const STONE_TOP: Paint = { color: 0xb0a797 };
/** 黒い下見板と、白い漆喰 */
const BOARD: Paint = { color: 0x3a342f };
const PLASTER: Paint = { color: 0xd8d3c6 };
const TILES: Paint = { color: 0x787d84 };
const RIDGE: Paint = { color: 0xaab0b6 };
const WINDOW: Paint = { color: 0xffc873, glow: 2.6 };
const SHACHI: Paint = { color: 0xb09a62 };

/** 天守の、地面から頂上までの高さ（m） */
export const KEEP_HEIGHT = 31;

/** 松江城の天守。黒い板張りの大きな下層に、望楼がのる。at は、敷地の真ん中の地面。 */
export function makeKeep({ x, y, z }: Point3): BufferGeometry {
  const builder = new SolidBuilder();
  const at = (height: number, dx = 0, dy = 0) => ({ x: x + dx, y: y + dy, z: z + height });

  /** 壁の1層。下は黒い板、上は白い漆喰。 */
  const wall = (height: number, tall: number, half: readonly [number, number], white: number) => {
    builder.block(at(height), half, tall - white, BOARD);
    builder.block(at(height + tall - white), [half[0] - 0.05, half[1] - 0.05], white, PLASTER);
  };
  /** 四方へ下がる屋根。軒の厚みを付けて、下から見ても薄く見えないようにする。 */
  const skirt = (height: number, eave: readonly [number, number], top: readonly [number, number], rise: number) => {
    builder.block(at(height - 0.35), [eave[0] - 0.12, eave[1] - 0.12], 0.35, PLASTER, eave);
    builder.block(at(height), eave, rise, TILES, top);
  };
  /** 4つの面に、窓を並べる。 */
  const windows = (height: number, half: readonly [number, number], across: number, along: number, size: readonly [number, number]) => {
    const [w, h] = size;
    for (const side of [1, -1]) {
      for (let i = 0; i < across; i++) {
        const dx = ((i + 0.5) / across - 0.5) * half[0] * 1.7;
        const dy = (half[1] + 0.04) * side;
        builder.face([[x + dx - w * side, z + height, y + dy], [x + dx - w * side, z + height + h, y + dy], [x + dx + w * side, z + height + h, y + dy], [x + dx + w * side, z + height, y + dy]], WINDOW);
      }
      for (let i = 0; i < along; i++) {
        const dy = ((i + 0.5) / along - 0.5) * half[1] * 1.7;
        const dx = (half[0] + 0.04) * side;
        builder.face([[x + dx, z + height, y + dy + w * side], [x + dx, z + height + h, y + dy + w * side], [x + dx, z + height + h, y + dy - w * side], [x + dx, z + height, y + dy - w * side]], WINDOW);
      }
    }
  };

  // 石垣と、南へ張り出した付櫓
  builder.block(at(-2), [14.6, 12.4], 9, STONE, [12.6, 10.5], STONE_TOP);
  builder.block(at(-2, -0.3, 16.6), [6.6, 5.4], 6.2, STONE, [5.9, 4.8], STONE_TOP);
  builder.block(at(4.2, -0.3, 15.8), [5.5, 5], 3, BOARD);
  builder.block(at(7.2, -0.3, 15.8), [5.45, 4.95], 0.8, PLASTER);
  builder.block(at(8, -0.3, 15.8), [6.9, 6.2], 1.5, TILES, [4.2, 3.4]);
  builder.gable(at(9.5, -0.3, 15.8), [4.2, 3.4], 1.7, TILES, PLASTER, 0.5);

  // 下の2層
  wall(7, 4.8, [11.9, 9.8], 1);
  windows(8.6, [11.9, 9.8], 7, 6, [0.42, 1.1]);
  skirt(11.6, [13.5, 11.4], [10.4, 8.4], 1.9);
  wall(12.6, 4.4, [10.4, 8.4], 1.1);
  windows(14.2, [10.4, 8.4], 6, 5, [0.42, 1.1]);
  // 大きな入母屋の屋根と、南北の破風
  skirt(16.8, [12.2, 10.2], [7.4, 6.2], 3);
  for (const side of [1, -1]) {
    builder.gable({ ...at(16.9, 0, 6.4 * side), angle: Math.PI / 2 }, [3.3, 4.3], 3.7, TILES, PLASTER, 0.35);
    builder.gable({ ...at(17, 7.6 * side, 0) }, [2.7, 3.6], 3.1, TILES, PLASTER, 0.35);
  }
  // 望楼
  wall(18.6, 3.9, [6.5, 5.5], 1);
  windows(20, [6.5, 5.5], 4, 3, [0.4, 1]);
  skirt(22.3, [7.9, 6.9], [5.2, 4.4], 1.5);
  builder.block(at(23.4), [5.2, 4.4], 0.9, BOARD);
  builder.block(at(24.3), [4.9, 4.1], 1.7, { color: 0x4a3a28, glow: 0.35 });
  windows(24.45, [4.9, 4.1], 5, 4, [0.62, 1.35]);
  builder.block(at(26), [5.2, 4.4], 0.5, PLASTER);
  skirt(26.6, [6.9, 6], [4.5, 2.9], 1.9);
  builder.gable(at(28.4), [4.9, 3.1], 2.3, TILES, PLASTER, 0.45);
  builder.block(at(30.5), [4.9, 0.28], 0.45, RIDGE);
  for (const side of [1, -1]) builder.block(at(30.9, 4.4 * side), [0.42, 0.24], 1.5, SHACHI, [0.12, 0.1]);
  return builder.done();
}

/** 青柳楼の大灯籠。高さ約6 m。 */
export function makeLantern({ x, y, z }: Point3): BufferGeometry {
  const builder = new SolidBuilder();
  const [stone, pale] = [{ color: 0x8f959b }, { color: 0xa8adb2 }];
  const at = (height: number) => ({ x, y, z: z + height });
  builder.prism(at(0), 6, 2, 1.9, 0.4, stone);
  builder.prism(at(0.4), 6, 1.5, 1.2, 0.45, pale);
  builder.prism(at(0.85), 8, 0.52, 0.42, 1.9, stone);
  builder.prism(at(2.75), 6, 0.55, 1.3, 0.55, pale);
  // 火袋は、四方の口から光がこぼれる
  builder.prism(at(3.3), 6, 0.92, 0.92, 1.1, { color: 0xffd08a, glow: 6 }, stone);
  for (let i = 0; i < 6; i++) {
    const angle = ((i + 0.5) / 6) * Math.PI * 2;
    builder.block({ x: x + Math.cos(angle) * 0.92, y: y + Math.sin(angle) * 0.92, z: z + 3.3, angle }, [0.13, 0.13], 1.1, stone);
  }
  builder.prism(at(4.4), 6, 1.95, 1.75, 0.22, stone);
  builder.prism(at(4.62), 6, 1.75, 0.35, 0.85, pale);
  builder.prism(at(5.47), 8, 0.2, 0.36, 0.3, stone);
  builder.prism(at(5.77), 8, 0.36, 0, 0.55, stone);
  return builder.done();
}

/** 起動基地の、動かない部分 */
export function makeBase({ x, y, z }: Point3): BufferGeometry {
  const builder = new SolidBuilder();
  const [concrete, metal, dark] = [{ color: 0x8d949b }, { color: 0xc3ccd5 }, { color: 0x3c4652 }];
  const at = (height: number, dx = 0, dy = 0) => ({ x: x + dx, y: y + dy, z: z + height });
  builder.prism(at(0), 24, 7.2, 7, 0.45, concrete, { color: 0x767d85 });
  builder.prism(at(0.45), 24, 6.2, 6.2, 0.06, { color: 0xffb866, glow: 0.9 }, { color: 0x767d85 });
  builder.prism(at(0.45), 8, 3.3, 3.1, 3, metal);
  builder.prism(at(1.7), 8, 3.27, 3.24, 0.75, { color: 0xffc873, glow: 3 });
  builder.prism(at(3.45), 8, 3.5, 2.4, 0.5, dark);
  builder.prism(at(3.9), 8, 0.75, 0.5, 1.4, metal);
  builder.prism(at(5.3), 8, 0.32, 0.2, 7, metal);
  // 太陽電池の板
  for (let i = 0; i < 5; i++) {
    const angle = 0.55 + i * 0.62;
    const [dx, dy] = [Math.cos(angle) * 5.4, Math.sin(angle) * 5.4];
    builder.block({ ...at(0.45, dx, dy), angle: angle + Math.PI / 2 }, [0.1, 0.1], 0.9, dark);
    const [ux, uy] = [-Math.sin(angle), Math.cos(angle)];
    const corner = (across: number, out: number, height: number): [number, number, number] =>
      [x + dx + ux * across + Math.cos(angle) * out, z + height, y + dy + uy * across + Math.sin(angle) * out];
    builder.face([corner(-1.25, 0.7, 1), corner(1.25, 0.7, 1), corner(1.25, -0.7, 1.9), corner(-1.25, -0.7, 1.9)], { color: 0x24406b });
  }
  return builder.done();
}

/** 起動基地の柱の上で回る、電源の印。原点を中心に、x と高さの面に立てる。 */
export function makePowerSign(): BufferGeometry {
  const builder = new SolidBuilder();
  const paint: Paint = { color: 0xffbe70, glow: 5 };
  const [outer, inner, thick] = [2.5, 1.95, 0.26];
  const steps = 22;
  const gap = 0.62;
  const at = (radius: number, i: number, y: number): [number, number, number] => {
    const angle = Math.PI / 2 + gap + ((Math.PI * 2 - gap * 2) * i) / steps;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius, y];
  };
  for (let i = 0; i < steps; i++) {
    for (const side of [thick, -thick]) builder.face([at(outer, i, side), at(outer, i + 1, side), at(inner, i + 1, side), at(inner, i, side)], paint);
    for (const radius of [outer, inner]) builder.face([at(radius, i, thick), at(radius, i + 1, thick), at(radius, i + 1, -thick), at(radius, i, -thick)], paint);
  }
  builder.block({ x: 0, y: 0, z: 0.45 }, [0.28, thick], 2.35, paint);
  return builder.done();
}

/**
 * 作業所の屋根に立つ、小さなクレーン。原点に立ち、腕は x の向きへ延びる。scale は大きさの倍率、floods は腕に付ける投光器の数。
 * height は、いちばん上の灯りまでの高さ（m）。
 */
export function makeCrane(scale: number, floods: number): { geometry: BufferGeometry; height: number } {
  const builder = new SolidBuilder();
  const [arm, dark, steel, pale] = [{ color: 0xe0913f }, { color: 0x3c4652 }, { color: 0x9fb2c4 }, { color: 0xdfe8f0 }];
  const s = (value: number) => value * scale;
  const top = 6.4;
  const box = (x: number, height: number, half: readonly [number, number], tall: number, paint: Paint) =>
    builder.block({ x: s(x), y: 0, z: s(height) }, [s(half[0]), s(half[1])], s(tall), paint);
  // 柱は、屋根の傾きに合わせて、少し埋めておく
  box(0, -1.5, [0.26, 0.26], top + 1.5, arm);
  box(0.1, top - 1.25, [0.55, 0.5], 1.05, pale);
  box(0.62, top - 1, [0.04, 0.38], 0.6, { color: 0xbfe4ff, glow: 2.2 });
  box(2.7, top, [4.7, 0.17], 0.34, arm);
  box(-1.55, top - 0.75, [0.42, 0.36], 0.8, dark);
  builder.prism({ x: 0, y: 0, z: s(top + 0.34) }, 4, s(0.3), s(0.05), s(1.5), arm);
  // 吊り上げている鉄骨
  box(5.6, top - 2.9, [0.035, 0.035], 2.9, dark);
  box(5.6, top - 3.15, [1.15, 0.12], 0.26, steel);
  for (let i = 0; i < floods; i++) box(1.9 + i * 1.5, top - 0.2, [0.34, 0.24], 0.2, { color: 0xe4f3ff, glow: 7 });
  return { geometry: builder.done(), height: s(top + 1.84) };
}

/** 角を落とした箱 */
const pillIn = (builder: SolidBuilder) => (x: number, y: number, z: number, half: readonly [number, number], height: number, bevel: number, paint: Paint) => {
  const small = [half[0] - bevel, half[1] - bevel] as const;
  builder.block({ x, y, z }, small, bevel, paint, half);
  builder.block({ x, y, z: z + bevel }, half, height - bevel * 2, paint);
  builder.block({ x, y, z: z + height - bevel }, half, bevel, paint, small);
};

/** 直した家の仲間。主人公機より小さく、頭と体が1つになっている。足元からアンテナの先までを高さ1として、-y を正面に向ける。 */
export function makeHelper(): BufferGeometry {
  const builder = new SolidBuilder();
  const pill = pillIn(builder);
  for (const side of [1, -1]) pill(0.27 * side, 0, 0, [0.11, 0.33], 0.24, 0.05, { color: 0x2b3a4a });
  pill(0, 0, 0.14, [0.37, 0.28], 0.62, 0.13, { color: 0xdfe8f0 });
  builder.block({ x: 0, y: 0, z: 0.28 }, [0.378, 0.288], 0.075, { color: 0xe79a4b });
  // 顔のガラスと、明かりのともった目
  builder.block({ x: 0, y: -0.275, z: 0.4 }, [0.27, 0.022], 0.24, { color: 0x16212d });
  for (const side of [1, -1]) builder.block({ x: 0.12 * side, y: -0.295, z: 0.465 }, [0.05, 0.008], 0.11, { color: 0xffc981, glow: 1.5 });
  builder.block({ x: 0, y: 0, z: 0.76 }, [0.022, 0.022], 0.13, { color: 0xe79a4b });
  builder.prism({ x: 0, y: 0, z: 0.88 }, 6, 0.03, 0.06, 0.05, { color: 0xffc981, glow: 2 });
  builder.prism({ x: 0, y: 0, z: 0.93 }, 6, 0.06, 0.02, 0.07, { color: 0xffc981, glow: 2 });
  return builder.done();
}

/** 主人公機。足元から頭の上の灯りまでを高さ1として、-y を正面に向ける。 */
export function makeRobot(): BufferGeometry {
  const builder = new SolidBuilder();
  const [white, pale, dark, tread] = [{ color: 0xe9f0f6 }, { color: 0xcfdbe6 }, { color: 0x16212d }, { color: 0x2b3a4a }];
  const pill = pillIn(builder);
  for (const side of [1, -1]) {
    pill(0.235 * side, 0, 0, [0.085, 0.29], 0.19, 0.045, tread);
    for (const along of [-0.17, 0, 0.17]) builder.block({ x: 0.325 * side, y: along, z: 0.06 }, [0.012, 0.045], 0.075, { color: 0x6d879f });
  }
  pill(0, 0, 0.13, [0.24, 0.2], 0.34, 0.05, pale);
  builder.block({ x: 0, y: 0, z: 0.23 }, [0.247, 0.207], 0.055, { color: 0xe79a4b });
  builder.block({ x: 0, y: 0.23, z: 0.2 }, [0.13, 0.05], 0.2, { color: 0x8199b0 });
  builder.block({ x: 0, y: 0, z: 0.46 }, [0.1, 0.1], 0.05, tread);
  pill(0, 0, 0.5, [0.31, 0.235], 0.37, 0.085, white);
  // 顔のガラスと、明かりのともった目
  builder.block({ x: 0, y: -0.225, z: 0.575 }, [0.235, 0.022], 0.22, dark);
  for (const side of [1, -1]) builder.block({ x: 0.1 * side, y: -0.245, z: 0.645 }, [0.036, 0.008], 0.085, { color: 0xffc981, glow: 3.4 });
  builder.block({ x: 0, y: 0, z: 0.87 }, [0.014, 0.014], 0.075, pale);
  builder.prism({ x: 0, y: 0, z: 0.935 }, 8, 0.018, 0.04, 0.03, { color: 0xffc981, glow: 4 });
  builder.prism({ x: 0, y: 0, z: 0.965 }, 8, 0.04, 0.012, 0.035, { color: 0xffc981, glow: 4 });
  return builder.done();
}
