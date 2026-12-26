// がれきの撤去。積み重なった部材を、引っかからない順に抜く。
// 空の状態から逆順に置くので、必ず全部抜ける。抜くほど隙間が増えるため、どの順に抜いても詰まない。

import type { Random } from './random.ts';

/** 抜ける向き。0 上、1 右、2 下、3 左。 */
export type Heading = 0 | 1 | 2 | 3;

export interface Beam {
  readonly id: number;
  /** 左上のマス */
  readonly x: number;
  readonly y: number;
  readonly length: number;
  readonly heading: Heading;
}

const STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
const isUpright = (beam: Beam) => beam.heading % 2 === 0;

export const widthOf = (beam: Beam) => (isUpright(beam) ? 1 : beam.length);
export const heightOf = (beam: Beam) => (isUpright(beam) ? beam.length : 1);

/** 何通りか積んでみて、いちばん順番を読む必要のあるものを選ぶ。 */
const TRIES = 12;
const PLACES = 40;

/** 部材の置き方。ふさぐマスと、抜けるときに通るマスを、先に求めておく。 */
interface Spot {
  readonly beam: Beam;
  readonly cells: readonly number[];
  /** 近い順 */
  readonly way: readonly number[];
}

export class Rubble {
  readonly kind = 'rubble';
  readonly side: number;
  readonly beams: readonly Beam[];
  /** 引っかけた回数 */
  snags = 0;
  private readonly left: Set<number>;

  constructor(side: number, count: number, random: Random) {
    this.side = side;
    const spots = this.spots();
    let best: Spot[] | null = null;
    let most = -1;
    for (let tries = 0; tries < TRIES || !best; tries++) {
      const pile = this.pile(spots, count, random);
      if (!pile) continue;
      const layers = this.layersOf(pile);
      if (layers > most) [best, most] = [pile, layers];
    }
    // 番号から抜く順が分からないように、並べ直す
    this.beams = random.shuffle(best).map(({ beam }, id) => ({ ...beam, id }));
    this.left = new Set(this.beams.map(({ id }) => id));
  }

  get remaining(): number {
    return this.left.size;
  }

  get isSolved(): boolean {
    return this.left.size === 0;
  }

  isLeft(id: number): boolean {
    return this.left.has(id);
  }

  /** 抜こうとしたとき、最初にぶつかる部材。なければ抜ける。 */
  blockerOf(id: number): Beam | null {
    return this.firstInWay(this.beams[id]!, this.beams.filter((beam) => this.left.has(beam.id)));
  }

  /** 部材を抜く。引っかかったら動かず、ぶつかった部材を返す。 */
  pull(id: number): Beam | null {
    const blocker = this.blockerOf(id);
    if (blocker) this.snags++;
    else this.left.delete(id);
    return blocker;
  }

  /** 引っかかっていても取り除く。 */
  ease(id: number): boolean {
    return this.left.delete(id);
  }

  finish(): void {
    this.left.clear();
  }

  private cells(beam: Beam): number[] {
    const [dx, dy] = isUpright(beam) ? [0, 1] : [1, 0];
    return Array.from({ length: beam.length }, (_, i) => (beam.y + dy * i) * this.side + beam.x + dx * i);
  }

  /** 端まで抜けていくときに通るマス。近い順。 */
  private way(beam: Beam): number[] {
    const [dx, dy] = STEP[beam.heading];
    let x = beam.x + (beam.heading === 1 ? beam.length : dx);
    let y = beam.y + (beam.heading === 2 ? beam.length : dy);
    const cells = [];
    for (; x >= 0 && y >= 0 && x < this.side && y < this.side; x += dx, y += dy) cells.push(y * this.side + x);
    return cells;
  }

  private firstInWay(beam: Beam, others: readonly Beam[]): Beam | null {
    const at = new Map(others.flatMap((other) => this.cells(other).map((cell) => [cell, other] as const)));
    for (const cell of this.way(beam)) if (at.has(cell)) return at.get(cell)!;
    return null;
  }

  /** 最後に抜くものから順に置く。新しい部材は、先に置いたものの抜け道をなるべくふさぐ。 */
  private pile(all: readonly Spot[], count: number, random: Random): Spot[] | null {
    const pile: Spot[] = [];
    /** マスごとの、そこを通って抜ける部材の数 */
    const passing = new Array<number>(this.side * this.side).fill(0);
    // 一度置けなくなった場所には、この先もずっと置けない。置けるものだけを残しながら進む
    let spots = all;
    while (pile.length < count) {
      if (spots.length === 0) return null;
      let best = spots[0]!;
      let most = -1;
      for (let i = 0; i < PLACES; i++) {
        const spot = random.pick(spots);
        const blocked = spot.cells.reduce((sum, cell) => sum + passing[cell]!, 0) + random.next();
        if (blocked > most) [best, most] = [spot, blocked];
      }
      pile.push(best);
      for (const cell of best.way) passing[cell]!++;
      const filled = best.cells;
      spots = spots.filter(({ cells, way }) => !filled.some((cell) => cells.includes(cell) || way.includes(cell)));
    }
    return pile;
  }

  /** 何もない枠に置ける、すべての置き方。端に接して外を向くものは、見ただけで抜けると分かるので除く。 */
  private spots(): Spot[] {
    const spots: Spot[] = [];
    const longest = this.side > 5 ? 4 : 3;
    for (const heading of [0, 1, 2, 3] as const) {
      for (let length = 2; length <= longest; length++) {
        for (let along = 0; along <= this.side - length; along++) {
          for (let across = 0; across < this.side; across++) {
            const [x, y] = heading % 2 === 0 ? [across, along] : [along, across];
            const beam: Beam = { id: 0, x, y, length, heading };
            const way = this.way(beam);
            if (way.length > 0) spots.push({ beam, cells: this.cells(beam), way });
          }
        }
      }
    }
    return spots;
  }

  /** いま抜けるものを一度に全部抜く、を何回くり返すと空になるか */
  private layersOf(pile: readonly Spot[]): number {
    const filled = new Array<boolean>(this.side * this.side).fill(false);
    for (const { cells } of pile) for (const cell of cells) filled[cell] = true;
    let left = pile;
    let layers = 0;
    for (; left.length > 0; layers++) {
      const isStuck = ({ way }: Spot) => way.some((cell) => filled[cell]);
      const free = left.filter((spot) => !isStuck(spot));
      left = left.filter(isStuck);
      for (const { cells } of free) for (const cell of cells) filled[cell] = false;
    }
    return layers;
  }
}
