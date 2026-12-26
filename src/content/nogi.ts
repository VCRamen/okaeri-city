// 乃木のゲーム用データ。松江駅から延ばした線路の先の、2つめの街。位置は docs/NOGI_LAYOUT.md と同じ。

import type { TownPlan } from './plan.ts';

export const NOGI: TownPlan = {
  id: 'nogi',
  bridges: 'nogi/',
  name: '乃木',
  title: '乃木駅周辺',
  prefecture: '島根県',
  from: 'matsue',
  city: { code: '32201', name: '松江市' },
  // 乃木には起動基地がない。乗ってきた保守車両の電源で、駅のまわりに明かりを届ける
  base: { id: 'train', name: '保守車両', place: '乃木駅のホーム', lat: 35.4459064, lon: 133.0485881 },
  firstKinds: {},
  station: {
    name: '乃木駅',
    // 駅の点のそばに2つある駅舎のうち、大きいほう
    building: 'way/413382562',
    line: 'matsue',
    // 線路は、松江駅の側から敷いてある
    sections: [],
    town: 'matsue',
    to: '松江',
    lat: 35.464,
    lon: 133.0639,
    board: { line: '山陰本線', stops: [{ name: '松江', toward: '北東へ約2.4 km' }] },
    diary: {
      title: '窓口の引き継ぎ帳',
      lines: ['松江行きの窓口は、左から2番目です。', '忘れ物の傘が7本。持ち主が分かるように、色を書いておきました。', '次の列車が着いたら、いちばん先に「おかえりなさい」と言うこと。'],
    },
    platform: '駅のホーム',
  },
  landmarks: () => [],
  trials: [],
  // 南西の空から、駅と、その先の松江のほうを見る
  opening: { x: 1010, y: 1020, scale: 1.2, yaw: 26, pitch: 14 },
  names: [{ text: '乃木駅', of: '乃木駅' }, { text: '宍道湖', of: '宍道湖', at: { x: 330, y: 760 } }],
};
