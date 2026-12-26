// 続きを、ブラウザーの保存場所に、市区町村ごとに1件ずつ置く。状態の全部を1回で書き換えるので、途中で閉じても、片方だけが新しくなることはない。

import { fromText, hereIn, summaryOf, toText, untouched, type Neighbor, type Progress, type Summary } from './core/save.ts';
import type { Town } from './core/town.ts';

/** 街が松江市だけだった頃の置き場。松江市の続きは、いまもここに置く。 */
const FIRST_CITY = '32201';
/** 続きの置き場。部品も作業力も市区町村ごとなので、続きも市区町村ごとに分ける。 */
export const keyFor = (city: string): string => (city === FIRST_CITY ? 'okaeri.save' : `okaeri.save/${city}`);
/** 置き場の名前から、市区町村の番号を引く。続きの置き場でなければ null。 */
export const cityOf = (key: string): string | null => (key === 'okaeri.save' ? FIRST_CITY : key.startsWith('okaeri.save/') ? key.slice('okaeri.save/'.length) : null);
/** 読めなかった記録の置き場。中身を調べられるように、消さずに移しておく。 */
const brokenKeyFor = (city: string): string => (city === FIRST_CITY ? 'okaeri.save-broken' : `okaeri.save-broken/${city}`);

/** 保存した続きで、主人公機のいる街の名札。続きがないか、読めなければ null。 */
export function hereNow(city: string): string | null {
  try {
    return hereIn(localStorage.getItem(keyFor(city)) ?? '');
  } catch {
    return null;
  }
}

/** 市区町村の続きの、あらまし。続きがないか、読めなければ null。 */
export function keptIn(city: string): Summary | null {
  try {
    return summaryOf(localStorage.getItem(keyFor(city)) ?? '');
  } catch {
    return null;
  }
}

export class Store {
  private readonly town: Town;
  private readonly version: string;
  /** 同じ市区町村の、ほかの街 */
  private readonly others: readonly Town[];

  constructor(town: Town, version: string, others: readonly Town[] = []) {
    this.town = town;
    this.version = version;
    this.others = others;
  }

  /** 前の続き。なければ null。neighbors は、いまいない街の続き。読めなかったときは isBroken が真になる。 */
  read(): { progress: Progress | null; neighbors: Neighbor[]; isBroken: boolean } {
    const fresh = this.others.map((town) => ({ town, progress: untouched(town) }));
    try {
      const text = localStorage.getItem(keyFor(this.town.city));
      if (text === null) return { progress: null, neighbors: fresh, isBroken: false };
      const progress = fromText(this.town, text);
      if (!progress) localStorage.setItem(brokenKeyFor(this.town.city), text);
      const neighbors = this.others.map((town) => ({ town, progress: fromText(town, text) ?? untouched(town) }));
      return { progress, neighbors, isBroken: !progress };
    } catch {
      // 保存場所を使えないブラウザーでも、開いている間は遊べるようにする
      return { progress: null, neighbors: fresh, isBroken: false };
    }
  }

  /** 書けたら true。destination を渡すと、次はその街の駅から始まる。 */
  write(progress: Progress, neighbors: readonly Neighbor[] = [], destination?: Town): boolean {
    try {
      localStorage.setItem(keyFor(this.town.city), toText(this.town, this.version, progress, neighbors, destination));
      return true;
    } catch {
      return false;
    }
  }

  clear(): void {
    try {
      localStorage.removeItem(keyFor(this.town.city));
    } catch {
      // 消せないなら、もともと書けてもいない
    }
  }
}
