// 街を選ぶ画面。始まりの画面と、遊んでいる間の「街を選ぶ」から開く。いつでも別の街へ移れて、元の街の続きは残る。

import type { TownPlan } from '../content/plan.ts';
import type { TownCard } from '../content/town-file.ts';
import type { Summary } from '../core/save.ts';
import { escape } from './panel.ts';

const draw = (paths: string) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
/** 折った地図に、行き先の印 */
export const TOWNS_ICON = draw('<path d="M9 18.500 3.500 21V6.500L9 4l6 2.500L20.500 4v7M9 4v14.500M15 6.500V10M17.500 21.500c2-2.300 3-3.800 3-5.200a3 3 0 0 0-6 0c0 1.400 1 2.900 3 5.200z"/>');

/** 一覧に並べる街 */
export interface TownChoice {
  readonly id: string;
  readonly name: string;
  readonly prefecture: string;
  /** 都道府県と市区町村 */
  readonly place: string;
  /** 街のようす。駅や海の有無、建物の数など。 */
  readonly facts: readonly string[];
  /** 続きのようす */
  readonly kept: string;
  /** いまいるか、続きのある街 */
  readonly isOwn: boolean;
  /** 選べないわけ。選べるなら null。 */
  readonly closed: string | null;
}

/** 手で作った街は、地図を読まなくても数を出せるように、ここに書いておく。 */
const MADE: Readonly<Record<string, { readonly facts: readonly string[]; readonly buildings: number; readonly blocks: number }>> = {
  matsue: { facts: ['松江駅', '湖と城'], buildings: 3866, blocks: 171 },
  nogi: { facts: ['乃木駅', '湖'], buildings: 1326, blocks: 72 },
};
const sizeText = (buildings: number, blocks: number) => `建物 ${buildings.toLocaleString('ja-JP')}棟・一角 ${blocks}か所`;

/** 街ごとの札の中身を作る。here は、いま開いている街。 */
export function choicesFor(made: readonly TownPlan[], added: readonly TownCard[], here: string, keptIn: (city: string) => Summary | null): TownChoice[] {
  const progressOf = (city: string) => {
    const kept = keptIn(city);
    return kept ? `続きがあります　直した建物 ${kept.repaired}棟・取った一角 ${kept.taken}か所` : 'まだ始めていません';
  };
  const hereTown = made.find(({ id }) => id === here);
  const own = made.map(({ id, name, prefecture, city, from }): TownChoice => {
    const { facts, buildings, blocks } = MADE[id]!;
    // 列車でつながった街は、続きを分け合う。入口になる街を選ぶと、主人公機のいるほうが開く
    const isAway = !from && keptIn(city.code)?.here !== id && made.some((one) => one.from === id && one.id === keptIn(city.code)?.here);
    const other = made.find((one) => one.from === id)?.name;
    return {
      id, name, prefecture, place: `${prefecture}${city.name}`, isOwn: hereTown?.city.code === city.code || keptIn(city.code) !== null, facts: [...facts, sizeText(buildings, blocks)],
      kept: from ? `${made.find((one) => one.id === from)!.name}と同じ続きを使います` : `${progressOf(city.code)}${isAway ? `（いまは${other}にいます）` : ''}`,
      closed: id === here ? 'いまいる街です' : from ? `${made.find((one) => one.id === from)!.name}駅から列車で行けます` : hereTown?.city.code === city.code ? `${hereTown.name}から列車で戻れます` : null,
    };
  });
  return [...own, ...added.map(({ id, name, prefecture, city, station, hasSea, buildings, blocks }): TownChoice => ({
    id, name, prefecture, place: `${prefecture}${city.name}`, isOwn: id === here || keptIn(city.code) !== null, facts: [station ?? '駅のない街', ...(hasSea ? ['海'] : []), sizeText(buildings, blocks)],
    kept: progressOf(city.code), closed: id === here ? 'いまいる街です' : null,
  }))];
}

/** 都道府県をまとめる地方 */
const REGIONS: readonly (readonly [name: string, prefectures: RegExp])[] = [
  ['北海道・東北', /^(北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県)$/],
  ['関東', /^(茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県)$/],
  ['中部', /^(新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県)$/],
  ['近畿', /^(三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県)$/],
  ['中国・四国', /^(鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県)$/],
  ['九州・沖縄', /^(福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)$/],
];

export interface TownGroup {
  readonly title: string;
  readonly towns: readonly TownChoice[];
}

