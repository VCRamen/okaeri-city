// 修理のパズルのテストで共通に使う、建物の一覧と、遊ぶ人の代わりに解く手順。

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { posesOf, type Boards, type Shape } from '../../src/core/repair/boards.ts';
import { beside, rotate, type Wires } from '../../src/core/repair/circuit.ts';
import { openBuildings } from '../../src/core/repair/buildings.ts';
import { deduce as deduceFrames, layOut, type Frames } from '../../src/core/repair/frames.ts';
import { Job, SIZES, SIZE_RULES, puzzleFor, type Kind, type Puzzle, type Size } from '../../src/core/repair/job.ts';
import { formOf, type Panels } from '../../src/core/repair/panels.ts';
import { randomFrom } from '../../src/core/repair/random.ts';
import { deduce, type Leaks } from '../../src/core/repair/leaks.ts';
import { findLinks, type Links } from '../../src/core/repair/links.ts';
import { deduce as deduceRails, type Rails } from '../../src/core/repair/rails.ts';
import type { Rubble } from '../../src/core/repair/rubble.ts';
import type { Wiring } from '../../src/core/repair/wiring.ts';

export const { buildings } = openBuildings(JSON.parse(readFileSync(new URL('../../public/maps/matsue-buildings.json', import.meta.url), 'utf8')));
const some = buildings.slice(0, 1000);

/** 問題の中身を見ずに、遊ぶ人と同じ操作だけで解く。解けなければ false。 */
const SOLVERS: Readonly<Record<Kind, (puzzle: never) => boolean>> = {
  // 電気の通ったマスから先へ、向きを総当たりで決めていく
  wiring: (puzzle: Wiring) => solveWiring(puzzle),
  // 計器の数字だけから推理し、傷と決まったマスに印を付ける
  leaks: (puzzle: Leaks) => {
    const marks = Array.from({ length: puzzle.side ** 2 }, (_, cell) => puzzle.markAt(cell));
    for (const { cell, isBad } of deduce(puzzle.side, puzzle.meters, marks, 3)) if (isBad) puzzle.put(cell, 'bad');
    return puzzle.isSolved;
  },
  // 両端と通れないマスだけを見て道を探し、印から1マスずつ引く
  links: (puzzle: Links) => {
    const paths = findLinks(puzzle.side, puzzle.pairs, puzzle.blocks);
    return Boolean(paths?.every(drawIn(puzzle))) && puzzle.isSolved;
  },
  panels: (puzzle: Panels) => solvePanels(puzzle),
  rubble: (puzzle: Rubble) => {
    let moved = true;
    while (moved) {
      moved = false;
      for (const { id } of puzzle.beams) if (puzzle.isLeft(id) && !puzzle.blockerOf(id)) moved = puzzle.pull(id) === null;
    }
    return puzzle.isSolved;
  },
  units: (puzzle: Boards) => solveBoards(puzzle),
  boards: (puzzle: Boards) => solveBoards(puzzle),
  // 継ぎ手の数字だけから推理し、決まった本数を渡す
  frames: (puzzle: Frames) => {
    const { beams, open } = deduceFrames(layOut(puzzle.side, puzzle.joints), puzzle.needs, 3);
    // 渡してある鉄骨と交わらないように、先に外してから渡す
    for (const isLaying of [false, true]) beams.forEach((count, span) => isLaying === count > 0 && puzzle.put(span, count));
    return open.length === 0 && puzzle.isSolved;
  },
  // 数字と、はじめから敷いてあるマスだけから推理し、決まった向きに、隣のマスへなぞって敷く
  rails: (puzzle: Rails) => {
    const found = deduceRails(puzzle.clues);
    if (found?.size !== puzzle.side ** 2) return false;
    for (const lays of [false, true]) {
      for (const [cell, wires] of found) {
        for (const to of [2, 4]) {
          const next = beside(puzzle.side, cell, to);
          if (next !== null && Boolean(wires & to) === lays) puzzle.join(cell, next, lays);
        }
      }
    }
    return puzzle.isSolved;
  },
};

/** 線を、遊ぶ人と同じように端から1マスずつ引く。 */
export const drawIn = (puzzle: Links) => (path: readonly number[]): boolean => {
  const isDrawn = puzzle.start(path[0]!) !== null && path.slice(1).every((cell) => puzzle.extend(cell));
  puzzle.stop();
  return isDrawn;
};

