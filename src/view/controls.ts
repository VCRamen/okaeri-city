// 街の上でのマウスとキーの操作。左ドラッグで移動、右ドラッグで向き、ホイールで遠近、クリックで場所を選ぶ。

import type { Point } from '../core/geo.ts';
import type { Lens } from './camera.ts';

export interface MapActions {
  pick(screen: Point): void;
  hover(screen: Point | null): void;
  cancel(): void;
  /** 3Dの街と、上から見た地図を切り替える。 */
  toggleMap(): void;
}

/** 押してから離すまでにこれ以上動いたら、クリックではなくドラッグとみなす（ピクセル）。 */
const DRAG_START = 5;
/** キーを押している間に、1秒あたりに動かす量。移動はピクセル、回転はラジアン。 */
const PAN_SPEED = 820;
const TURN_SPEED = 1.5;
const TILT_SPEED = 0.8;

/** 押している間、動き続けるキー。値は、左右、前後、回転、傾き。Q で街が左回り、E で右回りに見える。かな入力でも効くように、キーの場所で見分ける。 */
const HELD: Record<string, readonly [number, number, number, number]> = {
  ArrowLeft: [1, 0, 0, 0], ArrowRight: [-1, 0, 0, 0], ArrowUp: [0, 1, 0, 0], ArrowDown: [0, -1, 0, 0],
  KeyA: [1, 0, 0, 0], KeyD: [-1, 0, 0, 0], KeyW: [0, 1, 0, 0], KeyS: [0, -1, 0, 0],
  KeyQ: [0, 0, 1, 0], KeyE: [0, 0, -1, 0], KeyR: [0, 0, 0, 1], KeyF: [0, 0, 0, -1],
};

/** 修理の画面を開いている間は、後ろの街を動かさない。 */
const isBusy = () => document.querySelector('dialog[open]') !== null;

export interface Controls {
  /** 毎コマ呼ぶ。押し続けているキーの分だけ動かす。 */
  update(seconds: number): void;
}

/** lens は、いま使っているカメラを返す。 */
export function listenToMap(canvas: HTMLCanvasElement, lens: () => Lens, actions: MapActions): Controls {
  let pressed: { at: Point; button: number; isDragging: boolean } | null = null;
  const held = new Set<string>();

  const release = () => {
    pressed = null;
    canvas.style.cursor = '';
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button > 2 || pressed) return;
    canvas.setPointerCapture(event.pointerId);
    pressed = { at: { x: event.clientX, y: event.clientY }, button: event.button, isDragging: false };
  });
  canvas.addEventListener('pointermove', (event) => {
    const screen = { x: event.clientX, y: event.clientY };
    if (!pressed) return actions.hover(screen);
    const { at, button } = pressed;
    if (!pressed.isDragging && Math.hypot(screen.x - at.x, screen.y - at.y) < DRAG_START) return;
    if (!pressed.isDragging) actions.hover(null);
    if (button === 0) lens().drag(at, screen);
    else lens().turn(screen.x - at.x, screen.y - at.y);
    pressed = { at: screen, button, isDragging: true };
    canvas.style.cursor = button === 0 ? 'grabbing' : 'move';
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!pressed || event.button !== pressed.button) return;
    const { isDragging, button } = pressed;
    release();
    if (isDragging) return;
    if (button === 0) actions.pick({ x: event.clientX, y: event.clientY });
    else if (button === 2) actions.cancel();
  });
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => actions.hover(null));
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 30 : 1;
      const amount = Math.max(-240, Math.min(240, event.deltaY * lines));
      lens().zoomBy(Math.exp(-amount * (event.ctrlKey ? 0.01 : 0.0022)), { x: event.clientX, y: event.clientY });
    },
    { passive: false },
  );

  addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || isBusy()) return;
    if (event.key === 'Escape') return actions.cancel();
    if (event.code === 'KeyM') {
      if (!event.repeat) actions.toggleMap();
    } else if (HELD[event.code]) held.add(event.code);
    else if (event.key === '+' || event.key === ';') lens().zoomBy(1.5);
    else if (event.key === '-') lens().zoomBy(1 / 1.5);
    else return;
    event.preventDefault();
  });
  addEventListener('keyup', (event) => held.delete(event.code));
  addEventListener('blur', () => held.clear());

  return {
    update(seconds) {
      if (held.size === 0) return;
      if (isBusy()) return held.clear();
      const [x, y, yaw, pitch] = [0, 1, 2, 3].map((k) => [...held].reduce((sum, key) => sum + HELD[key]![k]!, 0)) as [number, number, number, number];
      if (x || y) lens().pan(x * PAN_SPEED * seconds, y * PAN_SPEED * seconds);
      if (yaw || pitch) lens().rotate(yaw * TURN_SPEED * seconds, pitch * TILT_SPEED * seconds);
    },
  };
}
