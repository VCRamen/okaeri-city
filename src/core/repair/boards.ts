// 屋根の板張り。形の違う板を、回したり裏返したりしながら、穴に隙間なくはめる。
// 穴の形を先に決め、それを切り分けて板にし、向きを崩すので、必ずはまる並べ方がある。

import type { Random } from './random.ts';

export interface Cell {
  readonly x: number;
  readonly y: number;
}

/** 板の、いまの向きでの形 */
export interface Shape {
  /** 左上を原点にしたマス */
  readonly cells: readonly Cell[];
  readonly width: number;
  readonly height: number;
}

export interface BoardsPlan {
  readonly width: number;
  readonly height: number;
  /** 四角から欠けさせるマスの数 */
  readonly missing: number;
  readonly count: number;
  /** 裏返しも使う問題にするか */
  readonly canFlip: boolean;
}

const SMALLEST = 3;
const LARGEST = 6;
/** 1つの穴について、切り方を試す回数 */
const CUTS = 30;
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

const sortCells = (cells: readonly Cell[]) => [...cells].sort((a, b) => a.y - b.y || a.x - b.x);
const isSame = (a: Shape, b: Shape) => a.cells.length === b.cells.length && a.cells.every(({ x, y }, i) => x === b.cells[i]!.x && y === b.cells[i]!.y);

/** 時計回りに 90 度回す。 */
export const turned = ({ cells, width, height }: Shape): Shape =>
  ({ cells: sortCells(cells.map(({ x, y }) => ({ x: height - 1 - y, y: x }))), width: height, height: width });
/** 左右を裏返す。 */
export const flipped = ({ cells, width, height }: Shape): Shape =>
  ({ cells: sortCells(cells.map(({ x, y }) => ({ x: width - 1 - x, y }))), width, height });

/** 回したり裏返したりしてできる、すべての向き。同じ形になるものは1つにまとめる。 */
export function posesOf(shape: Shape, canFlip: boolean): Shape[] {
  const poses: Shape[] = [];
  for (let pose of canFlip ? [shape, flipped(shape)] : [shape]) {
    for (let i = 0; i < 4; i++, pose = turned(pose)) if (!poses.some((other) => isSame(other, pose))) poses.push(pose);
  }
  return poses;
}

export class Boards {
  /** 屋根の板張りか、基板の配電工事か。決まりは同じで、画面の見た目だけが違う。 */
  readonly kind: 'boards' | 'units';
  readonly width: number;
  readonly height: number;
  /** 穴のマス。y * width + x。 */
  readonly hole: ReadonlySet<number>;
  readonly count: number;
  readonly canFlip: boolean;
  /** 板ごとの、正しい向きと置き場所 */
  private readonly answer: readonly { readonly shape: Shape; readonly at: Cell }[];
  /** 板ごとの、いまの向き */
  private readonly shapes: Shape[];
  private readonly placed = new Map<number, Cell>();
  private readonly fixed = new Set<number>();
  /** マスごとの、隣のマス */
  private readonly neighbors: readonly (readonly number[])[];

  constructor({ width, height, missing, count, canFlip }: BoardsPlan, random: Random, kind: 'boards' | 'units' = 'boards') {
    this.kind = kind;
    this.width = width;
    this.height = height;
    this.count = count;
    this.canFlip = canFlip;
    this.neighbors = Array.from({ length: width * height }, (_, cell) => this.around(cell));
    let hole = this.breakOpen(missing, random);
    let answer = this.cut(hole, count, random);
    for (let tries = 1; !answer; tries++) {
      // 同じ穴のまま切り方を変え、それでもうまくいかなければ、穴から作り直す
      if (tries % CUTS === 0) hole = this.breakOpen(missing, random);
      answer = this.cut(hole, count, random);
    }
    this.hole = hole;
    this.answer = answer;
    do this.shapes = answer.map(({ shape }) => random.pick(posesOf(shape, canFlip)));
    while (this.shapes.every((shape, id) => isSame(shape, answer[id]!.shape)));
  }

  shapeOf(id: number): Shape {
    return this.shapes[id]!;
  }

  /** 手元の板を、時計回りに 90 度回す。はめた板は、外してから回す。 */
  turn(id: number): boolean {
    if (this.placed.has(id)) return false;
    this.shapes[id] = turned(this.shapes[id]!);
    return true;
  }

