// 線路の敷き直しの画面。マスからマスへなぞって線路を敷く。数字は、列の上と段の左に置く。座標の単位は、すべて1マス。

import { SIDES, beside, countWires, type Wires } from '../core/repair/circuit.ts';
import type { RailMark, Rails } from '../core/repair/rails.ts';
import { ARROWS, svg, type PuzzleView } from './view.ts';

/** 数字を置く、上と左の余白と、駅の名前を置く、右と下の余白 */
const HEAD = 0.86;
const TAIL = 0.72;
/** 線路の真ん中から、レールまでの幅 */
const GAUGE = 0.13;
const READINGS = { short: 'まだ足りない', met: '合っている', off: '合わない' } as const;
const NAMES: Readonly<Record<number, string>> = { 1: '上', 2: '右', 4: '下', 8: '左' };
/** マスの真ん中から見た、縁の真ん中 */
const EDGE: Readonly<Record<number, readonly [number, number]>> = { 1: [0, -0.5], 2: [0.5, 0], 4: [0, 0.5], 8: [-0.5, 0] };

/** 線路の向きに合わせた線。aside は、真ん中からのずれ。 */
function pathOf(wires: Wires, aside = 0): string {
  const [a, b] = SIDES.filter((to) => wires & to).map((to) => EDGE[to]!);
  if (!a) return '';
  // 片方しかつながっていないマスでは、真ん中で止める
  if (!b || (a[0] + b[0] === 0 && a[1] + b[1] === 0)) {
    const [x, y] = [a[1] * 2 * aside, a[0] * 2 * aside];
    const end = b ?? [0, 0];
    return `M${a[0] + x} ${a[1] + y}L${end[0] + x} ${end[1] + y}`;
  }
  const from = [a[0] + b[0] * 2 * aside, a[1] + b[1] * 2 * aside];
  const to = [b[0] + a[0] * 2 * aside, b[1] + a[1] * 2 * aside];
  const radius = 0.5 - aside;
  return `M${from[0]} ${from[1]}A${radius} ${radius} 0 0 ${b[0] * a[1] - b[1] * a[0] > 0 ? 1 : 0} ${to[0]} ${to[1]}`;
}

