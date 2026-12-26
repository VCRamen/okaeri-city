// 街ごとの地図の設計の形。実際の値は、tools/matsue.ts のように街ごとに1つのファイルに置く。

import type { LabelKind, Projection } from '../src/core/map-file.ts';

export type LatLon = readonly [lat: number, lon: number];

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** 境界の次の角までを、何に沿わせるか。水際、道、まっすぐ。 */
type Along = 'shore' | 'road' | 'straight';

export interface DistrictPlan {
  id: string;
  name: string;
  /** 広域で地区の名前を置く位置。施設の印と重ならない場所を選ぶ。 */
  at: LatLon;
  /**
   * 境界の角を、北西から時計回りに並べたもの。最後の角の次は、最初の角へ戻る。
   * 水際に沿わせる角は、いちばん近い水際の頂点に合わせる。堀の分かれ目は、まっすぐ渡る。
   */
  border: readonly (readonly [lat: number, lon: number, next: Along])[];
  /** 境界の輪そのもの（地図の座標、m）。自動で作る街で使い、あれば border の代わりにする。 */
  ring?: readonly { readonly x: number; readonly y: number }[];
}

/** 建物の高い中心。離れるにつれて低くなる目安の距離（m）。 */
export interface Center {
  readonly x: number;
  readonly y: number;
  readonly reach: number;
}

/** 1つの街の地図を作るための設定 */
export interface MapPlan {
  /** 地図ファイルの名前。public/maps/<id>.json になる。 */
  readonly id: string;
  readonly name: string;
  /** 元データの置き場。data/osm/ から見た位置で、空ならその直下。 */
  readonly folder: string;
  /** 歩ける範囲。建物はこの中だけを描く。 */
  readonly play: Bounds;
  /** 景色として描く範囲。21:9 の画面で全景を見ても端が切れない広さ。 */
  readonly scenery: Bounds;
  readonly projection: Projection;
  readonly districts: readonly DistrictPlan[];
  /** 道路データの途切れを補う接続。現地で渡れるかを確かめるまでは仮のもの。 */
  readonly extraLinks: readonly { readonly from: LatLon; readonly to: LatLon; readonly note: string }[];
  /** 広域でも名前を出す橋 */
  readonly wideBridges: readonly string[];
  /** 元データの表記の揺れを直す。 */
  readonly nameFixes: Readonly<Record<string, string>>;
  /** 町名と橋の名前は元データから取り出す。ここには、それ以外で地図に出す名前を置く。 */
  readonly labels: readonly { readonly kind: LabelKind; readonly text: string; readonly at: LatLon; readonly rank: 1 | 2 | 3 }[];
  /** 建物の高い中心街。元データに階数のない建物の高さを見積もるのに使う。 */
  readonly centers: readonly Center[];
  /** 元データに階数がない、公共の大きな建物の階数。地名の置いてある建物に当てはめる見積もり。 */
  readonly publicLevels: Readonly<Record<string, number>>;
  /** 天守の名前。そのまわりの公園を、城山として盛り上げる。城のない街では null。 */
  readonly keep: string | null;
  /** 緯度経度か駅名から、自動で作った設定か（tools/auto.ts） */
  readonly isAuto?: boolean;
  /** 地区の中にあっても、直す対象に入れない建物の番号。明かりの届きようがないものなど。 */
  readonly outside?: readonly number[];
}

/** 緯度と経度を、範囲の北西の角からのメートルに直す換算。縦横の比は、範囲の真ん中の緯度で決める。 */
export function projectionOf({ south, north, west }: Bounds): Projection {
  const middle = ((south + north) / 2) * (Math.PI / 180);
  return { lat: north, lon: west, metersPerLat: 111000, metersPerLon: Math.round((111320 * Math.cos(middle)) / 10) * 10 };
}
