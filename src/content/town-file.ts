// 自動で作った街の、ゲームの設定（public/maps/<街>-town.json）と、街の一覧（public/maps/towns.json）の形。
// 作る側の tools/add-town.ts と、読む側のゲームが同じ定義を使う。選んだ街の分だけを読み込む。

import type { Kind } from '../core/repair/job.ts';
import type { BasePlan, OpeningView, TownPlan } from './plan.ts';

/** 一覧に出す、街のあらまし */
export interface TownCard {
  readonly id: string;
  readonly name: string;
  /** 地区をまとめた、街の呼び名 */
  readonly title: string;
  readonly prefecture: string;
  readonly city: { readonly code: string; readonly name: string };
  /** 駅の名前。駅のない街では null。 */
  readonly station: string | null;
  readonly hasSea: boolean;
  /** 直せる建物と、一角の数 */
  readonly buildings: number;
  readonly blocks: number;
}

interface Licensed {
  readonly format: 1;
  readonly license: string;
  readonly attribution: string;
  readonly source: string;
}

export interface TownFile extends TownCard, Licensed {
  /** 地図の版 */
  readonly version: string;
  readonly base: BasePlan;
  readonly firstKinds: Readonly<Record<string, Kind>>;
  readonly opening: OpeningView;
  readonly names: TownPlan['names'];
}

export interface TownList extends Licensed {
  readonly towns: readonly TownCard[];
}

/** 自動で作った街を、ゲームで開ける形にする。駅の時計、隣の街への線路、大仕事は、まだない。 */
export function planFrom(file: TownFile): TownPlan {
  if (file.format !== 1) throw new Error(`この街の設定の形式（${file.format}）には対応していません`);
  const { id, name, title, prefecture, city, base, firstKinds, opening, names } = file;
  return { id, bridges: `${id}/`, name, title, prefecture, city, base, firstKinds, station: null, stationName: file.station, landmarks: () => [], trials: [], opening, names };
}
