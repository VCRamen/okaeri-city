// 地図帳。上下に開く見開きの折り目に大橋川を合わせ、両岸の復興印、選んだ送電の道、見つけた街の記録を残す。

import { FACILITIES, FOLD_LAT, RECORDS, TOWN, type DistrictId } from '../content/matsue.ts';
import { bounds, overlaps, type Box, type Coords, type Point } from '../core/geo.ts';
import { project, type CityMap, type District } from '../core/map-file.ts';
import { countRunning, type Progress } from '../core/progress.ts';
import type { Route } from '../core/walk-graph.ts';
import { pressOn } from '../view/stamp.ts';
import { dateOf, escape, meters, paragraphs } from './panel.ts';

export interface AtlasSource {
  /** 施設や街の記録の、道の上の位置 */
  placeOf(id: string): Point;
  /** 道が渡る橋の名前 */
  bridgesOn(route: Route): readonly string[];
  /** 地区を選んだとき。地図をその場所へ戻す。 */
  look(id: DistrictId): void;
}

/** 印のまわりに残す余白（m） */
const MARGIN = 75;
/** 折り目の影が広がる幅（m） */
const CREASE = 170;
/** 復興印を画像にする細かさ（1 m あたりのピクセル数） */
const STAMP_SCALE = 0.45;

/** 見開きに収める範囲。折り目が上下の真ん中に来る。 */
export function spreadOf(map: CityMap): Box {
  const { left, top, right, bottom } = bounds(map.districts.flatMap(({ ring }) => Array.from(ring)));
  const fold = project(map.projection, FOLD_LAT, map.projection.lon).y;
  const half = Math.max(fold - top, bottom - fold) + MARGIN;
  return { left: left - MARGIN, top: fold - half, right: right + MARGIN, bottom: fold + half };
}

const nameOf = (id: string) => FACILITIES.find((facility) => facility.id === id)!.name;
const pathOf = (line: Coords, end = '') => `M${Array.from(line, (value) => Math.round(value)).join(' ')}${end}`;

/** 見開きの地図。座標はメートルのままで、大きさは画面に合わせて変わる。 */
function mapOf(map: CityMap, progress: Progress, source: AtlasSource, stamps: ReadonlyMap<string, string>, fresh: ReadonlySet<string>): string {
  const { left, top, right, bottom } = spreadOf(map);
  const paper = { left: left - 2 * (right - left), top, right: right + 2 * (right - left), bottom };
  const water = map.water.filter(([shore]) => overlaps(bounds(shore!), paper)).map((shape) => shape.map((ring) => pathOf(ring, 'Z')).join(''));
  const districts = map.districts.map(({ id, name, ring, x, y }) => {
    const image = stamps.get(id);
    // 印の画像は見開きと同じ範囲を描いてあるので、押すときの伸び縮みは地区の真ん中を中心にする
    const stamp = image
      ? `<image class="atlas-stamp${fresh.has(id) ? ' is-new' : ''}" style="transform-origin:${Math.round(x)}px ${Math.round(y)}px" href="${image}" x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" />`
      : '';
    return `<g data-look="${id}"><title>${name}</title><path class="atlas-border${image ? ' is-restored' : ''}" d="${pathOf(ring, 'Z')}" />${stamp}</g>`;
  });
  const cables = progress.wired.map((id) => {
    const line = progress.status.get(id)!.cable!.points.flatMap(({ x, y }) => [x, y]);
    return `<path class="atlas-cable" d="${pathOf(line)}" />`;
  });
  const dots = FACILITIES.map(({ id }) => {
    const { x, y } = source.placeOf(id);
    const { state } = progress.status.get(id)!;
    const order = progress.wired.indexOf(id) + 1;
    return `<g class="atlas-dot" data-state="${state}" transform="translate(${x} ${y})"><circle r="${order > 0 ? 34 : 20}" />${order > 0 ? `<text y="15">${order}</text>` : ''}</g>`;
  });
  const records = RECORDS.filter(({ id }) => progress.found.includes(id)).map(({ id }) => {
    const { x, y } = source.placeOf(id);
    return `<path class="atlas-mark" d="M${x} ${y - 36}l30 36-30 36-30-36Z" />`;
  });
  const shade = [[0, 0], [40, 0.1], [50, 0.34], [52, 0.06], [100, 0]].map(([at, dark]) => `<stop offset="${at}%" stop-color="#5c4220" stop-opacity="${dark}" />`);
  return `
    <svg class="atlas-map" viewBox="${left} ${top} ${right - left} ${bottom - top}" aria-hidden="true">
      <linearGradient id="crease" x2="0" y2="1">${shade.join('')}</linearGradient>
      <path class="atlas-water" fill-rule="evenodd" d="${water.join('')}" />
      ${districts.join('')}
      <rect class="atlas-crease" fill="url(#crease)" x="${paper.left}" y="${(top + bottom - CREASE) / 2}" width="${paper.right - paper.left}" height="${CREASE}" />
      <g class="atlas-casing">${cables.join('')}</g>
      ${cables.join('')}${dots.join('')}${records.join('')}
    </svg>`;
}

