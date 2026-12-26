// 地図のどこを、どの縮尺で映すか。北は常に上。

import type { Box, Point } from '../core/geo.ts';

export interface View {
  /** 画面の中央に映る地点（m） */
  x: number;
  y: number;
  /** 1 m を画面の何ピクセルで描くか */
  scale: number;
  /** 3Dの街での、向いている方角と見下ろす角度。省くと、いまのまま変えない。2Dの地図では使わない。 */
  yaw?: number;
  pitch?: number;
}

/** 向いている方角（北が0、時計回り）と、見下ろす角度（真下が90度）。ラジアンで表す。 */
export interface Angle {
  readonly yaw: number;
  readonly pitch: number;
}

/** 2Dの地図と3Dの街のカメラに共通する使い方。高さ z（m）は、3Dの街でだけ意味を持つ。 */
export interface Lens extends View {
  readonly width: number;
  readonly height: number;
  readonly minScale: number;
  /** 街の全体が映る位置 */
  readonly wide: View;
  toScreen(point: Point, z?: number): Point;
  toGround(screen: Point): Point;
  /** その地点での、1 m あたりのピクセル数 */
  scaleAt(point: Point, z?: number): number;
  /** 地図の四角が、画面で占めるおおよその幅と高さ（m） */
  extent(box: Box, z?: number): { width: number; height: number };
  /** 地点が、画面の中央から shift ピクセルずれた所に映る位置。angle を省くと、いまの向きのまま。 */
  aim(point: Point, scale: number, shift?: Point, angle?: Angle): View;
  /** 画面の四隅に映る地面。左上から時計回り。 */
  corners(): Point[];
  jumpTo(view: View): void;
  flyTo(to: () => View, seconds?: number): void;
  /** 画面の点 from にある地面を、to へ引き寄せる。 */
  drag(from: Point, to: Point): void;
  pan(dx: number, dy: number): void;
  /** 引きずった分だけ、向きを変える。2Dの地図では、何もしない。 */
  turn(dx: number, dy: number): void;
  /** 向きを、すぐにその分だけ変える（ラジアン）。2Dの地図では、何もしない。 */
  rotate(yaw: number, pitch: number): void;
  /** なめらかに回す（ラジアン）。2Dの地図では、何もしない。 */
  turnBy(yaw: number, pitch?: number): void;
  zoomBy(factor: number, screen?: Point): void;
  update(seconds: number): void;
  resize(width: number, height: number): void;
}

/** 足元まで寄ったときの縮尺。幅1920ピクセルの画面に約100 mが映る。 */
const MAX_SCALE = 19;
/** 広域で縦に収める長さ（m）。遊ぶ範囲と、その南の嫁ヶ島までが入る。 */
const WIDE_HEIGHT = 2700;
/** 地図の端に寄せられる限度。遊ぶ範囲の外へ、画面の中央をこれ以上は動かさない（m）。 */
const MARGIN = 120;

const clamp = (value: number, low: number, high: number) => (low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value)));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

export class Camera implements Lens {
  x = 0;
  y = 0;
  scale = 1;
  width = 1;
  height = 1;
  /** 演出の間は、手で動かせないようにする。 */
  isLocked = false;

  private readonly play: Box;
  private readonly scenery: Box;
  /** ホイールで決めた縮尺へ、画面上の点を動かさずに近づける。 */
  private zoom: { scale: number; screen: Point; ground: Point } | null = null;
  private flight: { from: View; to: () => View; seconds: number; elapsed: number } | null = null;
  private target: (() => Point) | null = null;

  constructor(play: Box, scenery: Box) {
    this.play = play;
    this.scenery = scenery;
  }

  get minScale(): number {
    const whole = Math.min(this.height / WIDE_HEIGHT, this.width / (this.play.right - this.play.left));
    const { left, top, right, bottom } = this.scenery;
    return Math.max(whole, this.width / (right - left), this.height / (bottom - top));
  }

  /** 遊ぶ範囲の全体が映る位置と縮尺 */
  get wide(): View {
    return { x: (this.play.left + this.play.right) / 2, y: (this.play.top + this.play.bottom) / 2 + 130, scale: this.minScale };
  }

  /** 動きを追っているか */
  get isFollowing(): boolean {
    return this.target !== null;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.settle();
  }

  toScreen(point: Point): Point {
    return { x: (point.x - this.x) * this.scale + this.width / 2, y: (point.y - this.y) * this.scale + this.height / 2 };
  }

  toGround(screen: Point): Point {
    return { x: (screen.x - this.width / 2) / this.scale + this.x, y: (screen.y - this.height / 2) / this.scale + this.y };
  }

