// 漏電探しの、印の決まりと、要る推理の深さ。

import { describe, expect, it } from 'vitest';
import { SIZES } from '../src/core/repair/job.ts';
import { deduce, effortOf } from '../src/core/repair/leaks.ts';
import { answerOf, blank, cellsOf, leaksOf, some } from './helpers/leaks.ts';

describe('漏電探しの決まり', { timeout: 30_000 }, () => {
  it('はじめの傷を見なくても、2つの計器を見比べれば解ける。仮に決める推理は、どの大きさでも要らない', () => {
    const floors = { small: [1, 0], medium: [2, 0], large: [3, 0] } as const;
    for (const size of SIZES) {
      for (const { id } of some) {
        const puzzle = leaksOf(id, size);
        const open = puzzle.side ** 2 - puzzle.meters.size;
        const run = (level: 1 | 2 | 3) => deduce(puzzle.side, puzzle.meters, blank(puzzle), level);
        expect(run(1).length, id).toBeLessThan(open);
        expect(run(2).length === open, id).toBe(true);
        const effort = effortOf(run(2));
        expect(effort[2], id).toBeGreaterThanOrEqual(floors[size][0]);
        expect(effort[3], id).toBeGreaterThanOrEqual(floors[size][1]);
      }
    }
  });

  it('はじめから分かっている傷は、答えのとおりで外せず、最初の一手がいつもすぐに見つかる。見比べる所も1回は残る', () => {
    for (const [size, count, side] of [['small', 1, 4], ['medium', 1, 5], ['large', 2, 6]] as const) {
      let deep = 0;
      for (const { id } of some) {
        const puzzle = leaksOf(id, size);
        expect(puzzle.side).toBe(side);
        const given = cellsOf(puzzle).filter((cell) => puzzle.isFixed(cell));
        const bad = answerOf(id, size);
        expect([given.length, puzzle.found, given.every((cell) => bad.has(cell) && !puzzle.put(cell, null))], id).toEqual([count, count, true]);
        const marks = cellsOf(puzzle).map((cell) => puzzle.markAt(cell));
        expect(deduce(puzzle.side, puzzle.meters, marks, 1).length, id).toBeGreaterThan(0);
        const effort = effortOf(deduce(puzzle.side, puzzle.meters, marks, 2))[2];
        expect(effort, id).toBeGreaterThan(0);
        deep += effort;
        // 前の版で解きかけだった盤面にも、はじめの傷が付く
        expect(puzzle.restore(cellsOf(puzzle).map(() => 0))).toBe(true);
        expect(given.every((cell) => puzzle.isFixed(cell))).toBe(true);
      }
      expect(deep / some.length, size).toBeLessThan(2);
    }
  });

  it('傷なしの印がなくても、傷が全部そろった所で直る。余分な傷があると直らない', () => {
    for (const { id } of some) {
      const puzzle = leaksOf(id);
      const bad = answerOf(id);
      const extra = cellsOf(puzzle).find((cell) => !puzzle.meters.has(cell) && !bad.has(cell))!;
      puzzle.put(extra, 'bad');
      for (const cell of bad) puzzle.put(cell, 'bad');
      expect(puzzle.isSolved).toBe(false);
      puzzle.put(extra, null);
      expect(puzzle.isSolved).toBe(true);
      expect(puzzle.put(extra, 'ok')).toBe(false);
    }
  });

  it('計器は、足りない、合った、合わないを見分け、合ったら残りを傷なしにできる', () => {
    const free = (puzzle: ReturnType<typeof leaksOf>) => [...puzzle.meters].find(([meter, value]) => value === 2 && !puzzle.near(meter).some((cell) => puzzle.isFixed(cell)));
    const puzzle = some.map(({ id }) => leaksOf(id)).find(free)!;
    const [meter] = free(puzzle)!;
    const near = puzzle.near(meter).filter((cell) => !puzzle.meters.has(cell));
    expect(puzzle.reading(meter)).toBe('short');
    expect(puzzle.close(meter)).toBe(false);
    puzzle.put(near[0]!, 'bad');
    puzzle.put(near[1]!, 'bad');
    expect(puzzle.reading(meter)).toBe('met');
    expect(puzzle.close(meter)).toBe(near.length > 2);
    expect(near.slice(2).every((cell) => puzzle.markAt(cell) === 'ok')).toBe(true);
    // 付けられる場所が足りなくなっても、合わないと分かる
    puzzle.put(near[0]!, 'ok');
    expect(puzzle.reading(meter)).toBe('off');
    expect(puzzle.put(meter, 'bad')).toBe(false);
  });

  it('楽にすると、まちがった印だけが消え、正しい印は残り、傷が1か所固定される', () => {
    for (const size of SIZES) {
      for (const { id } of some) {
        const puzzle = leaksOf(id, size);
        const bad = answerOf(id, size);
        const open = cellsOf(puzzle).filter((cell) => !puzzle.meters.has(cell));
        const safe = open.filter((cell) => !bad.has(cell));
        const [right] = bad;
        puzzle.put(right!, 'bad');
        puzzle.put(safe[0]!, 'ok');
        puzzle.put(safe[1]!, 'bad');
        const cell = puzzle.ease()!;
        expect([puzzle.markAt(right!), puzzle.markAt(safe[0]!), puzzle.markAt(safe[1]!)]).toEqual(['bad', 'ok', null]);
        expect([bad.has(cell), cell !== right, puzzle.isFixed(cell), puzzle.put(cell, null)]).toEqual([true, true, true, false]);
      }
    }
  });

  it('計器を見る順番を変えても、印がいくつ付いていても、同じ所まで決まる', () => {
    for (const size of SIZES) {
      for (const { id } of some) {
        const puzzle = leaksOf(id, size);
        const bad = answerOf(id, size);
        const open = cellsOf(puzzle).filter((cell) => !puzzle.meters.has(cell));
        const backward = new Map([...puzzle.meters].reverse());
        expect(deduce(puzzle.side, backward, blank(puzzle), 3).length, id).toBe(open.length);
        const marks = blank(puzzle);
        open.forEach((cell, i) => {
          if (i % 3 === 0) marks[cell] = bad.has(cell) ? 'bad' : 'ok';
        });
        expect(deduce(puzzle.side, puzzle.meters, marks, 3).length, id).toBe(open.length - Math.ceil(open.length / 3));
      }
    }
  });
});
