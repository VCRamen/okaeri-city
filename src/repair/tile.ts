// 配線のマス1つの絵。「回す」画面と「はめる」画面で同じものを使う。

import type { Wires } from '../core/repair/circuit.ts';
import { ARROWS } from './view.ts';

const ENDS = [[1, 50, -1], [2, 101, 50], [4, 50, 101], [8, -1, 50]] as const;

export type TileEnd = 'source' | 'lamp' | 'joint';

const MARKS: Readonly<Record<TileEnd, string>> = {
  source: '<rect class="source" x="24" y="24" width="52" height="52" rx="9"/><path class="bolt" d="M55 31L38 54h11l-4 16 18-24H51z"/>',
  lamp: '<circle class="halo" cx="50" cy="50" r="40"/><circle class="lamp" cx="50" cy="50" r="21"/><path class="filament" d="M41 54l5-9 4 9 4-9 5 9"/>',
  joint: '<circle class="joint" cx="50" cy="50" r="6"/>',
};

export function tile(wires: Wires, end: TileEnd): string {
  const lines = ENDS.filter(([side]) => wires & side).map(([, x, y]) => `<path d="M50 50L${x} ${y}"/>`).join('');
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><g class="wires">${lines}</g>${wires ? MARKS[end] : ''}</svg>`;
}

/** 矢印キーで、マスからマスへ移れるようにする。 */
export function walkByArrows(root: HTMLElement, cells: readonly HTMLElement[], side: number): void {
  root.addEventListener('keydown', (event) => {
    const step = ARROWS[event.key];
    const i = cells.indexOf(document.activeElement as HTMLElement);
    if (!step || i < 0) return;
    event.preventDefault();
    const x = Math.min(side - 1, Math.max(0, (i % side) + step[0]));
    const y = Math.min(side - 1, Math.max(0, Math.floor(i / side) + step[1]));
    cells[y * side + x]!.focus();
  });
}
