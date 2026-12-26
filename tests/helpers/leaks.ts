// 漏電探しのテストで共通に使う、問題の作り方と、答えの取り出し方。

import { Job, type Size } from '../../src/core/repair/job.ts';
import type { Leaks, Mark } from '../../src/core/repair/leaks.ts';
import { buildings } from './repair.ts';

export const some = buildings.slice(0, 50);
export const leaksOf = (id: string, size: Size = 'medium'): Leaks => {
  const { puzzle } = new Job(id, size, 'leaks');
  if (puzzle.kind !== 'leaks') throw new Error();
  return puzzle;
};
export const cellsOf = ({ side }: Leaks) => Array.from({ length: side ** 2 }, (_, cell) => cell);
export const blank = (puzzle: Leaks): Mark[] => cellsOf(puzzle).map(() => null);
const badOf = (puzzle: Leaks) => cellsOf(puzzle).filter((cell) => puzzle.markAt(cell) === 'bad');
export const answerOf = (id: string, size?: Size) => {
  const puzzle = leaksOf(id, size);
  puzzle.finish();
  return new Set(badOf(puzzle));
};
