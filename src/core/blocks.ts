// 一角。道で囲まれた建物のまとまりで、陣取りの単位になる。
// 区分け（public/maps/matsue-blocks.json）の形を、作る側の tools/build-blocks.ts と、読む側のゲームで共有する。

import type { Coords, Point } from './geo.ts';
import { unpack, type Packed } from './map-file.ts';

export interface BlocksFile {
  format: 1;
  version: string;
  license: string;
  attribution: string;
  source: string;
  /** 建物ごとに、属する一角の番号。matsue-buildings.json の buildings と同じ順。 */
  of: number[];
  blocks: {
    /** 地区の番号。districts の順に 1 から始まる。 */
    district: number;
    /** 名前にする町名。建物がいちばん多い町。 */
    town: string;
    /** 数を置く位置 */
    x: number;
    y: number;
    /** それぞれ [外側の輪, 中の島…] */
    shape: Packed[][];
  }[];
}

export interface Block extends Point {
  readonly district: number;
  readonly town: string;
  readonly shape: readonly (readonly Coords[])[];
  /** 建物の番号 */
  readonly members: readonly number[];
}

export function openBlocks(file: BlocksFile): Block[] {
  if (file.format !== 1) throw new Error(`この区分けファイルの形式（${file.format}）には対応していません`);
  const members: number[][] = file.blocks.map(() => []);
  file.of.forEach((block, building) => members[block]!.push(building));
  return file.blocks.map(({ shape, ...block }, i) => ({
    ...block,
    members: members[i]!,
    shape: shape.map((rings) => rings.map((ring) => unpack(ring))),
  }));
}

/** 自分のものにするのに要る棟数。過半数。 */
export function majorityOf(size: number): number {
  return Math.floor(size / 2) + 1;
}