/** 隣り合う線が食い違わない向きを、左上から順に探す。 */
function solveWiring(puzzle: Wiring): boolean {
  const { side } = puzzle;
  // 先に1周ずつ回して、どのマスがどの向きになれるかを見ておく。見終わると元の向きに戻る
  const looks = Array.from({ length: side * side }, (_, cell) =>
    [0, 1, 2, 3].map(() => {
      const wires = puzzle.wiresAt(cell);
      puzzle.turn(cell);
      return wires;
    }));
  const wires: Wires[] = [];
  const turns: number[] = [];
  const search = (cell: number): boolean => {
    if (cell === side * side) {
      // 決めた向きになるまで押して、本当に解けたかを見る。解けていなければ押し戻す
      const press = (by: 1 | -1) => turns.forEach((count, i) => {
        for (let n = 0; n < count; n++) puzzle.turn(i, by);
      });
      press(1);
      if (puzzle.isSolved) return true;
      press(-1);
      return false;
    }
    const [x, y] = [cell % side, Math.floor(cell / side)];
    const left = x > 0 && Boolean(wires[cell - 1]! & 2);
    const above = y > 0 && Boolean(wires[cell - side]! & 4);
    return looks[cell]!.some((look, turn) => {
      if (looks[cell]!.indexOf(look) < turn) return false;
      if ((x === side - 1 && look & 2) || (y === side - 1 && look & 4)) return false;
      if (Boolean(look & 8) !== left || Boolean(look & 1) !== above) return false;
      wires[cell] = look;
      turns[cell] = turn;
      return search(cell + 1);
    });
  };
  return search(0);
}

/** 置き場にある向きのままはめてから、合う向きになるまで回す。 */
function turnTo(puzzle: Panels, cell: number, wires: Wires): void {
  puzzle.place(cell, formOf(wires));
  for (let i = 0; i < 3 && puzzle.wiresAt(cell) !== wires; i++) puzzle.turn(cell);
}

/** 隣の線や盤の端と食い違わないパネルを、合う形の少ないマスから順に決める。 */
function solvePanels(puzzle: Panels): boolean {
  const { side, forms } = puzzle;
  const blanks = [...puzzle.blanks];
  // 向きの違うパネルを別の形として試す。残り枚数は、もとの形ごとに数える
  const shapes = forms.flatMap((form) => [...new Set([0, 1, 2, 3].map((turns) => rotate(form, turns)))]);
  const forming = shapes.map((shape) => forms.indexOf(formOf(shape)));
  const stock = forms.map((form) => puzzle.stockOf(form));
  const near = Array.from({ length: side * side }, (_, i) => ([[1, 4], [2, 8], [4, 1], [8, 2]] as const).map(([to, back]) => [to, back, beside(side, i, to)] as const));
  /** 線があるかないかが決まっている辺と、そのうち線のある辺 */
  const known = near.map((sides) => sides.reduce((sum, [to, , next]) => (next === null ? sum | to : sum), 0));
  const wired = near.map(() => 0);
  const tell = (cell: number, wires: Wires) => {
    for (const [to, back, next] of near[cell]!) {
      if (next === null) continue;
      known[next]! |= back;
      if (wires & to) wired[next]! |= back;
    }
  };
  const forget = (cell: number) => {
    for (const [, back, next] of near[cell]!) {
      if (next === null) continue;
      known[next]! &= ~back;
      wired[next]! &= ~back;
    }
  };
  for (let i = 0; i < side * side; i++) if (!puzzle.blanks.has(i)) tell(i, puzzle.wiresAt(i));

  const chosen = new Map<number, number>();
  /** 線の先がすべてふさがっているのに、盤の全部にはつながっていない。この先どうはめても全体はつながらない。 */
  const isCutOff = (start: number): boolean => {
    const seen = new Set([start]);
    for (const cell of seen) {
      const wires = chosen.has(cell) ? shapes[chosen.get(cell)!]! : puzzle.wiresAt(cell);
      for (const [to, , next] of near[cell]!) {
        if (!(wires & to) || next === null) continue;
        if (puzzle.blanks.has(next) && !chosen.has(next)) return false;
        seen.add(next);
      }
    }
    return seen.size < side * side;
  };
  const search = (): boolean => {
    if (chosen.size === blanks.length) {
      for (const [cell, k] of chosen) turnTo(puzzle, cell, shapes[k]!);
      if (puzzle.isSolved) return true;
      for (const cell of blanks) puzzle.lift(cell);
      return false;
    }
    let best = -1;
    let fewest = Infinity;
    for (const cell of blanks) {
      if (chosen.has(cell)) continue;
      let count = 0;
      for (let k = 0; k < shapes.length; k++) if (stock[forming[k]!]! > 0 && (shapes[k]! & known[cell]!) === wired[cell]) count++;
      if (count < fewest) [best, fewest] = [cell, count];
      if (fewest === 0) return false;
    }
    for (let k = 0; k < shapes.length; k++) {
      if (stock[forming[k]!]! < 1 || (shapes[k]! & known[best]!) !== wired[best]) continue;
      chosen.set(best, k);
      stock[forming[k]!]!--;
      tell(best, shapes[k]!);
      if (!isCutOff(best) && search()) return true;
      forget(best);
      stock[forming[k]!]!++;
      chosen.delete(best);
    }
    return false;
  };
  return search();
}

