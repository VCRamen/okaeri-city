// 画面の下に出す札の中身。行き先、送電、修理、資材、街の記録、地区の完成のそれぞれを、HTML の文字列で組み立てる。

import { FACILITIES, SUPPLIES, type Facility, type Supply, type TownRecord } from '../content/matsue.ts';
import { countRunning, isLocated, isRunning, obstacleTo, type FacilityState, type Progress } from '../core/progress.ts';
import { WALK_SPEED } from '../core/robot.ts';

export interface RouteText {
  title: string;
  /** 「京橋川沿い・復興設備」のような補足。なければ空。 */
  detail: string;
  length: number;
  bridges: readonly string[];
  /** 最短の道より長くなる距離。最短の道を選んでいれば null。 */
  detour: number | null;
}

/** いちばん近い、まだ受け取っていない資材と、そこまで歩く距離（m） */
export interface Lead {
  supply: Supply;
  length: number;
}

export const STATE_NAMES: Record<FacilityState, string> = { dark: '未接続', powered: '要修理', running: '稼働中' };

const facilityOf = (id: string): Facility => FACILITIES.find((f) => f.id === id)!;

export const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export const meters = (length: number) => `${Math.round(length).toLocaleString('ja-JP')} m`;

export const dateOf = (at: number) => new Date(at).toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' });

/** 歩くのにかかる時間。5秒きざみ。 */
export function duration(length: number): string {
  const seconds = Math.max(5, Math.round(length / WALK_SPEED / 5) * 5);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `約${minutes > 0 ? `${minutes}分` : ''}${rest > 0 ? `${rest}秒` : ''}`;
}

/** 次の入荷までの残り時間。数字は Hud が書き込み続ける。id を空にすると、いちばん早い入荷を指す。 */
const arrival = (id: string) => `<b data-arrival="${id}"></b>`;

const button = (action: string, label: string, isMain = false) =>
  `<button type="button"${isMain ? ' class="primary"' : ''} data-do="${action}">${label}</button>`;
const buttons = (...items: string[]) => `<div class="route-buttons">${items.join('')}</div>`;

export const paragraphs = (lines: readonly string[]) => lines.map((line) => `<p>${line}</p>`).join('');

function needs({ parts, power }: Facility): string {
  const items = [parts > 0 ? `部品${parts}個` : '', power < 0 ? `電力${-power}` : ''].filter(Boolean);
  return items.length > 0 ? items.join('、') : 'なし';
}

/** 必要なもの、動かすと起きること、直したあとの残りと地区の進み具合 */
function facts(progress: Progress, facility: Facility, districtName: string): string {
  const { running, total } = countRunning(progress, facility.district);
  const rest = progress.parts - facility.parts;
  const isLast = progress.rules.every(({ id }) => id === facility.id || isRunning(progress, id));
  const after = [
    facility.power > 0 ? `使える電力が${facility.power}増える` : '',
    facility.parts > 0 && rest >= 0 ? `部品は${rest}個残る` : '',
    running + 1 < total ? `${districtName}は${running + 1}/${total}になる` : `${districtName}が復興${isLast ? 'し、両岸の明かりがそろう' : 'する'}`,
  ].filter(Boolean);
  return `
    <dl class="facts">
      <dt>必要なもの</dt><dd>${needs(facility)}</dd>
      <dt>動くと</dt><dd>${facility.effect}</dd>
      <dt>直したあと</dt><dd>${after.join('。')}</dd>
    </dl>`;
}

/** いちばん近い資材への手掛かり。場所が分かっていれば、そこへの道も選べるようにする。 */
function clue(progress: Progress, { supply, length }: Lead): string {
  return isLocated(progress, supply.id)
    ? `<p class="clue"><span>近くの資材　<b>${supply.name}</b>　${meters(length)}</span>${button('showNearestSupply', '道を見る')}</p>`
    : `<p class="clue"><span>近くの資材の手掛かり　<b>${supply.hint}</b></span></p>`;
}

