// 作業所と、強化した店の目印の色。店の看板は、店ごとに1色に決まる。3Dの街と、上から見た地図と、右上の地図で、同じ色を使う。

import { hash } from '../core/repair/random.ts';

/** 作業所の、白い明かりの色 */
export const WORKSHOP_COLOR = 0xc9ecff;
/** 店の看板の色。窓の暖かい明かりの中でも見分けられるものを選ぶ。 */
export const SIGN_COLORS = [0xff4f42, 0xff5fae, 0xffc23d, 0x4ee085, 0x46ccff, 0x9c80ff] as const;

/** 店の看板の、色の番号 */
export const signOf = (id: string): number => hash(`${id}/sign`) % SIGN_COLORS.length;

/** sRGB の色を、光の量に直す。いちばん強い成分が power になる。 */
export function lightOf(color: number, power = 1): [number, number, number] {
  const parts = [(color >> 16) & 255, (color >> 8) & 255, color & 255].map((part) => (part / 255) ** 2.2) as [number, number, number];
  const most = Math.max(...parts);
  return parts.map((part) => (part / most) * power) as [number, number, number];
}
