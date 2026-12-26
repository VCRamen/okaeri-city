// 松江のゲーム用データ。架空の復興設備を置く。位置は docs/MATSUE_LAYOUT.md 第3節と同じ。
// 実在する地形と地名は、地図ファイル（public/maps/matsue.json）に入れる。

import type { Landmark } from '../core/lighting.ts';
import type { CityMap } from '../core/map-file.ts';
import type { FacilityRule, SupplyRule } from '../core/progress.ts';
import type { Kind } from '../core/repair/job.ts';
import type { TrialPlan, TrialStage } from '../core/trials.ts';
import type { StationInfo, TownPlan, Writing } from './plan.ts';

export type FacilityId = 'base' | 'depot' | 'park' | 'substation' | 'workshop' | 'station';
/** 地図ファイルの districts の id */
export type DistrictId = 'castle' | 'station';

export interface Facility extends FacilityRule {
  readonly id: FacilityId;
  readonly name: string;
  readonly place: string;
  /** 架空の復興設備か。城山公園と松江駅は実在する。 */
  readonly isDevice: boolean;
  readonly district: DistrictId;
  readonly source: FacilityId | null;
  /** 動かすと起きること */
  readonly effect: string;
  /** 動かすと街灯がともる、施設からの距離（m） */
  readonly lights: number;
  /** 動かした直後に出す、次にできることの案内 */
  readonly tip?: string;
  /** 動いている施設で読める記録 */
  readonly diary?: Writing;
  /** 動いている駅の、時計と行先表示器。隣の駅の方向と直線距離を出す。 */
  readonly board?: { readonly line: string; readonly stops: readonly { readonly name: string; readonly toward: string }[] };
  readonly lat: number;
  readonly lon: number;
}

export const FACILITIES: readonly Facility[] = [
  {
    id: 'base', name: '起動基地', place: '末次町の湖岸近く', isDevice: true, district: 'castle', lat: 35.4679, lon: 133.0497,
    source: null, parts: 0, power: 3, yields: null, lights: 150,
    effect: 'まわりの道が明るくなり、ほかの施設へ電気を送れる',
    tip: '起動基地が動きはじめました。次に行く施設か道をクリックしてください。ドラッグで地図を動かし、ホイールで拡大できます。',
  },
  {
    id: 'depot', name: '資源回収所', place: '京橋川沿い', isDevice: true, district: 'castle', lat: 35.4702, lon: 133.0533,
    source: 'base', parts: 2, power: -1, yields: { every: 120, parts: 1 }, lights: 90,
    effect: '2分ごとに部品が1個届く',
    tip: '部品の入った箱が、街に4つ残っています。「部品」を押すと、場所の手掛かりを読めます。',
  },
  {
    id: 'park', name: '城山公園', place: '城の大手前', isDevice: false, district: 'castle', lat: 35.4737, lon: 133.052,
    source: 'depot', parts: 2, power: -1, yields: null, lights: 90,
    effect: '園芸ロボットの日誌が読め、残りの資材の場所が分かる',
    showsSupplies: true,
    diary: {
      title: '園芸ロボットの日誌',
      lines: ['ベンチの向きを、お城が見える方へ戻しました。', 'ここで待ち合わせる人が、前は多かったので。'],
    },
  },
  {
    id: 'substation', name: '配電所', place: '魚町', isDevice: true, district: 'station', lat: 35.4653, lon: 133.0541,
    source: 'depot', parts: 3, power: 3, yields: null, lights: 90,
    effect: '対岸の予備電源が加わり、工房と駅へ電気を送れる',
  },
  {
    id: 'workshop', name: '整備工房', place: '寺町', isDevice: true, district: 'station', lat: 35.4636, lon: 133.058,
    source: 'substation', parts: 2, power: -1, yields: { every: 60, parts: 2 }, lights: 90,
    effect: '1分ごとに部品が2個届く',
  },
  {
    id: 'station', name: '松江駅', place: '駅の北側', isDevice: false, district: 'station', lat: 35.4647, lon: 133.0638,
    source: 'substation', parts: 4, power: -2, yields: null, lights: 90,
    effect: '駅の時計と行先表示器が動き、最終放送の記録が読める',
    diary: {
      title: '最終放送の記録',
      lines: ['06:12　ホーム照明、正常。', '06:13　乗降客、0名。', '06:14　明日の始発に合わせて、時計を合わせました。'],
    },
    board: { line: '山陰本線', stops: [{ name: '乃木', toward: '南西へ約2.4 km' }, { name: '東松江', toward: '東へ約6.2 km' }] },
  },
];

