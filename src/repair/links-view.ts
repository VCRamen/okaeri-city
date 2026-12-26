// 配線の引き回しの画面。印からドラッグして線を引き、同じ印までつなぐ。座標の単位は、すべて1マス。

import type { Links, Line } from '../core/repair/links.ts';
import { ARROWS, svg, type PuzzleView } from './view.ts';

/** 盤のまわりの余白 */
const RIM = 0.3;

/** 組の印。色だけに頼らず、形でも見分けられるようにする。 */
const MARKS = [
  { name: '緑の四角', color: '#8fe388', shape: 'M-.13-.13h.26v.26h-.26z' },
  { name: '紫の星', color: '#b58cff', shape: 'M0-.2L.05-.06.19-.06.08.03.12.17 0 .08-.12.17-.08.03-.19-.06-.05-.06z' },
  { name: '黄の三角', color: '#ffd05a', shape: 'M0-.17L.17.13h-.34z' },
  { name: '桃のひし形', color: '#ff7d9f', shape: 'M0-.18L.18 0 0 .18-.18 0z' },
  { name: '水色の丸', color: '#5cc9ee', shape: 'M-.15 0a.15.15 0 1 0 .3 0a.15.15 0 1 0-.3 0z' },
  { name: '橙の十字', color: '#ff9d57', shape: 'M-.06-.18h.12v.12h.12v.12h-.12v.12h-.12v-.12h-.12v-.12h.12z' },
] as const;

