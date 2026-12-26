// 配線つなぎ。マスを回し、電源からすべての電灯へ電気を通す。
// 全部つながった配線を先に作ってから回して崩すので、必ず解ける。

import { countWires, layWires, reachable, rotate, type Wires } from './circuit.ts';
import type { Random } from './random.ts';

/** 部品1個で固定されるマスの数 */
const EASED = 3;

export class Wiring {
  readonly kind = 'wiring';
  /** 1辺のマスの数 */
  readonly side: number;
  /** 電源のあるマス */
  readonly source: number;
  /** 正しい向きのときの線 */
  private readonly answer: readonly Wires[];
  /** 正しい向きから、時計回りに回した回数 */
  private readonly turned: number[];
  private readonly fixed = new Set<number>();

  constructor(side: number, random: Random) {
    this.side = side;
    this.source = random.below(side * side);
    this.answer = layWires(side, this.source, random);
    this.turned = this.answer.map(() => 0);
    while (this.isSolved) this.answer.forEach((_, i) => (this.turned[i] = random.below(4)));
  }

  wiresAt(cell: number): Wires {
    return rotate(this.answer[cell]!, this.turned[cell]!);
  }

  /** 線の端にあるマス。電源のほかは、電灯が付く。 */
  isLamp(cell: number): boolean {
    return cell !== this.source && countWires(this.answer[cell]!) === 1;
  }

  isFixed(cell: number): boolean {
    return this.fixed.has(cell);
  }

  /** 電気の通っているマス */
  get live(): ReadonlySet<number> {
    return reachable(this.side, this.source, (cell) => this.wiresAt(cell));
  }

  get lamps(): { lit: number; total: number } {
    const live = this.live;
    const lamps = this.answer.map((_, i) => i).filter((i) => this.isLamp(i));
    return { lit: lamps.filter((i) => live.has(i)).length, total: lamps.length };
  }

  get isSolved(): boolean {
    const { lit, total } = this.lamps;
    return lit === total;
  }

  /** マスを 90 度回す。固定されたマスは回らない。 */
  turn(cell: number, by: 1 | -1 = 1): boolean {
    if (this.fixed.has(cell)) return false;
    this.turned[cell]! += by;
    return true;
  }

  /** 電源に近いほうから、向きの違うマスを正しい向きにして固定する。固定したマスを返す。 */
  ease(): number[] {
    const eased = this.fromSource().filter((cell) => this.wiresAt(cell) !== this.answer[cell]).slice(0, EASED);
    for (const cell of eased) {
      this.turned[cell] = 0;
      this.fixed.add(cell);
    }
    return eased;
  }

  finish(): void {
    this.turned.fill(0);
  }

  /** 解きかけの盤面。マスごとに、正しい向きから回した回数（0〜3）。固定したマスは 4。 */
  save(): number[] {
    return this.turned.map((turned, cell) => (this.fixed.has(cell) ? 4 : ((turned % 4) + 4) % 4));
  }

  /** 保存した盤面に戻す。この問題のものでなければ、何も変えずに false を返す。 */
  restore(saved: readonly number[]): boolean {
    if (saved.length !== this.turned.length || !saved.every((value) => [0, 1, 2, 3, 4].includes(value))) return false;
    this.fixed.clear();
    saved.forEach((value, cell) => {
      this.turned[cell] = value % 4;
      if (value === 4) this.fixed.add(cell);
    });
    return true;
  }

  /** 正しい配線を電源からたどった順 */
  private fromSource(): number[] {
    return [...reachable(this.side, this.source, (cell) => this.answer[cell]!)];
  }
}
