// 配線の引き回しの、線の引き方の決まりと、答えが1通りに決まり切っていないこと。

import { describe, expect, it } from 'vitest';
import { Job, SIZES, type Size } from '../src/core/repair/job.ts';
import { findAnswers, findLinks, type Links } from '../src/core/repair/links.ts';
import { buildings, drawIn } from './helpers/repair.ts';

describe('配線の引き回しの決まり', () => {
  const linksOf = (id: string, size: Size = 'medium'): Links => {
    const { puzzle } = new Job(id, size, 'links');
    if (puzzle.kind !== 'links') throw new Error();
    return puzzle;
  };
  const some = buildings.slice(0, 100);

  it('印は重ならず、通れないマスにもなく、同じ印は隣り合わない', () => {
    for (const size of SIZES) {
      for (const { id } of some) {
        const { pairs, blocks, side } = linksOf(id, size);
        const ends = pairs.flat();
        expect(new Set([...ends, ...blocks]).size).toBe(ends.length + blocks.size);
        for (const [a, b] of pairs) expect(Math.abs((a % side) - (b % side)) + Math.abs(Math.floor(a / side) - Math.floor(b / side))).toBeGreaterThan(1);
      }
    }
  });

  it('どの盤にも3通り以上の解き方があり、どれで解いても完成になる', () => {
    for (const size of SIZES) {
      for (const { id } of some.slice(0, 50)) {
        const { side, pairs, blocks } = linksOf(id, size);
        const answers = findAnswers(side, pairs, blocks, 3);
        expect(new Set(answers.map((paths) => JSON.stringify(paths))).size, id).toBe(3);
        for (const paths of answers) {
          const puzzle = linksOf(id, size);
          expect(paths.every(drawIn(puzzle)), id).toBe(true);
          expect(puzzle.isSolved, id).toBe(true);
        }
      }
    }
  });

  it('ほかの線にぶつかると相手が切れ、同じひと筆のうちに戻れば元に戻る', () => {
    let isTried = false;
    for (const { id } of some) {
      const puzzle = linksOf(id);
      const [first, second] = findLinks(puzzle.side, puzzle.pairs, puzzle.blocks)!;
      if (!first || !second || first.length < 5) continue;
      drawIn(puzzle)(first);
      // 2組目の端の隣に、1組目の線の途中があるものを使う
      const beside = first.slice(2, -1).find((cell) => [1, puzzle.side].includes(Math.abs(cell - second[0]!)) && (Math.abs(cell - second[0]!) > 1 || Math.floor(cell / puzzle.side) === Math.floor(second[0]! / puzzle.side)));
      if (beside === undefined) continue;
      isTried = true;
      puzzle.start(second[0]!);
      expect(puzzle.extend(beside)).toBe(true);
      expect([puzzle.isJoined(0), puzzle.lineOf(0)]).toEqual([false, first.slice(0, first.indexOf(beside))]);
      expect(puzzle.extend(second[0]!)).toBe(true);
      expect(puzzle.lineOf(0)).toEqual(first);
      puzzle.extend(beside);
      puzzle.cancel();
      expect([puzzle.lineOf(0), puzzle.lineOf(1)]).toEqual([first, []]);
    }
    expect(isTried).toBe(true);
  });

  it('違う印、通れないマス、離れたマスへは引けない', () => {
    for (const { id } of some) {
      const puzzle = linksOf(id);
      const { side } = puzzle;
      const [from] = puzzle.pairs[0]!;
      puzzle.start(from);
      for (let cell = 0; cell < side ** 2; cell++) {
        const isNear = Math.abs((cell % side) - (from % side)) + Math.abs(Math.floor(cell / side) - Math.floor(from / side)) === 1;
        const isOpen = isNear && !puzzle.blocks.has(cell) && puzzle.endAt(cell) === null;
        expect(puzzle.extend(cell)).toBe(isOpen);
        if (isOpen) puzzle.extend(from);
      }
    }
  });

  it('楽にすると、つながっている線は、残りがつながる限りそのまま残る', () => {
    let kept = 0;
    for (const { id } of some) {
      const puzzle = linksOf(id);
      const path = findLinks(puzzle.side, puzzle.pairs, puzzle.blocks)![0]!;
      drawIn(puzzle)(path);
      puzzle.ease();
      expect(puzzle.lineOf(0), id).toEqual(path);
      while (!puzzle.isSolved) expect(puzzle.ease()).not.toBeNull();
      kept++;
    }
    expect(kept).toBe(100);
  });
});
