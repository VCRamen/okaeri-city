// 遊び比べの記録の集計と、壊れた保存データの扱い。

import { describe, expect, it } from 'vitest';
import { NO_RECORDS, clock, parseRecords, summarize, toText, type Records, type Repaired } from '../src/repair/records.ts';

const one = (next: Partial<Repaired>): Repaired => ({ building: 'way/1', kind: 'wiring', size: 'small', seconds: 20, paid: 0, changes: 0, feeling: null, ...next });
const records: Records = { parts: 4, repaired: [one({ feeling: '面白い' }), one({ seconds: 40 }), one({ seconds: 2, paid: 3, feeling: 'ふつう' })] };

describe('遊び比べの記録', () => {
  it('平均の時間には、部品を使わずに直した建物だけを数える', () => {
    const [small, medium] = summarize(records);
    expect(small).toMatchObject({ count: 3, byHand: 2, average: 30, feelings: { 面白い: 1, ふつう: 1, いまいち: 0 } });
    expect(medium).toMatchObject({ count: 0, average: null });
  });

  it('保存して読み直しても同じになり、壊れていたら初めからになる', () => {
    expect(parseRecords(JSON.stringify(records))).toEqual(records);
    for (const broken of [null, '', '{', 'null', '{"parts":-1,"repaired":[]}', '{"parts":1,"repaired":[{"kind":"x"}]}']) {
      expect(parseRecords(broken)).toEqual(NO_RECORDS);
    }
  });

  it('直した種類だけを、貼り付けられる文にする', () => {
    expect(toText(records)).toBe('修理の遊び比べ\n配線つなぎ・小さな建物　3棟、手で直した2棟の平均 30秒、面白い1・ふつう1・いまいち0');
    expect([clock(59.7), clock(125)]).toEqual(['1分00秒', '2分05秒']);
  });
});
