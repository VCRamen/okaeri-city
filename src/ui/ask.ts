// 取り消せない操作のボタン。1回目で確かめの文に変わり、間をおいた2回目で実行する。

/** 2回目と数えるまでの間（ミリ秒）。ダブルクリックや、Enter の押しっぱなしは、1回と数える。 */
const SURE_AFTER = 700;
const askedAt = new WeakMap<HTMLElement, number>();

/** 2回目なら true。1回目なら、ボタンの文を question に変えて false を返す。 */
export function isSure(button: HTMLElement, event: Pick<Event, 'timeStamp'>, question: string): boolean {
  const before = askedAt.get(button);
  askedAt.set(button, event.timeStamp);
  if (before !== undefined && event.timeStamp - before > SURE_AFTER) return true;
  button.classList.add('is-asking');
  button.textContent = question;
  return false;
}
