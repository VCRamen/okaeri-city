// 仲間に頼む力（作業力、WP）と、バス停の働き出す条件の数値。街の進む速さは、ここの値でほとんど決まる。
// 最後の行の BALANCE を差し替えると、前のバランスに戻る。値の意味と、街を埋める長さの試算は docs/BALANCE.md にある。

import type { Size } from './repair/job.ts';
import type { Level } from './works.ts';

/** 店1軒が、作業力の上限と、1時間に戻る量へ足す分 */
export interface ShopGain {
  readonly limit: number;
  readonly pace: number;
}

export interface Balance {
  /** 始めの手持ち */
  readonly firstWp: number;
  /** 仲間が1体加わるたびに増える作業力。どの直し方でも入る。頼むのにかかる量より少なくして、頼み続けるだけで増えないようにする。 */
  readonly joinWp: number;
  /** 部品を使わずに、手でパズルを解いて直したときに増える作業力。作業力が尽きたときの、立て直しになる。 */
  readonly handWp: Readonly<Record<Size, number>>;
  /** 手持ちの上限。直した建物が1棟ふえるごとに perBuilding 上がる。 */
  readonly limit: number;
  readonly perBuilding: number;
  /** 1時間に戻る量。直した店1軒ごとに shopPace を、ほかの建物1棟ごとに homePace を足す。 */
  readonly pace: number;
  readonly homePace: Readonly<Record<Size, number>>;
  readonly shopPace: Readonly<Record<Size, number>>;
  /** 強化した店で、さらに足す分 */
  readonly raised: Readonly<Record<Level, ShopGain>>;
  /** 一角の過半数を直したときと、全棟を直したときに、その一角の建物が生む「1時間に戻る量」へ掛ける倍率。もとの pace には掛けない。 */
  readonly blockRate: { readonly half: number; readonly full: number };
  /** 一角の過半数を直したときに見つかる部品の数。1か所につき一度だけ。 */
  readonly blockParts: number;
  /** バス停が働き出すまでに直す、まわりの建物の割合と、少なくても何棟か、多くても何棟か。どれも 0 なら、直したらすぐ働く。 */
  readonly stopShare: number;
  readonly stopLeast: number;
  readonly stopMost: number;
}

/** 手で直すのが中心のバランス。2026-12-26 まで使っていた値。 */
export const BY_HAND: Balance = {
  firstWp: 20,
  joinWp: 5,
  handWp: { small: 0, medium: 0, large: 0 },
  limit: 100,
  perBuilding: 0.5,
  pace: 15,
  homePace: { small: 0, medium: 0, large: 0 },
  shopPace: { small: 1, medium: 2, large: 4 },
  raised: { 1: { limit: 0, pace: 0 }, 2: { limit: 5, pace: 1 }, 3: { limit: 15, pace: 3 }, 4: { limit: 30, pace: 6 }, 5: { limit: 50, pace: 10 } },
  blockRate: { half: 1, full: 1 },
  blockParts: 5,
  stopShare: 0,
  stopLeast: 0,
  stopMost: 0,
};

/** 仲間に頼むのが中心のバランス。パズルは、始まりと、作業力が尽きたときに使う。 */
export const BY_MATES: Balance = {
  firstWp: 100,
  joinWp: 0,
  handWp: { small: 10, medium: 20, large: 50 },
  limit: 300,
  perBuilding: 0.5,
  pace: 120,
  homePace: { small: 0.2, medium: 0.3, large: 0.5 },
  shopPace: { small: 3, medium: 6, large: 12 },
  raised: { 1: { limit: 0, pace: 0 }, 2: { limit: 15, pace: 3 }, 3: { limit: 45, pace: 9 }, 4: { limit: 90, pace: 18 }, 5: { limit: 150, pace: 30 } },
  blockRate: { half: 1.2, full: 1.5 },
  blockParts: 0,
  stopShare: 0.3,
  stopLeast: 5,
  stopMost: 10,
};

/** いま使っている値。前のバランスに戻すときは、BY_HAND にする。 */
export const BALANCE: Balance = BY_MATES;
