// 描く細かさの調整。間に合わないときだけ粗くなり、余裕があれば戻ることを確かめる。

import { describe, expect, it } from 'vitest';
import { Fineness, finestRatio } from '../src/view3d/fineness.ts';

/** 描くのにかかる時間を、いまの細かさから決めて、その秒数だけ遊ぶ。 */
function play(fineness: Fineness, seconds: number, frameOf: (value: number) => number): number[] {
  const seen: number[] = [];
  for (let time = 0; time < seconds; ) {
    const frame = frameOf(fineness.value);
    if (fineness.feel(frame)) seen.push(fineness.value);
    time += frame;
  }
  return seen;
}

describe('画面の大きさに合わせた細かさ', () => {
  it('ふつうの画面では、画面の細かさのまま描く', () => {
    expect(finestRatio(1920, 1080, 1)).toBe(1);
    expect(finestRatio(2560, 1440, 1)).toBe(1);
    expect(finestRatio(1280, 720, 1.5)).toBe(1.5);
    expect(finestRatio(800, 600, 3)).toBe(2);
  });

  it('大きな画面では、描く画素の数を抑える', () => {
    for (const [width, height, ratio] of [[3840, 2160, 1], [2560, 1440, 1.5], [1920, 1080, 2], [7680, 2160, 1]] as const) {
      const fine = finestRatio(width, height, ratio);
      expect(width * height * fine ** 2).toBeCloseTo(2560 * 1440, 0);
    }
  });
});

describe('描く細かさ', () => {
  it('なめらかに動いていれば、変えない', () => {
    const fineness = new Fineness();
    expect(play(fineness, 60, () => 1 / 60)).toEqual([]);
    expect(play(fineness, 60, () => 1 / 48)).toEqual([]);
  });

  it('描くのが間に合わなければ、間に合うところまで粗くする', () => {
    const fineness = new Fineness();
    // 画素の数に比例して時間がかかる端末。いちばん細かいと、毎秒30コマしか出ない
    play(fineness, 30, (value) => Math.max(1 / 60, value ** 2 / 30));
    expect(fineness.value).toBeLessThan(0.9);
    expect(fineness.value).toBeGreaterThan(0.6);
  });

  it('とても遅い端末では早めに粗くする。それでも、決めた粗さより粗くしない', () => {
    const fineness = new Fineness();
    play(fineness, 8, (value) => value ** 2 / 6);
    expect(fineness.value).toBe(0.55);
    play(fineness, 60, (value) => value ** 2 / 6);
    expect(fineness.value).toBe(0.55);
  });

  it('とても遅い理由がほかにあるときは、元の細かさに戻す', () => {
    const fineness = new Fineness();
    play(fineness, 60, () => 1 / 8);
    expect(fineness.value).toBe(1);
  });

  it('粗くしても速くならないときは、画質を落としたままにしない', () => {
    const fineness = new Fineness();
    // 毎秒30コマに制限された画面。細かさを変えても、間隔は変わらない
    const seen = play(fineness, 60, () => 1 / 30);
    expect(fineness.value).toBe(1);
    expect(seen.length).toBeLessThanOrEqual(4);
  });

  it('重い時間が終わって余裕が続けば、元の細かさに戻る', () => {
    const fineness = new Fineness();
    play(fineness, 8, (value) => value ** 2 / 25);
    expect(fineness.value).toBeLessThan(1);
    play(fineness, 240, () => 1 / 60);
    expect(fineness.value).toBe(1);
  });

  it('1コマだけつかえても、粗くしない', () => {
    const fineness = new Fineness();
    let count = 0;
    expect(play(fineness, 60, () => (++count % 600 === 0 ? 0.2 : 1 / 60))).toEqual([]);
    // 別のタブから戻ってきたとき
    expect(play(fineness, 60, () => (++count % 600 === 0 ? 5 : 1 / 60))).toEqual([]);
  });
});
