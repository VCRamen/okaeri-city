// 線路の敷き直し。列と段の数字を手掛かりに、右の駅から下の駅まで、線路を1本につなぐ。
// 数字は、その列か段で線路の通るマスの数。運に頼らず、推理だけで最後まで決められる盤だけを出す。

import { SIDES, beside, countWires, rotate, type Wires } from './circuit.ts';
import type { Random } from './random.ts';

export interface RailsPlan {
  /** 1辺のマスの数 */
  readonly side: number;
  /** 線路の通るマスの数の、少ないほうと多いほう */
  readonly cells: readonly [number, number];
  /** はじめから敷いてあるマスの数の上限 */
  readonly given: number;
}

/** 列か段。列は 0 から、段は side から始まる番号で呼ぶ。 */
export type Lane = number;
/** 列か段のようす。short はまだ足りない、met は合った、off はほかを直さないと合わない。 */
export type Reading = 'short' | 'met' | 'off';
/** マスに付けておく印。on は線路が通る、no は通らない。 */
export type RailMark = 'on' | 'no';

export interface Clues {
  readonly side: number;
  /** 列と段の数字。列が先。 */
  readonly counts: readonly number[];
  /** 線路が、盤の右の縁から入る段と、下の縁へ出る列 */
  readonly from: number;
  readonly to: number;
  /** はじめから敷いてあるマスと、その向き */
  readonly given: ReadonlyMap<number, Wires>;
}

const opposite = (side: Wires): Wires => rotate(side, 2);
export const lanesOf = (side: number, cell: number): readonly [Lane, Lane] => [cell % side, side + Math.floor(cell / side)];
export const cellsIn = (side: number, lane: Lane): number[] => Array.from({ length: side }, (_, i) => (lane < side ? i * side + lane : (lane - side) * side + i));
/** 線路が入るマスと、出るマス */
const startOf = ({ side, from }: Clues) => from * side + side - 1;
const endOf = ({ side, to }: Clues) => (side - 1) * side + to;
/** 盤の縁を越えて、駅へ続く向き */
function stubAt(clues: Clues, cell: number): Wires {
  return (cell === startOf(clues) ? 2 : 0) | (cell === endOf(clues) ? 4 : 0);
}

/**
 * 数字と、はじめから敷いてあるマスだけから、線路の通り道を決めていく。使うのは、数える、つなぐ、閉じた輪を避ける、の3つだけ。
 * 決まったマスの向きを、決まった順に返す。線路の通らないマスは 0。食い違ったら null。
 */
