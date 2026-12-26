// 配線の引き回し。同じ印どうしを、ほかの線と交わらないようにつなぐ。
// 交わらない線を先に引き、両端だけを残して作るので、必ず解ける。道筋は決まっておらず、全部の組がつながれば完成。
// 答えが1通りに決まり切った盤は出さない。

import { SIDES, beside } from './circuit.ts';
import type { Random } from './random.ts';

export interface LinksPlan {
  /** 1辺のマスの数 */
  readonly side: number;
  /** つなぐ組の数 */
  readonly count: number;
  /** 通れないマスの数の上限 */
  readonly blocks: number;
  /** 最短の道を適当な順に引くだけで、全部つながってしまう割合の上限。低いほど、遠回りや順番を考える必要がある。 */
  readonly luck: number;
}

/** 1組の線。はじめのマスから順に並べたもの。引いていなければ空。 */
export type Line = readonly number[];
type Ends = readonly [number, number];

/** 引く順番を変えて、最短の道だけで解けるかを試す回数 */
const TRIALS = 24;
/** 続きを探すのをあきらめるまでに、試す回数 */
const PATIENCE = 20_000;
/** 少なくとも、これだけの種類の解き方がある盤にする。 */
const ANSWERS = 3;
/** 線を引くマスの割合。残りを空けておくと、別の道筋が生まれる。 */
const FILL = 0.8;

type Around = readonly (readonly number[])[];

/** 盤の広さごとの、マスの隣の一覧。作った盤を何度も調べるので、覚えておく。 */
const known = new Map<number, Around>();
function aroundOf(side: number): Around {
  const own = known.get(side) ?? Array.from({ length: side * side }, (_, cell) => SIDES.map((to) => beside(side, cell, to)).filter((next) => next !== null));
  known.set(side, own);
  return own;
}

/** 通れないマスを 1 にした配列 */
function markTaken(side: number, ...groups: readonly Iterable<number>[]): Uint8Array {
  const taken = new Uint8Array(side * side);
  for (const group of groups) for (const cell of group) taken[cell] = 1;
  return taken;
}

/** 道を探すときの、来た元のマスと、調べる順番。毎回作り直さずに使い回す。 */
const back = new Int16Array(256);
const queue = new Int16Array(256);

/** taken のマスを通らずに from から to へ届くか。届いたら、back をたどると、いちばん短い道になる。 */
function canReach(around: Around, from: number, to: number, taken: Uint8Array): boolean {
  back.fill(-1, 0, around.length);
  back[from] = from;
  queue[0] = from;
  for (let at = 0, end = 1; at < end; at++) {
    const cell = queue[at]!;
    for (const next of around[cell]!) {
      if (back[next] !== -1 || (next !== to && taken[next])) continue;
      back[next] = cell;
      if (next === to) return true;
      queue[end++] = next;
    }
  }
  return false;
}

/** walls のマスを通らずに、全部の組をつなぐ道を探す。見つからなければ null。 */
export const findLinks = (side: number, pairs: readonly Ends[], walls: ReadonlySet<number>): number[][] | null => findAnswers(side, pairs, walls, 1)[0] ?? null;

/** 全部の組をつなぐ、違う引き方を、limit 通りまで探す。遠回りして自分の線の隣へ戻るだけの違いは数えない。 */
export function findAnswers(side: number, pairs: readonly Ends[], walls: ReadonlySet<number>, limit: number): number[][][] {
  const around = aroundOf(side);
  const taken = markTaken(side, walls, pairs.flat());
  const paths: number[][] = [];
  const answers: number[][][] = [];
  let tries = 0;
  const isOpen = (from: number, to: number) => canReach(around, from, to, taken);

  // 探し終えてよくなったら true を返す
  const search = (at: number): boolean => {
    if (at === pairs.length) {
      answers.push([...paths]);
      return answers.length >= limit;
    }
    const [from, to] = pairs[at]!;
    const path = [from];
    const step = (): boolean => {
      if (++tries > PATIENCE) return true;
      const head = path.at(-1)!;
      if (around[head]!.includes(to)) {
        paths[at] = [...path, to];
        return search(at + 1);
      }
      const [x, y] = [to % side, Math.floor(to / side)];
      const far = (cell: number) => Math.abs((cell % side) - x) + Math.abs(Math.floor(cell / side) - y);
      // 自分の線の隣へ戻る道は、近道に置き替えられるので試さなくてよい
      const nexts = around[head]!.filter((next) => !taken[next] && around[next]!.every((near) => near === head || !path.includes(near)));
      for (const next of nexts.sort((a, b) => far(a) - far(b))) {
        path.push(next);
        taken[next] = 1;
        if (isOpen(next, to) && pairs.every(([a, b], other) => other <= at || isOpen(a, b)) && step()) return true;
        taken[next] = 0;
        path.pop();
      }
      return false;
    };
    return step();
  };
  search(0);
  return answers;
}

