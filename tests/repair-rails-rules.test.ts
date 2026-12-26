// 線路の敷き直しの、敷き方の決まりと、答えが1つだけか。

import { describe, expect, it } from 'vitest';
import { beside, countWires } from '../src/core/repair/circuit.ts';
import { SIZES, puzzleFor, type Size } from '../src/core/repair/job.ts';
import { cellsIn, deduce, type Rails } from '../src/core/repair/rails.ts';
import { buildings, solve } from './helpers/repair.ts';

const some = buildings.slice(0, 60).map(({ id }) => id);
const railsOf = (id: string, size: Size = 'medium') => puzzleFor(id, size, 0, 'rails') as Rails;
const boardOf = (puzzle: Rails) => Array.from({ length: puzzle.side ** 2 }, (_, cell) => [puzzle.wiresAt(cell), puzzle.markAt(cell), puzzle.isFixed(cell)]);
const answerOf = (id: string, size: Size = 'medium') => {
  const puzzle = railsOf(id, size);
  puzzle.finish();
  return Array.from({ length: puzzle.side ** 2 }, (_, cell) => puzzle.wiresAt(cell));
};

/** 推理を使わず、右の駅から道をしらみつぶしにたどって、数字に合う答えを数える。 */
function countAnswers({ clues, side }: Rails): number {
  const left = [...clues.counts];
  const used = new Set<number>();
  const wires = new Map<number, number>();
  let found = 0;
  const visit = (cell: number, from: number): void => {
    const [column, row] = [cell % side, side + Math.floor(cell / side)];
    if (used.has(cell) || left[column] === 0 || left[row] === 0) return;
    used.add(cell);
    left[column]!--;
    left[row]!--;
    for (const to of [1, 2, 4, 8]) {
      if (to === from) continue;
      const own = clues.given.get(cell);
      if (own !== undefined && own !== (from | to)) continue;
      wires.set(cell, from | to);
      const next = beside(side, cell, to);
      if (next !== null) visit(next, to < 4 ? to * 4 : to / 4);
      else if (to === 4 && column === clues.to && left.every((count) => count === 0) && [...clues.given.keys()].every((own) => used.has(own))) found++;
    }
    wires.delete(cell);
    used.delete(cell);
    left[column]!++;
    left[row]!++;
  };
  visit(clues.from * side + side - 1, 2);
  return found;
}

