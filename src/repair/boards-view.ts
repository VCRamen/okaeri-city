// 屋根の板張りと、基板の配電工事の画面。板をつかんで穴へ運び、近くまで来たら、はまる場所に吸い寄せる。
// 置き場の板は、クリックで回り、右クリックで裏返る。運んでいる間も、ホイール、R、右クリック、F で向きを変えられる。
// 座標の単位は、すべて1マス。

import type { Boards, Cell } from '../core/repair/boards.ts';
import { ARROWS, svg, type PuzzleView } from './view.ts';

/** 穴のまわりに見せる屋根の幅 */
const EAVES = 0.8;
const GAP = 0.35;
/** 穴と板を並べる場所の、横と縦の比 */
const ASPECT = 1.45;
/** 板をはめる場所まで、これより近ければ吸い寄せる。 */
const SNAP = 0.85;
/** 動かさずに放したとみなす距離 */
const STILL = 0.15;

interface Held extends Cell {
  readonly id: number;
  /** マウスでつかんだ場所の、板の左上からのずれ。キーボードで持っているときは null。 */
  readonly grip: Cell | null;
}

/** 板や穴の、外側の線 */
function outline(cells: readonly Cell[]): string {
  const has = new Set(cells.map(({ x, y }) => `${x},${y}`));
  return cells
    .map(({ x, y }) =>
      [
        has.has(`${x},${y - 1}`) ? '' : `M${x} ${y}h1`,
        has.has(`${x + 1},${y}`) ? '' : `M${x + 1} ${y}v1`,
        has.has(`${x},${y + 1}`) ? '' : `M${x} ${y + 1}h1`,
        has.has(`${x - 1},${y}`) ? '' : `M${x} ${y}v1`,
      ].join(''),
    )
    .join('');
}

const fill = (cells: readonly Cell[]) => cells.map(({ x, y }) => `M${x} ${y}h1v1h-1z`).join('');
const grain = (cells: readonly Cell[]) => cells.map(({ x, y }) => `M${x} ${y + 0.3}h1M${x} ${y + 0.68}h1`).join('');

/** 基板の配線。隣り合うマスの真ん中どうしを結ぶ。 */
const traces = (cells: readonly Cell[]) => {
  const has = new Set(cells.map(({ x, y }) => `${x},${y}`));
  return cells.map(({ x, y }) => `${has.has(`${x + 1},${y}`) ? `M${x + 0.5} ${y + 0.5}h1` : ''}${has.has(`${x},${y + 1}`) ? `M${x + 0.5} ${y + 0.5}v1` : ''}`).join('');
};
const dots = (cells: readonly Cell[], radius: number) => cells.map(({ x, y }) => `M${x + 0.5 - radius} ${y + 0.5}a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 ${-2 * radius} 0z`).join('');

/** 使う前の板の置き場。どの向きでも重ならないように、板ごとに正方形の場所を取り、大きいものから横に並べる。 */
function shelve(sides: readonly number[], width: number): { at: Cell[]; right: number; bottom: number } {
  const at: Cell[] = [];
  let [x, y, tall, right] = [0, 0, 0, 0];
  const order = sides.map((_, id) => id).sort((a, b) => sides[b]! - sides[a]!);
  for (const id of order) {
    const side = sides[id]!;
    if (x > 0 && x + side > width) [x, y, tall] = [0, y + tall + GAP, 0];
    at[id] = { x, y };
    right = Math.max(right, x + side);
    x += side + GAP;
    tall = Math.max(tall, side);
  }
  return { at, right, bottom: y + tall };
}

