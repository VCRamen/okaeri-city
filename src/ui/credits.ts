// 出典とライセンスの画面。始まりの画面から開く。

import type { CityMap } from '../core/map-file.ts';
import { mapsRoot } from '../maps-url.ts';
import { escape } from './panel.ts';

const link = (url: string, text: string) => `<a href="${escape(url)}" target="_blank" rel="noopener">${escape(text)}</a>`;

export class Credits {
  private readonly dialog = document.createElement('dialog');

  constructor(root: HTMLElement, { attribution, source }: Pick<CityMap, 'attribution' | 'source'>) {
    const { dialog } = this;
    const repository = import.meta.env.VITE_REPOSITORY_URL as string | undefined;
    dialog.className = 'towns credits';
    dialog.setAttribute('aria-label', '出典とライセンス');
    dialog.innerHTML = `
      <div class="towns-top"><header><h2>出典とライセンス</h2><button type="button" data-do="close">閉じる</button></header></div>
      <section><h3>地図</h3>
        <p>街の地図は、${link(source, attribution)} のデータを切り出して加工したものです。データは ${link('https://www.geofabrik.de/', 'Geofabrik')} の配布ファイルと、Overpass API から取りました。</p>
        <p>元のデータも、このゲームが読み込む加工した地図ファイルも、${link('https://opendatacommons.org/licenses/odbl/1-0/', 'Open Database License (ODbL) 1.0')} で利用できます。加工の内容は、${link(`${mapsRoot}LICENSE.txt`, '地図ファイルの利用条件')}に書いてあります。</p></section>
      <section><h3>実際の街との違い</h3>
        <p>道と建物の位置は、地図データのとおりです。建物の高さの多くは見積もりで、窓、屋根、壁の色は実物と違います。街が暗くなった出来事と、ロボットたちの物語は架空です。</p></section>
      <section><h3>プログラム</h3>
        <p>${repository ? `${link(repository, 'プログラム')}は見られますが、` : 'プログラムの'}使用や再配布の許可は出していません。地図ファイルの利用条件とは別です。</p>
        <p>画面を描くのに、PixiJS と three.js（どちらも MIT License）などを使っています。${import.meta.env.PROD ? link('./licenses.txt', '使っている部品のライセンス') : ''}</p></section>`;
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.addEventListener('click', (event) => {
      event.stopPropagation();
      if (event.target === dialog || (event.target as Element).closest('[data-do=close]')) dialog.close();
    });
    root.append(dialog);
  }

  open(): void {
    if (!this.dialog.open) this.dialog.showModal();
  }
}
