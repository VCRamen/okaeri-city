// 続きを1つのファイルに書き出し、別のブラウザーやアドレスで読み込む。続きはアドレスごとに分かれて残るので、よそへ移すにはこれを使う。
// 読み込む前の続きは1回分を控えておき、入れ替えたあとでも元に戻せる。

import { summaryOf, type Summary } from './core/save.ts';
import { cityOf, keyFor } from './store.ts';

const TOWN = 'okaeri.town';
const BEFORE = 'okaeri.save-before';
/** このゲームのファイルかを見分ける印 */
const APP = 'okaeri';
/** これより大きいファイルは、中を見ずに断る（バイト）。全部の街を直しきっても、これには届かない。 */
export const MOST_BYTES = 30_000_000;

/** 市区町村の番号ごとの続き。null は、続きがないこと。 */
type Saves = Readonly<Record<string, string | null>>;

/** 続きのひとまとまり */
export interface Bundle {
  /** 書き出したか、入れ替えた日時（ミリ秒） */
  readonly at: number;
  /** 選んでいた街の名札 */
  readonly town: string | null;
  readonly saves: Saves;
}

/** 画面に並べる、市区町村1つ分 */
export interface Row {
  readonly city: string;
  /** ファイルの続きと、いまの続き。なければ null。 */
  readonly next: Summary | null;
  readonly now: Summary | null;
}

const isCity = (text: string) => /^[\w-]{1,24}$/.test(text);

/** いま残っている、すべての市区町村の続き。読めないものは入れない。 */
export function bundleNow(at: number): Bundle {
  const saves: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    const city = cityOf(key);
    const text = city === null ? null : localStorage.getItem(key);
    if (city !== null && text !== null && summaryOf(text)) saves[city] = text;
  }
  return { at, town: localStorage.getItem(TOWN), saves };
}

export const toFile = ({ at, town, saves }: Bundle): string => JSON.stringify({ app: APP, format: 1, at, town, saves });

/** 書き出したファイルを読む。読めなければ、画面に出すわけを返す。 */
export function fromFile(text: string): Bundle | string {
  const other = 'このゲームで書き出した続きのファイルではありません。';
  let file: Record<string, unknown>;
  try {
    file = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return other;
  }
  if (typeof file !== 'object' || file === null || file.app !== APP) return other;
  if (file.format !== 1) return 'もっと新しい版のゲームで書き出したファイルなので、読み込めません。ページを開き直してから、もう一度試してください。';
  const { at, town, saves } = file;
  if (typeof saves !== 'object' || saves === null || typeof at !== 'number' || !Number.isFinite(at)) return 'ファイルが途中で壊れています。書き出し直してください。';
  const entries = Object.entries(saves);
  if (entries.length === 0) return 'このファイルには、続きが入っていません。';
  // 一部だけを読み込むと、抜けたことに気づけない。1つでも読めなければ、何も変えずに断る
  if (!entries.every((one): one is [string, string] => isCity(one[0]) && typeof one[1] === 'string' && summaryOf(one[1]) !== null)) return 'ファイルが途中で壊れています。書き出し直してください。';
  return { at, town: typeof town === 'string' && isCity(town) ? town : null, saves: Object.fromEntries(entries) };
}

/** 入れ替えると変わる市区町村を、いまの続きと並べる。 */
export const compare = ({ saves }: Bundle): Row[] =>
  Object.entries(saves).map(([city, text]) => ({ city, next: summaryOf(text ?? ''), now: summaryOf(localStorage.getItem(keyFor(city)) ?? '') }));

const put = (key: string, text: string | null) => (text === null ? localStorage.removeItem(key) : localStorage.setItem(key, text));

/** 続きを入れ替える。まとまりにない市区町村は、そのまま残す。入れ替える前の分は控えておく。書ききれなければ、何も変えずに false を返す。 */
export function replace({ town, saves }: Bundle, at: number): boolean {
  const cities = Object.keys(saves);
  const before: Bundle = { at, town: localStorage.getItem(TOWN), saves: Object.fromEntries(cities.map((city) => [city, localStorage.getItem(keyFor(city))])) };
  const spare = localStorage.getItem(BEFORE);
  try {
    put(BEFORE, JSON.stringify(before));
    for (const city of cities) put(keyFor(city), saves[city]!);
    put(TOWN, town);
    return true;
  } catch {
    // 先に全部を消してから戻すので、置き場がいっぱいでも、元の分は必ず入る
    for (const key of [BEFORE, ...cities.map(keyFor)]) localStorage.removeItem(key);
    for (const city of cities) put(keyFor(city), before.saves[city]!);
    put(TOWN, before.town);
    put(BEFORE, spare);
    return false;
  }
}

/** 控えておいた、入れ替える前の続き。なければ null。 */
export function spareNow(): Bundle | null {
  try {
    return JSON.parse(localStorage.getItem(BEFORE) ?? 'null') as Bundle | null;
  } catch {
    return null;
  }
}