export function linksView(puzzle: Links, changed: () => void): PuzzleView {
  const { side } = puzzle;
  const root = document.createElement('div');
  root.className = 'links';
  const xOf = (cell: number) => (cell % side) + 0.5;
  const yOf = (cell: number) => Math.floor(cell / side) + 0.5;
  const cells = Array.from({ length: side * side }, (_, cell) => cell);

  const stage = svg('svg', { viewBox: `${-RIM} ${-RIM} ${side + 2 * RIM} ${side + 2 * RIM}`, tabindex: 0, role: 'application' });
  stage.append(svg('rect', { class: 'plate', x: -RIM + 0.03, y: -RIM + 0.03, width: side + 2 * RIM - 0.06, height: side + 2 * RIM - 0.06, rx: 0.35 }));
  for (const cell of cells) {
    const isBlock = puzzle.blocks.has(cell);
    stage.append(svg('rect', { class: isBlock ? 'slot is-block' : 'slot', x: xOf(cell) - 0.45, y: yOf(cell) - 0.45, width: 0.9, height: 0.9, rx: 0.16 }));
    stage.append(isBlock
      ? svg('path', { class: 'hatch', d: `M${xOf(cell) - 0.22} ${yOf(cell) + 0.2}l.26-.4m-.02.4l.26-.4` })
      : svg('circle', { class: 'dot', cx: xOf(cell), cy: yOf(cell), r: 0.045 }));
  }
  const cursorBox = svg('rect', { class: 'cursor', width: 0.94, height: 0.94, rx: 0.18 });
  const wires = puzzle.pairs.map((ends, pair) => {
    const { color, shape } = MARKS[pair]!;
    const group = svg('g', { class: 'link', style: `--color: ${color}` });
    const [glow, line, core, tip] = [svg('path', { class: 'glow' }), svg('path', { class: 'line' }), svg('path', { class: 'core' }), svg('circle', { class: 'tip', r: 0.2 })];
    group.append(glow, line, core, tip);
    for (const cell of ends) {
      const node = svg('g', { class: 'node', transform: `translate(${xOf(cell)} ${yOf(cell)})` });
      node.append(svg('circle', { r: 0.34 }), svg('path', { d: shape }));
      group.append(node);
    }
    stage.append(group);
    return { group, paths: [glow, line, core], tip };
  });
  stage.append(cursorBox);
  root.append(stage);

  /** キーボードで選んでいるマス */
  let cursor = puzzle.pairs[0]![0];
  let isDragging = false;
  let last = { x: 0, y: 0 };

  const pathOf = (line: Line) => line.map((cell, i) => `${i === 0 ? 'M' : 'L'}${xOf(cell)} ${yOf(cell)}`).join('');
  const refresh = () => {
    wires.forEach(({ group, paths, tip }, pair) => {
      const line = puzzle.lineOf(pair);
      const isJoined = puzzle.isJoined(pair);
      for (const path of paths) path.setAttribute('d', line.length > 1 ? pathOf(line) : '');
      const head = line.at(-1);
      tip.setAttribute('cx', String(head === undefined ? 0 : xOf(head)));
      tip.setAttribute('cy', String(head === undefined ? 0 : yOf(head)));
      group.classList.toggle('has-tip', line.length > 1 && !isJoined);
      group.classList.toggle('is-joined', isJoined);
      group.classList.toggle('is-fixed', puzzle.isFixed(pair));
      group.classList.toggle('is-drawn', puzzle.drawn === pair);
    });
    cursorBox.setAttribute('x', String(xOf(cursor) - 0.47));
    cursorBox.setAttribute('y', String(yOf(cursor) - 0.47));
    stage.classList.toggle('is-drawing', puzzle.drawn !== null);
    const pair = puzzle.pairAt(cursor);
    const what = puzzle.blocks.has(cursor) ? '通れないマス' : pair === null ? '空き' : `${MARKS[pair]!.name}${puzzle.endAt(cursor) === null ? 'の線' : ''}（${puzzle.isFixed(pair) ? '固定' : puzzle.isJoined(pair) ? 'つながった' : 'まだ'}）`;
    stage.setAttribute('aria-label', `配線盤　${Math.floor(cursor / side) + 1}段目の${(cursor % side) + 1}　${what}${puzzle.drawn === null ? '' : `　${MARKS[puzzle.drawn]!.name}の線を引いています`}`);
  };

  const toStage = (event: MouseEvent) => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(stage.getScreenCTM()!.inverse());
    return { x, y };
  };
  const cellAt = ({ x, y }: { x: number; y: number }): number | null =>
    x >= 0 && y >= 0 && x < side && y < side ? Math.floor(y) * side + Math.floor(x) : null;

  /** 引いている線の先を、指しているマスまで進める。角をかすめて斜めに動いても、縦横の道でたどる。 */
  const walk = (to: number): boolean => {
    const pair = puzzle.drawn;
    if (pair === null) return false;
    const end = puzzle.endAt(to);
    if (puzzle.blocks.has(to) || (end !== null && end !== pair)) return false;
    if (puzzle.lineOf(pair).includes(to)) return puzzle.extend(to);
    let isMoved = false;
    for (let i = 0; i < 2 * side; i++) {
      const head = puzzle.lineOf(pair).at(-1)!;
      if (head === to) break;
      const [dx, dy] = [(to % side) - (head % side), Math.floor(to / side) - Math.floor(head / side)];
      const across = head + Math.sign(dx);
      const down = head + Math.sign(dy) * side;
      const steps = Math.abs(dx) > Math.abs(dy) ? [across, down] : [down, across];
      const isOn = steps.some((step) => step !== head && !puzzle.lineOf(pair).includes(step) && puzzle.extend(step));
      if (!isOn) break;
      isMoved = true;
    }
    return isMoved;
  };

  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const cell = cellAt(toStage(event));
    if (cell === null || puzzle.start(cell) === null) return;
    isDragging = true;
    last = toStage(event);
    cursor = cell;
    stage.setPointerCapture(event.pointerId);
    refresh();
  });
  stage.addEventListener('pointermove', (event) => {
    if (!isDragging) return;
    const point = toStage(event);
    const steps = Math.max(1, Math.ceil(Math.hypot(point.x - last.x, point.y - last.y) / 0.25));
    let isMoved = false;
    for (let i = 1; i <= steps && !puzzle.isSolved; i++) {
      const cell = cellAt({ x: last.x + ((point.x - last.x) * i) / steps, y: last.y + ((point.y - last.y) * i) / steps });
      if (cell !== null && walk(cell)) isMoved = true;
    }
    last = point;
    if (isMoved) changed();
  });
  const drop = () => {
    if (!isDragging) return;
    isDragging = false;
    puzzle.stop();
    changed();
  };
  stage.addEventListener('pointerup', drop);
  stage.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (isDragging) return;
    const cell = cellAt(toStage(event));
    const pair = cell === null ? null : puzzle.pairAt(cell);
    if (pair !== null && puzzle.erase(pair)) changed();
  });

  const cancel = () => {
    if (puzzle.drawn === null) return false;
    isDragging = false;
    puzzle.cancel();
    changed();
    return true;
  };
  stage.addEventListener('pointercancel', cancel);

  stage.addEventListener('keydown', (event) => {
    if (puzzle.isSolved || isDragging) return;
    const step = ARROWS[event.key];
    if (step) {
      event.preventDefault();
      const [x, y] = [(cursor % side) + step[0], Math.floor(cursor / side) + step[1]];
      if (x < 0 || y < 0 || x >= side || y >= side) return;
      const next = y * side + x;
      const isDrawing = puzzle.drawn !== null;
      if (isDrawing && !puzzle.extend(next)) return;
      cursor = next;
      if (isDrawing && puzzle.isJoined(puzzle.drawn!)) puzzle.stop();
      if (isDrawing) changed();
      else refresh();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (puzzle.drawn === null) puzzle.start(cursor);
      else puzzle.stop();
      changed();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      const pair = puzzle.pairAt(cursor);
      if (pair !== null && puzzle.erase(pair)) changed();
    }
  });

  refresh();
  return { root, refresh, cancel };
}
