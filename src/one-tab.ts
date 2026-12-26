// 同じ街を2つのタブで開くと、あとから書いたほうが、もう片方の続きを消してしまう。遊べるのは、先に開いた1つだけにする。

const NAME = 'okaeri.save';
/** 読み込み直した直後は、前の自分がまだ残っていることがある。これだけ待っても空かなければ、案内を出す（ミリ秒）。 */
const PATIENCE = 500;

/** 保存を使う番が来るまで待つ。番は、このタブを閉じるまで手放さない。 */
export async function claimSave(): Promise<void> {
  // この仕組みのない古いブラウザーでは、確かめずに始める
  if (!navigator.locks) return;
  const message = document.createElement('section');
  message.className = 'waiting';
  message.innerHTML = '<h1>この街は、別のタブで開いています</h1><p>続きが消えないように、こちらでは始めずに止めています。<br>先に開いたほうのタブを閉じると、ここで続きから遊べます。</p>';
  const timer = window.setTimeout(() => document.querySelector('#ui')!.append(message), PATIENCE);
  try {
    await new Promise<void>((granted, refused) => {
      navigator.locks.request(NAME, () => {
        granted();
        return new Promise(() => {});
      }).catch(refused);
    });
  } catch {
    // 使えない設定になっているときも、確かめずに始める
  }
  window.clearTimeout(timer);
  message.remove();
}
