// どの街で遊ぶか。街を移るときは、ここに書いてからページを開き直す。直した建物などの続きは、市区町村ごとに別にしまう（store.ts）。

import type { TownPlan } from './content/plan.ts';
import type { TownCard } from './content/town-file.ts';

const KEY = 'okaeri.town';

/** 前に選んだ街の名札。まだ選んでいないか、読めなければ null。 */
export function chosenTown(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** 書けたら true。 */
export function chooseTown(id: string): boolean {
  try {
    localStorage.setItem(KEY, id);
    return true;
  } catch {
    return false;
  }
}

/** 開く街。選んだ街がなければ、手で作った街の、前にいたほうか、先頭の街にする。 */
export function townToOpen(chosen: string | null, made: readonly TownPlan[], added: readonly Pick<TownCard, 'id'>[], hereOf: (city: string) => string | null): string {
  if (added.some(({ id }) => id === chosen)) return chosen!;
  const home = made.find(({ id }) => id === chosen) ?? made[0]!;
  // 列車でつながった街どうしは、続きに書いてある、主人公機のいるほうを開く
  const here = hereOf(home.city.code);
  return made.find(({ id, city }) => id === here && city.code === home.city.code)?.id ?? made.find(({ city, from }) => city.code === home.city.code && !from)!.id;
}
