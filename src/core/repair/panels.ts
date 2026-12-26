// 配線のはめ込み。残っているのは電源と電灯だけ。手持ちのパネルをはめて回し、すべての電灯へ電気を通す。
// 全部つながった配線からパネルをすべて外し、予備も足して配るので、必ず解ける。
// つなぎ方は決まっていない。どんな形でも、すべての電灯がつけば完成で、パネルは余ってよい。

import { SIDES, beside, countWires, layWires, reachable, rotate, type Wires } from './circuit.ts';
import type { Random } from './random.ts';
import { findRoute } from './route.ts';

/** 部品1個ではまるパネルの数 */
const EASED = 2;
/** もとの配線に使った分のほかに、形ごとに配る予備の枚数。いろいろなつなぎ方ができるようにする。 */
const SPARE = 2;
const FORMS: readonly Wires[] = [3, 5, 7];

/** パネルの形。どちらを向いていても、回して重なるものは同じ形とみなす。3 曲がり、5 まっすぐ、7 三つまた。 */
export const formOf = (wires: Wires): Wires => Math.min(...[0, 1, 2, 3].map((turns) => rotate(wires, turns)));

export interface PanelsPlan {
  /** 1辺のマスの数 */
  readonly side: number;
  /** 電灯の数の範囲。多いほど、つなぎ方が限られて難しくなる。 */
  readonly lamps: readonly [min: number, max: number];
}

export class Panels {
  readonly kind = 'panels';
  /** 1辺のマスの数 */
  readonly side: number;
  /** 電源のあるマス */
  readonly source: number;
  /** はじめに欠けていたマス */
  readonly blanks: ReadonlySet<number>;
  private readonly answer: readonly Wires[];
  /** 手持ちのパネルの、形ごとの総数 */
  private readonly supply: ReadonlyMap<Wires, number>;
  /** 「楽にする」が目指すつなぎ方。はじめはもとの配線で、遊ぶ人の線に合わせて替わる。 */
  private goal: ReadonlyMap<number, Wires>;
  /** 欠けたマスにはめたパネル */
  private readonly placed = new Map<number, Wires>();
  private readonly fixed = new Set<number>();

  constructor({ side, lamps: [min, max] }: PanelsPlan, random: Random) {
    this.side = side;
    const lay = () => {
      const source = random.below(side * side);
      const answer = layWires(side, source, random);
      const lamps = answer.map((_, i) => i).filter((i) => i !== source && countWires(answer[i]!) === 1);
      // はじめから電源とつながっている電灯があると、することが減るので避ける
      const isTouching = lamps.some((lamp) => SIDES.some((to) => answer[source]! & to && beside(side, source, to) === lamp));
      return { source, answer, count: isTouching ? 0 : lamps.length };
    };
    let laid = lay();
    while (laid.count < min || laid.count > max) laid = lay();
    this.source = laid.source;
    this.answer = laid.answer;
    // 線を少しでも残すと、隣を見ただけではまる形が分かってしまうので、電源と電灯のほかは全部外す
    this.blanks = new Set(this.answer.map((_, i) => i).filter((i) => i !== this.source && !this.isLamp(i)));
    this.goal = new Map([...this.blanks].map((cell) => [cell, this.answer[cell]!]));
    this.supply = new Map(FORMS.map((form) => [form, SPARE + [...this.goal.values()].filter((wires) => formOf(wires) === form).length]));
  }

  /** マスの線。欠けたままなら 0。 */
  wiresAt(cell: number): Wires {
    return this.blanks.has(cell) ? this.placed.get(cell) ?? 0 : this.answer[cell]!;
  }

  isLamp(cell: number): boolean {
    return cell !== this.source && countWires(this.answer[cell]!) === 1;
  }

  isFixed(cell: number): boolean {
    return this.fixed.has(cell);
  }

  get live(): ReadonlySet<number> {
    return reachable(this.side, this.source, (cell) => this.wiresAt(cell));
  }

  get lamps(): { lit: number; total: number } {
    const live = this.live;
    const lamps = this.answer.map((_, i) => i).filter((i) => this.isLamp(i));
    return { lit: lamps.filter((i) => live.has(i)).length, total: lamps.length };
  }

  /** どんなつなぎ方でも、すべての電灯がつけば完成。 */
  get isSolved(): boolean {
    const { lit, total } = this.lamps;
    return lit === total;
  }

  /** この問題で使うパネルの形 */
  get forms(): readonly Wires[] {
    return FORMS;
  }

  /** 手持ちの、その形のパネルの枚数 */
  stockOf(form: Wires): number {
    return (this.supply.get(form) ?? 0) - [...this.placed.values()].filter((wires) => formOf(wires) === form).length;
  }

  /** パネルを、いまの向きのままはめる。すでにはまっているパネルは、手持ちへ戻る。 */
  place(cell: number, wires: Wires): boolean {
    if (!this.blanks.has(cell) || this.fixed.has(cell) || this.stockOf(formOf(wires)) < 1) return false;
    this.placed.set(cell, wires);
    return true;
  }

  /** はめたパネルを、時計回りに 90 度回す。-1 なら逆に回す。 */
  turn(cell: number, by: 1 | -1 = 1): boolean {
    const wires = this.placed.get(cell);
    if (wires === undefined || this.fixed.has(cell)) return false;
    this.placed.set(cell, rotate(wires, by));
    return true;
  }

  /** パネルを外して、手持ちへ戻す。 */
  lift(cell: number): boolean {
    return !this.fixed.has(cell) && this.placed.delete(cell);
  }

  /** いま光っている線の続きを、電源に近いほうからはめて固定する。固定したマスを返す。 */
  ease(): number[] {
    this.aim();
    const wiresAt = (cell: number) => (this.blanks.has(cell) ? this.goal.get(cell) ?? 0 : this.answer[cell]!);
    const eased = [...reachable(this.side, this.source, wiresAt)].filter((cell) => this.goal.has(cell) && this.placed.get(cell) !== this.goal.get(cell)).slice(0, EASED);
    for (const cell of eased) {
      const wires = this.goal.get(cell)!;
      const form = formOf(wires);
      this.placed.delete(cell);
      if (this.stockOf(form) < 1) {
        // 手持ちになければ、目指すつなぎ方で使わない場所にはまっている、同じ形を使う
        const astray = [...this.placed].find(([at, other]) => formOf(other) === form && this.goal.get(at) !== other)!;
        this.placed.delete(astray[0]);
      }
      this.placed.set(cell, wires);
      this.fixed.add(cell);
    }
    return eased;
  }

  finish(): void {
    this.aim();
    this.placed.clear();
    for (const [cell, wires] of this.goal) this.placed.set(cell, wires);
  }

  /** 光っている線を残したまま電灯へ届くつなぎ方があれば、それを目指す。なければ、いまの目標のままにする。 */
  private aim(): void {
    const live = this.live;
    const kept = new Map([...this.placed].filter(([cell]) => live.has(cell) || this.fixed.has(cell)));
    const cells = this.answer.map((_, i) => i);
    const used = (form: Wires) => [...kept.values()].filter((wires) => formOf(wires) === form).length;
    const added = findRoute({
      side: this.side,
      source: this.source,
      lamps: cells.filter((i) => this.isLamp(i)),
      wires: cells.map((i) => (this.blanks.has(i) ? kept.get(i) ?? 0 : this.answer[i]!)),
      stock: new Map(FORMS.map((form) => [form, this.supply.get(form)! - used(form)])),
    });
    if (added) this.goal = new Map([...kept, ...added]);
  }
}
