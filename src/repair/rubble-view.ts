// がれきの撤去の画面。部材を押すと矢印の向きへ抜け、引っかかると、ぶつかった部材が光る。

import { heightOf, widthOf, type Beam, type Rubble } from '../core/repair/rubble.ts';
import type { PuzzleView } from './view.ts';

const HEADINGS = ['上', '右', '下', '左'] as const;
const STEPS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/** 部品で取り除く部材を選んでいる間は、choose が部材を受け取って true を返す。 */
export function rubbleView(puzzle: Rubble, changed: () => void, choose: (id: number) => boolean): PuzzleView {
  const { side } = puzzle;
  const root = document.createElement('div');
  root.className = 'rubble';
  root.style.setProperty('--side', String(side));
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', '入口をふさぐ部材');
  root.innerHTML = `
    <svg class="door" viewBox="0 0 100 100" aria-hidden="true">
      <rect class="wall" width="100" height="100"/>
      <rect class="frame" x="25" y="14" width="50" height="86" rx="2"/>
      <rect class="glass" x="30" y="19" width="19" height="75"/><rect class="glass" x="51" y="19" width="19" height="75"/>
      <path class="bars" d="M30 40h19M30 61h19M51 40h19M51 61h19"/><circle class="knob" cx="53.5" cy="67" r="1.2"/>
    </svg>`;

  const beams = puzzle.beams.map((beam) => {
    const button = document.createElement('button');
    const [dx, dy] = STEPS[beam.heading];
    button.type = 'button';
    button.dataset.heading = String(beam.heading);
    button.dataset.beam = String(beam.id);
    button.dataset.tone = String(beam.id % 4);
    button.style.cssText = `--x:${beam.x};--y:${beam.y};--w:${widthOf(beam)};--h:${heightOf(beam)};--dx:${dx};--dy:${dy}`;
    button.innerHTML = '<svg class="arrow" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3l6 7h-4v7H8v-7H4z"/></svg>';
    button.setAttribute('aria-label', `${beam.y + 1}段目の${beam.x + 1}　長さ${beam.length}　${HEADINGS[beam.heading]}へ抜く`);
    root.append(button);
    return button;
  });

  const shake = (element: HTMLElement, name: string) => {
    element.classList.remove(name);
    void element.offsetWidth; // 続けて押しても、動きを最初から見せる
    element.classList.add(name);
  };

  const refresh = () => {
    beams.forEach((button, id) => {
      const isGone = !puzzle.isLeft(id);
      button.classList.toggle('is-gone', isGone);
      button.disabled = isGone;
    });
  };

  const pull = (id: number) => {
    if (choose(id)) return;
    const blocker: Beam | null = puzzle.pull(id);
    if (blocker) {
      shake(beams[id]!, 'is-snagged');
      shake(beams[blocker.id]!, 'is-blocking');
    }
    changed();
  };
  root.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-beam]');
    if (button && !button.disabled) pull(Number(button.dataset.beam));
  });

  refresh();
  return { root, refresh, cancel: () => false };
}
