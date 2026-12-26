// 街の選び方と、市区町村ごとに分けた続きの置き場を確かめる。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseTown, chosenTown, townToOpen } from '../src/choice.ts';
import type { TownCard } from '../src/content/town-file.ts';
import { TOWNS } from '../src/content/towns.ts';
import { rebuild } from '../src/core/territory.ts';
import type { Town } from '../src/core/town.ts';
import type { Progress } from '../src/core/save.ts';
import { Store, hereNow, keptIn, keyFor } from '../src/store.ts';
import { cardOf, choicesFor, groupsOf, prefecturesOf } from '../src/ui/town-picker.ts';
import { list, openAdded } from './helpers/added.ts';
import { nogi } from './helpers/nogi.ts';
import { town } from './helpers/town.ts';

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, text: string) => void kept.set(key, text), removeItem: (key: string) => void kept.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const [first, second] = list.towns.map((card) => openAdded(card).town) as [Town, Town];
const progressOf = (own: Town, count: number): Progress => ({
  territory: rebuild(own, { isAwake: true, parts: count, repaired: own.starters.slice(0, count), taken: [] }), robot: own.base, jobs: new Map(), savedAt: 1, power: { wp: count, at: 1 },
});
const open = (chosen = chosenTown()) => townToOpen(chosen, TOWNS, list.towns, hereNow);

describe('続きの置き場', () => {
  it('松江市は、いままでと同じ置き場を使う', () => {
    expect([keyFor(town.city), keyFor(nogi.city)]).toEqual(['okaeri.save', 'okaeri.save']);
    expect(new Set([town.city, first.city, second.city].map(keyFor)).size).toBe(3);
  });

  it('街ごとに別々に残り、「最初から」で消えるのは、その市区町村の分だけ', () => {
    const stores = [town, first, second].map((own) => new Store(own, 'v', own === town ? [nogi] : []));
    [town, first, second].forEach((own, i) => expect(stores[i]!.write(progressOf(own, i + 2))).toBe(true));
    expect(stores.map((store) => store.read().progress!.territory.parts)).toEqual([2, 3, 4]);
    expect([town, first, second].map(({ city }) => keptIn(city)!.repaired)).toEqual([2, 3, 4]);
    stores[1]!.clear();
    expect(stores.map((store) => store.read().progress?.territory.repaired.size ?? null)).toEqual([2, null, 4]);
  });

  it('読めない記録は、その市区町村の別の場所に移し、ほかの街には触れない', () => {
    new Store(town, 'v').write(progressOf(town, 2));
    kept.set(keyFor(first.city), '{こわれた');
    expect(new Store(first, 'v').read()).toMatchObject({ progress: null, isBroken: true });
    expect(kept.get(`okaeri.save-broken/${first.city}`)).toBe('{こわれた');
    expect([kept.has('okaeri.save-broken'), keptIn(town.city)!.repaired, keptIn(first.city)]).toEqual([false, 2, null]);
  });
});

describe('開く街', () => {
  it('何も選んでいなければ松江で、前の続きが乃木にいれば乃木を開く', () => {
    expect(open()).toBe('matsue');
    new Store(town, 'v', [nogi]).write(progressOf(town, 2), [], nogi);
    expect([hereNow(town.city), open()]).toEqual(['nogi', 'nogi']);
  });

  it('選んだ街を開く。松江を選ぶと、主人公機のいるほうの街になる', () => {
    chooseTown(first.id);
    expect(open()).toBe(first.id);
    chooseTown('matsue');
    expect(open()).toBe('matsue');
    new Store(town, 'v', [nogi]).write(progressOf(town, 2), [], nogi);
    expect(open()).toBe('nogi');
  });

  it('続きのない乃木や、なくなった街を選んであっても、松江から始まる', () => {
    expect([open('nogi'), open('atlantis')]).toEqual(['matsue', 'matsue']);
  });

  it('保存場所を使えなくても、松江で始まる', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('使えません'); }, setItem: () => { throw new Error('使えません'); } });
    expect([open(), chooseTown(first.id), keptIn(town.city)]).toEqual(['matsue', false, null]);
  });
});