/** まだ直せない理由と、どうすればよいか */
function hurdle(progress: Progress, facility: Facility, lead: Lead | null): string {
  const obstacle = obstacleTo(progress, facility.id);
  if (!obstacle) return '';
  if (obstacle.kind === 'source') {
    return `<p class="hurdle">先に${facilityOf(obstacle.source).name}を動かすと、電気を送れます。${button('showSource', '場所を見る')}</p>`;
  }
  if (obstacle.kind === 'power') return `<p class="hurdle">電力があと${obstacle.short}足りません。</p>`;
  const isMaking = FACILITIES.some(({ id, yields }) => yields && isRunning(progress, id));
  return `
    <p class="hurdle"><span>部品があと${obstacle.short}個足りません。</span>${isMaking ? `<span>次の入荷まで ${arrival('')}</span>` : ''}</p>
    ${lead ? clue(progress, lead) : ''}`;
}

/** 直す前の施設について、直すのに要るものと、まだ直せない理由 */
const outlook = (progress: Progress, facility: Facility, districtName: string, lead: Lead | null) =>
  facts(progress, facility, districtName) + hurdle(progress, facility, lead);

const bridgeLine = (bridges: readonly string[]) =>
  bridges.length > 0 ? `<p class="route-bridges"><span>渡る橋</span><b>${bridges.map(escape).join('、')}</b></p>` : '';

const detourLine = (detour: number | null, hint: string) =>
  detour === null
    ? `<p class="route-hint">${hint}</p>`
    : `<p class="route-detour">最短より ${meters(detour)} 長い道${button('straighten', '最短の道に戻す')}</p>`;

/** 歩いて行く道を選ぶ札 */
export function planPanel(route: RouteText, progress: Progress, facility: Facility | null, districtName: string, lead: Lead | null): string {
  const state = facility && progress.status.get(facility.id)!.state;
  return `
    <h2>${escape(route.title)}まで</h2>
    ${route.detail ? `<p class="route-detail">${escape(route.detail)}</p>` : ''}
    <p class="route-length"><strong>${meters(route.length)}</strong>${duration(route.length)}</p>
    ${bridgeLine(route.bridges)}
    ${facility && state !== 'running' ? outlook(progress, facility, districtName, lead) : ''}
    ${detourLine(route.detour, '別の道をクリックすると、そこを通る道に変わります。')}
    ${buttons(button('go', 'この道を歩く', true), button('cancel', 'やめる'))}`;
}

export function walkPanel(title: string): string {
  return `
    <h2>${escape(title)}へ向かっています</h2>
    <p class="route-length"><strong></strong><span></span></p>
    ${buttons(button('halt', 'ここで止まる'))}`;
}

/** 電気を送る道を選ぶ札 */
export function cablePanel(route: RouteText, facility: Facility): string {
  return `
    <h2>${facility.name}へ電気を送る</h2>
    <p class="route-length"><strong>${meters(route.length)}</strong>${facilityOf(facility.source!).name}から</p>
    ${bridgeLine(route.bridges)}
    ${detourLine(route.detour, '別の道をクリックすると、そこを通して送れます。どの道でも部品は使いません。')}
    ${buttons(button('connect', 'この道で電気を送る', true), button('cancel', 'やめる'))}`;
}

export function sendingPanel(facility: Facility): string {
  return `<h2>${facility.name}へ電気を送っています</h2>`;
}

/** 動き出した駅の、時計と行先表示器。時計の数字は Hud が書き込み続ける。 */
const boardOf = ({ line, stops }: NonNullable<Facility['board']>) => `
  <div class="station-board">
    <b class="board-clock" data-clock></b>
    <table>
      <caption>${line}</caption>
      ${stops.map(({ name, toward }) => `<tr><th>${name}</th><td>${toward}</td></tr>`).join('')}
    </table>
  </div>`;

/** 園芸ロボットが教えてくれる、残りの資材 */
function supplyNews(progress: Progress): string {
  const left = SUPPLIES.filter(({ id }) => !progress.taken.has(id)).length;
  if (left === 0) return '';
  return `<p class="clue"><span>残りの資材<b>${left}か所</b>を、地図に書き写しました。</span>${button('showSupplies', '場所を見る')}</p>`;
}

