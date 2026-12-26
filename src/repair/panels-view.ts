// 配線のはめ込みの画面。右の置き場からパネルを選び、空いたマスを押すか、そこへ運んではめる。
// はめたパネルは、押すと回り、右クリックか、盤の外へ運ぶと外れる。

import { rotate, type Wires } from '../core/repair/circuit.ts';
import { formOf, type Panels } from '../core/repair/panels.ts';
import { tile, walkByArrows } from './tile.ts';
import type { PuzzleView } from './view.ts';

/** これより動かしたら、押したのではなく運んだとみなす（画素） */
const MOVED = 6;

const FORM_NAMES: Readonly<Record<Wires, string>> = { 3: '曲がり', 5: 'まっすぐ', 7: '三つまた' };
const SIDE_NAMES = [[1, '上'], [2, '右'], [4, '下'], [8, '左']] as const;
const nameOf = (wires: Wires) => `${FORM_NAMES[formOf(wires)]} ${SIDE_NAMES.filter(([side]) => wires & side).map(([, name]) => name).join('')}`;

interface Drag {
  wires: Wires;
  /** 盤から持ち上げたときの、元のマス */
  readonly from: number | null;
  readonly x: number;
  readonly y: number;
  ghost: HTMLElement | null;
}

export function panelsView(puzzle: Panels, changed: () => void): PuzzleView {
  const { side, forms } = puzzle;
  const root = document.createElement('div');
  root.className = 'panels';
  root.style.setProperty('--side', String(side));
  root.innerHTML = `
    <div class="wiring" role="group" aria-label="配線盤">${Array.from({ length: side * side }, (_, i) => `<button type="button" data-cell="${i}"></button>`).join('')}</div>
    <div class="tray" role="group" aria-label="手持ちのパネル">${forms.map((form) => `<button type="button" data-form="${form}"><i></i><b></b></button>`).join('')}</div>`;
  const cells = [...root.querySelectorAll<HTMLButtonElement>('[data-cell]')];
  const stocks = [...root.querySelectorAll<HTMLButtonElement>('[data-form]')];
  walkByArrows(root.querySelector('.wiring')!, cells, side);

  /** 置き場にある、形ごとの、いまの向き */
  const poses = new Map(forms.map((form) => [form, form]));
  /** 置き場で選んでいる形 */
  let chosen: Wires | null = null;
  let drag: Drag | null = null;
  let hovered: number | null = null;
  /** 運び終えた直後の click を、押したものとして扱わない */
  let isDropped = false;
  const drawn = cells.map(() => '');

  /** 自分ではめて、まだ動かせるパネルがあるマスか */
  const isLoose = (cell: number) => puzzle.blanks.has(cell) && !puzzle.isFixed(cell) && puzzle.wiresAt(cell) !== 0;

  const refresh = () => {
    if (chosen !== null && puzzle.stockOf(chosen) < 1) chosen = null;
    const live = puzzle.live;
    cells.forEach((cell, i) => {
      const wires = puzzle.wiresAt(i);
      const isEmpty = puzzle.blanks.has(i) && wires === 0;
      // 選んでいるパネルを、マウスの下の空きマスに薄く見せる
      const preview = isEmpty && chosen !== null && hovered === i ? poses.get(chosen)! : 0;
      const end = i === puzzle.source ? 'source' : puzzle.isLamp(i) ? 'lamp' : 'joint';
      const next = `${wires}/${preview}`;
      if (drawn[i] !== next) cell.innerHTML = tile(wires || preview, end);
      drawn[i] = next;
      cell.classList.toggle('is-live', live.has(i));
      cell.classList.toggle('is-blank', isEmpty);
      cell.classList.toggle('is-preview', preview !== 0);
      cell.classList.toggle('is-loose', isLoose(i));
      cell.classList.toggle('is-fixed', puzzle.isFixed(i));
      cell.classList.toggle('is-lifted', Boolean(drag?.ghost) && drag!.from === i);
      const what = { source: '電源', lamp: '電灯', joint: wires ? nameOf(wires) : '空き' }[end];
      const state = [isEmpty ? '' : live.has(i) ? '通電' : '電気なし', puzzle.isFixed(i) ? '固定' : ''].filter(Boolean).join('、');
      cell.setAttribute('aria-label', `${Math.floor(i / side) + 1}段目の${(i % side) + 1}　${what}${state ? `（${state}）` : ''}`);
    });
    stocks.forEach((button, i) => {
      const form = forms[i]!;
      const count = puzzle.stockOf(form);
      button.querySelector('i')!.innerHTML = tile(poses.get(form)!, 'joint');
      button.querySelector('b')!.textContent = `×${count}`;
      button.disabled = count < 1;
      button.setAttribute('aria-pressed', String(chosen === form));
      button.setAttribute('aria-label', `${nameOf(poses.get(form)!)}　残り${count}枚`);
    });
  };

  const turnPose = (form: Wires, by: 1 | -1) => {
    poses.set(form, rotate(poses.get(form)!, by));
    refresh();
  };
  const turnCell = (cell: number, by: 1 | -1) => {
    if (!puzzle.turn(cell, by)) return;
    // 次に同じ形をはめるときも、いま合わせた向きから始める
    poses.set(formOf(puzzle.wiresAt(cell)), puzzle.wiresAt(cell));
    changed();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cells[cell]!.querySelector('svg')!.animate([{ transform: `rotate(${-90 * by}deg)` }, { transform: 'none' }], { duration: 130, easing: 'ease-out' });
    }
  };
  const takeOff = (cell: number) => {
    if (puzzle.lift(cell)) changed();
  };

  root.addEventListener('click', (event) => {
    if (isDropped) {
      isDropped = false;
      return;
    }
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || puzzle.isSolved) return;
    if (button.dataset.form) {
      const form = Number(button.dataset.form);
      if (chosen === form) turnPose(form, 1);
      else {
        chosen = form;
        refresh();
      }
      return;
    }
    const cell = Number(button.dataset.cell);
    if (isLoose(cell)) turnCell(cell, 1);
    else if (chosen !== null && puzzle.place(cell, poses.get(chosen)!)) changed();
  });
  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || puzzle.isSolved || drag?.ghost) return;
    if (button.dataset.form) turnPose(Number(button.dataset.form), -1);
    else takeOff(Number(button.dataset.cell));
  });

  const drawGhost = () => {
    if (drag?.ghost) drag.ghost.innerHTML = tile(drag.wires, 'joint');
  };
  /** 運んでいるパネルか、選んでいるパネルを回す。どちらもなければ false。 */
  const turnHeld = (by: 1 | -1): boolean => {
    if (drag?.ghost) {
      drag.wires = rotate(drag.wires, by);
      poses.set(formOf(drag.wires), drag.wires);
      drawGhost();
      return true;
    }
    if (chosen === null) return false;
    turnPose(chosen, by);
    return true;
  };
  let wheeled = 0;
  root.addEventListener('wheel', (event) => {
    if (puzzle.isSolved || (!drag?.ghost && chosen === null)) return;
    event.preventDefault();
    // 細かく続けて届くホイールやトラックパッドで、回りすぎないようにする
    if (event.timeStamp - wheeled < 120 || event.deltaY === 0) return;
    wheeled = event.timeStamp;
    turnHeld(event.deltaY > 0 ? 1 : -1);
  }, { passive: false });

  const press = (key: string): boolean => {
    if (puzzle.isSolved) return false;
    // マウスが盤の上にあればその下のマス、なければキーボードで選んでいるマス
    const at = hovered ?? cells.indexOf(document.activeElement as HTMLButtonElement);
    const cell = isLoose(at) ? at : null;
    if (key.toLowerCase() === 'r') {
      if (cell === null || drag?.ghost) return turnHeld(1);
      turnCell(cell, 1);
      return true;
    }
    if ((key !== 'Delete' && key !== 'Backspace') || cell === null) return false;
    takeOff(cell);
    return true;
  };

  const cellAt = (event: Event) => {
    const cell = (event.target as Element).closest<HTMLElement>('[data-cell]');
    return cell ? Number(cell.dataset.cell) : null;
  };
  root.addEventListener('pointerover', (event) => {
    if (hovered === cellAt(event)) return;
    hovered = cellAt(event);
    if (chosen !== null) refresh();
  });
  root.addEventListener('pointerleave', () => {
    hovered = null;
    if (chosen !== null) refresh();
  });

  const letGo = () => {
    drag?.ghost?.remove();
    drag = null;
  };
  root.addEventListener('pointerdown', (event) => {
    isDropped = false;
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || button.disabled || event.button !== 0 || puzzle.isSolved) return;
    const from = button.dataset.cell === undefined ? null : Number(button.dataset.cell);
    if (from !== null && !isLoose(from)) return;
    drag = { wires: from === null ? poses.get(Number(button.dataset.form))! : puzzle.wiresAt(from), from, x: event.clientX, y: event.clientY, ghost: null };
  });
  root.addEventListener('pointermove', (event) => {
    if (!drag) return;
    if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > MOVED) {
      drag.ghost = document.createElement('div');
      drag.ghost.className = 'panel-ghost';
      drag.ghost.style.width = `${cells[0]!.getBoundingClientRect().width}px`;
      drawGhost();
      root.append(drag.ghost);
      chosen = null;
      root.setPointerCapture(event.pointerId);
      refresh();
    }
    if (drag.ghost) drag.ghost.style.translate = `${event.clientX}px ${event.clientY}px`;
  });
  root.addEventListener('pointerup', (event) => {
    if (!drag?.ghost) {
      drag = null;
      return;
    }
    const { wires, from } = drag;
    letGo();
    isDropped = true;
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-cell]');
    const to = under && root.contains(under) ? Number(under.dataset.cell) : null;
    const before = from === null ? 0 : puzzle.wiresAt(from);
    // 盤の上で動かすときは、先に外して手持ちへ戻してから、新しいマスへはめる。はめられなければ元へ戻す
    if (from !== null) puzzle.lift(from);
    if (to !== null && !puzzle.place(to, wires) && from !== null) puzzle.place(from, before);
    changed();
  });
  const cancel = () => {
    if (!drag?.ghost && chosen === null) return false;
    letGo();
    chosen = null;
    refresh();
    return true;
  };
  root.addEventListener('pointercancel', cancel);

  refresh();
  return { root, refresh, cancel, press };
}
