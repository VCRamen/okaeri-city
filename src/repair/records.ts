// 遊び比べの記録。部品の数と、直した建物ごとの時間と感想を、ブラウザーに残す。

import { KINDS, SIZES, type Kind, type Size } from '../core/repair/job.ts';
import { KIND_NAMES, SIZE_NAMES } from './words.ts';

export const FEELINGS = ['面白い', 'ふつう', 'いまいち'] as const;
export type Feeling = (typeof FEELINGS)[number];

export interface Repaired {
  readonly building: string;
  readonly kind: Kind;
  readonly size: Size;
  readonly seconds: number;
  /** 使った部品の数。0 なら、手で直しきった。 */
  readonly paid: number;
  /** 「別の問題にする」を押した回数 */
  readonly changes: number;
  readonly feeling: Feeling | null;
}

export interface Records {
  readonly parts: number;
  readonly repaired: readonly Repaired[];
}

export const NO_RECORDS: Records = { parts: 0, repaired: [] };

/** 保存した文字列を読む。壊れていたら、初めからにする。 */
export function parseRecords(text: string | null): Records {
  try {
    const { parts, repaired } = JSON.parse(text ?? '') as Records;
    const isSound = Number.isInteger(parts) && parts >= 0 && Array.isArray(repaired)
      && repaired.every((r) => KINDS.includes(r.kind) && SIZES.includes(r.size) && Number.isFinite(r.seconds) && Number.isInteger(r.paid));
    return isSound ? { parts, repaired } : NO_RECORDS;
  } catch {
    return NO_RECORDS;
  }
}

export interface Summary {
  readonly kind: Kind;
  readonly size: Size;
  readonly count: number;
  /** 手で直しきった数と、その平均の秒数 */
  readonly byHand: number;
  readonly average: number | null;
  readonly feelings: Readonly<Record<Feeling, number>>;
}

export function summarize({ repaired }: Records): Summary[] {
  return KINDS.flatMap((kind) =>
    SIZES.map((size) => {
      const own = repaired.filter((r) => r.kind === kind && r.size === size);
      const hand = own.filter(({ paid }) => paid === 0);
      const felt = (feeling: Feeling) => own.filter((r) => r.feeling === feeling).length;
      return {
        kind, size,
        count: own.length,
        byHand: hand.length,
        average: hand.length > 0 ? hand.reduce((sum, { seconds }) => sum + seconds, 0) / hand.length : null,
        feelings: { 面白い: felt('面白い'), ふつう: felt('ふつう'), いまいち: felt('いまいち') },
      };
    }),
  );
}

export function clock(seconds: number): string {
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole}秒` : `${Math.floor(whole / 60)}分${String(whole % 60).padStart(2, '0')}秒`;
}

/** そのまま貼り付けて伝えられる、結果のまとめ */
export function toText(records: Records): string {
  const lines = summarize(records).filter(({ count }) => count > 0).map(({ kind, size, count, byHand, average, feelings }) => {
    const time = average === null ? '' : `、手で直した${byHand}棟の平均 ${clock(average)}`;
    return `${KIND_NAMES[kind]}・${SIZE_NAMES[size]}　${count}棟${time}、${FEELINGS.map((f) => `${f}${feelings[f]}`).join('・')}`;
  });
  return ['修理の遊び比べ', ...lines].join('\n');
}
