// BGMの音量のつまみと、消すボタン。始まりの画面、街、修理の画面の、どこに置いても、同じ音量を動かす。

import type { Bgm } from '../sound/bgm.ts';
import { escape } from './panel.ts';

const speaker = (waves: string) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12.500 19V5L7.500 9.500z"/>${waves}</svg>`;
const ON = speaker('<path d="M16 9a4.200 4.200 0 0 1 0 6M18.800 6.200a8.200 8.200 0 0 1 0 11.600"/>');
const OFF = speaker('<path d="m16.500 9.500 5 5M21.500 9.500l-5 5"/>');

export function soundControl(bgm: Bgm): HTMLElement {
  const root = document.createElement('div');
  root.className = 'sound';
  root.innerHTML = `
    <button type="button"></button>
    <input type="range" min="0" max="100" step="5" aria-label="BGMの音量">
    <output></output>`;
  const button = root.querySelector('button')!;
  const slider = root.querySelector('input')!;
  const number = root.querySelector('output')!;

  const refresh = () => {
    const { isMuted } = bgm;
    const percent = Math.round(bgm.volume * 100);
    button.innerHTML = isMuted || percent === 0 ? OFF : ON;
    button.title = isMuted ? 'BGMを鳴らします' : 'BGMを消します';
    button.setAttribute('aria-label', isMuted ? 'BGMを鳴らす' : 'BGMを消す');
    slider.value = String(percent);
    slider.style.setProperty('--done', `${percent}%`);
    root.classList.toggle('is-muted', isMuted);
    number.textContent = isMuted ? '消音' : `${percent}%`;
  };
  // 押したあとに選ばれたままだと、矢印キーやEnterが、街やパズルに届かない
  const release = (event: Event) => (event.currentTarget as HTMLElement).blur();
  button.addEventListener('click', (event) => {
    bgm.setMuted(!bgm.isMuted);
    if (event.detail > 0) release(event);
  });
  slider.addEventListener('input', () => bgm.setVolume(Number(slider.value) / 100));
  slider.addEventListener('pointerup', release);
  // つまみを動かす矢印キーで、街やパズルまで動かさない
  root.addEventListener('keydown', (event) => event.key !== 'Escape' && event.stopPropagation());
  bgm.watch(refresh);
  refresh();
  return root;
}

/** 「音量」のボタンで開く小さな窓。外を押すか、Escで閉じる。 */
export function soundPanel(bgm: Bgm): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'sound-panel';
  panel.id = 'sound-panel';
  panel.popover = 'auto';
  panel.setAttribute('aria-label', 'BGMの音量');
  const { strays } = bgm.tracks;
  panel.innerHTML = `<h2>BGMの音量</h2>
    ${bgm.hasTracks ? '' : '<p>曲は、まだ入っていません。</p>'}
    ${import.meta.env.DEV && !bgm.hasTracks ? '<p>ゲームのフォルダーの「bgm」に、night.mp3 などの名前で置くと流れます。</p>' : ''}
    ${import.meta.env.DEV && strays.length > 0 ? `<p>名前が合わないので使っていない曲　${strays.map(escape).join('、')}</p>` : ''}`;
  panel.querySelector('h2')!.after(soundControl(bgm));
  return panel;
}
