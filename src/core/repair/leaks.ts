// 漏電探し。計器の数字を手掛かりに、傷んだ場所を推理して印を付ける。
// 計器は、まわり8マスにある傷の数を示す。運に頼らず、推理だけで最後まで決められる盤だけを出す。

import type { Random } from './random.ts';

export interface LeaksPlan {
  /** 1辺のマスの数 */
  readonly side: number;
  /** 傷の数 */
  readonly count: number;
  /** 解くのに要る推理の回数の下限。[2つの計器を見比べる, 仮に決めて矛盾を探す]。2つ目が 0 なら、仮に決める推理は要らない。 */
  readonly needs: readonly [compare: number, suppose: number];
  /** はじめから印を付けて固定しておく傷の数。needs は、これを付ける前の回数。 */
  readonly given: number;
}

/** マスに付けた印。bad は傷、ok は傷なし。 */
export type Mark = 'bad' | 'ok' | null;
/** 計器のようす。short はまだ足りない、met は合った、off はどう付け足しても合わない。 */
export type Reading = 'short' | 'met' | 'off';
/** 推理の深さ。1 は計器1つで決まる、2 は計器2つを見比べる、3 は仮に決めて矛盾を探す。 */
export type Level = 1 | 2 | 3;

export interface Deduced {
  readonly cell: number;
  readonly isBad: boolean;
  readonly level: Level;
}

export type Meters = ReadonlyMap<number, number>;

/** 仮に決めた先を、何段先まで追うか。人が頭の中でたどれる長さにとどめる。 */
const CHAIN = 2;
/** 難しくするために、1つの盤で計器を入れ替えてみる回数と、一度に戻す計器の数 */
const SWAPS = 40;
const BACK = 7;

/** マスの集まり。1マスを1ビットとし、先の32マスを low、残りを high に入れる。盤は8×8マスまで。 */
interface Cells {
  readonly low: number;
  readonly high: number;
}
interface Pair {
  /** 見比べる相手の計器のマス */
  readonly other: number;
  readonly shared: Cells;
  readonly onlyOwn: Cells;
  readonly onlyOther: Cells;
}
interface Ground {
  readonly around: readonly (readonly number[])[];
  readonly near: readonly Cells[];
  /** マスごとの、まわりが重なるマスとの組。番号の大きい相手だけを持つ。 */
  readonly pairs: readonly (readonly Pair[])[];
}

const gather = (cells: Iterable<number>): Cells => {
  let [low, high] = [0, 0];
  for (const cell of cells) {
    if (cell < 32) low |= 1 << cell;
    else high |= 1 << (cell - 32);
  }
  return { low, high };
};

