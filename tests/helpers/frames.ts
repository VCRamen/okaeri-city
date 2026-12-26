// 鉄骨の組み立てのテストで共通に使う、問題の作り方と、答えの取り出し方。

import { Job, type Size } from '../../src/core/repair/job.ts';
import type { Frames } from '../../src/core/repair/frames.ts';
import { buildings } from './repair.ts';

export const some = buildings.slice(0, 50);
export const framesOf = (id: string, size: Size = 'medium'): Frames => {
  const { puzzle } = new Job(id, size, 'frames');
  if (puzzle.kind !== 'frames') throw new Error();
  return puzzle;
};
export const beamsOf = (puzzle: Frames) => puzzle.spans.map((_, span) => puzzle.beamsAt(span));
export const answerOf = (id: string, size?: Size) => {
  const puzzle = framesOf(id, size);
  puzzle.finish();
  return beamsOf(puzzle);
};

/** 数字、交わり、つながりの決まりだけを使い、推理の仕組みとは別に、答えを総当たりで数える。most 通り見つけたら打ち切る。 */
export function countAnswers({ joints, spans, needs }: Frames, most: number): number {
  const beams = spans.map(() => 0);
  const left = [...needs];
  /** この番号の所より後では、もう鉄骨を渡せない継ぎ手 */
  const ending = spans.map((_, i) => joints.flatMap((_, joint) => (spans.findLastIndex(({ ends }) => ends.includes(joint)) === i ? [joint] : [])));
  let found = 0;
  const isWhole = () => {
    const seen = new Set([0]);
    for (const joint of seen) spans.forEach(({ ends }, span) => beams[span]! > 0 && ends.includes(joint) && ends.forEach((end) => seen.add(end)));
    return seen.size === joints.length;
  };
  const search = (span: number): void => {
    if (span === spans.length) {
      if (left.every((need) => need === 0) && isWhole()) found++;
      return;
    }
    const { ends: [a, b], crosses } = spans[span]!;
    for (let count = 0; count <= 2 && found < most; count++) {
      if (count > Math.min(left[a]!, left[b]!) || (count > 0 && crosses.some((other) => other < span && beams[other]! > 0))) break;
      beams[span] = count;
      left[a]! -= count;
      left[b]! -= count;
      if (ending[span]!.every((joint) => left[joint] === 0)) search(span + 1);
      left[a]! += count;
      left[b]! += count;
    }
    beams[span] = 0;
  };
  search(0);
  return found;
}
