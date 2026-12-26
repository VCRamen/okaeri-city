// 1つの街を開くのに要る、ゲーム用のデータの形。実際の値は、matsue.ts のように街ごとに1つのファイルに置く。

import type { Landmark } from '../core/lighting.ts';
import type { CityMap } from '../core/map-file.ts';
import type { StationPlan } from '../core/railway.ts';
import type { Kind } from '../core/repair/job.ts';
import type { TrialPlan } from '../core/trials.ts';

/** 街の名札。地図ファイルの名前にも使う。 */
export type TownId = string;

/** 起動基地の配線の問題を決める文字列。4マスのうち3マスを1回ずつ右へ回すとつながる、操作を覚えるための問題になる。 */
export const BASE_PUZZLE = 'base/2';

/** 街に残された、短い文章 */
export interface Writing {
  readonly title: string;
  readonly lines: readonly string[];
}

/** 街で最初に明かりを届ける所。起動基地か、乗ってきた保守車両。 */
export interface BasePlan {
  readonly id: 'base' | 'train';
  readonly name: string;
  readonly place: string;
  readonly lat: number;
  readonly lon: number;
}

/** 街の駅と、そこから行ける隣の街 */
export interface StationInfo extends StationPlan {
  readonly name: string;
  /** 隣の街。lat と lon は、その駅の位置で、線路をたどる向きを決めるのに使う。 */
  readonly town: TownId;
  readonly to: string;
  readonly lat: number;
  readonly lon: number;
  /** 駅の時計と行先表示器。隣の駅の方向と直線距離を出す。 */
  readonly board: { readonly line: string; readonly stops: readonly { readonly name: string; readonly toward: string }[] };
  /** 時計が動くと読める記録 */
  readonly diary: Writing;
  /** 保守車両が待っている所 */
  readonly platform: string;
}

/** 始まりの画面の眺め。scale は、縦900ピクセルの画面での値。角度は度。 */
export interface OpeningView {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly yaw: number;
  readonly pitch: number;
}

export interface TownPlan {
  /** 地図ファイルの名前 */
  readonly id: TownId;
  /** 橋の名札の頭に付ける文字。橋は名前で見分けるので、ほかの街の同じ名前の橋と区別する。 */
  readonly bridges: string;
  /** 街の短い名前。列車の行き先にも使う。 */
  readonly name: string;
  /** 地区をまとめた、街の呼び名 */
  readonly title: string;
  /** 都道府県。始まりの画面で、市区町村の前に出す。 */
  readonly prefecture: string;
  /** 列車でだけ行ける街では、線路の始まる街。 */
  readonly from?: TownId;
  /** 街のある市区町村。部品と作業力は、市区町村ごとに持つ。code は全国地方公共団体コードの上5桁。 */
  readonly city: { readonly code: string; readonly name: string };
  readonly base: BasePlan;
  /** 最初に出会うパズルの種類を決めておく建物 */
  readonly firstKinds: Readonly<Record<string, Kind>>;
  /** 時計を直して、隣の街へ線路を延ばせる駅。なければ null。 */
  readonly station: StationInfo | null;
  /** station がない街の、地図にある駅の名前。駅のない街では null。 */
  readonly stationName?: string | null;
  readonly landmarks: (map: CityMap) => Landmark[];
  /** 主人公機が自分で直す大仕事 */
  readonly trials: readonly TrialPlan[];
  readonly opening: OpeningView;
  /** 右上の地図に書く名前。of は地図の地名。at を省くと、その地名の位置に書く。 */
  readonly names: readonly { readonly text: string; readonly of: string; readonly at?: { readonly x: number; readonly y: number } }[];
}
