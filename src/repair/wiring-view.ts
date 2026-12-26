// 配線つなぎの画面。マスを押すと時計回りに回り、電気の届いた線と電灯が光る。

import { rotate } from '../core/repair/circuit.ts';
import type { Wiring } from '../core/repair/wiring.ts';
import { tile, walkByArrows } from './tile.ts';
import type { PuzzleView } from './view.ts';

export function wiringView(puzzle: Wiring, changed: () => void): PuzzleView {
  const { side } = puzzle;
  const root = document.createElement('div');
  root.className = 'wiring';
  root.style.setProperty('--side', String(side));
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', '配線盤');

  const first = Array.from({ length: side * side }, (_, i) => puzzle.wiresAt(i));
  /** 描いたときの向きから、時計回りに回した回数。逆に回すと減る。 */
  const turns = first.map(() => 0);

  root.innerHTML = first
    .map((wires, i) => `<button type="button" data-cell="${i}">${tile(wires, i === puzzle.source ? 'source' : puzzle.isLamp(i) ? 'lamp' : 'joint')}</button>`)
    .join('');
  const cells = [...root.querySelectorAll<HTMLButtonElement>('button')];

  const refresh = () => {
    const live = puzzle.live;
    cells.forEach((cell, i) => {
      while (rotate(first[i]!, turns[i]!) !== puzzle.wiresAt(i)) turns[i]!++;
      cell.style.setProperty('--turn', `${turns[i]! * 90}deg`);
      cell.classList.toggle('is-live', live.has(i));
      cell.classList.toggle('is-fixed', puzzle.isFixed(i));
      const what = i === puzzle.source ? '電源' : puzzle.isLamp(i) ? '電灯' : '配線';
      const state = [live.has(i) ? '通電' : '電気なし', puzzle.isFixed(i) ? '固定' : ''].filter(Boolean).join('、');
      cell.setAttribute('aria-label', `${Math.floor(i / side) + 1}段目の${(i % side) + 1}　${what}（${state}）`);
    });
  };

  const turn = (event: MouseEvent, by: 1 | -1) => {
    const cell = (event.target as Element).closest<HTMLElement>('[data-cell]');
    if (!cell || puzzle.isSolved) return;
    const i = Number(cell.dataset.cell);
    if (!puzzle.turn(i, by)) return;
    turns[i]! += by;
    changed();
  };
  root.addEventListener('click', (event) => turn(event, 1));
  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    turn(event, -1);
  });
  walkByArrows(root, cells, side);

  refresh();
  return { root, refresh, cancel: () => false };
}
