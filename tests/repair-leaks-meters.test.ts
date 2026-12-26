// 漏電探しの、計器の数字と、答えが数字だけで1つに決まること。

import { describe, expect, it } from 'vitest';
import { SIZES } from '../src/core/repair/job.ts';
import type { Leaks } from '../src/core/repair/leaks.ts';
import { answerOf, cellsOf, leaksOf, some } from './helpers/leaks.ts';

/** 数字に合う印の付け方を、推理を使わずに総当たりで数える。2通り見つかったらやめる。 */
function countAnswers(puzzle: Leaks): number {
  const open = cellsOf(puzzle).filter((cell) => !puzzle.meters.has(cell));
  const left = new Map(puzzle.meters);
  const free = new Map([...puzzle.meters.keys()].map((meter) => [meter, open.filter((cell) => puzzle.near(meter).includes(cell)).length]));
  const metersBy = open.map((cell) => puzzle.near(cell).filter((next) => puzzle.meters.has(next)));
  let answers = 0;
  const search = (at: number): void => {
    if (at === open.length) {
      answers++;
      return;
    }
    for (const bad of [0, 1]) {
      for (const meter of metersBy[at]!) {
        left.set(meter, left.get(meter)! - bad);
        free.set(meter, free.get(meter)! - 1);
      }
      if (answers < 2 && metersBy[at]!.every((meter) => left.get(meter)! >= 0 && left.get(meter)! <= free.get(meter)!)) search(at + 1);
      for (const meter of metersBy[at]!) {
        left.set(meter, left.get(meter)! + bad);
        free.set(meter, free.get(meter)! + 1);
      }
    }
  };
  search(0);
  return answers;
}

describe('漏電探しの数字', { timeout: 30_000 }, () => {
  it('計器の数字は、まわり8マスの傷の数で、傷は決めた数だけある', () => {
    for (const size of SIZES) {
      for (const { id } of some) {
        const puzzle = leaksOf(id, size);
        const { side } = puzzle;
        const bad = answerOf(id, size);
        expect(bad.size).toBe(puzzle.total);
        for (const [cell, value] of puzzle.meters) {
          expect(bad.has(cell)).toBe(false);
          const near = [...bad].filter((b) => Math.abs((b % side) - (cell % side)) <= 1 && Math.abs(Math.floor(b / side) - Math.floor(cell / side)) <= 1);
          expect(near.length, id).toBe(value);
        }
      }
    }
  });

  it('総当たりで数えても、数字に合う付け方は1通りしかない', () => {
    for (const size of SIZES) for (const { id } of some) expect(countAnswers(leaksOf(id, size)), `${id} ${size}`).toBe(1);
  });
});
