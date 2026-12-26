// 建物1棟の修理。建物のIDから問題を決め、手で直す、部品で楽にする、すぐ直す、の3つを受け持つ。画面には触れない。
// 橋の街灯、作業所での加工、強化の取り付け、線路の工事にも使う。そのときは、建物のIDの代わりに、それぞれの名札で問題を決める。

import { Boards, type BoardsPlan } from './boards.ts';
import { Frames, type FramesPlan } from './frames.ts';
import { Leaks, type LeaksPlan } from './leaks.ts';
import { Links, type LinksPlan } from './links.ts';
import { Panels, type PanelsPlan } from './panels.ts';
import { Rails, type RailsPlan } from './rails.ts';
import { hash, randomFrom } from './random.ts';
import { Rubble } from './rubble.ts';
import { Wiring } from './wiring.ts';

/** 作ったパズルのすべて */
export const KINDS = ['wiring', 'leaks', 'units', 'boards', 'frames', 'rails', 'links', 'panels', 'rubble'] as const;
export type Kind = (typeof KINDS)[number];
/** 建物の修理に出すパズル。屋根の板張り（boards）は難しすぎ、がれきの撤去（rubble）、配線のはめ込み（panels）、配線の引き回し（links）は、手応えが合わず外している。 */
export const PLAYED = ['wiring', 'leaks', 'units'] as const satisfies readonly Kind[];
/** 作業所での鉄骨の加工に出すパズル */
export const MAKING = 'frames' satisfies Kind;
/** 線路の工事に出すパズル */
export const LAYING = 'rails' satisfies Kind;
export const SIZES = ['small', 'medium', 'large'] as const;
export type Size = (typeof SIZES)[number];
export type Puzzle = Wiring | Leaks | Links | Panels | Boards | Frames | Rails | Rubble;

/** 決まった大きさの問題から変えること。大仕事で使う。 */
export interface JobRule {
  /** 部品で楽にできる回数。省くと、すぐ直すのと同じ数まで使えて、そこで直る。 */
  readonly helps?: number;
  /** パズルごとの盤。省くと、大きさから決まる。配線つなぎは、1辺のマスの数。 */
  readonly wiring?: number;
  readonly units?: BoardsPlan;
  readonly leaks?: LeaksPlan;
}

export interface SizeRule {
  /** すぐ直すのに使う部品の数 */
  readonly price: number;
  /** 部品を使わずに直しきると見つかる部品の数 */
  readonly reward: number;
  /** 手で直す時間の目標（秒） */
  readonly target: number;
}

export const SIZE_RULES: Readonly<Record<Size, SizeRule>> = {
  small: { price: 3, reward: 1, target: 25 },
  medium: { price: 8, reward: 3, target: 60 },
  large: { price: 20, reward: 8, target: 150 },
};

const WIRING_SIDE: Readonly<Record<Size, number>> = { small: 4, medium: 6, large: 8 };
const LEAKS_PLAN: Readonly<Record<Size, LeaksPlan>> = {
  small: { side: 4, count: 4, needs: [1, 0], given: 1 },
  medium: { side: 5, count: 7, needs: [2, 0], given: 1 },
  large: { side: 6, count: 10, needs: [3, 0], given: 2 },
};
const LINKS_PLAN: Readonly<Record<Size, LinksPlan>> = {
  small: { side: 5, count: 4, blocks: 1, luck: 0.35 },
  medium: { side: 6, count: 5, blocks: 2, luck: 0.15 },
  large: { side: 7, count: 6, blocks: 3, luck: 0.05 },
};
const PANELS_PLAN: Readonly<Record<Size, PanelsPlan>> = {
  small: { side: 4, lamps: [2, 3] },
  medium: { side: 4, lamps: [4, 4] },
  large: { side: 4, lamps: [5, 5] },
};
const RUBBLE_PLAN: Readonly<Record<Size, readonly [side: number, count: number]>> = { small: [5, 6], medium: [7, 12], large: [9, 20] };
const BOARDS_PLAN: Readonly<Record<Size, BoardsPlan>> = {
  small: { width: 5, height: 4, missing: 2, count: 4, canFlip: false },
  medium: { width: 5, height: 4, missing: 2, count: 4, canFlip: true },
  large: { width: 5, height: 5, missing: 2, count: 5, canFlip: true },
};

/** 基板は、現実と同じように裏返さない。その分、同じ枚数の板張りよりやさしい。 */
const UNITS_PLAN: Readonly<Record<Size, BoardsPlan>> = {
  small: { width: 4, height: 4, missing: 2, count: 3, canFlip: false },
  medium: { width: 5, height: 4, missing: 1, count: 4, canFlip: false },
  large: { width: 5, height: 5, missing: 2, count: 5, canFlip: false },
};

const FRAMES_PLAN: Readonly<Record<Size, FramesPlan>> = {
  // 初めて組み立てる人のための大きさ。数えるだけで解ける問題も出す
  small: { side: 3, count: 7, loops: 0, needs: [0, 0] },
  medium: { side: 4, count: 10, loops: 0, needs: [2, 0] },
  large: { side: 5, count: 15, loops: 1, needs: [3, 1] },
};

const RAILS_PLAN: Readonly<Record<Size, RailsPlan>> = {
  small: { side: 4, cells: [7, 12], given: 1 },
  medium: { side: 5, cells: [12, 17], given: 2 },
  large: { side: 6, cells: [17, 23], given: 2 },
};

/** 建物の面積（平方メートル）から決まる大きさ */
export const sizeOf = (area: number): Size => (area < 150 ? 'small' : area < 600 ? 'medium' : 'large');

/**
 * 建物のIDから決まるパズルの種類。4種類だった頃に屋根の板張り（4番目）だった建物だけを、残りの種類へ割り振り直す。
 * ほかの建物の種類は変わらないので、解きかけの盤面もそのまま続けられる。
 */
