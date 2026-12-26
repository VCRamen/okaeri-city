// 直す建物の一覧（public/maps/matsue-buildings.json）の形。作る側の tools/build-buildings.ts と、読む側が同じ定義を使う。

import { area, type Coords } from '../geo.ts';
import { unpack, type Packed } from '../map-file.ts';

/** 用途の分かる建物の呼び方。店や個人の名前は使わない。0 番は、用途の分からない建物。 */
export const USES = ['建物', '店', '飲食店', '事務所', '寺社', '医院', '宿', '学校', '住まい', '集会所', '倉庫', '屋根'] as const;
export type Use = (typeof USES)[number];

export interface BuildingsFile {
  format: 1;
  version: string;
  license: string;
  attribution: string;
  source: string;
  /** 町名の表 */
  towns: string[];
  /** OpenStreetMap の way の番号。buildings と同じ順。 */
  ids: number[];
  /** [町名の番号, USES の番号, 頂点…] */
  buildings: number[][];
}

export interface RepairBuilding {
  /** 問題を決めるもとになる番号 */
  readonly id: string;
  /** いちばん近い町名。正式な町の境界とは限らない。 */
  readonly town: string;
  readonly use: Use;
  /** 駅のように、名前で呼ぶ建物の名前 */
  readonly name?: string;
  /** 平方メートル */
  readonly area: number;
  readonly ring: Coords;
}

export function openBuildings(file: BuildingsFile): { attribution: string; source: string; buildings: RepairBuilding[] } {
  if (file.format !== 1) throw new Error(`この建物ファイルの形式（${file.format}）には対応していません`);
  return {
    attribution: file.attribution,
    source: file.source,
    buildings: file.buildings.map((building, i) => {
      const ring = unpack(building as Packed, 2);
      return { id: `way/${file.ids[i]!}`, town: file.towns[building[0]!]!, use: USES[building[1]!]!, area: area(ring), ring };
    }),
  };
}