/** 絞り込んで、見出しごとに分ける。いまいる街と続きのある街を先頭に、残りは地方ごとに北から並べる。空の見出しは出さない。 */
export function groupsOf(towns: readonly TownChoice[], prefecture = '', words = ''): TownGroup[] {
  const parts = words.normalize('NFKC').toLowerCase().split(/\s+/).filter((part) => part !== '');
  const found = towns.filter((town) => {
    const plain = (text: string) => text.normalize('NFKC').toLowerCase();
    // 「京都」で東京都の街が出ないように、都道府県の名前は頭からそろうときだけ拾う
    const city = town.place.startsWith(town.prefecture) ? town.place.slice(town.prefecture.length) : town.place;
    const text = plain([town.id, town.name, city, ...town.facts].join(' '));
    return (prefecture === '' || town.prefecture === prefecture) && parts.every((part) => text.includes(part) || plain(town.place).startsWith(part));
  });
  const rest = found.filter(({ isOwn }) => !isOwn);
  return [
    { title: 'いまの街と、続きのある街', towns: found.filter(({ isOwn }) => isOwn) },
    ...REGIONS.map(([title, prefectures]) => ({ title, towns: rest.filter((town) => prefectures.test(town.prefecture)) })),
    { title: 'そのほか', towns: rest.filter((town) => !REGIONS.some(([, prefectures]) => prefectures.test(town.prefecture))) },
  ].filter((group) => group.towns.length > 0);
}

/** 街のある都道府県を、地方の順に並べる。 */
export function prefecturesOf(towns: readonly TownChoice[]): string[] {
  const all = [...new Set(groupsOf(towns.map((town) => ({ ...town, isOwn: false }))).flatMap((group) => group.towns.map((town) => town.prefecture)))];
  const order = REGIONS.map(([, { source }]) => source.slice(2, -2).split('|')).flat();
  return all.filter((name) => name !== '').sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
}

export class TownPicker {
  private readonly dialog = document.createElement('dialog');
  private readonly towns: () => readonly TownChoice[];
  private readonly here: string;
  private all: readonly TownChoice[] = [];

  /** towns は、開くたびに、いまの続きから札を作り直す。 */
  constructor(root: HTMLElement, towns: () => readonly TownChoice[], here: string, go: (id: string) => void) {
    this.towns = towns;
    this.here = here;
    const { dialog } = this;
    dialog.className = 'towns';
    dialog.setAttribute('aria-label', '街を選ぶ');
    dialog.innerHTML = `
      <div class="towns-top">
        <header><h2>${TOWNS_ICON}街を選ぶ</h2><button type="button" data-do="close">閉じる</button></header>
        <div class="towns-find">
          <select aria-label="都道府県"></select>
          <input type="search" placeholder="街、市区町村、駅の名前" aria-label="街を探す言葉" autocomplete="off" spellcheck="false">
          <span role="status"></span>
        </div>
      </div>
      <p class="towns-note">いつでも別の街へ移れます。元の街の続きは残ります。部品、作業力、仲間、鉄骨は、市区町村ごとに別です。</p>
      <div class="towns-list"></div>`;
    for (const type of ['input', 'change']) dialog.addEventListener(type, () => this.fill());
    // 言葉を打っている間に、街のほうが動かないようにする
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.addEventListener('click', (event) => {
      const button = (event.target as Element).closest('button');
      if (event.target === dialog || button?.dataset.do === 'close') dialog.close();
      if (button?.dataset.town) {
        dialog.close();
        go(button.dataset.town);
      }
      event.stopPropagation();
    });
    root.append(dialog);
  }

  open(): void {
    if (this.dialog.open) return;
    this.all = this.towns();
    const { select, input } = this;
    // 前に絞り込んだままだと、街が減ったように見えるので、開くたびに全部へ戻す
    select.innerHTML = ['<option value="">すべての都道府県</option>', ...prefecturesOf(this.all).map((name) => `<option>${escape(name)}</option>`)].join('');
    input.value = '';
    this.fill();
    this.dialog.showModal();
    this.dialog.scrollTop = 0;
  }

  private get select(): HTMLSelectElement {
    return this.dialog.querySelector('select')!;
  }

  private get input(): HTMLInputElement {
    return this.dialog.querySelector('input')!;
  }

  private fill(): void {
    const groups = groupsOf(this.all, this.select.value, this.input.value);
    this.dialog.querySelector('.towns-list')!.innerHTML = groups.map(({ title, towns }) => `<h3 class="towns-region">${title}</h3><ul>${towns.map((town) => cardOf(town, town.id === this.here)).join('')}</ul>`).join('')
      || '<p class="towns-none">当てはまる街がありません。言葉を短くするか、都道府県を「すべて」に戻してください。</p>';
    this.dialog.querySelector('[role=status]')!.textContent = `${groups.reduce((sum, { towns }) => sum + towns.length, 0)}街`;
  }
}

export function cardOf({ id, name, place, facts, kept, closed }: TownChoice, isHere: boolean): string {
  return `<li${isHere ? ' class="is-here"' : ''}>
    <p class="towns-place">${escape(place)}</p><h4>${escape(name)}</h4>
    <p class="towns-facts">${facts.map((fact) => `<span>${escape(fact)}</span>`).join('')}</p>
    <p class="towns-kept">${escape(kept)}</p>
    <button type="button" data-town="${escape(id)}"${closed ? ' disabled' : ''}>${TOWNS_ICON}${escape(closed ?? `${name}へ行く`)}</button>
  </li>`;
}