export function deduce(clues: Clues): Map<number, Wires> | null {
  const { side, counts, given } = clues;
  const total = side * side;
  /** マスごとの、線路が必ず出る向きと、出ない向き */
  const yes = new Uint8Array(total);
  const no = new Uint8Array(total);
  /** 0 は分からない、1 は通る、2 は通らない */
  const state = new Uint8Array(total);
  const settled = new Map<number, Wires>();
  let isWrong = false;
  let isNew = false;

  const put = (cell: number, to: Wires, isLaid: boolean): void => {
    const [own, other] = isLaid ? [yes, no] : [no, yes];
    if (own[cell]! & to) return;
    if (other[cell]! & to) {
      isWrong = true;
      return;
    }
    own[cell]! |= to;
    isNew = true;
    const next = beside(side, cell, to);
    if (next !== null) put(next, opposite(to), isLaid);
  };
  const decide = (cell: number, value: 1 | 2): void => {
    if (state[cell] === value) return;
    if (state[cell] !== 0) isWrong = true;
    state[cell] = value;
    isNew = true;
  };

  for (let cell = 0; cell < total; cell++) {
    const stub = stubAt(clues, cell);
    for (const to of SIDES) if (beside(side, cell, to) === null) put(cell, to, Boolean(stub & to));
  }
  for (const [cell, wires] of given) for (const to of SIDES) put(cell, to, Boolean(wires & to));

  const connect = (): void => {
    for (let cell = 0; cell < total; cell++) {
      if (yes[cell]! > 0) decide(cell, 1);
      const [laid, open] = [countWires(yes[cell]!), 4 - countWires(no[cell]!)];
      if (laid > 2) isWrong = true;
      if (open < 2) decide(cell, 2);
      if (state[cell] === 2) for (const to of SIDES) put(cell, to, false);
      if (state[cell] === 1 && laid === 2) for (const to of SIDES) if (!(yes[cell]! & to)) put(cell, to, false);
      if (state[cell] === 1 && open === 2) for (const to of SIDES) if (!(no[cell]! & to)) put(cell, to, true);
    }
  };
  const count = (): void => {
    counts.forEach((need, lane) => {
      const cells = cellsIn(side, lane);
      const on = cells.filter((cell) => state[cell] === 1).length;
      const open = cells.filter((cell) => state[cell] === 0);
      if (on > need || on + open.length < need) isWrong = true;
      else if (on === need) open.forEach((cell) => decide(cell, 2));
      else if (on + open.length === need) open.forEach((cell) => decide(cell, 1));
    });
  };
  /** つなぐと輪になる所や、数字を残したまま両方の駅がつながってしまう所には、敷けない。 */
  const avoid = (): void => {
    const group = Array.from({ length: total }, (_, cell) => cell);
    const rootOf = (cell: number): number => (group[cell] === cell ? cell : (group[cell] = rootOf(group[cell]!)));
    for (let cell = 0; cell < total; cell++) {
      for (const to of [2, 4] as const) if (yes[cell]! & to && beside(side, cell, to) !== null) group[rootOf(cell)] = rootOf(beside(side, cell, to)!);
    }
    const sizeOf = (root: number) => group.filter((_, cell) => rootOf(cell) === root).length;
    const whole = counts.slice(0, side).reduce((sum, need) => sum + need, 0);
    const [start, end] = [rootOf(startOf(clues)), rootOf(endOf(clues))];
    for (let cell = 0; cell < total; cell++) {
      for (const to of [2, 4] as const) {
        const next = beside(side, cell, to);
        if (next === null || (yes[cell]! | no[cell]!) & to) continue;
        const [a, b] = [rootOf(cell), rootOf(next)];
        const isClosing = a === b || (((a === start && b === end) || (a === end && b === start)) && sizeOf(a) + sizeOf(b) < whole);
        if (isClosing) return put(cell, to, false);
      }
    }
  };

  do {
    isNew = false;
    connect();
    count();
    if (!isNew && !isWrong) avoid();
    for (let cell = 0; cell < total; cell++) if (!settled.has(cell) && (yes[cell]! | no[cell]!) === 15 && state[cell] !== 0) settled.set(cell, yes[cell]!);
  } while (isNew && !isWrong);
  return isWrong ? null : settled;
}

/** 右の縁から下の縁まで、同じマスを2度通らない道。短い道を、空いた所へふくらませて作る。 */
function wander(side: number, from: number, to: number, length: number, random: Random): number[] {
  const path = [from * side + side - 1];
  while (path.at(-1) !== (side - 1) * side + to) {
    const cell = path.at(-1)!;
    const [x, y] = [cell % side, Math.floor(cell / side)];
    const isDown = x === to || (y < side - 1 && random.next() < 0.5);
    path.push(isDown ? cell + side : cell + Math.sign(to - x));
  }
  const used = new Set(path);
  while (path.length < length) {
    const bulges: [at: number, cells: [number, number]][] = [];
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1]!, path[i]!];
      for (const to of Math.abs(a - b) === 1 ? [1, 4] : [2, 8]) {
        const pair = [beside(side, a, to), beside(side, b, to)];
        if (pair.every((cell) => cell !== null && !used.has(cell))) bulges.push([i, pair as [number, number]]);
      }
    }
    if (bulges.length === 0) break;
    const [at, cells] = random.pick(bulges);
    path.splice(at, 0, ...cells);
    for (const cell of cells) used.add(cell);
  }
  return path;
}

const FIXED = 8;
const MARKS = { on: 16, no: 32 } as const;

export class Rails {
  readonly kind = 'rails';
  readonly clues: Clues;
  readonly side: number;
  private readonly answer: readonly Wires[];
  /** 線路の通るマスを、推理で決まる順に並べたもの */
  private readonly order: readonly number[];
  private readonly laid: Wires[];
  private readonly marks = new Map<number, RailMark>();
  /** 部品で楽にして、固定したマス */
  private readonly eased = new Set<number>();