/** 交わらない線を count 本引く。盤がうまく埋まらなければ null。 */
function layLines({ side, count, blocks }: LinksPlan, around: Around, random: Random): number[][] | null {
  const free = new Set(around.keys());
  const roomOf = (cell: number) => around[cell]!.filter((next) => free.has(next)).length;
  const lines: number[][] = [];
  const usual = ((side * side - blocks) * FILL) / count;
  while (lines.length < count) {
    // すき間の少ない所から引き始めると、盤の隅まで使える
    const starts = random.shuffle([...free]).sort((a, b) => roomOf(a) - roomOf(b));
    if (starts.length === 0) return null;
    const line = [starts[0]!];
    free.delete(line[0]!);
    const goal = Math.max(3, Math.round(usual * (0.55 + random.next() * 0.9)));
    while (line.length < goal) {
      const head = line.at(-1)!;
      const nexts = random.shuffle(around[head]!.filter((next) => free.has(next) && around[next]!.every((near) => near === head || !line.includes(near))));
      if (nexts.length === 0) break;
      if (random.next() < 0.6) nexts.sort((a, b) => roomOf(a) - roomOf(b));
      line.push(nexts[0]!);
      free.delete(nexts[0]!);
    }
    if (line.length < 3) return null;
    lines.push(line);
  }
  return free.size <= blocks + 1.6 * side ? lines : null;
}

export class Links {
  readonly kind = 'links';
  readonly side: number;
  /** 組ごとの、両端のマス */
  readonly pairs: readonly Ends[];
  /** 線を通せないマス */
  readonly blocks: ReadonlySet<number>;
  private readonly around: Around;
  /** 「楽にする」が目指す引き方。遊ぶ人の線に合わせて替わる。 */
  private goal: readonly Line[];
  private lines: Line[];
  private readonly fixed = new Set<number>();
  /** いま引いている組と、引き始める前の線 */
  private drawing: { readonly pair: number; readonly before: readonly Line[] } | null = null;

  constructor(plan: LinksPlan, random: Random) {
    const { side } = plan;
    this.side = side;
    this.around = aroundOf(side);
    for (let luck = plan.luck; ; luck += 0.002) {
      const lines = layLines(plan, this.around, random);
      if (!lines) continue;
      const used = new Set(lines.flat());
      const blocks = new Set(random.shuffle([...this.around.keys()].filter((cell) => !used.has(cell))).slice(0, plan.blocks));
      const pairs = lines.map((line): Ends => [line[0]!, line.at(-1)!]);
      // なかなか見つからないときは、条件を少しずつゆるめる
      if (!this.isTricky(pairs, blocks, luck, random) || findAnswers(side, pairs, blocks, ANSWERS).length < ANSWERS) continue;
      this.pairs = pairs;
      this.blocks = blocks;
      this.goal = lines;
      this.lines = lines.map(() => []);
      return;
    }
  }

  /** 引いてある線。引きかけのものも含む。 */
  lineOf(pair: number): Line {
    return this.lines[pair]!;
  }

  /** マスが、どの組の端か。端でなければ null。 */
  endAt(cell: number): number | null {
    const pair = this.pairs.findIndex((ends) => ends.includes(cell));
    return pair < 0 ? null : pair;
  }

  /** マスを通っている線か、端の印の組。どちらもなければ null。 */
  pairAt(cell: number): number | null {
    const pair = this.lines.findIndex((line) => line.includes(cell));
    return pair < 0 ? this.endAt(cell) : pair;
  }

  isJoined(pair: number): boolean {
    const line = this.lines[pair]!;
    return line.length > 1 && this.pairs[pair]!.includes(line.at(-1)!);
  }

  isFixed(pair: number): boolean {
    return this.fixed.has(pair);
  }

  /** いま引いている組 */
  get drawn(): number | null {
    return this.drawing?.pair ?? null;
  }

  get joined(): number {
    return this.pairs.filter((_, pair) => this.isJoined(pair)).length;
  }

  get isSolved(): boolean {
    return this.joined === this.pairs.length;
  }