/** いちばん左上の空いたマスを、合う板と向きで順にふさぐ。見つけた並べ方を、回す、裏返す、はめるの操作でたどる。 */
function solveBoards(puzzle: Boards): boolean {
  const { width, hole, canFlip } = puzzle;
  const spots = [...hole].sort((a, b) => a - b);
  const ids = Array.from({ length: puzzle.count }, (_, id) => id);
  // ふさぐマスを、2つの整数のビットで持つ。1つ目に30マス、残りを2つ目に入れる
  const order = new Map(spots.map((spot, i) => [spot, i]));
  /** 左上のマスごとの、そこにはまる板 */
  const fits: { id: number; cells: Shape['cells']; x: number; y: number; low: number; high: number }[][] = spots.map(() => []);
  for (const id of ids) {
    for (const { cells } of posesOf(puzzle.shapeOf(id), canFlip)) {
      spots.forEach((spot, i) => {
        const [x, y] = [(spot % width) - cells[0]!.x, Math.floor(spot / width) - cells[0]!.y];
        let [low, high] = [0, 0];
        for (const cell of cells) {
          const at = x + cell.x < 0 || x + cell.x >= width ? undefined : order.get((y + cell.y) * width + x + cell.x);
          if (at === undefined) return;
          if (at < 30) low |= 1 << at;
          else high |= 1 << (at - 30);
        }
        fits[i]!.push({ id, cells, x, y, low, high });
      });
    }
  }
  const plan = new Map<number, { cells: string; x: number; y: number }>();
  const search = (from: number, low: number, high: number, used: number): boolean => {
    while (from < spots.length && (from < 30 ? low & (1 << from) : high & (1 << (from - 30)))) from++;
    if (from === spots.length) return true;
    for (const fit of fits[from]!) {
      if (used & (1 << fit.id) || low & fit.low || high & fit.high) continue;
      if (!search(from + 1, low | fit.low, high | fit.high, used | (1 << fit.id))) continue;
      plan.set(fit.id, { cells: JSON.stringify(fit.cells), x: fit.x, y: fit.y });
      return true;
    }
    return false;
  };
  if (!search(0, 0, 0, 0)) return false;
  for (const [id, { cells, x, y }] of plan) {
    for (let i = 0; i < 8 && JSON.stringify(puzzle.shapeOf(id).cells) !== cells; i++) {
      puzzle.turn(id);
      if (i === 3) puzzle.flip(id);
    }
    if (!puzzle.place(id, { x, y })) return false;
  }
  return puzzle.isSolved;
}

export const solve = (puzzle: Puzzle) => SOLVERS[puzzle.kind](puzzle as never);

/** 見比べられるように、問題の見た目を書き出す。 */
export function look(puzzle: Puzzle): string {
  if (puzzle.kind === 'wiring') return JSON.stringify([puzzle.source, Array.from({ length: puzzle.side ** 2 }, (_, i) => puzzle.wiresAt(i))]);
  if (puzzle.kind === 'leaks') return JSON.stringify([...puzzle.meters]);
  if (puzzle.kind === 'links') return JSON.stringify([puzzle.pairs, [...puzzle.blocks]]);
  if (puzzle.kind === 'panels') return JSON.stringify([puzzle.source, puzzle.forms.map((form) => [form, puzzle.stockOf(form)]), Array.from({ length: puzzle.side ** 2 }, (_, i) => puzzle.wiresAt(i))]);
  if (puzzle.kind === 'rubble') return JSON.stringify(puzzle.beams);
  if (puzzle.kind === 'frames') return JSON.stringify([puzzle.joints, puzzle.needs]);
  if (puzzle.kind === 'rails') return JSON.stringify([puzzle.clues.counts, puzzle.clues.from, puzzle.clues.to, [...puzzle.clues.given]]);
  return JSON.stringify([[...puzzle.hole], Array.from({ length: puzzle.count }, (_, id) => puzzle.shapeOf(id))]);
}

/** 種類ごとに別のファイルから呼び、同時に走らせる。時間のかかる種類は、大きさごとにもファイルを分ける。 */
export function checkPuzzles(kind: Kind, sizes: readonly Size[] = SIZES): void {
  checkSolvable(kind, sizes);
  checkVariety(kind, sizes);
}

/** 全問を解く。それだけでも長いものは、1,000棟を of 組に分け、その part 組目だけを確かめる。 */
export function checkSolvable(kind: Kind, sizes: readonly Size[], [part, of]: readonly [part: number, of: number] = [0, 1]): void {
  describe.each(sizes)(`${kind}・%s の問題`, (size) => {
    it('1,000棟のどれも、はじめは解けていなくて、遊ぶ操作だけで解ける', () => {
      for (const { id } of some.filter((_, i) => i % of === part)) {
        const puzzle = puzzleFor(id, size, 0, kind);
        expect(puzzle.isSolved, id).toBe(false);
        expect(solve(puzzle), id).toBe(true);
        expect(puzzle.isSolved, id).toBe(true);
      }
    }, 120_000);
  });
}