  constructor({ side, cells: [least, most], given: limit }: RailsPlan, random: Random) {
    for (;;) {
      const [from, to] = [random.below(side), random.below(side)];
      if (from === side - 1 && to === side - 1) continue;
      const path = wander(side, from, to, least + random.below(most - least + 1), random);
      if (path.length < least || path.length > most) continue;
      const answer: Wires[] = new Array(side * side).fill(0);
      path.forEach((cell, i) => {
        for (const next of [path[i - 1], path[i + 1]]) if (next !== undefined) answer[cell]! |= SIDES.find((way) => beside(side, cell, way) === next)!;
      });
      answer[path[0]!]! |= 2;
      answer[path.at(-1)!]! |= 4;
      const counts = Array.from({ length: 2 * side }, (_, lane) => cellsIn(side, lane).filter((cell) => answer[cell]! > 0).length);
      const cluesWith = (given: readonly number[]): Clues => ({ side, counts, from, to, given: new Map(given.map((cell) => [cell, answer[cell]!])) });
      // 推理が止まるたびに1マスずつ敷いておき、最後に、なくても解けるものを外す
      let given: number[] = [];
      let found = deduce(cluesWith(given))!;
      while (found.size < side * side && given.length <= limit + 1) {
        given.push(random.pick(path.filter((cell) => !found.has(cell))));
        found = deduce(cluesWith(given))!;
      }
      for (const cell of [...given]) {
        const less = given.filter((other) => other !== cell);
        if (deduce(cluesWith(less))!.size === side * side) given = less;
      }
      if (given.length > limit) continue;
      this.side = side;
      this.clues = cluesWith(given);
      this.answer = answer;
      this.order = [...deduce(this.clues)!.keys()].filter((cell) => answer[cell]! > 0);
      this.laid = answer.map(() => 0);
      this.reset();
      return;
    }
  }

  /** マスに敷いてある線路の向き。0 なら、敷いていない。 */
  wiresAt(cell: number): Wires {
    return this.laid[cell]!;
  }

  markAt(cell: number): RailMark | null {
    return this.marks.get(cell) ?? null;
  }

  /** はじめから敷いてあるか、楽にして敷いたマスか */
  isFixed(cell: number): boolean {
    return this.clues.given.has(cell) || this.eased.has(cell);
  }

  /** その列か段で、線路の通るマスの数。通る印を付けたマスも入れる。 */
  countOf(lane: Lane): number {
    return cellsIn(this.side, lane).filter((cell) => this.isOn(cell)).length;
  }

  reading(lane: Lane): Reading {
    const left = this.clues.counts[lane]! - this.countOf(lane);
    if (left === 0) return 'met';
    const room = cellsIn(this.side, lane).filter((cell) => !this.isOn(cell) && !this.marks.has(cell)).length;
    return left > 0 && room >= left ? 'short' : 'off';
  }

  /** 線路の敷いてあるマスの数と、全部の数 */
  get tracks(): { laid: number; total: number } {
    return { laid: this.laid.filter((wires) => wires > 0).length, total: this.order.length };
  }

  /** 右の駅からたどれるマス。順に並ぶ。 */
  get line(): readonly number[] {
    const { clues, side } = this;
    const line: number[] = [];
    let [cell, back]: [number | null, Wires] = [startOf(clues), 2];
    while (cell !== null && this.laid[cell]! & back && !line.includes(cell)) {
      line.push(cell);
      const ahead: Wires = this.laid[cell]! & ~back;
      if (ahead === 0) break;
      cell = beside(side, cell, ahead);
      back = opposite(ahead);
    }
    return line;
  }

  /** 両方の駅が1本でつながり、余った線路がなく、数字がすべて合ったか */
  get isSolved(): boolean {
    const { laid, clues } = this;
    if (!laid.every((wires) => wires === 0 || countWires(wires) === 2)) return false;
    const { line } = this;
    return line.at(-1) === endOf(clues) && line.length === this.tracks.laid
      && clues.counts.every((need, lane) => cellsIn(this.side, lane).filter((cell) => laid[cell]! > 0).length === need);
  }

  /** 隣り合う2マスの間に、線路を敷くか、外す。1つのマスから出るのは2本まで。 */
  join(a: number, b: number, isLaid: boolean): boolean {
    const way = SIDES.find((to) => beside(this.side, a, to) === b);
    if (way === undefined || this.isSolved || Boolean(this.laid[a]! & way) === isLaid) return false;
    if (this.isFixed(a) || this.isFixed(b)) {
      // 固定したマスから出ている線路は、もう両側に敷いてある
      return false;
    }
    if (isLaid && [a, b].some((cell) => countWires(this.laid[cell]!) >= 2)) return false;
    this.laid[a]! ^= way;
    this.laid[b]! ^= opposite(way);
    if (isLaid) for (const cell of [a, b]) this.marks.delete(cell);
    return true;
  }

