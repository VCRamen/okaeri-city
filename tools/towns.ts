// 地図を作る街の一覧と、コマンドで名指しされた街の選び方。
// 使い方の例: npm run map:build -- nogi （街の名前を省くと松江）

import { allPlaces, planOf } from './auto.ts';
import { MATSUE } from './matsue.ts';
import { NOGI } from './nogi.ts';
import type { MapPlan } from './plan.ts';

/** 手で決めた街と、駅名か緯度経度から足した街 */
export const allPlans = (): readonly MapPlan[] => [MATSUE, NOGI, ...allPlaces().map(planOf)];

/** コマンドの後ろに付けた言葉から、街と、残りの言葉を取り出す。 */
export function pickTown(words: readonly string[] = process.argv.slice(2)): { readonly plan: MapPlan; readonly rest: readonly string[] } {
  const plan = allPlans().find(({ id }) => words.includes(id)) ?? MATSUE;
  return { plan, rest: words.filter((word) => word !== plan.id) };
}
