import { describe, expect, it } from 'vitest';
import { isSure } from '../src/ui/ask.ts';

/** 画面のないテストで使う、ボタンの代わり */
function fakeButton() {
  const classes = new Set<string>();
  const button = { textContent: '記録を消す', classList: { add: (name: string) => classes.add(name) } };
  return { button: button as unknown as HTMLElement, classes };
}

describe('取り消せない操作のボタン', () => {
  it('1回目は確かめの文に変わるだけで、間をおいた2回目で実行する', () => {
    const { button, classes } = fakeButton();
    expect(isSure(button, { timeStamp: 1000 }, 'もう一度押すと消えます')).toBe(false);
    expect(button.textContent).toBe('もう一度押すと消えます');
    expect(classes).toEqual(new Set(['is-asking']));
    expect(isSure(button, { timeStamp: 2500 }, 'もう一度押すと消えます')).toBe(true);
  });

  it('ダブルクリックと、押しっぱなしの連打では、実行しない', () => {
    const { button } = fakeButton();
    expect(isSure(button, { timeStamp: 1000 }, '？')).toBe(false);
    expect(isSure(button, { timeStamp: 1180 }, '？')).toBe(false);
    // 押しっぱなしの間は、33ミリ秒ごとに届く
    for (let at = 1200; at < 6000; at += 33) expect(isSure(button, { timeStamp: at }, '？')).toBe(false);
    expect(isSure(button, { timeStamp: 7000 }, '？')).toBe(true);
  });

  it('別のボタンを押したことは、1回目に数えない', () => {
    const [first, second] = [fakeButton(), fakeButton()];
    isSure(first.button, { timeStamp: 0 }, '？');
    expect(isSure(second.button, { timeStamp: 5000 }, '？')).toBe(false);
  });
});