export function boardsView(puzzle: Boards, changed: () => void): PuzzleView {
  const root = document.createElement('div');
  const isUnits = puzzle.kind === 'units';
  const noun = isUnits ? '基板' : '板';
  root.className = isUnits ? 'boards units' : 'boards';
  const hole = [...puzzle.hole].map((cell) => ({ x: cell % puzzle.width, y: Math.floor(cell / puzzle.width) }));
  const ids = Array.from({ length: puzzle.count }, (_, id) => id);
  const sides = ids.map((id) => Math.max(puzzle.shapeOf(id).width, puzzle.shapeOf(id).height));
  const shelfLeft = puzzle.width + EAVES + 0.9;
  const heightWith = (bottom: number) => Math.max(puzzle.height + 2 * EAVES, bottom + 0.4);
  const widthWith = (right: number) => EAVES + shelfLeft + right + 0.3;
  // いちばん大きく見せられる幅の置き場を選ぶ
  const shelf = Array.from({ length: 24 }, (_, i) => shelve(sides, 4 + i * 0.7))
    .reduce((best, next) => {
      const room = ({ right, bottom }: typeof best) => Math.max(widthWith(right) / ASPECT, heightWith(bottom));
      return room(next) < room(best) ? next : best;
    });
  const top = (puzzle.height - shelf.bottom) / 2;
  const tall = heightWith(shelf.bottom);
  /** 使う前の板の、いまの向きでの置き場所。正方形の真ん中に置く。 */
  const slotOf = (id: number): Cell => {
    const { width, height } = puzzle.shapeOf(id);
    const { x, y } = shelf.at[id]!;
    return { x: shelfLeft + x + (sides[id]! - width) / 2, y: top + y + (sides[id]! - height) / 2 };
  };

  const stage = svg('svg', { viewBox: `${-EAVES} ${(puzzle.height - tall) / 2} ${widthWith(shelf.right)} ${tall}`, role: 'group', 'aria-label': isUnits ? '配電盤と、使える基板' : '屋根の穴と、使える板' });
  stage.append(
    svg('rect', { class: 'roof', x: -EAVES, y: -EAVES, width: puzzle.width + 2 * EAVES, height: puzzle.height + 2 * EAVES, rx: 0.15 }),
    svg('path', isUnits ? { class: 'screws', d: dots([-1, puzzle.width].flatMap((x) => [-1, puzzle.height].map((y) => ({ x: x + (x < 0 ? 0.1 : -0.1), y: y + (y < 0 ? 0.1 : -0.1) }))), 0.13) } : { class: 'tiles', d: Array.from({ length: Math.ceil((puzzle.height + 2 * EAVES) / 0.4) - 1 }, (_, i) => `M${-EAVES} ${(-EAVES + 0.4 * (i + 1)).toFixed(2)}h${puzzle.width + 2 * EAVES}`).join('') }),
    svg('path', { class: 'hole', d: fill(hole) }),
    svg('path', { class: 'hole-grid', d: hole.map(({ x, y }) => `M${x} ${y}h1v1h-1z`).join('') }),
    svg('path', { class: 'hole-edge', d: outline(hole) }),
  );
  const ghost = svg('path', { class: 'ghost' });
  stage.append(ghost);

  const pieces = ids.map((id) => {
    const piece = svg('g', { class: 'board', tabindex: 0, role: 'button', 'data-board': id, 'data-tone': id % 5 });
    const [hit, wood, lines, edge] = [svg('rect', { class: 'hit' }), svg('path', { class: 'wood' }), svg('path', { class: 'grain' }), svg('path', { class: 'edge' })];
    const pads = svg('path', { class: 'pads' });
    piece.append(hit, wood, lines, pads, edge);
    stage.append(piece);
    const draw = () => {
      const { cells, width, height } = puzzle.shapeOf(id);
      hit.setAttribute('width', String(width));
      hit.setAttribute('height', String(height));
      wood.setAttribute('d', fill(cells));
      lines.setAttribute('d', isUnits ? traces(cells) : grain(cells));
      if (isUnits) pads.setAttribute('d', dots(cells, 0.15));
      edge.setAttribute('d', outline(cells));
    };
    return { piece, draw };
  });
  root.append(stage);

  let held: Held | null = null;
  let from: Cell = { x: 0, y: 0 };
  /** つかむ前に、穴へはまっていたか */
  let wasPlaced = false;
  /** つかんでから、向きを変えたか */
  let isTurned = false;

  /** 持っている板がはまる、いちばん近い場所 */
  const nearest = ({ id, x, y }: Held): Cell | null => {
    const near = [];
    for (let ny = Math.floor(y - 1); ny <= y + 1; ny++) {
      for (let nx = Math.floor(x - 1); nx <= x + 1; nx++) near.push({ x: nx, y: ny, gap: Math.hypot(nx - x, ny - y) });
    }
    near.sort((a, b) => a.gap - b.gap);
    const at = near.find((place) => place.gap <= SNAP && puzzle.canPlace(id, place));
    return at ? { x: at.x, y: at.y } : null;
  };

  const refresh = () => {
    pieces.forEach(({ piece, draw }, id) => {
      draw();
      const place = puzzle.placeOf(id);
      const { x, y } = held?.id === id ? held : place ?? slotOf(id);
      piece.setAttribute('transform', `translate(${x} ${y})`);
      piece.classList.toggle('is-held', held?.id === id);
      piece.classList.toggle('is-placed', held?.id !== id && place !== null);
      piece.classList.toggle('is-fixed', puzzle.isFixed(id));
      const state = held?.id === id ? '持っている' : puzzle.isFixed(id) ? '固定' : place ? 'はめた' : '使う前';
      piece.setAttribute('aria-label', `${noun}${id + 1}　${puzzle.shapeOf(id).cells.length}マス（${state}）`);
    });
    const at = held && nearest(held);
    ghost.setAttribute('d', at ? fill(puzzle.shapeOf(held!.id).cells.map(({ x, y }) => ({ x: x + at.x, y: y + at.y }))) : '');
  };

  const toStage = (event: PointerEvent): Cell => {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(stage.getScreenCTM()!.inverse());
    return { x: point.x, y: point.y };
  };
  const pieceOf = (event: Event) => (event.target as Element).closest<SVGGElement>('[data-board]');

  /** 放した場所の近くにはまれば、はめる。はまらなければ、板は元の置き場へ戻る。 */
  const drop = () => {
    if (!held) return;
    const at = nearest(held);
    if (at) puzzle.place(held.id, at);
    held = null;
    changed();
  };

  stage.addEventListener('pointerdown', (event) => {
    const piece = pieceOf(event);
    if (!piece || event.button !== 0 || puzzle.isSolved) return;
    const id = Number(piece.dataset.board);
    if (puzzle.isFixed(id)) return;
    const pointer = toStage(event);
    const at = held?.id === id ? held : puzzle.placeOf(id) ?? slotOf(id);
    wasPlaced = puzzle.lift(id);
    held = { id, x: at.x, y: at.y, grip: { x: pointer.x - at.x, y: pointer.y - at.y } };
    from = at;
    isTurned = false;
    stage.setPointerCapture(event.pointerId);
    refresh();
  });
  stage.addEventListener('pointermove', (event) => {
    if (!held?.grip) return;
    const pointer = toStage(event);
    held = { ...held, x: pointer.x - held.grip.x, y: pointer.y - held.grip.y };
    refresh();
  });
  stage.addEventListener('pointerup', () => {
    if (!held?.grip) return;
    // 動かさずに押しただけなら、はめた板は外して置き場へ戻し、置き場の板は回す
    if (!isTurned && Math.hypot(held.x - from.x, held.y - from.y) < STILL) {
      if (!wasPlaced) puzzle.turn(held.id);
      held = null;
      changed();
    } else drop();
  });

  /** 板を回すか裏返す。運んでいる板は、つかんでいる所が手元から離れないようにする。 */
  const pose = (id: number, how: 'turn' | 'flip', by = 1) => {
    if (puzzle.isSolved || puzzle.isFixed(id)) return;
    puzzle.lift(id);
    for (let i = 0; i < (how === 'turn' ? by : 1); i++) {
      const { width, height } = puzzle.shapeOf(id);
      if (!(how === 'turn' ? puzzle.turn(id) : puzzle.flip(id))) break;
      if (held?.id !== id) continue;
      isTurned = true;
      if (held.grip) {
        const { x, y } = held.grip;
        const grip = how === 'turn' ? { x: height - y, y: x } : { x: width - x, y };
        held = { ...held, x: held.x + x - grip.x, y: held.y + y - grip.y, grip };
      } else {
        const next = puzzle.shapeOf(id);
        held = { ...held, x: Math.max(0, Math.min(held.x, puzzle.width - next.width)), y: Math.max(0, Math.min(held.y, puzzle.height - next.height)) };
      }
    }
    if (held) refresh();
    else changed();
  };
  // 左ボタンで運んでいる間の右クリックも受け取れるように、mousedown で見る
  stage.addEventListener('mousedown', (event) => {
    if (event.button !== 2) return;
    const id = held?.id ?? pieceOf(event)?.dataset.board;
    if (id !== undefined) pose(Number(id), 'flip');
  });
  stage.addEventListener('contextmenu', (event) => event.preventDefault());
  let wheeled = 0;
  stage.addEventListener('wheel', (event) => {
    if (!held) return;
    event.preventDefault();
    // 細かく続けて届くホイールやトラックパッドで、回りすぎないようにする
    if (event.timeStamp - wheeled < 120 || event.deltaY === 0) return;
    wheeled = event.timeStamp;
    pose(held.id, 'turn', event.deltaY > 0 ? 1 : 3);
  }, { passive: false });
  let hovered: number | null = null;
  stage.addEventListener('pointerover', (event) => (hovered = pieceOf(event) ? Number(pieceOf(event)!.dataset.board) : null));
  stage.addEventListener('pointerleave', () => (hovered = null));
  /** R と F は、運んでいる板、マウスの下の板、選んでいる板の順に効く。 */
  const press = (key: string): boolean => {
    const how = key.toLowerCase() === 'r' ? 'turn' : key.toLowerCase() === 'f' ? 'flip' : null;
    const focused = document.activeElement?.closest<SVGGElement>('[data-board]')?.dataset.board;
    const id = held?.id ?? hovered ?? (focused === undefined ? null : Number(focused));
    if (!how || id === null) return false;
    pose(id, how);
    return true;
  };

  const cancel = () => {
    if (!held) return false;
    held = null;
    changed();
    return true;
  };
  stage.addEventListener('pointercancel', cancel);

  stage.addEventListener('keydown', (event) => {
    const piece = pieceOf(event);
    if (!piece || puzzle.isSolved) return;
    const id = Number(piece.dataset.board);
    const step = ARROWS[event.key];
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (held?.id === id) {
        if (nearest(held)) drop();
      } else if (!puzzle.isFixed(id)) {
        const at = puzzle.placeOf(id) ?? { x: 0, y: 0 };
        puzzle.lift(id);
        held = { id, x: at.x, y: at.y, grip: null };
        changed();
      }
    } else if (step && held?.id === id) {
      event.preventDefault();
      const { width, height } = puzzle.shapeOf(id);
      const x = Math.min(puzzle.width - width, Math.max(0, Math.round(held.x) + step[0]));
      const y = Math.min(puzzle.height - height, Math.max(0, Math.round(held.y) + step[1]));
      held = { ...held, x, y };
      refresh();
    }
  });

  refresh();
  return { root, refresh, cancel, press };
}