export function railsView(puzzle: Rails, changed: () => void): PuzzleView {
  const { side, clues } = puzzle;
  const root = document.createElement('div');
  root.className = 'rails';
  root.style.setProperty('--side', String(side));
  const cells = Array.from({ length: side * side }, (_, cell) => cell);
  const xOf = (cell: number) => (cell % side) + 0.5;
  const yOf = (cell: number) => Math.floor(cell / side) + 0.5;

  const stage = svg('svg', {
    viewBox: `${-HEAD} ${-HEAD} ${side + HEAD + TAIL} ${side + HEAD + TAIL}`, tabindex: 0, role: 'application',
    'aria-description': '矢印キーでマスを選び、Shift キーと矢印キーで、その向きに線路を敷きます。Enter は通る印、X は通らない印です。',
  });
  stage.append(svg('rect', { class: 'plate', x: -0.05, y: -0.05, width: side + 0.1, height: side + 0.1, rx: 0.12 }));
  /** 盤の外の、駅へ続く線路と、その名前 */
  const outside = (wires: Wires, x: number, y: number, name: string, dx: number, dy: number) => {
    const group = svg('g', { class: 'outside', transform: `translate(${x} ${y})` });
    const text = svg('text', { x: dx, y: dy });
    text.textContent = name;
    group.append(...drawTrack(wires), text);
    return group;
  };
  const drawTrack = (wires: Wires) => [
    svg('path', { class: 'bed', d: pathOf(wires) }), svg('path', { class: 'ties', d: pathOf(wires) }),
    svg('path', { class: 'iron', d: pathOf(wires, GAUGE) + pathOf(wires, -GAUGE) }),
  ];
  stage.append(outside(8, side + 0.5, clues.from + 0.5, '松江', -0.14, 0.46), outside(1, clues.to + 0.5, side + 0.5, '乃木', 0.58, -0.24));

  const tiles = cells.map((cell) => {
    const group = svg('g', { class: 'cell', transform: `translate(${xOf(cell)} ${yOf(cell)})` });
    const track = drawTrack(0);
    group.append(
      svg('rect', { class: 'slot', x: -0.47, y: -0.47, width: 0.94, height: 0.94, rx: 0.07 }),
      svg('circle', { class: 'on', r: 0.13 }),
      svg('path', { class: 'no', d: 'M-.1-.1l.2.2m0-.2l-.2.2' }),
      ...track,
      svg('path', { class: 'pin', d: 'M-.4-.24v-.16h.16M.4.24v.16h-.16' }),
    );
    stage.append(group);
    return { group, track };
  });
  /** 直ったときに、松江の側から乃木の側へ走る光 */
  const glow = svg('path', { class: 'glow', pathLength: 1 });
  const dials = clues.counts.map((need, lane) => {
    const [x, y] = lane < side ? [lane + 0.5, -HEAD / 2] : [-HEAD / 2, lane - side + 0.5];
    const group = svg('g', { class: 'dial', transform: `translate(${x} ${y})` });
    const number = svg('text', { y: 0.02 });
    number.textContent = String(need);
    group.append(svg('rect', { class: 'face', x: -0.29, y: -0.29, width: 0.58, height: 0.58, rx: 0.16 }), svg('rect', { class: 'ring', x: -0.235, y: -0.235, width: 0.47, height: 0.47, rx: 0.11 }), number);
    stage.append(group);
    return group;
  });
  const cursorBox = svg('rect', { class: 'cursor', width: 0.98, height: 0.98, rx: 0.1 });
  stage.append(glow, cursorBox);
  root.append(stage);

  /** キーボードで選んでいるマス */
  let cursor = clues.from * side + side - 1;
  /** 左ボタンでなぞっている途中。lays は、最初に越えた境目で決まる、敷くか外すか。 */
  let drawing: { cell: number; lays: boolean | null } | null = null;
  /** 右ボタンでなぞって、まとめて付けている印 */
  let painting: { readonly mark: RailMark | null } | null = null;

  const refresh = () => {
    tiles.forEach(({ group, track: [bed, ties, iron] }, cell) => {
      const wires = puzzle.wiresAt(cell);
      for (const part of [bed!, ties!]) part.setAttribute('d', pathOf(wires));
      iron!.setAttribute('d', pathOf(wires, GAUGE) + pathOf(wires, -GAUGE));
      group.classList.toggle('is-half', countWires(wires) === 1);
      group.classList.toggle('is-on', puzzle.markAt(cell) === 'on');
      group.classList.toggle('is-no', puzzle.markAt(cell) === 'no');
      group.classList.toggle('is-fixed', puzzle.isFixed(cell));
    });
    dials.forEach((group, lane) => {
      const reading = puzzle.reading(lane);
      group.classList.toggle('is-met', reading === 'met');
      group.classList.toggle('is-off', reading === 'off');
    });
    if (puzzle.isSolved) glow.setAttribute('d', `M${side + TAIL} ${clues.from + 0.5}${puzzle.line.map((cell) => `L${xOf(cell)} ${yOf(cell)}`).join('')}V${side + TAIL}`);
    cursorBox.setAttribute('x', String(xOf(cursor) - 0.49));
    cursorBox.setAttribute('y', String(yOf(cursor) - 0.49));
    const wires = puzzle.wiresAt(cursor);
    const mark = puzzle.markAt(cursor);
    const what = wires > 0 ? `線路　${SIDES.filter((to) => wires & to).map((to) => NAMES[to]).join('と')}` : mark === 'on' ? '通る印' : mark === 'no' ? '通らない印' : '空き';
    const [column, row] = [cursor % side, Math.floor(cursor / side)];
    const told = ([['列', column], ['段', side + row]] as const).map(([name, lane]) => `この${name}は${clues.counts[lane]}マス中${puzzle.countOf(lane)}（${READINGS[puzzle.reading(lane)]}）`).join('、');
    stage.setAttribute('aria-label', `線路　${row + 1}段目の${column + 1}　${what}${puzzle.isFixed(cursor) ? '（固定）' : ''}　${told}`);
  };

  const pointOf = (event: MouseEvent) => new DOMPoint(event.clientX, event.clientY).matrixTransform(stage.getScreenCTM()!.inverse());
  const cellAt = ({ x, y }: { readonly x: number; readonly y: number }): number | null => (x >= 0 && y >= 0 && x < side && y < side ? Math.floor(y) * side + Math.floor(x) : null);
  const laneAt = ({ x, y }: { readonly x: number; readonly y: number }): number | null =>
    y < 0 && y > -HEAD && x >= 0 && x < side ? Math.floor(x) : x < 0 && x > -HEAD && y >= 0 && y < side ? side + Math.floor(y) : null;

  /** 隣のマスへ、線路を敷くか外す。 */
  const cross = (from: number, to: number, lays: boolean) => {
    if (puzzle.join(from, to, lays)) changed();
  };
  const hasTrack = (from: number, to: number) => SIDES.some((way) => puzzle.wiresAt(from) & way && beside(side, from, way) === to);

  /** なぞった先のマスまで、1マスずつ進める。速く動かして飛んだ分も、間をうめる。 */
  const drawTo = (target: number) => {
    while (drawing && drawing.cell !== target && !puzzle.isSolved) {
      const { cell } = drawing;
      const [dx, dy] = [(target % side) - (cell % side), Math.floor(target / side) - Math.floor(cell / side)];
      const next = cell + (Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : Math.sign(dy) * side);
      const lays: boolean = drawing.lays ?? !hasTrack(cell, next);
      drawing = { cell: next, lays };
      cross(cell, next, lays);
    }
  };

  stage.addEventListener('pointerdown', (event) => {
    if (puzzle.isSolved) return;
    const point = pointOf(event);
    const lane = laneAt(point);
    if (lane !== null && puzzle.close(lane)) changed();
    const cell = cellAt(point);
    if (cell === null) return;
    cursor = cell;
    if (event.button === 0) {
      drawing = { cell, lays: null };
      stage.setPointerCapture(event.pointerId);
    } else if (event.button === 2) {
      stage.setPointerCapture(event.pointerId);
      if (puzzle.wiresAt(cell) > 0) {
        if (puzzle.clear(cell)) changed();
      } else {
        painting = { mark: puzzle.markAt(cell) === 'no' ? null : 'no' };
        if (puzzle.put(cell, painting.mark)) changed();
      }
    }
    refresh();
  });
  stage.addEventListener('pointermove', (event) => {
    const cell = cellAt(pointOf(event));
    if (cell === null) return;
    if (drawing) drawTo(cell);
    // なぞっている途中では、通る印を消さない
    if (painting && puzzle.markAt(cell) !== 'on' && puzzle.put(cell, painting.mark)) changed();
  });
  const toggle = (cell: number, mark: RailMark) => {
    if (puzzle.put(cell, puzzle.markAt(cell) === mark ? null : mark)) changed();
  };
  const drop = () => {
    drawing = painting = null;
  };
  stage.addEventListener('pointerup', () => {
    const pressed = drawing?.lays === null ? drawing.cell : null;
    drop();
    if (pressed !== null) toggle(pressed, 'on');
  });
  stage.addEventListener('pointercancel', drop);
  stage.addEventListener('contextmenu', (event) => event.preventDefault());

  stage.addEventListener('keydown', (event) => {
    if (puzzle.isSolved) return;
    const step = ARROWS[event.key];
    if (step) {
      event.preventDefault();
      const [x, y] = [(cursor % side) + step[0], Math.floor(cursor / side) + step[1]];
      if (x < 0 || y < 0 || x >= side || y >= side) return;
      const next = y * side + x;
      if (event.shiftKey) cross(cursor, next, !hasTrack(cursor, next));
      cursor = next;
      refresh();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle(cursor, 'on');
    } else if (event.key.toLowerCase() === 'x') toggle(cursor, 'no');
  });

  refresh();
  return {
    root, refresh,
    cancel() {
      const wasBusy = drawing !== null || painting !== null;
      drop();
      return wasBusy;
    },
  };
}