  /** そのマスに敷いた線路を、全部外す。固定した所と、駅へ続く所は残る。 */
  clear(cell: number): boolean {
    if (this.isSolved || this.isFixed(cell)) return false;
    let isChanged = false;
    for (const to of SIDES) {
      const next = beside(this.side, cell, to);
      if (next !== null && this.laid[cell]! & to && this.join(cell, next, false)) isChanged = true;
    }
    return isChanged;
  }

  /** 印を付けるか、消す。線路の敷いてあるマスには付けられない。 */
  put(cell: number, mark: RailMark | null): boolean {
    if (this.isSolved || this.laid[cell]! > 0 || this.markAt(cell) === mark) return false;
    if (mark) this.marks.set(cell, mark);
    else this.marks.delete(cell);
    return true;
  }

  /** 数字の合った列か段で、残りのマスを、通らないことにする。 */
  close(lane: Lane): boolean {
    if (this.reading(lane) !== 'met') return false;
    return cellsIn(this.side, lane).filter((cell) => !this.isOn(cell) && this.put(cell, 'no')).length > 0;
  }

  /** まちがいを消し、次に決まるマスを1つ敷いて固定する。 */
  ease(): number | null {
    if (this.isSolved) return null;
    this.laid.forEach((wires, cell) => (this.laid[cell] = wires & this.answer[cell]!));
    for (const [cell, mark] of this.marks) if ((mark === 'on') !== this.answer[cell]! > 0) this.marks.delete(cell);
    if (this.isSolved) return null;
    const cell = this.order.find((next) => !this.isFixed(next) && this.laid[next] !== this.answer[next])!;
    this.fix(cell);
    this.eased.add(cell);
    return cell;
  }

  finish(): void {
    this.answer.forEach((wires, cell) => (this.laid[cell] = wires));
  }

  /** 解きかけの盤面。マスごとの線路の向きに、固定は 8、通る印は 16、通らない印は 32 を足す。向きは、右（2）と下（4）だけを残す。 */
  save(): number[] {
    return this.laid.map((wires, cell) => {
      const mark = this.marks.get(cell);
      return (wires & 6) + (this.eased.has(cell) ? FIXED : 0) + (mark ? MARKS[mark] : 0);
    });
  }

  /** 保存した盤面に戻す。この問題のものでなければ、何も変えずに false を返す。 */
  restore(saved: readonly number[]): boolean {
    const { side, answer, clues } = this;
    if (saved.length !== side * side || !saved.every((value) => value >= 0 && value < 64 && (value & 1) === 0 && (value & 48) !== 48)) return false;
    const wires = saved.map((value) => value & 6);
    saved.forEach((value, cell) => {
      for (const to of [2, 4]) {
        const next = beside(side, cell, to);
        if (value & to && next !== null) wires[next]! |= opposite(to);
      }
    });
    // 縁を越える線路は、駅へ続く所だけにある
    const edges = saved.every((value, cell) => [2, 4].every((to) => beside(side, cell, to) !== null || (value & to) === (stubAt(clues, cell) & to)));
    const isOwn = edges && wires.every((own, cell) => countWires(own) <= 2 && (own === 0 || saved[cell]! < 16)
      && (!(saved[cell]! & FIXED) || (own === answer[cell] && own > 0)) && (!clues.given.has(cell) || own === answer[cell]));
    if (!isOwn) return false;
    this.marks.clear();
    this.eased.clear();
    saved.forEach((value, cell) => {
      this.laid[cell] = wires[cell]!;
      if (value & FIXED) this.eased.add(cell);
      if (value & MARKS.on) this.marks.set(cell, 'on');
      if (value & MARKS.no) this.marks.set(cell, 'no');
    });
    return true;
  }

  private isOn(cell: number): boolean {
    return this.laid[cell]! > 0 || this.marks.get(cell) === 'on';
  }

  private reset(): void {
    for (const cell of [startOf(this.clues), endOf(this.clues)]) this.laid[cell]! |= stubAt(this.clues, cell);
    for (const cell of this.clues.given.keys()) this.fix(cell);
  }

  /** 1マスを正しい向きに敷き、隣のマスともつなぐ。 */
  private fix(cell: number): void {
    this.laid[cell] = this.answer[cell]!;
    this.marks.delete(cell);
    for (const to of SIDES) {
      const next = beside(this.side, cell, to);
      if (next === null || !(this.answer[cell]! & to)) continue;
      this.laid[next]! |= opposite(to);
      this.marks.delete(next);
    }
  }
}