  /** 手元の板を裏返す。裏返しを使わない問題では、何も変わらない。 */
  flip(id: number): boolean {
    if (!this.canFlip || this.placed.has(id)) return false;
    this.shapes[id] = flipped(this.shapes[id]!);
    return true;
  }

  placeOf(id: number): Cell | null {
    return this.placed.get(id) ?? null;
  }

  isFixed(id: number): boolean {
    return this.fixed.has(id);
  }

  /** 板でふさいだマスの数 */
  get covered(): number {
    return [...this.placed.keys()].reduce((sum, id) => sum + this.shapes[id]!.cells.length, 0);
  }

  get isSolved(): boolean {
    return this.covered === this.hole.size;
  }

  canPlace(id: number, at: Cell): boolean {
    const cells = this.cellsAt(id, at);
    if (this.fixed.has(id) || !cells) return false;
    return !this.shapes.some((_, other) => other !== id && this.isOver(other, cells));
  }

  /** 板をはめる。はみ出したり重なったりするときは、何も変わらない。 */
  place(id: number, at: Cell): boolean {
    if (!this.canPlace(id, at)) return false;
    this.placed.set(id, at);
    return true;
  }

  /** 板を外す。 */
  lift(id: number): boolean {
    return !this.fixed.has(id) && this.placed.delete(id);
  }

  /** まだ正しい場所にない板のうち、いちばん大きなものを、向きも直してはめ、固定する。重なる板は外れる。 */
  ease(): number | null {
    const wrong = this.answer.map((_, id) => id).filter((id) => !this.isRight(id));
    if (wrong.length === 0) return null;
    const sizeOf = (id: number) => this.shapes[id]!.cells.length;
    const id = wrong.reduce((best, other) => (sizeOf(other) > sizeOf(best) ? other : best));
    this.placed.delete(id);
    this.shapes[id] = this.answer[id]!.shape;
    const cells = this.cellsAt(id, this.answer[id]!.at)!;
    this.answer.forEach((_, other) => {
      if (this.isOver(other, cells)) this.placed.delete(other);
    });
    this.placed.set(id, this.answer[id]!.at);
    this.fixed.add(id);
    return id;
  }

  finish(): void {
    this.answer.forEach(({ shape, at }, id) => {
      this.shapes[id] = shape;
      this.placed.set(id, at);
    });
  }

  /** 解きかけの盤面。板ごとに、向きの番号、はめた場所（穴の左上から数えたマスの番号。手元なら -1）、固定したか（1 か 0）。 */
  save(): number[] {
    return this.answer.flatMap(({ shape }, id) => {
      const pose = posesOf(shape, this.canFlip).findIndex((other) => isSame(other, this.shapes[id]!));
      const at = this.placed.get(id);
      return [pose, at ? at.y * this.width + at.x : -1, this.fixed.has(id) ? 1 : 0];
    });
  }

  /** 保存した盤面に戻す。この問題のものでなければ、何も変えずに false を返す。 */
  restore(saved: readonly number[]): boolean {
    const boards = this.answer.map(({ shape }, id) => {
      const [pose, cell, isFixed] = saved.slice(3 * id, 3 * id + 3);
      return { shape: posesOf(shape, this.canFlip)[pose!], at: cell === -1 ? null : { x: cell! % this.width, y: Math.floor(cell! / this.width) }, isFixed };
    });
    if (saved.length !== 3 * boards.length || !saved.every(Number.isInteger) || !boards.every(({ shape, isFixed }) => shape && (isFixed === 0 || isFixed === 1))) return false;
    const before = this.save();
    this.placed.clear();
    this.fixed.clear();
    boards.forEach(({ shape }, id) => (this.shapes[id] = shape!));
    // はめられない場所や、まちがった場所での固定が混ざっていたら、元へ戻す
    const isOwn = boards.every(({ at, isFixed }, id) => (at ? this.place(id, at) && (isFixed === 0 || this.isRight(id)) : isFixed === 0));
    if (isOwn) boards.forEach(({ isFixed }, id) => isFixed === 1 && this.fixed.add(id));
    else this.restore(before);
    return isOwn;
  }

