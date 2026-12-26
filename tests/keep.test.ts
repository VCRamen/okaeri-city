// 続きの書き出しと読み込み。よそへ移しても同じ続きになること、間違えても元に戻せることを確かめる。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Progress } from '../src/core/save.ts';
import { rebuild } from '../src/core/territory.ts';
import type { Town } from '../src/core/town.ts';
import { bundleNow, compare, fromFile, replace, spareNow, toFile, type Bundle } from '../src/keep.ts';
import { Store, keyFor } from '../src/store.ts';
import { list, openAdded } from './helpers/added.ts';
import { nogi } from './helpers/nogi.ts';
import { town } from './helpers/town.ts';

/** 入る文字数に限りのある、ブラウザーの置き場の代わり */
class Shelf {
  readonly kept = new Map<string, string>();
  most = Infinity;
  get length() { return this.kept.size; }
  key(i: number) { return [...this.kept.keys()][i] ?? null; }
  getItem(key: string) { return this.kept.get(key) ?? null; }
  removeItem(key: string) { this.kept.delete(key); }
  setItem(key: string, text: string) {
    const rest = [...this.kept].reduce((sum, [name, value]) => sum + (name === key ? 0 : name.length + value.length), 0);
    if (rest + key.length + text.length > this.most) throw new Error('置き場がいっぱい');
    this.kept.set(key, text);
  }
}
let shelf: Shelf;
const use = (one: Shelf) => vi.stubGlobal('localStorage', (shelf = one));
beforeEach(() => use(new Shelf()));
afterEach(() => vi.unstubAllGlobals());

const [first, second] = list.towns.map((card) => openAdded(card).town) as [Town, Town];
const progressOf = (own: Town, count: number): Progress => ({
  territory: rebuild(own, { isAwake: true, parts: count, repaired: own.starters.slice(0, count), taken: [] }), robot: own.base, jobs: new Map(), savedAt: 1, power: { wp: count, at: 1 },
});
const storeOf = (own: Town) => new Store(own, 'v', own === town ? [nogi] : []);
const keep = (own: Town, count: number) => expect(storeOf(own).write(progressOf(own, count))).toBe(true);
const partsOf = (own: Town) => storeOf(own).read().progress?.territory.parts ?? null;
const read = (text: string) => {
  const bundle = fromFile(text);
  if (typeof bundle === 'string') throw new Error(bundle);
  return bundle;
};

describe('続きを移す', () => {
  it('書き出したファイルを別の所で読み込むと、全部の街が同じ続きになる', () => {
    keep(town, 3);
    keep(first, 5);
    shelf.setItem('okaeri.town', first.id);
    shelf.setItem('okaeri.sound', '{"volume":0.2}');
    const before = new Map(shelf.kept);
    const text = toFile(bundleNow(7));
    use(new Shelf());
    expect(replace(read(text), 8)).toBe(true);
    expect([partsOf(town), partsOf(first), partsOf(second)]).toEqual([3, 5, null]);
    for (const key of [keyFor(town.city), keyFor(first.city), 'okaeri.town']) expect(shelf.getItem(key)).toBe(before.get(key));
    // 音量は、移した先のまま
    expect(shelf.getItem('okaeri.sound')).toBeNull();
  });

  it('ファイルにない市区町村は残り、入れ替えた分は元に戻せて、もう一度入れ替えることもできる', () => {
    keep(town, 3);
    keep(first, 2);
    const text = toFile(bundleNow(1));
    shelf.removeItem(keyFor(first.city));
    keep(town, 6);
    keep(second, 4);
    shelf.setItem('okaeri.town', second.id);
    const bundle = read(text);
    expect(compare(bundle).map(({ city, next, now }) => [city, next?.repaired ?? null, now?.repaired ?? null])).toEqual(expect.arrayContaining([[town.city, 3, 6], [first.city, 2, null]]));
    expect(spareNow()).toBeNull();
    expect(replace(bundle, 2)).toBe(true);
    expect([partsOf(town), partsOf(first), partsOf(second)]).toEqual([3, 2, 4]);
    expect(replace(spareNow()!, 3)).toBe(true);
    expect([partsOf(town), partsOf(first), partsOf(second), shelf.getItem('okaeri.town')]).toEqual([6, null, 4, second.id]);
    expect(replace(spareNow()!, 4)).toBe(true);
    expect([partsOf(town), partsOf(first), partsOf(second)]).toEqual([3, 2, 4]);
  });

  it('控えと、読めなかった記録は、書き出さない', () => {
    keep(town, 3);
    shelf.setItem('okaeri.save-broken', '{}');
    shelf.setItem(keyFor('13106'), 'こわれた続き');
    expect(replace(read(toFile(bundleNow(1))), 2)).toBe(true);
    expect(Object.keys(bundleNow(3).saves)).toEqual([town.city]);
  });

  it('違うファイル、壊れたファイル、新しい版、空のファイルは、わけを返して断る', () => {
    keep(town, 3);
    const file = JSON.parse(toFile(bundleNow(1))) as Record<string, unknown>;
    const refused = (change: object) => fromFile(JSON.stringify({ ...file, ...change }));
    for (const text of ['', '[]', 'null', '{"a":1}', '<html>']) expect(fromFile(text)).toContain('このゲームで書き出した');
    expect(refused({ format: 2 })).toContain('新しい版');
    expect(refused({ saves: {} })).toContain('入っていません');
    for (const saves of [null, { [town.city]: 'x' }, { [town.city]: 3 }, { '../x': (file.saves as Bundle['saves'])[town.city] }]) expect(refused({ saves })).toContain('壊れています');
    expect(refused({ at: 'きのう' })).toContain('壊れています');
    expect(refused({ town: { a: 1 } })).toMatchObject({ town: null });
  });

  it('置き場に入りきらないときは、何も変わらない', () => {
    keep(town, 8);
    keep(first, 8);
    const bundle = read(toFile(bundleNow(1)));
    for (const own of [town, first]) keep(own, 2);
    shelf.setItem('okaeri.town', 'matsue');
    const before = new Map(shelf.kept);
    const size = [...before].reduce((sum, [key, text]) => sum + key.length + text.length, 0);
    // 控えも入らないときと、控えは入って、続きが途中で入らなくなるとき
    for (const room of [0, 200, size + 60, size + 120]) {
      shelf.most = size + room;
      if (!replace(bundle, 2)) expect(new Map([...shelf.kept].sort())).toEqual(new Map([...before].sort()));
      else shelf.kept.clear(), before.forEach((text, key) => shelf.kept.set(key, text));
    }
    shelf.most = size;
    expect(replace(bundle, 2)).toBe(false);
  });
});