  scaleAt(): number {
    return this.scale;
  }

  extent({ left, top, right, bottom }: Box): { width: number; height: number } {
    return { width: right - left, height: bottom - top };
  }

  aim(point: Point, scale: number, shift: Point = { x: 0, y: 0 }): View {
    return { x: point.x - shift.x / scale, y: point.y - shift.y / scale, scale };
  }

  corners(): Point[] {
    const { width, height } = this;
    return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }].map((corner) => this.toGround(corner));
  }

  jumpTo(view: View): void {
    this.stop();
    this.x = view.x;
    this.y = view.y;
    this.scale = view.scale;
    this.settle();
  }

  /** 画面上の移動量だけ地図をずらす。 */
  pan(dx: number, dy: number): void {
    if (this.isLocked) return;
    this.stop();
    this.x -= dx / this.scale;
    this.y -= dy / this.scale;
    this.settle();
  }

  drag(from: Point, to: Point): void {
    this.pan(to.x - from.x, to.y - from.y);
  }

  /** 北は常に上なので、回さない。 */
  turn(): void {}
  rotate(): void {}
  turnBy(): void {}

  /** 画面上の点を動かさずに拡大縮小する。動きを追っている間は、追っている点を中心にする。 */
  zoomBy(factor: number, screen: Point = { x: this.width / 2, y: this.height / 2 }): void {
    if (this.isLocked) return;
    this.flight = null;
    const pivot = this.target ? { x: this.width / 2, y: this.height / 2 } : screen;
    const scale = clamp((this.zoom?.scale ?? this.scale) * factor, this.minScale, MAX_SCALE);
    this.zoom = { scale, screen: pivot, ground: this.toGround(pivot) };
  }

  /** なめらかに移動する。to は毎コマ呼ぶので、動いている相手にも追いつける。 */
  flyTo(to: () => View, seconds = 1.2): void {
    this.stop();
    this.flight = { from: { x: this.x, y: this.y, scale: this.scale }, to, seconds, elapsed: 0 };
  }

  /** 相手が画面の中央に来るように追い続ける。地図をずらすと解ける。 */
  follow(target: () => Point, scale = this.scale, seconds = 0.9): void {
    this.flyTo(() => ({ ...target(), scale }), seconds);
    this.target = target;
  }

  update(seconds: number): void {
    if (this.flight) this.fly(seconds);
    else if (this.zoom) this.approach(seconds);
    if (!this.flight && this.target) {
      const { x, y } = this.target();
      this.x = x;
      this.y = y;
    }
    this.settle();
  }

  private stop(): void {
    this.zoom = null;
    this.flight = null;
    this.target = null;
  }

  private fly(seconds: number): void {
    const flight = this.flight!;
    flight.elapsed = Math.min(flight.seconds, flight.elapsed + seconds);
    const t = ease(flight.elapsed / flight.seconds);
    const { from } = flight;
    const to = flight.to();
    this.scale = from.scale * (to.scale / from.scale) ** t;
    // 縮尺が変わるときは、行き先が画面の上をまっすぐ中央へ寄るように位置を決める
    const change = 1 / from.scale - 1 / to.scale;
    const progress = Math.abs(to.scale / from.scale - 1) > 0.02 ? (1 / from.scale - 1 / this.scale) / change : t;
    this.x = from.x + (to.x - from.x) * progress;
    this.y = from.y + (to.y - from.y) * progress;
    if (flight.elapsed >= flight.seconds) this.flight = null;
  }

  private approach(seconds: number): void {
    const { scale, screen, ground } = this.zoom!;
    const rest = Math.log(scale / this.scale) * Math.exp(-seconds * 14);
    this.scale = Math.abs(rest) < 0.001 ? scale : scale / Math.exp(rest);
    this.x = ground.x - (screen.x - this.width / 2) / this.scale;
    this.y = ground.y - (screen.y - this.height / 2) / this.scale;
    if (this.scale === scale) this.zoom = null;
  }

  /** 縮尺と位置を、映してよい範囲に収める。 */
  private settle(): void {
    this.scale = clamp(this.scale, this.minScale, MAX_SCALE);
    const halfWidth = this.width / 2 / this.scale;
    const halfHeight = this.height / 2 / this.scale;
    const { play, scenery } = this;
    this.x = clamp(this.x, Math.max(scenery.left + halfWidth, play.left - MARGIN), Math.min(scenery.right - halfWidth, play.right + MARGIN));
    this.y = clamp(this.y, Math.max(scenery.top + halfHeight, play.top - MARGIN), Math.min(scenery.bottom - halfHeight, play.bottom + MARGIN));
  }
}