  private isRight(id: number): boolean {
    const { shape, at } = this.answer[id]!;
    const place = this.placed.get(id);
    return place !== undefined && place.x === at.x && place.y === at.y && isSame(this.shapes[id]!, shape);
  }

  /** 板を置いたときにふさぐマス。穴からはみ出すなら null。 */
  private cellsAt(id: number, at: Cell): Set<number> | null {
    const cells = new Set<number>();
    for (const cell of this.shapes[id]!.cells) {
      const x = at.x + cell.x;
      const y = at.y + cell.y;
      if (x < 0 || x >= this.width || !this.hole.has(y * this.width + x)) return null;
      cells.add(y * this.width + x);
    }
    return cells;
  }

  private isOver(id: number, cells: ReadonlySet<number>): boolean {
    const at = this.placed.get(id);
    return at !== undefined && this.shapes[id]!.cells.some(({ x, y }) => cells.has((at.y + y) * this.width + at.x + x));
  }

  private around(cell: number): number[] {
    const x = cell % this.width;
    const y = Math.floor(cell / this.width);
    return AROUND.map(([dx, dy]) => [x + dx, y + dy] as const)
      .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < this.width && ny < this.height)
      .map(([nx, ny]) => ny * this.width + nx);
  }

  /** 四角の縁から少しずつ欠けさせて、いびつな穴を作る。穴は一つにつながったまま残す。 */
  private breakOpen(missing: number, random: Random): Set<number> {
    const hole = new Set(Array.from({ length: this.width * this.height }, (_, i) => i));
    const isOneHole = () => {
      const seen = new Set([hole.values().next().value!]);
      for (const cell of seen) for (const next of this.neighbors[cell]!) if (hole.has(next)) seen.add(next);
      return seen.size === hole.size;
    };
    while (hole.size > this.width * this.height - missing) {
      const cell = random.pick([...hole].filter((c) => this.neighbors[c]!.filter((n) => hole.has(n)).length < 4));
      hole.delete(cell);
      if (!isOneHole()) hole.add(cell);
    }
    return hole;
  }

  /** 穴を、大きさのそろった板に切り分ける。形は、回しても裏返しても重ならないものにする。うまく切れなければ null。 */
  private cut(hole: ReadonlySet<number>, count: number, random: Random): { shape: Shape; at: Cell }[] | null {
    const free = new Set(hole);
    /** 板ごとの、マスと、次に広げられる隣のマス。広げられるマスは、接する辺の数だけ重ねて入れる。 */
    const parts = random.shuffle([...hole]).slice(0, count).map((cell) => ({ cells: [cell], next: [...this.neighbors[cell]!] }));
    for (const { cells } of parts) free.delete(cells[0]!);
    while (free.size > 0) {
      const growing = parts.filter((part) => {
        if (part.cells.length >= LARGEST) return false;
        part.next = part.next.filter((cell) => free.has(cell));
        return part.next.length > 0;
      });
      if (growing.length === 0) return null;
      const smallest = Math.min(...growing.map(({ cells }) => cells.length));
      const part = random.pick(growing.filter(({ cells }) => cells.length <= smallest + 1));
      const cell = random.pick(part.next);
      part.cells.push(cell);
      part.next.push(...this.neighbors[cell]!);
      free.delete(cell);
    }
    if (parts.some(({ cells }) => cells.length < SMALLEST)) return null;
    const boards = parts.map(({ cells }) => this.toBoard(cells));
    const isTwin = boards.some(({ shape }, i) => boards.slice(0, i).some((other) =>
      other.shape.cells.length === shape.cells.length && posesOf(shape, true).some((pose) => isSame(pose, other.shape))));
    return isTwin ? null : boards;
  }

  private toBoard(part: readonly number[]): { shape: Shape; at: Cell } {
    const cells = part.map((cell) => ({ x: cell % this.width, y: Math.floor(cell / this.width) }));
    const at = { x: Math.min(...cells.map(({ x }) => x)), y: Math.min(...cells.map(({ y }) => y)) };
    return {
      at,
      shape: {
        cells: sortCells(cells.map(({ x, y }) => ({ x: x - at.x, y: y - at.y }))),
        width: Math.max(...cells.map(({ x }) => x)) - at.x + 1,
        height: Math.max(...cells.map(({ y }) => y)) - at.y + 1,
      },
    };
  }
}
