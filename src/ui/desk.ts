// 修理の画面。街の上に重ねて開き、パズルを解くか、部品を使って直す。鉄骨の加工と、強化の取り付けにも使う。閉じても、盤面はそのまま残る。

import type { Puzzle, Size } from '../core/repair/job.ts';
import type { PuzzleView } from '../repair/view.ts';
import { viewFor } from '../repair/views.ts';
import { HOW, KIND_NAMES, countOf, keysOf, movesOf, starsOf } from '../repair/words.ts';
import type { Bgm } from '../sound/bgm.ts';
import { escape } from './panel.ts';
import { soundControl } from './sound.ts';

/** 手で進める仕事1つ分。画面で起きたことを受け取る。 */
export interface Task {
  readonly name: string;
  /** 題に並べる難易度。省くと出さない。 */
  readonly size?: Size;
  readonly detail: string;
  /** 建物の形や設備の印の、SVG */
  readonly picture: string;
  /** 読み上げに使う、画面の題 */
  readonly title: string;
  /** 解き終えたときの、街へ戻るボタンの名前 */
  readonly done: string;
  /** いまの問題。「別の問題にする」を押すと入れ替わる。 */
  puzzle(): Puzzle;
  /** 部品で楽にしたり、すぐ直したりできるもの。部品を使わないものは null。 */
  readonly parts: {
    /** 残りの値段、手持ち、手で直しきると見つかる数。helps は、楽にできる残りの回数で、決まっていなければ省く。 */
    offer(): { readonly price: number; readonly parts: number; readonly reward: number; readonly helps?: number };
    ease(): void;
    /** すぐ直す。鉄骨の加工のように、楽にすることしかできないものは null。 */
    readonly finish: (() => void) | null;
  } | null;
  /** 別の問題に替える。替えられないものは null。 */
  readonly change: (() => void) | null;
  /** 「別の問題にする」の下に添える言葉。省くと、部品を使えないことを伝える。 */
  readonly note?: string;
  /** 盤面が変わったとき */
  moved(): void;
  /** 解き終えたとき。できあがった盤面を見せ始めるときに呼ぶ。画面は、盤の下のボタンを押すまで開いたまま。 */
  solved(): void;
  /** 画面を閉じたとき */
  closed(isSolved: boolean): void;
}

/** 解き終えた直後の、続けて押した分を、戻る操作に数えない時間（ミリ秒） */
const SETTLE = 400;

export class Desk {
  private readonly dialog = document.createElement('dialog');
  private task: Task | null = null;
  private view: PuzzleView | null = null;
  private isSolved = false;
  /** 解き終えた時刻（ミリ秒） */
  private solvedAt = 0;
  /** BGMの音量のつまみ。曲が1つもなければ null。 */
  private readonly sound: HTMLElement | null;

