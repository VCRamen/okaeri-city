// 鉄骨の組み立ての、渡し方の決まりと、要る推理の深さ。

import { describe, expect, it } from 'vitest';
import { deduce, layOut } from '../src/core/repair/frames.ts';
import { SIZES } from '../src/core/repair/job.ts';
import { answerOf, beamsOf, countAnswers, framesOf, some } from './helpers/frames.ts';

describe('鉄骨の組み立ての決まり', { timeout: 60_000 }, () => {
  it('答えは1つだけで、数字は、縁の1列まで使った格子に並ぶ', () => {
    for (const [size, side, count] of [['small', 3, 7], ['medium', 4, 10], ['large', 5, 15]] as const) {
      for (const { id } of some.slice(0, 30)) {
        const puzzle = framesOf(id, size);
        expect([puzzle.side, puzzle.joints.length]).toEqual([side, count]);
        const [columns, rows] = [puzzle.joints.map((cell) => cell % side), puzzle.joints.map((cell) => Math.floor(cell / side))];
        for (const lines of [columns, rows]) expect([Math.min(...lines), Math.max(...lines)], id).toEqual([0, side - 1]);
        expect(countAnswers(puzzle, 2), id).toBe(1);
      }
    }
  });

  it('小には数えるだけで解ける問題もある。中からは数えるだけでは解けず、大では仮に渡す推理も要る', () => {
    const floors = { small: [0, 0], medium: [2, 0], large: [3, 1] } as const;
    expect(some.filter(({ id }) => {
      const { side, joints, needs } = framesOf(id, 'small');
      return deduce(layOut(side, joints), needs, 1).open.length === 0;
    }).length).toBeGreaterThan(some.length / 2);
    for (const size of SIZES) {
      for (const { id } of some) {
        const { side, joints, needs } = framesOf(id, size);
        const run = (level: 1 | 2 | 3) => deduce(layOut(side, joints), needs, level);
        if (size !== 'small') expect(run(1).open.length, id).toBeGreaterThan(0);
        expect(run(2).open.length === 0, id).toBe(size !== 'large');
        const { open, effort, beams } = run(size === 'large' ? 3 : 2);
        expect([open, beams]).toEqual([[], answerOf(id, size)]);
        expect(effort[2], id).toBeGreaterThanOrEqual(floors[size][0]);
        expect(effort[3], id).toBeGreaterThanOrEqual(floors[size][1]);
      }
    }
  });

  it('使わない所がいくつもあり、渡せる所を全部うめるだけの問題にはならない', () => {
    for (const [size, least] of [['small', 0.5], ['medium', 2], ['large', 4]] as const) {
      const unused = some.map(({ id }) => answerOf(id, size).filter((beams) => beams === 0).length);
      expect(unused.reduce((sum, count) => sum + count, 0) / unused.length, size).toBeGreaterThan(least);
    }
  });

  it('交わる鉄骨は渡せず、先の鉄骨を外せば渡せる', () => {
    const puzzle = some.map(({ id }) => framesOf(id, 'large')).find(({ spans }) => spans.some(({ crosses }) => crosses.length > 0))!;
    const span = puzzle.spans.findIndex(({ crosses }) => crosses.length > 0);
    const [other] = puzzle.spans[span]!.crosses;
    expect(puzzle.spans[other!]!.crosses).toContain(span);
    expect(puzzle.put(span, 1)).toBe(true);
    expect([puzzle.blockerOf(other!), puzzle.put(other!, 1), puzzle.beamsAt(other!)]).toEqual([span, false, 0]);
    expect(puzzle.put(span, 0)).toBe(true);
    expect([puzzle.blockerOf(other!), puzzle.put(other!, 2), puzzle.beamsAt(other!)]).toEqual([null, true, 2]);
  });

  it('継ぎ手は、足りない、合った、合わないを見分ける', () => {
    for (const { id } of some) {
      const puzzle = framesOf(id, 'small');
      const right = answerOf(id, 'small');
      expect(puzzle.joints.every((_, joint) => puzzle.reading(joint) === 'short')).toBe(true);
      right.forEach((beams, span) => {
        expect(puzzle.joints.some((_, joint) => puzzle.reading(joint) === 'off'), id).toBe(false);
        puzzle.put(span, beams);
      });
      expect([puzzle.met, puzzle.isSolved]).toEqual([puzzle.joints.length, true]);
      // 解けたあとは、もう動かせない
      expect(puzzle.put(0, 0) || puzzle.put(0, 1) || puzzle.put(0, 2)).toBe(false);
    }
    // 数字1の継ぎ手に2本渡すと多すぎて、その相手も、残りを渡せなければ合わない
    const puzzle = some.map(({ id }) => framesOf(id)).find(({ needs }) => needs.includes(1))!;
    const joint = puzzle.needs.indexOf(1);
    puzzle.put(puzzle.around(joint)[0]!, 2);
    expect(puzzle.reading(joint)).toBe('off');
  });

  it('数字が全部合っていても、離れた骨組みが残っていれば直らない。離れた組は、閉じたと分かる', () => {
    let isTried = false;
    for (const { id } of some) {
      const puzzle = framesOf(id, 'small');
      const pair = puzzle.spans.findIndex(({ ends: [a, b] }) => puzzle.needs[a] === puzzle.needs[b] && puzzle.needs[a]! <= 2);
      if (pair < 0) continue;
      isTried = true;
      const { ends } = puzzle.spans[pair]!;
      expect(puzzle.closed.size).toBe(0);
      puzzle.put(pair, puzzle.needs[ends[0]]!);
      expect(ends.map((joint) => puzzle.reading(joint))).toEqual(['met', 'met']);
      expect([puzzle.closed, puzzle.isSolved]).toEqual([new Set(ends), false]);
      puzzle.put(pair, 0);
      expect(puzzle.closed.size).toBe(0);
    }
    expect(isTried).toBe(true);
  });

  it('楽にすると、多すぎる鉄骨だけが外れ、正しい鉄骨は残り、1か所が固定される', () => {
    for (const size of SIZES) {
      for (const { id } of some) {
        const puzzle = framesOf(id, size);
        const right = answerOf(id, size);
        const used = right.findIndex((beams) => beams > 0);
        const spare = right.findIndex((beams, span) => beams === 0 && puzzle.spans[span]!.crosses.length === 0);
        puzzle.put(used, right[used]!);
        if (spare >= 0) puzzle.put(spare, 2);
        const span = puzzle.ease()!;
        if (spare >= 0) expect(puzzle.beamsAt(spare)).toBe(0);
        expect([puzzle.beamsAt(used), span !== used, puzzle.beamsAt(span), puzzle.isFixed(span), puzzle.put(span, 0)]).toEqual([right[used], true, right[span], true, false]);
      }
    }
  });

  it('保存した盤面に戻せる。ほかの問題の盤面や、交わる鉄骨のある盤面は受け付けない', () => {
    for (const { id } of some) {
      const puzzle = framesOf(id);
      const right = answerOf(id);
      right.forEach((beams, span) => span % 3 === 0 && puzzle.put(span, beams));
      puzzle.ease();
      const saved = puzzle.save();
      const again = framesOf(id);
      expect(again.restore(saved)).toBe(true);
      expect([beamsOf(again), again.spans.map((_, span) => again.isFixed(span))]).toEqual([beamsOf(puzzle), puzzle.spans.map((_, span) => puzzle.isFixed(span))]);
      const crossed = puzzle.spans.findIndex(({ crosses }) => crosses.length > 0);
      const bad = [[], saved.slice(1), saved.map(() => 3), saved.map(() => 9), saved.map((_, span) => (right[span] === 1 ? 5 : 0))];
      if (crossed >= 0) bad.push(saved.map((_, span) => (span === crossed || puzzle.spans[crossed]!.crosses.includes(span) ? 1 : 0)));
      for (const board of bad) expect(again.restore(board), JSON.stringify(board)).toBe(false);
      expect(beamsOf(again)).toEqual(beamsOf(puzzle));
    }
  });
});
