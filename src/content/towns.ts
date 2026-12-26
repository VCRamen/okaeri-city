// 手で作った街の一覧。駅名か緯度経度から足した街は、public/maps/towns.json にある。

import { MATSUE } from './matsue.ts';
import { NOGI } from './nogi.ts';
import type { TownPlan } from './plan.ts';

/** 先頭が、主人公機の目を覚ます街 */
export const TOWNS: readonly [TownPlan, ...TownPlan[]] = [MATSUE, NOGI];
