// 隣の街で直した建物を、いまいる街から見える遠くの灯にする。画面には触れない。

import { middle, scatter, type Point } from './geo.ts';
import { moveTo, type Projection } from './map-file.ts';
import type { Territory } from './territory.ts';
import type { Town } from './town.ts';

/** 遠くに見える灯。z は高さ、size は光の半径（m）。 */
export interface FarLight extends Point {
  readonly z: number;
  readonly size: number;
}

/** 隣の街の明かり */
export interface FarTown {
  readonly lights: readonly FarLight[];
  /** 灯の集まった所に、ぼんやり広がる光。power は、その強さ（0〜1）。 */
  readonly glows: readonly (FarLight & { readonly power: number })[];
  /** 明かりの真ん中。直した建物がなければ null。 */
  readonly center: Point | null;
}

/** 1棟に置く灯の数の上限。広い建物ほど多い。 */
const MOST = 5;
/** ぼんやり広がる光を、まとめて1つにする範囲（m）と、いちばん強くなる灯の数 */
const CELL = 260;
const FULL = 160;

/** 隣の街の、直した建物ごとの灯。there は隣の街の、here はいまいる街の、地図の投影。 */
export function farTown(town: Town, { repaired }: Pick<Territory, 'repaired'>, there: Projection, here: Projection): FarTown {
  const lights = [...repaired].flatMap((building): FarLight[] => {
    const { ring, area } = town.buildings[building]!;
    const wide = Math.sqrt(area);
    const center = middle(ring);
    const corners = ring.length / 2;
    const count = Math.min(MOST, corners, 1 + Math.floor(wide / 11));
    return Array.from({ length: count }, (_, i) => {
      const corner = Math.floor((i * corners) / count);
      const at = { x: (center.x + ring[2 * corner]!) / 2, y: (center.y + ring[2 * corner + 1]!) / 2 };
      // 建物の高さは読み込まないので、広さから見積もる
      return { ...moveTo(there, here, at), z: 3 + Math.min(22, wide / 2.2) * (0.35 + 0.65 * scatter(building * 7 + i)), size: 2.6 + Math.min(4, wide / 12) };
    });
  });
  const mean = (part: readonly Point[]): Point => ({ x: part.reduce((sum, { x }) => sum + x, 0) / part.length, y: part.reduce((sum, { y }) => sum + y, 0) / part.length });
  const cells = new Map<string, FarLight[]>();
  for (const light of lights) {
    const cell = `${Math.floor(light.x / CELL)} ${Math.floor(light.y / CELL)}`;
    cells.set(cell, [...(cells.get(cell) ?? []), light]);
  }
  const glows = [...cells.values()].map((part) => ({ ...mean(part), z: 12, size: CELL * 0.8, power: Math.min(1, Math.sqrt(part.length / FULL)) }));
  return { lights, glows, center: lights.length > 0 ? mean(lights) : null };
}