/** 問題の作り分けと、部品を使った直し方を確かめる。 */
export function checkVariety(kind: Kind, sizes: readonly Size[]): void {
  describe.each(sizes)(`${kind}・%s の作り分けと部品`, (size) => {
    it('同じIDからは同じ問題が、違うIDや別の問題からは違う問題が出る', () => {
      const looks = some.slice(0, 200).map(({ id }) => look(puzzleFor(id, size, 0, kind)));
      expect(some.slice(0, 200).map(({ id }) => look(puzzleFor(id, size, 0, kind)))).toEqual(looks);
      // 4×4の線路は、推理だけで解ける問題が全部で1,500通りほど。使うのは最初の工区だけなので、重なりを許す
      expect(new Set(looks).size).toBeGreaterThan(kind === 'rails' && size === 'small' ? 140 : 195);
      const { id } = some[0]!;
      expect(new Set([0, 1, 2, 3].map((attempt) => look(puzzleFor(id, size, attempt, kind)))).size).toBe(4);
    }, 60_000);

    it('でたらめに触ったあとでも、楽にするか、すぐ直すで直しきれる', () => {
      for (const { id } of buildings.slice(0, 60)) {
        const { price } = SIZE_RULES[size];
        const job = new Job(id, size, kind);
        const random = randomFrom(id);
        scramble(job.puzzle, random);
        let used = 0;
        while (!job.isDone) {
          const before = used;
          used += job.ease(99, firstLeft(job.puzzle));
          expect(used).toBe(before + 1);
        }
        // 鉄骨の加工と線路の工事には「すぐ直す」がないので、値段では打ち切らず、1か所ずつ固定する
        expect(used).toBeLessThanOrEqual(job.puzzle.kind === 'frames' ? job.puzzle.spans.length : job.puzzle.kind === 'rails' ? job.puzzle.tracks.total : price);

        const quick = new Job(id, size, kind);
        scramble(quick.puzzle, random);
        expect(quick.finish(price - 1)).toBe(0);
        expect(quick.ease(99, firstLeft(quick.puzzle))).toBe(1);
        // 3×3の骨組みと4×4の漏電探しは、まちがいを消して1か所決めるだけで、直りきることがある
        if ((kind === 'frames' || (kind === 'leaks' && size === 'small')) && quick.isDone) continue;
        expect(quick.finish(price - 1)).toBe(price - 1);
        expect(quick.isDone).toBe(true);
      }
    });
  });
}

const firstLeft = (puzzle: Puzzle) => (puzzle.kind === 'rubble' ? puzzle.beams.find(({ id }) => puzzle.isLeft(id))?.id : undefined);

/** 解けない程度に、でたらめに触る。 */
export function scramble(puzzle: Puzzle, random: ReturnType<typeof randomFrom>): void {
  if (puzzle.kind === 'wiring') for (let i = 0; i < 9; i++) puzzle.turn(random.below(puzzle.side ** 2));
  if (puzzle.kind === 'leaks') for (let i = 0; i < 9; i++) puzzle.put(random.below(puzzle.side ** 2), random.pick(['bad', 'ok'] as const));
  if (puzzle.kind === 'links') {
    for (const [from] of puzzle.pairs.slice(0, 3)) {
      puzzle.start(from);
      for (let i = 0; i < 40; i++) puzzle.extend(random.below(puzzle.side ** 2));
      puzzle.stop();
    }
  }
  if (puzzle.kind === 'panels') for (const cell of [...puzzle.blanks].slice(0, 4)) puzzle.place(cell, rotate(random.pick(puzzle.forms), random.below(4)));
  if (puzzle.kind === 'rubble') puzzle.pull(random.below(puzzle.beams.length));
  if (puzzle.kind === 'rails') {
    for (let i = 0; i < 9; i++) {
      const cell = random.below(puzzle.side ** 2);
      const next = beside(puzzle.side, cell, random.pick([2, 4]));
      if (next !== null) puzzle.join(cell, next, true);
      puzzle.put(random.below(puzzle.side ** 2), random.pick(['on', 'no'] as const));
    }
  }
  if (puzzle.kind === 'frames') for (let i = 0; i < 9; i++) puzzle.put(random.below(puzzle.spans.length), random.below(3));
  if (puzzle.kind === 'boards' || puzzle.kind === 'units') {
    for (let i = 0; i < 200 && puzzle.covered === 0; i++) puzzle.place(random.below(puzzle.count), { x: random.below(puzzle.width), y: random.below(puzzle.height) });
  }
}