/** 施設の前に着いたときの札。状態に合わせて、修理や記録を出す。 */
export function sitePanel(progress: Progress, facility: Facility, districtName: string, lead: Lead | null): string {
  const { state, made } = progress.status.get(facility.id)!;
  const kind = `${facility.place}${facility.isDevice ? '・復興設備' : ''}・${STATE_NAMES[state]}`;
  if (state === 'running') {
    const { board, diary, yields } = facility;
    return `
      <h2>${facility.name}</h2>
      <p class="route-detail">${kind}</p>
      ${yields ? `<p class="yields"><span>次の部品まで ${arrival(facility.id)}</span><span>これまでに <b>${made}</b>個</span></p>` : ''}
      ${board ? boardOf(board) : ''}
      ${diary ? `<figure class="diary"><figcaption>${diary.title}</figcaption><blockquote>${paragraphs(diary.lines)}</blockquote></figure>` : ''}
      ${facility.showsSupplies ? supplyNews(progress) : ''}
      ${diary || yields ? '' : `<p class="route-hint">${facility.effect}。</p>`}
      ${buttons(button('cancel', '閉じる'))}`;
  }
  const isRestart = facility.source === null;
  const canRepair = state === 'powered' && !obstacleTo(progress, facility.id);
  return `
    <h2>${facility.name}${state === 'powered' ? (isRestart ? 'を再起動する' : 'を修理する') : ''}</h2>
    <p class="route-detail">${kind}</p>
    ${outlook(progress, facility, districtName, lead)}
    ${buttons(canRepair ? button('repair', isRestart ? '再起動する' : '修理する', true) : '', button('cancel', '閉じる'))}`;
}

/** 資材の箱の前に着いたときの札 */
export function cratePanel({ name, parts }: Supply): string {
  return `
    <h2>資材の箱</h2>
    <p class="route-detail">${name}</p>
    <p class="route-hint">修理に使える部品が${parts}個入っています。</p>
    ${buttons(button('collect', `部品を${parts}個受け取る`, true), button('cancel', '閉じる'))}`;
}

/** 街の記録を読む札。isWalking は、歩いている途中で立ち止まって読んでいるか。 */
export function recordPanel({ name, title, lines }: TownRecord, isWalking: boolean): string {
  return `
    <h2>${title}</h2>
    <p class="route-detail">${name}・街の記録</p>
    <figure class="diary"><blockquote>${paragraphs(lines)}</blockquote></figure>
    <p class="route-hint">地図帳に書き留めました。</p>
    ${buttons(button('cancel', isWalking ? '続きを歩く' : '閉じる', true), button('openAtlas', '地図帳を開く'))}`;
}

export interface Restored {
  /** 復興した地区か、街全体の名前 */
  title: string;
  date: string;
  /** 最後に直した施設 */
  last: Facility;
  /** 復興印の画像 */
  stamp: string;
  /** 残りの地区や、両岸のつながりについての一言 */
  note: string;
}

/** 地区が復興したときの札。最後に直した施設に記録があれば、ここから読めるようにする。 */
export function restoredPanel({ title, date, last, stamp, note }: Restored): string {
  return `
    <div class="restored">
      <img src="${stamp}" alt="" />
      <div>
        <h2>${title}　復興完了</h2>
        <p>${date}</p>
        <p>最後に直した施設　${last.name}</p>
      </div>
    </div>
    <p class="route-hint">${note}</p>
    ${buttons(
      last.diary ? button('open', `${last.diary.title}を読む`, true) : '',
      button('openAtlas', '地図帳を開く', !last.diary),
      button('cancel', '街を歩く'),
    )}`;
}

/** 倉庫の内訳。施設ごとの、次の入荷と累計。 */
export function storeRows(progress: Progress): string {
  return FACILITIES.filter(({ yields }) => yields)
    .map(({ id, name }) => {
      const { state, made } = progress.status.get(id)!;
      return `<tr><th>${name}</th>${state === 'running' ? `<td>${arrival(id)}</td><td>${made}個</td>` : '<td colspan="2">まだ動いていません</td>'}</tr>`;
    })
    .join('');
}

/** 街に残る資材の一覧。場所が分かるまでは、手掛かりだけを出す。 */
export function supplyRows(progress: Progress): string {
  return SUPPLIES.map(({ id, name, hint, parts }) => {
    if (progress.taken.has(id)) return `<li class="is-taken"><span>${name}</span><small>受け取りずみ</small></li>`;
    if (!isLocated(progress, id)) return `<li><span>${hint}</span><small>手掛かり</small></li>`;
    return `<li><button type="button" data-supply="${id}"><span>${name}</span><small>部品${parts}個</small></button></li>`;
  }).join('');
}
