// 建物の高さと形、城山の起伏（public/maps/matsue-solids.json）。作る側の tools/build-solids.ts と、読む側のゲームが同じ定義を使う。
// 元データに高さがあるのは一部だけで、残りは広さと用途から見積もった値。実測の高さが手に入ったら、このファイルだけを差し替える。

import type { Point } from './geo.ts';

/** 建物の形。箱、瓦屋根の家、大屋根の寺社、低い屋根の倉庫、柱と屋根だけのもの、天守。 */
export const FORMS = ['block', 'house', 'temple', 'shed', 'canopy', 'keep'] as const;
export type Form = (typeof FORMS)[number];

export interface SolidsFile {
  format: 1;
  version: string;
  license: string;
  attribution: string;
  source: string;
  /** 高さか階数が元データにあった棟数。残りは見積もり。 */
  measured: number;
  /** FORMS の番号。matsue.json の buildings と同じ順。 */
  forms: number[];
  /** 地面から壁の上までの高さ（0.1 m）。同じ順。 */
  heights: number[];
  /** 起伏。left, top から step メートルおきに、西から東、北から南の順に並べた高さ（0.1 m）。この外は平ら。 */
  hill: { left: number; top: number; step: number; columns: number; heights: number[] };
}

export interface Solid {
  readonly form: Form;
  /** 地面から壁の上までの高さ（m）。屋根の盛り上がりは含まない。 */
  readonly height: number;
}

/** 地面の高さ。城山のほかは 0。 */
export class Ground {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  private readonly step: number;
  private readonly columns: number;
  private readonly heights: Float32Array;

  constructor({ left, top, step, columns, heights }: SolidsFile['hill']) {
    this.left = left;
    this.top = top;
    this.step = step;
    this.columns = columns;
    this.heights = Float32Array.from(heights, (height) => height / 10);
    this.right = left + step * (columns - 1);
    this.bottom = top + step * (heights.length / columns - 1);
  }

  /** 起伏のある範囲の中か */
  covers({ x, y }: Point): boolean {
    return x > this.left && x < this.right && y > this.top && y < this.bottom;
  }

  at(point: Point): number {
    if (!this.covers(point)) return 0;
    const [x, y] = [(point.x - this.left) / this.step, (point.y - this.top) / this.step];
    const [column, row] = [Math.floor(x), Math.floor(y)];
    const [u, v] = [x - column, y - row];
    const height = (c: number, r: number) => this.heights[r * this.columns + c] ?? 0;
    return (height(column, row) * (1 - u) + height(column + 1, row) * u) * (1 - v) + (height(column, row + 1) * (1 - u) + height(column + 1, row + 1) * u) * v;
  }
}

export function openSolids(file: SolidsFile): { solids: Solid[]; ground: Ground } {
  if (file.format !== 1) throw new Error(`この立体ファイルの形式（${file.format}）には対応していません`);
  return {
    solids: file.forms.map((form, i) => ({ form: FORMS[form]!, height: file.heights[i]! / 10 })),
    ground: new Ground(file.hill),
  };
}
