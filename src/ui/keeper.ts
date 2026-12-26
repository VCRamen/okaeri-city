// 続きを移す画面。始まりの画面から開く。書き出し、読み込み、読み込む前に戻すの3つを、いつも同じ所に並べる。

import type { Summary } from '../core/save.ts';
import { MOST_BYTES, bundleNow, compare, fromFile, replace, spareNow, toFile, type Bundle } from '../keep.ts';
import { escape } from './panel.ts';

const draw = (paths: string) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
/** 箱から出る矢印と、箱へ入る矢印 */
const OUT = draw('<path d="M12 14.500V3.500M7.500 8 12 3.500 16.500 8M4 13.500V19a1.500 1.500 0 0 0 1.500 1.500h13A1.500 1.500 0 0 0 20 19v-5.500"/>');
const IN = draw('<path d="M12 3.500v11M7.500 10l4.500 4.500 4.500-4.500M4 13.500V19a1.500 1.500 0 0 0 1.500 1.500h13A1.500 1.500 0 0 0 20 19v-5.500"/>');
const BACK = draw('<path d="M9.500 5 4 10.500 9.500 16M4 10.500h10.500a5 5 0 0 1 0 10H12"/>');
/** 行き来する2本の矢印 */
export const KEEP_ICON = draw('<path d="M4 8.500h15M15 4.500l4 4-4 4M20 15.500H5M9 11.500l-4 4 4 4"/>');

const day = (at: number) => new Date(at).toLocaleString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const amount = (one: Summary | null) => (one ? `直した建物 ${one.repaired}棟・一角 ${one.taken}か所` : 'なし');

export class Keeper {
  private readonly dialog = document.createElement('dialog');
  private readonly nameOf: (city: string) => string;
  private readonly reopen: () => void;
  /** 読み込んで、まだ入れ替えていないもの */
  private chosen: Bundle | null = null;

  /** nameOf は市区町村の番号から名前を引く。reopen は、入れ替えたあとでページを開き直す。 */
  constructor(root: HTMLElement, nameOf: (city: string) => string, reopen: () => void) {
    this.nameOf = nameOf;
    this.reopen = reopen;
    const { dialog } = this;
    dialog.className = 'towns keeper';
    dialog.setAttribute('aria-label', '続きを移す');
    dialog.innerHTML = `
      <div class="towns-top"><header><h2>${KEEP_ICON}続きを移す</h2><button type="button" data-do="close">閉じる</button></header></div>
      <p class="towns-note">続きは、このブラウザーの中に、開いたアドレスごとに分かれて残ります。ほかのPCやブラウザー、別のアドレスへ移すときや、控えを取るときに使います。音量は入りません。</p>
      <section><h3>ファイルに書き出す</h3><p class="keeper-own"></p><button type="button" data-do="export">${OUT}続きを書き出す</button></section>
      <section><h3>ファイルから読み込む</h3><p>入れ替える前に、中身を見せます。</p><button type="button" data-do="pick">${IN}ファイルを選ぶ</button>
        <input type="file" accept=".json,application/json" hidden>
        <div class="keeper-chosen" role="status"></div></section>
      <section><h3>読み込む前に戻す</h3><p class="keeper-spare"></p><button type="button" data-do="undo">${BACK}読み込む前に戻す</button></section>`;
    const input = dialog.querySelector('input')!;
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      // 同じファイルをもう一度選んでも、読み直せるようにする
      input.value = '';
      if (file) void this.look(file);
    });
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.addEventListener('click', (event) => {
      event.stopPropagation();
      const what = (event.target as Element).closest<HTMLElement>('button')?.dataset.do;
      if (event.target === dialog || what === 'close') dialog.close();
      else if (what === 'export') this.save();
      else if (what === 'pick') input.click();
      else if (what === 'replace' && this.chosen) this.swap(this.chosen);
      else if (what === 'undo') {
        const spare = spareNow();
        if (spare) this.swap(spare);
      }
    });
    root.append(dialog);
  }

  open(): void {
    if (this.dialog.open) return;
    this.chosen = null;
    this.tell('');
    try {
      const own = Object.entries(bundleNow(0).saves);
      this.find('.keeper-own').innerHTML = own.length > 0 ? own.map(([city]) => escape(this.nameOf(city))).join('、') : 'まだ続きがありません。';
      this.button('export').disabled = own.length === 0;
      const spare = spareNow();
      this.find('.keeper-spare').textContent = spare ? `${day(spare.at)}に入れ替える前の続き（${Object.keys(spare.saves).map(this.nameOf).join('、')}）を控えてあります。戻したあとで、もう一度押すと、いまの続きに戻ります。` : '読み込んだあとで、元の続きに戻せます。';
      this.button('undo').disabled = !spare;
    } catch {
      this.find('.keeper-own').textContent = 'このブラウザーでは、続きを保存できません。';
      for (const name of ['export', 'pick', 'undo']) this.button(name).disabled = true;
    }
    this.dialog.showModal();
    this.dialog.scrollTop = 0;
  }

  private find(selector: string): HTMLElement {
    return this.dialog.querySelector<HTMLElement>(selector)!;
  }

  private button(name: string): HTMLButtonElement {
    return this.dialog.querySelector<HTMLButtonElement>(`[data-do=${name}]`)!;
  }

  private tell(text: string): void {
    this.find('.keeper-chosen').innerHTML = text && `<p class="keeper-refused">${escape(text)}</p>`;
  }

  private save(): void {
    const at = Date.now();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([toFile(bundleNow(at))], { type: 'application/json' }));
    const pad = (value: number) => String(value).padStart(2, '0');
    const now = new Date(at);
    link.download = `okaeri-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }

  private async look(file: File): Promise<void> {
    this.chosen = null;
    let found: Bundle | string;
    try {
      found = file.size > MOST_BYTES ? 'ファイルが大きすぎます。このゲームで書き出した続きのファイルを選んでください。' : fromFile(await file.text());
    } catch {
      found = 'ファイルを開けませんでした。もう一度選んでください。';
    }
    if (typeof found === 'string') return this.tell(found);
    this.chosen = found;
    this.find('.keeper-chosen').innerHTML = `
      <p>${escape(day(found.at))}に書き出した続きです。</p>
      <table><thead><tr><th></th><th>ファイルの続き</th><th>いまの続き</th></tr></thead>
      <tbody>${compare(found).map(({ city, next, now }) => `<tr><th>${escape(this.nameOf(city))}</th><td>${amount(next)}</td><td>${amount(now)}</td></tr>`).join('')}</tbody></table>
      <p>ここに出ている市区町村だけを入れ替えます。いまの続きは1回分を控えておき、あとで元に戻せます。</p>
      <button type="button" data-do="replace">${IN}この続きに入れ替える</button>`;
    this.button('replace').scrollIntoView({ block: 'nearest' });
  }

  private swap(bundle: Bundle): void {
    if (replace(bundle, Date.now())) this.reopen();
    else this.tell('ブラウザーの置き場に入りきらないので、入れ替えませんでした。続きは元のままです。');
  }
}