  constructor(root: HTMLElement, bgm: Bgm) {
    const { dialog } = this;
    this.sound = bgm.hasTracks ? soundControl(bgm) : null;
    dialog.className = 'desk';
    root.append(dialog);
    dialog.addEventListener('click', (event) => this.press((event.target as Element).closest('button')?.dataset.do));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (this.isSolved) this.leave();
      else if (!this.view?.cancel()) this.close();
    });
    // ブラウザーが自分で閉じたとき。知らせは少し遅れて届くので、もう次を開いていれば何もしない
    dialog.addEventListener('close', () => !dialog.open && this.close());
    addEventListener('keydown', (event) => {
      if (!this.task || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!this.isSolved) return this.view?.press?.(event.key);
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) this.leave();
    });
  }

  open(task: Task): void {
    const puzzle = task.puzzle();
    const { goal, eased } = HOW[puzzle.kind];
    this.task = task;
    this.isSolved = false;
    this.dialog.classList.remove('is-done');
    this.dialog.setAttribute('aria-label', task.title);
    this.dialog.innerHTML = `
      <aside>
        <div class="about">
          <div class="site">${task.picture}<div><h2>${escape(task.name)}${task.size ? starsOf(task.size) : ''}</h2><p>${task.detail}</p></div></div>
          <h3>${KIND_NAMES[puzzle.kind]}</h3>
          <p class="goal">${goal}<small>${keysOf(puzzle)}</small></p>
          <p class="count"><b></b></p>
          <div class="help">
            ${task.parts ? `
              <p class="stock-line">手持ちの部品 <b></b></p>
              <button type="button" data-do="ease">楽にする<span>部品1個</span></button><small>${eased}</small>
              ${task.parts.finish ? '<button type="button" data-do="finish"></button><small>パズルなしで直ります。</small>' : ''}` : ''}
            ${task.change ? `<button type="button" data-do="change">別の問題にする<span>無料</span></button><small class="reward">${task.note ?? 'この仕事に、部品は使えません。'}</small>` : ''}
          </div>
        </div>
        <button type="button" class="leave" data-do="leave">街へ戻る<span>続きは残ります</span></button>
      </aside>
      <div class="work-side">${movesOf(puzzle)}<div class="bench"></div><div class="solved" role="status"></div></div>`;
    if (this.sound) this.find('.leave').before(this.sound);
    this.place();
    this.refresh();
    this.dialog.showModal();
    this.dialog.querySelector<HTMLElement>('.bench button, .bench [tabindex]')?.focus({ preventScroll: true });
  }

  get isOpen(): boolean {
    return this.task !== null;
  }

  /** 盤を置き直す。 */
  private place(): void {
    this.view = viewFor(this.task!.puzzle(), () => this.changed());
    this.find('.bench').replaceChildren(this.view.root);
  }

  private refresh(): void {
    const task = this.task!;
    this.view!.refresh();
    this.find('.count b').textContent = countOf(task.puzzle());
    const offer = task.parts?.offer();
    if (!offer) return;
    this.find('.stock-line b').textContent = `${offer.parts}個`;
    const { helps = Infinity } = offer;
    const ease = this.find<HTMLButtonElement>('[data-do=ease]');
    ease.disabled = offer.parts < 1 || helps < 1;
    ease.innerHTML = `楽にする<span>部品1個${helps < Infinity ? `　あと${helps}回` : ''}</span>`;
    if (!task.parts?.finish) return;
    const finish = this.find<HTMLButtonElement>('[data-do=finish]');
    finish.innerHTML = `すぐ直す<span>部品${offer.price}個</span>`;
    finish.disabled = offer.parts < offer.price;
    this.find('.reward').textContent = offer.reward > 0 ? `部品を使わずに直しきると、部品が${offer.reward}個見つかります。` : '部品を使ったので、直しても部品は見つかりません。';
  }

  private changed(): void {
    const { task } = this;
    if (!task || this.isSolved) return;
    this.refresh();
    if (!task.puzzle().isSolved) return task.moved();
    this.isSolved = true;
    this.solvedAt = performance.now();
    // できあがった盤面は、ボタンを押すまで見ていられる。もう動かせないようにする
    const bench = this.find('.bench');
    bench.inert = true;
    const board = bench.firstElementChild!;
    const before = board.getBoundingClientRect().top;
    this.dialog.classList.add('is-done');
    this.find('.solved').innerHTML = `<button type="button" data-do="leave">${task.done}<span>街へ戻る</span></button>`;
    this.find('.solved button').focus({ preventScroll: true });
    // ボタンの分だけ上へ寄る盤を、飛ばずに動かす
    const shift = before - board.getBoundingClientRect().top;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) board.animate([{ translate: `0 ${shift}px` }, { translate: '0 0' }], { duration: 260, easing: 'ease-out' });
    task.solved();
  }

  /** 解き終えた画面を閉じる。最後の一手を続けて押したときは、まだ閉じない。 */
  private leave(): void {
    if (performance.now() - this.solvedAt > SETTLE) this.close();
  }

  private press(action: string | undefined): void {
    const { task } = this;
    if (!task || !action) return;
    if (action === 'leave') return this.isSolved ? this.leave() : this.close();
    if (this.isSolved) return;
    this.view?.cancel();
    if (action === 'ease') task.parts?.ease();
    else if (action === 'finish') task.parts?.finish?.();
    else if (action === 'change') {
      task.change?.();
      this.place();
    }
    this.changed();
  }

  private close(): void {
    const { task, isSolved } = this;
    if (!task) return;
    // 持っている板を置き場へ戻してから閉じる
    this.view?.cancel();
    this.task = null;
    this.view = null;
    if (this.dialog.open) this.dialog.close();
    task.closed(isSolved);
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.dialog.querySelector<T>(selector)!;
  }
}
