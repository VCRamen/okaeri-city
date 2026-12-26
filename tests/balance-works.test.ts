// 作業所と強化に力を入れたときの、街を埋める長さ。手をかけた分が戻り、頼むだけより手も動かすほうが早い数値のままかを確かめる。

import { describe, expect, it } from 'vitest';
import { FOUR_TIMES, TWICE, playOn } from './helpers/balance.ts';
import { town } from './helpers/town.ts';

const active = { ...TWICE, usesParts: true, asks: true };
/** 最初の3棟だけを手で直し、あとは街の修理も、加工も、取り付けも、仲間に頼むだけの人 */
const idle = { usesParts: false, asks: true, byHand: 3 };

describe('強化に手をかける', () => {
  const plain = playOn(active);
  const some = playOn({ ...active, invest: { size: 'medium', shops: 40, top: 3 } });
  const every = playOn({ ...active, invest: { size: 'medium', shops: Infinity, top: 3 } });

  it('40軒の店を Lv.3 にすると、強化にかけた時間を取り返して、約14時間に縮まる', () => {
    expect([some.repaired, some.levels.size]).toEqual([town.chain.size, 41]);
    expect(some.hours).toBeLessThan(plain.hours - 3);
    expect(some.hours).toBeGreaterThan(12);
  });

  it('全部の店を強化しても、11時間より短くはならない', () => {
    expect(every.levels.size).toBeGreaterThan(150);
    expect(every.hours).toBeGreaterThan(11);
    expect(every.hours).toBeLessThan(plain.hours);
  });

  it('強化まで頼んでも、自分の手で直す建物は残る', () => {
    expect(some.byHand).toBeGreaterThan(town.chain.size / 20);
  });
});

describe('強化しても、頼むだけより、手も動かすほうが早い', () => {
  it.each([60, 150])('1日2回、%i軒の店の強化まで頼み、自動でできる鉄骨も使っても、手も動かす人の約14日より、ずっと長くかかる', (shops) => {
    const { days, fitted } = playOn({ ...TWICE, ...idle, invest: { size: 'small', shops, top: 3 } });
    expect(fitted).toBe(2 * shops + 2);
    expect(days).toBeGreaterThan(20);
  });

  it('1日4回に増やしても、10日では埋まらない', () => {
    expect(playOn({ ...FOUR_TIMES, ...idle, invest: { size: 'small', shops: 150, top: 3 } }).days).toBeGreaterThan(10);
  });
});

it('時計が止まり、作業力を使わなくても、手だけで作業所と店を強化しながら、街を埋められる', () => {
  const stopped = playOn({ session: Infinity, gaps: [0], usesParts: false, asks: false, isStopped: true, invest: { size: 'small', shops: 20, top: 3 } });
  expect([stopped.repaired, stopped.byHand, stopped.levels.size, stopped.days]).toEqual([town.chain.size, town.chain.size, 21, 0]);
});