/** 地区の名前、復興日、最後に直した施設、見つけた記録 */
function pageOf({ id, name }: District, progress: Progress): string {
  const { running, total } = countRunning(progress, id);
  const restored = progress.restored.get(id);
  const record = RECORDS.find((item) => item.district === id)!;
  return `
    <h3>${name}</h3>
    ${restored
      ? `<p class="atlas-date">${dateOf(restored.at)} 復興</p><p>最後に直した施設　${nameOf(restored.last)}</p>`
      : `<p>稼働施設 ${running}/${total}</p>`}
    <button type="button" data-look="${id}">この場所を見る</button>
    ${progress.found.includes(record.id)
      ? `<figure><figcaption><i></i>${record.title}<small>${record.name}</small></figcaption>${paragraphs(record.lines)}</figure>`
      : '<p class="atlas-blank">街の記録は、まだ見つけていません。</p>'}`;
}

/** 電気を送った順に、行き先と道の長さ、渡った橋を並べる。 */
function cableList(progress: Progress, source: AtlasSource): string {
  const items = progress.wired.map((id) => {
    const route = progress.status.get(id)!.cable!;
    const bridges = source.bridgesOn(route);
    return `<li><b>${nameOf(id)}</b> ${meters(route.length)}${bridges.length > 0 ? `<small>${bridges.map(escape).join('、')}</small>` : ''}</li>`;
  });
  return items.length > 0 ? `<h4>電気を送った順</h4><ol>${items.join('')}</ol>` : '';
}

/** 地図帳の中身。stamps は復興した地区の印の画像、fresh は初めて見せる印の地区。 */
export function atlasPages(
  map: CityMap, progress: Progress, source: AtlasSource, stamps: ReadonlyMap<string, string>, fresh: ReadonlySet<string>,
): string {
  const spread = spreadOf(map);
  const fold = (spread.top + spread.bottom) / 2;
  const center = (spread.left + spread.right) / 2;
  // 文字は、それぞれの印の横に空いたところへ置く。北の地区は右、南の地区は左が空く
  const [north, south] = map.districts.toSorted((a, b) => bounds(a.ring).top - bounds(b.ring).top) as [District, District];
  const sizes = {
    tall: spread.bottom - spread.top,
    wide: spread.right - spread.left,
    north: bounds(north.ring).right - center,
    south: center - bounds(south.ring).left,
    under: bounds(south.ring).bottom - fold,
  };
  const done = map.districts.filter(({ id }) => progress.restored.has(id)).length;
  return `
    <div class="book" style="${Object.entries(sizes).map(([key, value]) => `--${key}:${Math.round(value)}`).join(';')}">
      ${mapOf(map, progress, source, stamps, fresh)}
      <header><h2>地図帳</h2><p>${TOWN}</p><p>復興完了 <b>${done}/${map.districts.length}</b>地区</p></header>
      <section class="atlas-north">${pageOf(north, progress)}</section>
      <section class="atlas-south">${pageOf(south, progress)}</section>
      <section class="atlas-cables">${cableList(progress, source)}</section>
      <button type="button" class="atlas-close" data-close autofocus>閉じる</button>
    </div>`;
}

export class Atlas {
  private readonly dialog = document.createElement('dialog');
  private readonly map: CityMap;
  private readonly source: AtlasSource;
  /** 一度描いた復興印の画像 */
  private readonly stamps = new Map<string, string>();

  constructor(root: HTMLElement, map: CityMap, source: AtlasSource) {
    this.map = map;
    this.source = source;
    this.dialog.className = 'atlas';
    this.dialog.setAttribute('aria-label', '地図帳');
    root.append(this.dialog);
    this.dialog.addEventListener('click', (event) => this.press(event));
    // 開いている間のキー操作が、下の地図に届かないようにする
    this.dialog.addEventListener('keydown', (event) => event.stopPropagation());
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  open(progress: Progress): void {
    const fresh = new Set<string>();
    for (const district of this.map.districts) {
      if (!progress.restored.has(district.id) || this.stamps.has(district.id)) continue;
      this.stamps.set(district.id, pressOn(this.map, district, spreadOf(this.map), STAMP_SCALE).toDataURL());
      fresh.add(district.id);
    }
    this.dialog.innerHTML = atlasPages(this.map, progress, this.source, this.stamps, fresh);
    this.dialog.showModal();
  }

  private press(event: Event): void {
    event.stopPropagation();
    const target = event.target as Element;
    const chosen = target.closest<HTMLElement | SVGElement>('[data-look]');
    // 本の外側をクリックしても閉じる
    if (!chosen && target !== this.dialog && !target.closest('[data-close]')) return;
    this.dialog.close();
    if (chosen) this.source.look(chosen.dataset.look as DistrictId);
  }
}