describe('街を選ぶ画面', () => {
  const choices = (here: string) => choicesFor(TOWNS, list.towns, here, keptIn);

  it('全部の街が並び、乃木は、行き方を書いて灰色にする', () => {
    const all = choices('matsue');
    expect(all.map(({ id }) => id)).toEqual(['matsue', 'nogi', ...list.towns.map(({ id }) => id)]);
    expect(all.filter(({ closed }) => closed).map(({ id, closed }) => [id, closed])).toEqual([['matsue', 'いまいる街です'], ['nogi', '松江駅から列車で行けます']]);
    // 乃木にいるときは、松江へは列車で戻る
    expect(choices('nogi').slice(0, 2).map(({ closed }) => closed)).toEqual(['乃木から列車で戻れます', 'いまいる街です']);
    expect(cardOf(all[1]!, false)).toContain('disabled');
    expect(cardOf(all[2]!, false)).not.toContain('disabled');
  });

  it('ほかの街にいるときは、松江へ戻れる。続きの棟数も出る', () => {
    new Store(town, 'v', [nogi]).write(progressOf(town, 5), [], nogi);
    const [matsue, , ...added] = choices(first.id);
    expect(matsue).toMatchObject({ closed: null, kept: expect.stringMatching(/直した建物 5棟.*いまは乃木にいます/) });
    expect(added.find(({ id }) => id === first.id)!.closed).toBe('いまいる街です');
    expect(added.every(({ kept: text }) => text === 'まだ始めていません')).toBe(true);
  });

  it('札の数は、地図の中身と合う', () => {
    const facts = choices('matsue').slice(0, 2).map((one) => one.facts.at(-1));
    expect(facts).toEqual([town, nogi].map((own) => `建物 ${own.buildings.length.toLocaleString('ja-JP')}棟・一角 ${own.blocks.length}か所`));
  });
});

describe('街を探す', () => {
  const card = (id: string, name: string, prefecture: string, city: string, station: string | null): TownCard =>
    ({ id, name, title: name, prefecture, city: { code: `x-${id}`, name: city }, station, hasSea: station === null, buildings: 1000, blocks: 50 });
  const added = [card('otaru', '小樽', '北海道', '小樽市', '小樽駅'), card('naha', '那覇', '沖縄県', '那覇市', '県庁前駅'), card('ishigaki', '石垣', '沖縄県', '石垣市', null), card('paris', 'パリ', 'イル＝ド＝フランス', 'パリ', 'リヨン駅')];
  const all = () => choicesFor(TOWNS, added, 'matsue', keptIn);
  const shown = (prefecture = '', words = '') => groupsOf(all(), prefecture, words).map(({ title, towns }) => [title, ...towns.map(({ id }) => id)]);

  it('いまの街を先頭に、残りは地方ごとに並べる。どの街も1度だけ出る', () => {
    expect(shown()).toEqual([['いまの街と、続きのある街', 'matsue', 'nogi'], ['北海道・東北', 'otaru'], ['九州・沖縄', 'naha', 'ishigaki'], ['そのほか', 'paris']]);
  });

  it('続きのある街は、先頭のまとまりへ移る', () => {
    kept.set(keyFor('x-naha'), new Store(town, 'v').write(progressOf(town, 2)) ? kept.get('okaeri.save')! : '');
    expect(shown()[0]).toEqual(['いまの街と、続きのある街', 'matsue', 'nogi', 'naha']);
    expect(shown()[2]).toEqual(['九州・沖縄', 'ishigaki']);
  });

  it('都道府県と、街・市区町村・駅の名前・ローマ字・海で絞り込める', () => {
    expect(shown('沖縄県')).toEqual([['九州・沖縄', 'naha', 'ishigaki']]);
    expect(shown('', '小樽市')).toEqual([['北海道・東北', 'otaru']]);
    expect(shown('', 'ＯＴＡ')).toEqual([['北海道・東北', 'otaru']]);
    expect(shown('', '県庁前')).toEqual([['九州・沖縄', 'naha']]);
    expect(shown('', ' 沖縄　海 ')).toEqual([['九州・沖縄', 'ishigaki']]);
    expect(shown('北海道', '那覇')).toEqual([]);
  });

  it('「京都」で、東京都の街は出ない', () => {
    const towns = choicesFor(TOWNS, [card('asakusa', '浅草', '東京都', '台東区', '浅草駅'), card('kyoto', '京都', '京都府', '京都市', '京都駅')], 'matsue', keptIn);
    const found = (words: string) => groupsOf(towns, '', words).flatMap((group) => group.towns.map(({ id }) => id));
    expect(found('京都')).toEqual(['kyoto']);
    expect(found('東京')).toEqual(['asakusa']);
    expect(found('東京都台東区')).toEqual(['asakusa']);
  });

  it('都道府県は、北から順に、街のある所だけを並べる', () => {
    expect(prefecturesOf(all())).toEqual(['北海道', '島根県', '沖縄県', 'イル＝ド＝フランス']);
  });

  it('全部の街が、どこかの地方に入る', () => {
    expect(groupsOf(choicesFor(TOWNS, list.towns, 'matsue', keptIn)).map(({ title }) => title)).not.toContain('そのほか');
  });
});
