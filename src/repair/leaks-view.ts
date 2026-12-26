// 漏電探しの画面。計器のまわりのマスに、傷と傷なしの印を付ける。座標の単位は、すべて1マス。

import type { Leaks, Mark } from '../core/repair/leaks.ts';
import { ARROWS, svg, type PuzzleView } from './view.ts';

/** 盤のまわりの余白 */
const RIM = 0.3;
const READINGS = { short: 'まだ足りない', met: '合っている', off: '合わない' } as const;

export function leaksView(puzzle: Leaks, changed: () => void): PuzzleView {
  const { side, meters } = puzzle;
  const root = document.createElement('div');
  root.className = 'leaks';
  const cells = Array.from({ length: side * side }, (_, cell) => cell);
  const xOf = (cell: number) => (cell % side) + 0.5;
  const yOf = (cell: number) => Math.floor(cell / side) + 0.5;

  const stage = svg('svg', { viewBox: `${-RIM} ${-RIM} ${side + 2 * RIM} ${side + 2 * RIM}`, tabindex: 0, role: 'application' });
  stage.append(svg('rect', { class: 'plate', x: -RIM + 0.03, y: -RIM + 0.03, width: side + 2 * RIM - 0.06, height: side + 2 * RIM - 0.06, rx: 0.35 }));
  const lines = cells.slice(0, side).map((i) => `M.5 ${i + 0.5}H${side - 0.5}M${i + 0.5} .5V${side - 0.5}`).join('');
  stage.append(svg('path', { class: 'cable', d: lines }));
  const spots = cells.map((cell) => {
    const value = meters.get(cell);
    const group = svg('g', { class: value === undefined ? 'spot' : 'meter', transform: `translate(${xOf(cell)} ${yOf(cell)})` });
    if (value === undefined) {
      group.append(
        svg('rect', { class: 'slot', x: -0.43, y: -0.43, width: 0.86, height: 0.86, rx: 0.14 }),
        svg('path', { class: 'ok', d: 'M-.11-.11l.22.22m0-.22l-.22.22' }),
        svg('path', { class: 'bad', d: 'M.07-.31L-.19.05h.15L-.09.31.19-.07H.03z' }),
        svg('path', { class: 'pin', d: 'M-.36-.2v-.16h.16M.36.2v.16h-.16' }),
      );
    } else {
      const number = svg('text', { y: 0.02 });
      number.textContent = String(value);
      group.append(svg('circle', { class: 'dial', r: 0.39 }), svg('circle', { class: 'ring', r: 0.33 }), number);
    }
    stage.append(group);
    return group;
  });
  /** 指している計器が数える範囲 */
  const reach = svg('rect', { class: 'reach', rx: 0.24 });
  const cursorBox = svg('rect', { class: 'cursor', width: 0.96, height: 0.96, rx: 0.18 });
  stage.append(reach, cursorBox);
  root.append(stage);

  /** キーボードで選んでいるマス */
  let cursor = 0;
  /** 右ボタンを押したまま、まとめて付けている印 */
  let painting: { readonly mark: Mark } | null = null;

  const showReach = (cell: number | null) => {
    const isOn = cell !== null && meters.has(cell) && !puzzle.isSolved;
    stage.classList.toggle('has-reach', isOn);
    if (!isOn) return;
    const [left, top] = [Math.max(0, xOf(cell) - 1.5), Math.max(0, yOf(cell) - 1.5)];
    reach.setAttribute('x', String(left));
    reach.setAttribute('y', String(top));
    reach.setAttribute('width', String(Math.min(side, xOf(cell) + 1.5) - left));
    reach.setAttribute('height', String(Math.min(side, yOf(cell) + 1.5) - top));
  };

  const refresh = () => {
    spots.forEach((group, cell) => {
      if (meters.has(cell)) {
        const reading = puzzle.reading(cell);
        group.classList.toggle('is-met', reading === 'met');
        group.classList.toggle('is-off', reading === 'off');
      } else {
        group.classList.toggle('is-bad', puzzle.markAt(cell) === 'bad');
        group.classList.toggle('is-ok', puzzle.markAt(cell) === 'ok');
        group.classList.toggle('is-fixed', puzzle.isFixed(cell));
      }
    });
    cursorBox.setAttribute('x', String(xOf(cursor) - 0.48));
    cursorBox.setAttribute('y', String(yOf(cursor) - 0.48));
    const mark = puzzle.markAt(cursor);
    const what = meters.has(cursor)
      ? `計器　${meters.get(cursor)}（${READINGS[puzzle.reading(cursor)]}）`
      : `${mark === 'bad' ? '傷' : mark === 'ok' ? '傷なし' : '印なし'}${puzzle.isFixed(cursor) ? '（固定）' : ''}`;
    stage.setAttribute('aria-label', `配線盤　${Math.floor(cursor / side) + 1}段目の${(cursor % side) + 1}　${what}`);
  };

  const cellAt = (event: MouseEvent): number | null => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(stage.getScreenCTM()!.inverse());
    return x >= 0 && y >= 0 && x < side && y < side ? Math.floor(y) * side + Math.floor(x) : null;
  };
  /** 傷の印を付け外しする。計器なら、残ったまわりを傷なしにする。 */
  const press = (cell: number) => {
    if (meters.has(cell) ? puzzle.close(cell) : puzzle.put(cell, puzzle.markAt(cell) === 'bad' ? null : 'bad')) changed();
  };

  stage.addEventListener('pointerdown', (event) => {
    const cell = cellAt(event);
    if (cell === null || puzzle.isSolved) return;
    cursor = cell;
    if (event.button === 0) press(cell);
    else if (event.button === 2) {
      // 計器の上からなぞり始めても、通ったマスに付ける
      painting = { mark: puzzle.markAt(cell) === 'ok' ? null : 'ok' };
      stage.setPointerCapture(event.pointerId);
      if (puzzle.put(cell, painting.mark)) changed();
    }
    refresh();
  });
  stage.addEventListener('pointermove', (event) => {
    const cell = cellAt(event);
    showReach(cell);
    // なぞっている途中では、傷の印を消さない
    if (painting && cell !== null && puzzle.markAt(cell) !== 'bad' && puzzle.put(cell, painting.mark)) changed();
  });
  const drop = () => {
    painting = null;
  };
  stage.addEventListener('pointerup', drop);
  stage.addEventListener('pointercancel', drop);
  stage.addEventListener('pointerleave', () => showReach(null));
  stage.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    // 指で長押ししたときは、右クリックの代わりになる
    const cell = cellAt(event);
    if ((event as PointerEvent).pointerType !== 'touch' || cell === null || meters.has(cell)) return;
    if (puzzle.put(cell, 'ok')) changed();
  });

  stage.addEventListener('keydown', (event) => {
    if (puzzle.isSolved) return;
    const step = ARROWS[event.key];
    if (step) {
      event.preventDefault();
      const [x, y] = [(cursor % side) + step[0], Math.floor(cursor / side) + step[1]];
      if (x < 0 || y < 0 || x >= side || y >= side) return;
      cursor = y * side + x;
      showReach(cursor);
      refresh();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      press(cursor);
    } else if (event.key.toLowerCase() === 'x') {
      if (puzzle.put(cursor, puzzle.markAt(cursor) === 'ok' ? null : 'ok')) changed();
    }
  });

  refresh();
  return { root, refresh, cancel: () => false };
}