export function kindOf(building: string): (typeof PLAYED)[number] {
  return PLAYED[hash(`${building}/kind`) % 4] ?? PLAYED[hash(`${building}/kind/again`) % PLAYED.length]!;
}

/** 橋の街灯と、機械や看板の取り付けで、名札から決まるパズルの種類 */
export const fittingKindOf = (id: string): (typeof PLAYED)[number] => PLAYED[hash(`${id}/kind`) % PLAYED.length]!;

/** 建物のIDと、「別の問題にする」を押した回数から決まる問題 */
export function puzzleFor(building: string, size: Size, attempt = 0, kind: Kind = kindOf(building), rule: JobRule = {}): Puzzle {
  const random = randomFrom(`${building}/${kind}/${size}/${attempt}`);
  if (kind === 'wiring') return new Wiring(rule.wiring ?? WIRING_SIDE[size], random);
  if (kind === 'leaks') return new Leaks(rule.leaks ?? LEAKS_PLAN[size], random);
  if (kind === 'links') return new Links(LINKS_PLAN[size], random);
  if (kind === 'panels') return new Panels(PANELS_PLAN[size], random);
  if (kind === 'rubble') return new Rubble(...RUBBLE_PLAN[size], random);
  if (kind === 'frames') return new Frames(FRAMES_PLAN[size], random);
  if (kind === 'rails') return new Rails(RAILS_PLAN[size], random);
  if (kind === 'units') return new Boards(rule.units ?? UNITS_PLAN[size], random, kind);
  return new Boards(BOARDS_PLAN[size], random);
}

/** 解きかけの修理を、保存するときの形 */
export interface SavedJob {
  readonly attempt: number;
  readonly paid: number;
  /** パズルの種類ごとに決めた、盤面を表す数の並び。まだ動かしていなければ空。 */
  readonly board: readonly number[];
}

const boardOf = (puzzle: Puzzle): number[] => ('save' in puzzle ? puzzle.save() : []);

export class Job {
  readonly building: string;
  readonly size: Size;
  readonly rule: JobRule;
  puzzle: Puzzle;
  /** 「別の問題にする」を押した回数 */
  attempt = 0;
  /** ここまでに使った部品の数 */
  paid = 0;
  /** 問題を出したときの盤面 */
  private first: readonly number[];

  constructor(building: string, size: Size, kind: Kind = kindOf(building), rule: JobRule = {}) {
    this.building = building;
    this.size = size;
    this.rule = rule;
    this.puzzle = puzzleFor(building, size, 0, kind, rule);
    this.first = boardOf(this.puzzle);
  }

  get kind(): Kind {
    return this.puzzle.kind;
  }

  get isDone(): boolean {
    return this.puzzle.isSolved;
  }

  /** すぐ直すのに、あと何個要るか。楽にするのに使った分は差し引く。 */
  get price(): number {
    return SIZE_RULES[this.size].price - this.paid;
  }

  /** 直しきると見つかる部品の数。部品を使ったら 0 になる。 */
  get reward(): number {
    return this.paid === 0 ? SIZE_RULES[this.size].reward : 0;
  }

  /** 部品で楽にできる、残りの回数。回数を決めていない仕事では Infinity。 */
  get helps(): number {
    return (this.rule.helps ?? Infinity) - this.paid;
  }

  /** 部品1個で、問題を少し軽くする。がれきでは、取り除く部材を beam で選ぶ。使った部品の数を返す。 */
  ease(stock: number, beam?: number): number {
    const { puzzle } = this;
    if (this.isDone || stock < 1 || this.helps <= 0) return 0;
    if (puzzle.kind === 'rubble') {
      if (beam === undefined || !puzzle.ease(beam)) return 0;
    } else puzzle.ease();
    this.paid++;
    // すぐ直すのと同じ数まで使ったら、残りも直す。加工と線路の工事には「すぐ直す」がないので、1か所ずつ固定するだけ
    if (this.rule.helps === undefined && this.kind !== MAKING && this.kind !== LAYING && this.price === 0) puzzle.finish();
    return 1;
  }

  /** 残りの部品を払って、すぐ直す。使った部品の数を返す。 */
  finish(stock: number): number {
    const { price } = this;
    if (this.isDone || stock < price || this.rule.helps !== undefined) return 0;
    this.paid += price;
    this.puzzle.finish();
    return price;
  }

  /** 同じ種類、同じ大きさの、別の問題にする。使った部品の数は引き継ぐ。 */
  change(): void {
    if (this.isDone) return;
    this.show(this.attempt + 1);
  }

  /** 保存する形にする。まだ手を付けていなければ null。 */
  save(): SavedJob | null {
    const board = boardOf(this.puzzle);
    const isMoved = board.some((value, i) => value !== this.first[i]);
    if (this.attempt === 0 && this.paid === 0 && !isMoved) return null;
    return { attempt: this.attempt, paid: this.paid, board: isMoved ? board : [] };
  }

  /** 保存したところから続ける。盤面がいまの問題と合わなくなっていたら、使った部品の数だけを引き継いで、初めから解く。 */
  restore({ attempt, paid, board }: SavedJob): void {
    if (attempt !== this.attempt) this.show(attempt);
    this.paid = Math.min(paid, this.rule.helps ?? SIZE_RULES[this.size].price - 1);
    if (board.length === 0 || !('restore' in this.puzzle)) return;
    if (this.puzzle.restore(board) && this.puzzle.isSolved) this.show(attempt);
  }

  private show(attempt: number): void {
    this.attempt = attempt;
    this.puzzle = puzzleFor(this.building, this.size, attempt, this.kind, this.rule);
    this.first = boardOf(this.puzzle);
  }
}