describe('線路の敷き直しの決まり', { timeout: 60_000 }, () => {
  it('答えは1つだけで、線路は盤の半分ほどのマスを通る', () => {
    for (const [size, side, least, most, given] of [['small', 4, 7, 12, 1], ['medium', 5, 12, 17, 2], ['large', 6, 17, 23, 2]] as const) {
      for (const id of some) {
        const puzzle = railsOf(id, size);
        expect([puzzle.side, puzzle.clues.counts.length]).toEqual([side, 2 * side]);
        expect(puzzle.tracks.total).toBeGreaterThanOrEqual(least);
        expect(puzzle.tracks.total).toBeLessThanOrEqual(most);
        expect(puzzle.clues.given.size).toBeLessThanOrEqual(given);
        expect(countAnswers(puzzle), id).toBe(1);
        expect(deduce(puzzle.clues)?.size, id).toBe(side * side);
      }
    }
  });

  it('マスからマスへ敷き、もう一度で外せる。1つのマスから出るのは2本まで', () => {
    const puzzle = some.map((id) => railsOf(id)).find(({ clues }) => clues.given.size === 0)!;
    // 駅につながらない、左上の角のまわりで試す
    const { side } = puzzle;
    expect([puzzle.join(0, 1, true), puzzle.wiresAt(0), puzzle.wiresAt(1)]).toEqual([true, 2, 8]);
    expect(puzzle.join(0, 1, true)).toBe(false);
    expect([puzzle.join(1, 1 + side, true), puzzle.join(1, 2, true)]).toEqual([true, false]);
    expect(puzzle.join(0, side + 1, true)).toBe(false);
    expect([puzzle.join(1, 0, false), puzzle.wiresAt(0), puzzle.wiresAt(1)]).toEqual([true, 0, 4]);
    puzzle.join(0, 1, true);
    expect([puzzle.clear(1), puzzle.wiresAt(0), puzzle.wiresAt(1), puzzle.wiresAt(1 + side)]).toEqual([true, 0, 0, 0]);
  });

  it('駅へ続く線路は、消しても残る', () => {
    const puzzle = some.map((id) => railsOf(id)).find(({ clues }) => clues.given.size === 0)!;
    const start = puzzle.clues.from * puzzle.side + puzzle.side - 1;
    expect(puzzle.wiresAt(start) & 2).toBe(2);
    puzzle.join(start, start - 1, true);
    puzzle.clear(start);
    expect(puzzle.wiresAt(start) & 2).toBe(2);
    expect(puzzle.put(start, 'no')).toBe(false);
  });

  it('数字は、足りない、合った、合わないを見分け、合った列は残りをまとめて閉じられる', () => {
    for (const id of some) {
      const puzzle = railsOf(id);
      const right = answerOf(id);
      for (const [lane, need] of puzzle.clues.counts.entries()) {
        const cells = cellsIn(puzzle.side, lane);
        expect(puzzle.reading(lane)).toBe(puzzle.countOf(lane) === need ? 'met' : 'short');
        for (const cell of cells) if (right[cell]! > 0) puzzle.put(cell, 'on');
        expect([puzzle.countOf(lane), puzzle.reading(lane)]).toEqual([need, 'met']);
        puzzle.close(lane);
        expect(cells.every((cell) => right[cell]! > 0 || puzzle.markAt(cell) === 'no')).toBe(true);
      }
      expect(puzzle.isSolved).toBe(false);
      expect(solve(puzzle)).toBe(true);
    }
    const puzzle = railsOf(some[0]!);
    const lane = puzzle.clues.counts.findIndex((need) => need > 0 && need < puzzle.side);
    for (const cell of cellsIn(puzzle.side, lane)) puzzle.put(cell, 'no');
    expect(puzzle.reading(lane)).toBe('off');
  });

  it('駅どうしがつながっても、数字が合わないか、余った線路があれば直らない', () => {
    let isTried = false;
    for (const id of some) {
      const puzzle = railsOf(id);
      const right = answerOf(id);
      const spare = right.findIndex((wires, cell) => wires === 0 && cell % puzzle.side < puzzle.side - 1 && right[cell + 1] === 0);
      if (spare < 0) continue;
      isTried = true;
      puzzle.join(spare, spare + 1, true);
      right.forEach((wires, cell) => {
        for (const to of [2, 4]) {
          const next = beside(puzzle.side, cell, to);
          if (wires & to && next !== null) puzzle.join(cell, next, true);
        }
      });
      expect([puzzle.line.length, puzzle.isSolved]).toEqual([puzzle.tracks.total, false]);
      puzzle.join(spare, spare + 1, false);
      expect(puzzle.isSolved).toBe(true);
      expect(puzzle.line.length).toBe(puzzle.tracks.total);
      // 直ったあとは、もう動かせない
      expect(puzzle.clear(puzzle.line[1]!)).toBe(false);
    }
    expect(isTried).toBe(true);
  });

  it('楽にすると、まちがいだけが消え、正しい線路は残り、1マスが固定される', () => {
    for (const size of SIZES) {
      for (const id of some) {
        const puzzle = railsOf(id, size);
        const right = answerOf(id, size);
        const wrong = right.findIndex((wires) => wires === 0);
        const marked = puzzle.put(wrong, 'on');
        const cell = puzzle.ease()!;
        expect([marked, puzzle.markAt(wrong)]).toEqual([true, null]);
        expect([puzzle.wiresAt(cell), puzzle.isFixed(cell), puzzle.clear(cell)]).toEqual([right[cell], true, false]);
        for (const [at] of right.entries()) expect(puzzle.wiresAt(at) & ~right[at]!).toBe(0);
      }
    }
  });

  it('保存した盤面に戻せる。ほかの問題の盤面や、つじつまの合わない盤面は受け付けない', () => {
    for (const id of some) {
      const puzzle = railsOf(id);
      const right = answerOf(id);
      puzzle.ease();
      const free = right.flatMap((wires, cell) => (wires === 0 ? [cell] : []));
      puzzle.put(free[0]!, 'no');
      puzzle.put(free[1]!, 'on');
      const saved = puzzle.save();
      const again = railsOf(id);
      expect(again.restore(saved)).toBe(true);
      expect(boardOf(again)).toEqual(boardOf(puzzle));
      expect(again.save()).toEqual(saved);
      const bad = [[], saved.slice(1), saved.map(() => 1), saved.map(() => 64), saved.map(() => 48), saved.map(() => 0), saved.map(() => 6), saved.map((value) => value | 8)];
      for (const board of bad) expect(again.restore(board), JSON.stringify(board)).toBe(false);
      expect(boardOf(again)).toEqual(boardOf(puzzle));
      expect(again.restore(railsOf('way/0').save()) && countWires(again.wiresAt(0)) > 2).toBe(false);
    }
  });
});