  /** 端の印か、引いてある線の途中から、引き始める。引き始めた組を返す。 */
  start(cell: number): number | null {
    const pair = this.pairAt(cell);
    if (pair === null || this.fixed.has(pair) || this.isSolved) return null;
    this.stop();
    this.drawing = { pair, before: [...this.lines] };
    const line = this.lines[pair]!;
    this.lines[pair] = this.endAt(cell) === null ? line.slice(0, line.indexOf(cell) + 1) : [cell];
    return pair;
  }

  /** 引いている線を、隣のマスへ延ばす。来た道へ戻ると縮む。ほかの線にぶつかると、相手の線をそこで切る。 */
  extend(cell: number): boolean {
    if (!this.drawing) return false;
    const { pair, before } = this.drawing;
    const line = this.lines[pair]!;
    const at = line.indexOf(cell);
    if (at === line.length - 1) return false;
    if (at >= 0) this.lines[pair] = line.slice(0, at + 1);
    else {
      const end = this.endAt(cell);
      const other = this.pairAt(cell);
      if (this.isJoined(pair) || !this.around[line.at(-1)!]!.includes(cell) || this.blocks.has(cell)) return false;
      if ((end !== null && end !== pair) || (other !== null && this.fixed.has(other))) return false;
      this.lines[pair] = [...line, cell];
    }
    // 同じひと筆のうちに戻れば、切った線も元に戻る
    before.forEach((own, other) => {
      if (other === pair) return;
      const cut = own.findIndex((each) => this.lines[pair]!.includes(each));
      this.lines[other] = cut < 0 ? own : cut < 2 ? [] : own.slice(0, cut);
    });
    return true;
  }

  /** 引くのをやめて、いまの線で決める。1マスも延ばしていなければ、何も変えない。 */
  stop(): void {
    if (!this.drawing) return;
    const { pair, before } = this.drawing;
    this.drawing = null;
    if (this.lines[pair]!.length < 2) this.lines = [...before];
  }

  /** 引くのをやめて、引き始める前に戻す。 */
  cancel(): void {
    if (this.drawing) this.lines = [...this.drawing.before];
    this.drawing = null;
  }

  /** 引いた線を消す。 */
  erase(pair: number): boolean {
    if (this.fixed.has(pair) || this.lines[pair]!.length === 0 || this.isSolved) return false;
    this.stop();
    this.lines[pair] = [];
    return true;
  }

  /** まだつながっていない1組をつなぎ、固定する。つながっている線は、残りがつながる限りそのまま使う。 */
  ease(): number | null {
    this.aim();
    const isRight = (pair: number) => this.lines[pair]!.join() === this.goal[pair]!.join();
    const left = this.pairs.map((_, pair) => pair).filter((pair) => !this.fixed.has(pair) && !isRight(pair));
    if (left.length === 0) return null;
    // 長い線ほど、ほかの道をふさぐ。先につないでおくと、残りが楽になる
    const pair = left.reduce((best, other) => (this.goal[other]!.length > this.goal[best]!.length ? other : best));
    const line = this.goal[pair]!;
    this.lines = this.lines.map((own, other) => {
      const cut = own.findIndex((cell) => line.includes(cell));
      return other === pair ? line : cut < 0 ? own : cut < 2 ? [] : own.slice(0, cut);
    });
    this.fixed.add(pair);
    return pair;
  }

  finish(): void {
    this.aim();
    this.lines = [...this.goal];
  }

  /** つながっている線を残したまま全部つなげる引き方があれば、それを目指す。 */
  private aim(): void {
    this.stop();
    const open = this.pairs.map((_, pair) => pair).filter((pair) => !this.isJoined(pair));
    const kept = this.lines.filter((_, pair) => this.isJoined(pair)).flat();
    const paths = findLinks(this.side, open.map((pair) => this.pairs[pair]!), new Set([...this.blocks, ...kept]));
    if (paths) this.goal = this.pairs.map((_, pair) => (open.includes(pair) ? paths[open.indexOf(pair)]! : this.lines[pair]!));
  }

  /** 組を適当な順に選んで最短の道を引いていくだけでは、なかなか全部つながらない盤か */
  private isTricky(pairs: readonly Ends[], blocks: ReadonlySet<number>, luck: number, random: Random): boolean {
    let wins = 0;
    for (let i = 0; i < TRIALS; i++) {
      const taken = markTaken(this.side, blocks, pairs.flat());
      const isWon = random.shuffle(pairs).every(([from, to]) => {
        if (!canReach(this.around, from, to, taken)) return false;
        for (let cell = to; cell !== from; cell = back[cell]!) taken[cell] = 1;
        return true;
      });
      if (isWon && ++wins > luck * TRIALS) return false;
    }
    return true;
  }
}