/** 立っているビットの数 */
function bits(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** 盤の広さごとの、まわり8マスと、その重なりの一覧。問題作りで何万回も使うので、覚えておく。 */
const grounds = new Map<number, Ground>();
function groundOf(side: number): Ground {
  const own = grounds.get(side);
  if (own) return own;
  const cells = Array.from({ length: side * side }, (_, cell) => cell);
  const around = cells.map((cell) =>
    cells.filter((other) => other !== cell && Math.abs((other % side) - (cell % side)) <= 1 && Math.abs(Math.floor(other / side) - Math.floor(cell / side)) <= 1));
  const pairs = cells.map((cell) => cells.slice(cell + 1).flatMap((other) => {
    const shared = around[cell]!.filter((each) => around[other]!.includes(each));
    return shared.length === 0 ? [] : [{
      other,
      shared: gather(shared),
      onlyOwn: gather(around[cell]!.filter((each) => !shared.includes(each))),
      onlyOther: gather(around[other]!.filter((each) => !shared.includes(each))),
    }];
  }));
  const ground = { around, near: around.map(gather), pairs };
  grounds.set(side, ground);
  return ground;
}

/** 計器と、いま分かっている印から、limit までの深さの推理で決まるマスを、決まる順に並べる。 */
export function deduce(side: number, meters: Meters, marks: readonly Mark[], limit: Level): Deduced[] {
  const { near, pairs } = groundOf(side);
  const cells = side * side;
  const list = [...meters.keys()];
  /** マスごとの計器の数字。計器がなければ -1。 */
  const values = new Int8Array(cells).fill(-1);
  for (const [cell, value] of meters) values[cell] = value;
  const found: Deduced[] = [];
  // まだ決まっていないマスと、傷と決まったマス
  let { low: openLow, high: openHigh } = gather([...marks.keys()].filter((cell) => marks[cell] === null && !meters.has(cell)));
  let { low: badLow, high: badHigh } = gather([...marks.keys()].filter((cell) => marks[cell] === 'bad'));
  /** 仮に決めた先を追っているところか */
  let isTrying = false;

  const openIn = ({ low, high }: Cells) => bits(low & openLow) + bits(high & openHigh);
  const leftOf = (meter: number) => values[meter]! - bits(near[meter]!.low & badLow) - bits(near[meter]!.high & badHigh);
  /** 決まっていないマスを、まとめて決める。1つでも決まれば true。 */
  const settle = (group: Cells, isBad: boolean, level: Level): boolean => {
    const [low, high] = [group.low & openLow, group.high & openHigh];
    if ((low | high) === 0) return false;
    openLow ^= low;
    openHigh ^= high;
    if (isBad) {
      badLow |= low;
      badHigh |= high;
    }
    if (!isTrying) for (let cell = 0; cell < cells; cell++) if ((cell < 32 ? low >>> cell : high >>> (cell - 32)) & 1) found.push({ cell, isBad, level });
    return true;
  };
  /**
   * 変わったマスに触れる計器から始めて、計器1つずつで決まるマスを、rounds 段まで決めていく。食い違いが出たら false。
   * 1段の中では盤を変えずに全部の計器を見るので、計器を見る順番で結果は変わらない。
   */
  const count = (low: number, high: number, rounds: number): boolean => {
    for (let round = 0; round <= rounds && (low | high) !== 0; round++) {
      let [toBadLow, toBadHigh, toOkLow, toOkHigh] = [0, 0, 0, 0];
      for (const meter of list) {
        const group = near[meter]!;
        if (((group.low & low) | (group.high & high)) === 0) continue;
        const open = openIn(group);
        const left = leftOf(meter);
        if (left < 0 || left > open) return false;
        if (open === 0) continue;
        if (left === 0) {
          toOkLow |= group.low & openLow;
          toOkHigh |= group.high & openHigh;
        } else if (left === open) {
          toBadLow |= group.low & openLow;
          toBadHigh |= group.high & openHigh;
        }
      }
      if (((toBadLow & toOkLow) | (toBadHigh & toOkHigh)) !== 0) return false;
      if (round === rounds) return true;
      settle({ low: toBadLow, high: toBadHigh }, true, 1);
      settle({ low: toOkLow, high: toOkHigh }, false, 1);
      low = toBadLow | toOkLow;
      high = toBadHigh | toOkHigh;
    }
    return true;
  };
  const compare = (): boolean =>
    list.some((meter) => pairs[meter]!.some(({ other, shared, onlyOwn, onlyOther }) => {
      if (values[other]! < 0) return false;
      const open = openIn(shared);
      if (open === 0) return false;
      const [leftOwn, leftOther, openOwn, openOther] = [leftOf(meter), leftOf(other), openIn(onlyOwn), openIn(onlyOther)];
      // 重なった所に入る傷の数の、いちばん多い場合と少ない場合
      const most = Math.min(leftOwn, leftOther, open);
      const least = Math.max(leftOwn - openOwn, leftOther - openOther, 0);
      let isNew = false;
      if (most === 0 || least === open) isNew = settle(shared, most > 0, 2);
      if (leftOwn - most === openOwn) isNew = settle(onlyOwn, true, 2) || isNew;
      else if (leftOwn === least) isNew = settle(onlyOwn, false, 2) || isNew;
      if (leftOther - most === openOther) isNew = settle(onlyOther, true, 2) || isNew;
      else if (leftOther === least) isNew = settle(onlyOther, false, 2) || isNew;
      return isNew;
    }));
  /** 次に仮に決めてみるマス。決まらないと分かったばかりのマスを、すぐにまた調べないよう、続きから回る。 */
  let turn = 0;
  const suppose = (): boolean => {
    for (let i = 0; i < cells; i++) {
      const cell = turn;
      turn = (turn + 1) % cells;
      const one = { low: cell < 32 ? 1 << cell : 0, high: cell < 32 ? 0 : 1 << (cell - 32) };
      if (openIn(one) === 0) continue;
      for (const isBad of [true, false]) {
        const before = [openLow, openHigh, badLow, badHigh] as const;
        isTrying = true;
        settle(one, isBad, 3);
        const isPossible = count(one.low, one.high, CHAIN);
        isTrying = false;
        [openLow, openHigh, badLow, badHigh] = before;
        if (!isPossible) return settle(one, !isBad, 3);
      }
    }
    return false;
  };
  while (count(-1, -1, Infinity) && ((limit >= 2 && compare()) || (limit >= 3 && suppose())));
  return found;
}

/** 深い推理が、それぞれ何回要ったか。同じ推理で一度に決まったマスは、まとめて1回と数える。 */
export function effortOf(found: readonly Deduced[]): Readonly<Record<Level, number>> {
  const effort = { 1: 0, 2: 0, 3: 0 };
  found.forEach(({ level }, i) => {
    if (level === 3 || found[i - 1]?.level !== level) effort[level]++;
  });
  return effort;
}

export class Leaks {
  readonly kind = 'leaks';
  readonly side: number;
  /** 計器のあるマスと、その数字 */
  readonly meters: Meters;
  /** 傷の数 */
  readonly total: number;
  private readonly around: readonly (readonly number[])[];
  private readonly answer: ReadonlySet<number>;
  private readonly marks: Mark[];
  private readonly fixed = new Set<number>();

  /** はじめから分かっている傷 */
  private readonly given: readonly number[];

  constructor({ side, count, needs, given }: LeaksPlan, random: Random) {
    this.side = side;
    this.total = count;
    this.around = groundOf(side).around;
    const cells = [...this.around.keys()];
    this.marks = cells.map(() => null);
    const limit = needs[1] > 0 ? 3 : 2;
    const solve = (meters: Meters) => deduce(side, meters, this.marks, limit);
    /** 推理だけで決まるうちは、計器を減らしていく。 */
    const thin = (meters: Map<number, number>) => {
      for (const [cell, value] of random.shuffle([...meters])) {
        meters.delete(cell);
        const isLost = this.around[cell]!.some((next) => !meters.has(next) && !this.around[next]!.some((near) => meters.has(near)));
        // どの計器からも離れたマスが残ると決めようがないので、推理するまでもない
        if (isLost || solve(meters).length < cells.length - meters.size) meters.set(cell, value);
      }
      const sorted = new Map([...meters].sort(([a], [b]) => a - b));
      const effort = effortOf(solve(sorted));
      return { meters: sorted, score: Math.min(effort[2], needs[0]) + Math.min(effort[3], needs[1]) };
    };
    for (;;) {
      const bad = new Set(random.shuffle(cells).slice(0, count));
      const full = new Map(cells.filter((cell) => !bad.has(cell)).map((cell) => [cell, this.around[cell]!.filter((next) => bad.has(next)).length]));
      if (solve(full).length < count) continue;
      let best = thin(new Map(full));
      // 計器をいくつか戻して減らし直し、深い推理の要る盤へ寄せていく
      for (let i = 0; i < SWAPS && best.score < needs[0] + needs[1]; i++) {
        const back = random.shuffle([...full].filter(([cell]) => !best.meters.has(cell))).slice(0, BACK);
        const next = thin(new Map([...best.meters, ...back]));
        if (next.score >= best.score) best = next;
      }
      if (best.score < needs[0] + needs[1]) continue;
      this.meters = best.meters;
      this.answer = bad;
      this.given = this.hint(given, limit);
      // 計器1つで決まる所がなく、最初の一手で考え込む盤は出さない
      if (given === 0 || deduce(side, this.meters, this.marks, 1).length > 0) return;
      this.marks.fill(null);
      this.fixed.clear();
    }
  }

  /**
   * はじめから分かっている傷を count か所選び、印を付けて固定する。
   * 最初の一手がすぐに見つかり、計器を見比べる回数がいちばん減る傷を選ぶ。ただし、見比べる所が1回は残るようにする。
   */
  private hint(count: number, limit: Level): number[] {
    const chosen: number[] = [];
    for (let i = 0; i < count; i++) {
      let [best, least] = [-1, Infinity];
      for (const cell of this.answer) {
        if (this.marks[cell] !== null) continue;
        this.marks[cell] = 'bad';
        const found = deduce(this.side, this.meters, this.marks, limit);
        this.marks[cell] = null;
        const effort = effortOf(found);
        const deep = effort[2] + effort[3];
        // 決まる順では、計器1つで決まるマスが、いつも先に来る
        const isStuck = found[0]?.level !== 1;
        const cost = (deep === 0 ? 10_000 : 100 * deep) + (isStuck ? 1000 : 0) - found.filter(({ level }) => level === 1).length;
        if (cost < least) [best, least] = [cell, cost];
      }
      this.marks[best] = 'bad';
      this.fixed.add(best);
      chosen.push(best);
    }
    return chosen;
  }

  markAt(cell: number): Mark {
    return this.marks[cell]!;
  }

  isFixed(cell: number): boolean {
    return this.fixed.has(cell);
  }

  /** まわり8マス */
  near(cell: number): readonly number[] {
    return this.around[cell]!;
  }

  /** 傷の印を付けた数 */
  get found(): number {
    return this.marks.filter((mark) => mark === 'bad').length;
  }

  /** すべての計器の数字と、傷の印が合ったか。 */
  get isSolved(): boolean {
    return [...this.meters.keys()].every((cell) => this.reading(cell) === 'met');
  }

  reading(meter: number): Reading {
    const near = this.around[meter]!.filter((cell) => !this.meters.has(cell));
    const left = this.meters.get(meter)! - near.filter((cell) => this.marks[cell] === 'bad').length;
    return left === 0 ? 'met' : left < 0 || left > near.filter((cell) => this.marks[cell] === null).length ? 'off' : 'short';
  }

  /** 印を付ける。null なら消す。 */
  put(cell: number, mark: Mark): boolean {
    if (this.isSolved || this.meters.has(cell) || this.fixed.has(cell) || this.marks[cell] === mark) return false;
    this.marks[cell] = mark;
    return true;
  }

  /** 数字の合った計器のまわりで、残ったマスを、まとめて「傷なし」にする。 */
  close(meter: number): boolean {
    if (!this.meters.has(meter) || this.reading(meter) !== 'met') return false;
    return this.around[meter]!.filter((cell) => this.marks[cell] === null && this.put(cell, 'ok')).length > 0;
  }

  /** まちがった印を消し、いまの盤面から次に決まる傷を1つ、印を付けて固定する。 */
  ease(): number | null {
    this.marks.forEach((mark, cell) => {
      if (mark !== null && (mark === 'bad') !== this.answer.has(cell)) this.marks[cell] = null;
    });
    if (this.isSolved) return null;
    const { cell } = deduce(this.side, this.meters, this.marks, 3).find(({ isBad }) => isBad)!;
    this.marks[cell] = 'bad';
    this.fixed.add(cell);
    return cell;
  }

  finish(): void {
    for (const cell of this.marks.keys()) this.marks[cell] = this.answer.has(cell) ? 'bad' : null;
  }

  /** 解きかけの盤面。マスごとに、印なし 0、傷 1、傷なし 2、固定した傷 3。 */
  save(): number[] {
    return this.marks.map((mark, cell) => (this.fixed.has(cell) ? 3 : mark === 'bad' ? 1 : mark === 'ok' ? 2 : 0));
  }

  /** 保存した盤面に戻す。この問題のものでなければ、何も変えずに false を返す。 */
  restore(saved: readonly number[]): boolean {
    const isOwn = saved.length === this.marks.length
      && saved.every((value, cell) => [0, 1, 2, 3].includes(value) && (value === 0 || !this.meters.has(cell)) && (value !== 3 || this.answer.has(cell)));
    if (!isOwn) return false;
    this.fixed.clear();
    saved.forEach((value, cell) => {
      this.marks[cell] = ([null, 'bad', 'ok', 'bad'] as const)[value]!;
      if (value === 3) this.fixed.add(cell);
    });
    // はじめから分かっている傷がなかった頃の盤面にも、付けておく
    for (const cell of this.given) {
      this.marks[cell] = 'bad';
      this.fixed.add(cell);
    }
    return true;
  }
}
