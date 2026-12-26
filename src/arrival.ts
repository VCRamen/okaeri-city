// 街を移るときは、行き先の街でページを開き直す。どうやって着いたかを、次に開くページへ渡す。

/** ride は列車で着く場面を見せる。quick は駅にすぐ着く。 */
export type Arrival = 'ride' | 'quick';

const KEY = 'okaeri.arrival';

export function leaveNote(arrival: Arrival): void {
  try {
    sessionStorage.setItem(KEY, arrival);
  } catch {
    // 渡せなければ、始まりの画面から、着いた街の続きを始める
  }
}

/** 前のページから渡されたもの。1度だけ読める。なければ null。 */
export function takeNote(): Arrival | null {
  try {
    const note = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return note === 'ride' || note === 'quick' ? note : null;
  } catch {
    return null;
  }
}
