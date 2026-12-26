// 街の復興が、仲間に頼むのを中心に進み、作業力が尽きても手で立て直せる数値のままかを確かめる。数を変えたら、docs/BALANCE.md と企画書の時間も直す。

import { describe, expect, it } from 'vitest';
import { FOUR_TIMES, LEAST_PRICE, TWICE, playOn } from './helpers/balance.ts';
import { town } from './helpers/town.ts';

describe('街を埋める長さ', () => {
  const alone = playOn({ ...TWICE, usesParts: true, asks: false });
  const together = playOn({ ...TWICE, usesParts: true, asks: true });

  it('手と部品だけでも、届く建物をすべて直せる。長さは企画書の約33時間', () => {
    expect(alone.repaired).toBe(town.chain.size);
    expect(alone.hours).toBeGreaterThan(30);
    expect(alone.hours).toBeLessThan(35);
  });

  it('1日に30分を2回遊び、仲間にも頼むと、約19時間に縮まる', () => {
    expect(together.repaired).toBe(town.chain.size);
    expect(together.hours).toBeGreaterThan(17);
    expect(together.hours).toBeLessThan(21);
  });

  it('いちばん多いのは、仲間が直した建物。手で直すのは、3分の1ほどにとどまる', () => {
    expect(together.asked).toBeGreaterThan(Math.max(together.byHand, together.atOnce) * 1.2);
    expect(together.byHand).toBeLessThan(town.chain.size * 0.36);
    expect(together.byHand).toBeGreaterThan(town.chain.size / 20);
  });
});

it('バス停も直しながら遊ぶと、約16時間に縮まる。半分より多くを仲間が直す', () => {
  const riding = playOn({ ...TWICE, usesParts: true, asks: true, rides: true });
  expect([riding.repaired, riding.stops]).toEqual([town.chain.size, town.stops.length]);
  expect(riding.hours).toBeGreaterThan(14);
  expect(riding.hours).toBeLessThan(18);
  expect(riding.asked).toBeGreaterThan(town.chain.size * 0.5);
});

describe('頼むだけより、手も動かすほうが早い', () => {
  it('最初の3棟だけを手で直し、あとは1日2回頼むだけだと、街を埋めるのに10週間より長くかかる', () => {
    const idle = playOn({ ...TWICE, usesParts: false, asks: true, byHand: 3 });
    expect(idle.days).toBeGreaterThan(70);
    // 手も動かす人が埋め終える3週間では、街の半分に届かない
    expect(playOn({ ...TWICE, usesParts: false, asks: true, byHand: 3 }, 20).repaired).toBeLessThan(town.chain.size / 2);
  });

  it('1日4回に増やしても、頼むだけなら5週間では埋まらない', () => {
    const idle = playOn({ ...FOUR_TIMES, usesParts: false, asks: true, byHand: 3 });
    expect(idle.days).toBeGreaterThan(35);
  });

  it('直したバス停の近くは安く頼めても、頼むだけなら、1日2回で7週間、4回で3週間より長くかかる', () => {
    const idle = { usesParts: false, asks: true, byHand: 3, rides: true };
    expect(playOn({ ...TWICE, ...idle }).days).toBeGreaterThan(49);
    expect(playOn({ ...FOUR_TIMES, ...idle }).days).toBeGreaterThan(21);
  });

  it('時計が止まっていても、手で直した分で、また仲間に頼める。それでも、頼み続けられることはない', () => {
    // 手で40棟を直す間も頼みながら進み、時計が止まったまま手を止めると、すぐに頼めなくなる
    const { byHand, asked, wp } = playOn({ session: Infinity, gaps: [0], usesParts: false, asks: true, byHand: 40, isStopped: true });
    expect(byHand).toBe(40);
    expect(asked).toBeGreaterThan(40 / 3);
    expect(asked).toBeLessThan(40);
    expect(wp).toBeLessThan(LEAST_PRICE);
  });
});

it('時計が止まり、部品も作業力も使わなくても、手だけで届く建物をすべて直せる', () => {
  const stopped = playOn({ session: Infinity, gaps: [0], usesParts: false, asks: false, isStopped: true });
  expect([stopped.repaired, stopped.byHand, stopped.days]).toEqual([town.chain.size, town.chain.size, 0]);
  expect(stopped.mates).toBeGreaterThan(town.chain.size);
});
