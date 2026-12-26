// 乃木の地図ファイルを作るための設定。位置は docs/NOGI_LAYOUT.md と同じ値を使う。

import { projectionOf, type Bounds, type MapPlan } from './plan.ts';

const play: Bounds = { south: 35.4365, west: 133.037, north: 35.4565, east: 133.06 };

export const NOGI: MapPlan = {
  id: 'nogi',
  name: '乃木',
  folder: 'nogi/',
  play,
  // 北は、振り返ったときに見える松江駅と大橋川まで入れる
  scenery: { south: 35.4325, west: 133.0165, north: 35.4765, east: 133.0805 },
  projection: projectionOf(play),
  districts: [
    {
      id: 'lakeside',
      name: '乃木駅・湖岸地区',
      at: [35.4474, 133.0475],
      border: [
        [35.44921, 133.04697, 'shore'],
        [35.44800, 133.05088, 'straight'],
        [35.4481, 133.05086, 'road'],
        [35.4417, 133.0449, 'straight'],
        [35.4417, 133.0449, 'shore'],
        // 忌部川の口。川と湖は、元データでは別の水面なので、いったん渡る
        [35.4434699, 133.0438328, 'straight'],
        [35.4434692, 133.0438331, 'shore'],
      ],
    },
    {
      id: 'hamanogi',
      name: '浜乃木地区',
      at: [35.4437, 133.0528],
      border: [
        [35.44800, 133.05096, 'shore'],
        [35.44474, 133.05862, 'straight'],
        [35.4446, 133.0585, 'road'],
        [35.4418, 133.0559, 'road'],
        [35.4399, 133.0526, 'road'],
        [35.4389, 133.0496, 'road'],
        [35.4392, 133.0480, 'straight'],
        [35.4395, 133.0480, 'shore'],
        [35.4417, 133.0449, 'straight'],
        [35.4417, 133.0449, 'road'],
        [35.4481, 133.05086, 'straight'],
      ],
    },
  ],
  extraLinks: [],
  // 駅のまわりから、川を渡る橋
  wideBridges: ['乃木橋'],
  nameFixes: {},
  labels: [
    { kind: 'station', text: '乃木駅', at: [35.44591, 133.04861], rank: 1 },

    { kind: 'water', text: '宍道湖', at: [35.4466, 133.0415], rank: 1 },
    { kind: 'water', text: '忌部川', at: [35.4406, 133.0458], rank: 2 },
    { kind: 'water', text: '山居川', at: [35.4471, 133.0569], rank: 2 },

    { kind: 'park', text: '袖師公園', at: [35.4433, 133.0451], rank: 2 },
    { kind: 'park', text: '西嫁島ふれあい公園', at: [35.4451, 133.0454], rank: 2 },

    { kind: 'landmark', text: '乃木小学校', at: [35.4444, 133.0545], rank: 2 },
    { kind: 'landmark', text: '乃木公民館', at: [35.4457, 133.0551], rank: 2 },
    { kind: 'landmark', text: '恵比須神社', at: [35.4437, 133.0523], rank: 2 },
    { kind: 'landmark', text: '松江市立病院', at: [35.4384, 133.0555], rank: 2 },
    { kind: 'landmark', text: '松江農林高校', at: [35.4407, 133.0467], rank: 2 },
  ],
  centers: [
    // 乃木駅の前と、湖岸の国道ぞい
    { x: 1080, y: 1190, reach: 220 },
    { x: 900, y: 950, reach: 260 },
  ],
  publicLevels: {},
  keep: null,
};