/** 道ばたに残されたものの位置と、印を道のどちら側に立てるか（左が -1、右が 1）。 */
interface Roadside {
  /** 場所の名前 */
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly side: -1 | 1;
}

/** 修理に使える部品の入った箱 */
export interface Supply extends SupplyRule, Roadside {
  readonly kind: 'supply';
  readonly id: 'kitasomon' | 'ohashi' | 'kitatera' | 'terrsa';
  /** 場所が分かるまでの手掛かり */
  readonly hint: string;
}

/** 街の記録。調べると地図帳に残る。 */
export interface TownRecord extends Roadside, Writing {
  readonly kind: 'record';
  readonly id: 'chidori' | 'lantern';
  readonly district: DistrictId;
}

export type Find = Supply | TownRecord;

export const SUPPLIES: readonly Supply[] = [
  { kind: 'supply', id: 'kitasomon', name: '北惣門橋', hint: '公園の脇、堀の橋', parts: 2, lat: 35.4755, lon: 133.053, side: 1 },
  { kind: 'supply', id: 'ohashi', name: '松江大橋の南詰', hint: '大橋のたもと', parts: 2, lat: 35.4673, lon: 133.0555, side: 1 },
  { kind: 'supply', id: 'kitatera', name: '北寺町', hint: '工房の裏手', parts: 2, lat: 35.4655, lon: 133.0576, side: 1 },
  { kind: 'supply', id: 'terrsa', name: '松江テルサ前', hint: '駅前の広場', parts: 2, lat: 35.4646, lon: 133.0626, side: -1 },
];

export const RECORDS: readonly TownRecord[] = [
  {
    kind: 'record', id: 'chidori', district: 'castle', name: '千鳥橋', lat: 35.4729, lon: 133.0506, side: -1,
    title: '千鳥橋の点検札',
    lines: [
      '欄干の低いところに、すり減った跡。子どもの手の高さなので、塗り直さずに残します。',
      '最後に渡った家族は、橋の上で一度だけ、お城を振り返りました。',
    ],
  },
  {
    kind: 'record', id: 'lantern', district: 'station', name: '青柳楼の大灯籠', lat: 35.4633, lon: 133.0531, side: 1,
    title: '大灯籠の点検記録',
    lines: [
      '火袋の掃除、済み。湖に舟の影はありません。',
      'むかしの舟は、この明かりを目印に帰ってきたそうです。いつでもともせるようにしておきます。',
    ],
  },
];

/** 地区が完成したとき、最後に明かりが届く目印。label は地図ファイルの labels の text、lamp は目印そのものがともす光の半径（m）。 */
export const LANDMARKS: Readonly<Record<DistrictId, { readonly label: string; readonly hasMoat: boolean; readonly lamp: number }>> = {
  castle: { label: '松江城 天守', hasMoat: true, lamp: 0 },
  station: { label: '青柳楼の大灯籠', hasMoat: false, lamp: 75 },
};

export function landmarksOf(map: CityMap): Landmark[] {
  return map.districts.map(({ id }, index) => {
    const { label, hasMoat, lamp } = LANDMARKS[id as DistrictId];
    const { x, y } = map.labels.find(({ text }) => text === label)!;
    return { x, y, district: index + 1, hasMoat, lamp };
  });
}

/** 主人公機が目を覚ます場所 */
export const START: FacilityId = 'base';

/** 起動基地にいちばん近い3棟のパズル。3種類に1回ずつ出会うように決めておく。 */
export const FIRST_KINDS: Readonly<Record<string, Kind>> = {
  'way/1082652749': 'wiring',
  'way/181220205': 'leaks',
  'way/1082601541': 'units',
};

/** 二つの地区をまとめた、街の呼び名 */
export const TOWN = '松江駅周辺';

/** 街のある市区町村。部品と作業力は、市区町村ごとに持つ。code は全国地方公共団体コードの上5桁。 */
export const CITY = { code: '32201', name: '松江市' };

/** 松江駅と、乃木へ延ばす線路。駅舎は、地図では駅の点の下にある、いちばん大きな建物。 */
export const STATION: StationInfo = {
  name: '松江駅',
  building: 'way/297222279',
  line: 'nogi',
  town: 'nogi',
  to: '乃木',
  lat: 35.4459064,
  lon: 133.0485881,
  board: FACILITIES.find(({ id }) => id === 'station')!.board!,
  diary: FACILITIES.find(({ id }) => id === 'station')!.diary!,
  platform: '駅の西の出口',
  sections: [{ steel: 4, size: 'small' }, { steel: 6, size: 'medium' }, { steel: 8, size: 'medium' }, { steel: 10, size: 'large' }],
};

/** 神社の大仕事。社殿から参道へ、順に明かりを戻す。 */
const SHRINE_STAGES: readonly TrialStage[] = [
  { name: '社殿の配線', kind: 'wiring', size: 'medium' },
  { name: '石灯籠の基板', kind: 'units', size: 'medium' },
  { name: '参道と鳥居の漏電', kind: 'leaks', size: 'medium', isBlind: true },
];

/** 大仕事。天守は、下の階から順に明かりを戻す。神社は、北の岸と南の岸から、社殿の大きなものを1社ずつ選んだ。 */
export const TRIALS: readonly TrialPlan[] = [
  {
    building: 'way/299654325', name: '松江城', parts: 30, steel: 60,
    stages: [
      { name: '石垣と地階の受電盤', kind: 'wiring', size: 'large' },
      { name: '一階の基板', kind: 'units', size: 'large' },
      { name: '二階の漏電', kind: 'leaks', size: 'large' },
      { name: '三階の配線', kind: 'wiring', size: 'large' },
      { name: '望楼の漏電', kind: 'leaks', size: 'large', isBlind: true },
    ],
  },
  { building: 'way/754450758', name: '須衛都久神社', parts: 12, steel: 20, stages: SHRINE_STAGES },
  { building: 'way/310901682', name: '賣布神社', parts: 12, steel: 20, stages: SHRINE_STAGES },
];

/** 地図帳の折り目を合わせる緯度。大橋川の真ん中で、北岸と南岸の印がここで向き合う。 */
export const FOLD_LAT = 35.46797;

const { lat, lon } = FACILITIES.find(({ id }) => id === START)!;

export const MATSUE: TownPlan = {
  id: 'matsue',
  // 街が1つだった頃の記録と、名札をそろえる
  bridges: '',
  name: '松江',
  title: TOWN,
  prefecture: '島根県',
  city: CITY,
  base: { id: 'base', name: '起動基地', place: '末次町の湖岸近く', lat, lon },
  firstKinds: FIRST_KINDS,
  station: STATION,
  landmarks: landmarksOf,
  trials: TRIALS,
  // 低い所から、城のある山と、湖に映る街を見渡す
  opening: { x: 690, y: 1130, scale: 1.5, yaw: 8, pitch: 14 },
  names: [{ text: '松江城', of: '松江城 天守' }, { text: '松江駅', of: '松江駅' }, { text: '宍道湖', of: '宍道湖', at: { x: 330, y: 1960 } }],
};
