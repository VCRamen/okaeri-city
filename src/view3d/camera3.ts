// 3Dの街を映すカメラ。地面の1点を見つめて、そこからの距離、向き、見下ろす角度で位置を決める。
// scale は、見つめている点での 1 m あたりのピクセル数。2Dの地図のカメラと同じ意味なので、同じ計算に使える。

import type { Box, Point } from '../core/geo.ts';
import type { Ground } from '../core/solids.ts';
import type { OpeningView } from '../content/plan.ts';
import type { Angle, Lens, View } from '../view/camera.ts';

/** 地図の座標に、高さ z（m）を加えたもの */
export interface Point3 extends Point {
  readonly z: number;
}

export interface Ray {
  readonly from: Point3;
  /** 長さは 1 とは限らない。 */
  readonly toward: Point3;
}

const RADIAN = Math.PI / 180;
/** 縦の画角 */
export const FIELD_OF_VIEW = 36 * RADIAN;
const HALF = Math.tan(FIELD_OF_VIEW / 2);
/** 見下ろす角度の範囲。90度で真上から見る。 */
const PITCH = { min: 12 * RADIAN, max: 88 * RADIAN };
/** 家の前まで寄ったときの縮尺。縦1080ピクセルの画面で、約35 m 手前から見る。 */
const MAX_SCALE = 48;
/** 遊ぶ範囲の外へ、見つめる点をこれ以上は動かさない（m）。 */
const MARGIN = 260;
/** 街全体を見せるときの向きと角度。南西の空から見渡す。 */
const WIDE = { yaw: 24 * RADIAN, pitch: 29 * RADIAN };
/** そのとき画面に収める長さの、遊ぶ範囲に対する割合。斜めに見下ろすので、縦は実際より短くても、全部の地区が入る。 */
const WIDE_SPAN = { width: 1.2053, height: 0.9494 };
/** 引ききったときの縮尺の、街全体を見せるときに対する割合。まわりの水面と街の明かりが、ひとかたまりに見える。 */
const FARTHEST = 0.46;
/** 建物を選ぶときの、いつもの向きと角度 */
export const USUAL = { yaw: 18 * RADIAN, pitch: 47 * RADIAN };
/** 地平線の近くを指しても、見つめる点までの距離のこの倍より遠くは指さない。 */
const REACH = 7;
/** 視線がこの高さより下に来たら、城山の起伏との重なりを調べる（m）。 */
const HILL_TOP = 40;

const clamp = (value: number, low: number, high: number) => (low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value)));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
/** 角度の差を、近いほうへ回る −180度〜180度にする。 */
const nearer = (angle: number) => angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2));

/** 画面の外にあることを表す位置。カメラより後ろの点は、画面のどこにも映らない。 */
const NOWHERE: Point = { x: -1e6, y: -1e6 };

export class Camera3 implements Lens {
  x = 0;
  y = 0;
  scale = 1;
  /** 向いている方角。0 で北、時計回りに増える。 */
  yaw = USUAL.yaw;
  /** 見下ろす角度。0 で水平、90度で真下。 */
  pitch = USUAL.pitch;
  width = 1;
  height = 1;

  private readonly play: Box;
  private readonly ground: Pick<Ground, 'at' | 'covers'> | null;
  private zoom: { scale: number; pivot: Point } | null = null;
  private flight: { from: Required<View>; to: () => View; seconds: number; elapsed: number } | null = null;
  /** キーで回すときの、残りの角度 */
  private spin = { yaw: 0, pitch: 0 };
  /** 見つめる点の高さ。城山の上では、起伏に合わせて上がる。 */
  private level = 0;
  private forward: Point3 = { x: 0, y: -1, z: 0 };
  private right: Point3 = { x: 1, y: 0, z: 0 };
  private up: Point3 = { x: 0, y: 0, z: 1 };
  private readonly start: OpeningView | null;
  /** カメラの位置 */
  eye: Point3 = { x: 0, y: 0, z: 1 };

  constructor(play: Box, ground: Pick<Ground, 'at' | 'covers'> | null = null, start: OpeningView | null = null) {
    this.play = play;
    this.start = start;
    this.ground = ground;
    this.settle();
  }

  /** 見つめている点までの距離（m） */
  get distance(): number {
    return this.height / (2 * HALF * this.scale);
  }

  /** 見つめている点。z は、そこの地面の高さ。 */
  get focus(): Point3 {
    return { x: this.x, y: this.y, z: this.level };
  }

  get minScale(): number {
    return this.wide.scale * FARTHEST;
  }

  /** 街の全体を、斜めに見渡す位置 */
  get wide(): Required<View> {
    const { left, top, right, bottom } = this.play;
    const scale = Math.min(this.width / (WIDE_SPAN.width * (right - left)), this.height / (WIDE_SPAN.height * (bottom - top)));
    return { x: (left + right) / 2 - 90, y: (top + bottom) / 2 + 20, scale, ...WIDE };
  }

  /** 低い所から街を見渡す位置。始まりの画面で使う。 */
  get opening(): Required<View> {
    const { start } = this;
    return start ? { x: start.x, y: start.y, scale: (start.scale * this.height) / 900, yaw: start.yaw * RADIAN, pitch: start.pitch * RADIAN } : this.wide;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.settle();
  }

  // ---- 街の座標と、画面の座標 ----

  toScreen(point: Point, z = 0): Point {
    const depth = this.depthOf(point, z);
    if (depth < 0.5) return NOWHERE;
    const [dx, dy, dz] = [point.x - this.eye.x, point.y - this.eye.y, z - this.eye.z];
    const zoom = this.height / (2 * HALF) / depth;
    return {
      x: this.width / 2 + (dx * this.right.x + dy * this.right.y) * zoom,
      y: this.height / 2 - (dx * this.up.x + dy * this.up.y + dz * this.up.z) * zoom,
    };
  }

  /** その地点で、1 m が画面の何ピクセルに見えるか。カメラより後ろでは 0。 */
  scaleAt(point: Point, z = 0): number {
    const depth = this.depthOf(point, z);
    return depth < 0.5 ? 0 : this.height / (2 * HALF) / depth;
  }

  /** 画面の点を通る視線 */
  ray(screen: Point): Ray {
    const zoom = this.height / (2 * HALF);
    const [across, above] = [(screen.x - this.width / 2) / zoom, (this.height / 2 - screen.y) / zoom];
    const { forward: f, right: r, up: u } = this;
    return { from: this.eye, toward: { x: f.x + r.x * across + u.x * above, y: f.y + r.y * across + u.y * above, z: f.z + u.z * above } };
  }

  /** 画面の点に映る地面。空を指したときは、その方角の遠くの地面。 */
  toGround(screen: Point): Point {
    const ray = this.ray(screen);
    return this.onHill(ray) ?? this.onPlane(ray, 0);
  }

  /** 画面の四隅に映る地面。左上から時計回り。 */
  corners(): Point[] {
    const { width, height } = this;
    return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }].map((corner) => this.onPlane(this.ray(corner), 0, 3.2));
  }

  /** 地図の四角が、画面で占めるおおよその幅と高さ。見つめる点での長さ（m）で表す。 */
  extent({ left, top, right, bottom }: Box, z = 0): { width: number; height: number } {
    const [w, h] = [right - left, bottom - top];
    const [cos, sin] = [Math.abs(Math.cos(this.yaw)), Math.abs(Math.sin(this.yaw))];
    return { width: w * cos + h * sin, height: (w * sin + h * cos) * Math.sin(this.pitch) + z * Math.cos(this.pitch) };
  }

  /** 地点が、画面の中央から shift ピクセルずれた所に映る位置 */
  aim(point: Point, scale: number, shift: Point = { x: 0, y: 0 }, { yaw, pitch }: Angle = this): Required<View> {
    // 見つめる点を原点に置き、ずれた所に映る地面を求めて、その分を引く
    const zoom = this.height / (2 * HALF);
    const distance = zoom / scale;
    const [across, above] = [shift.x / zoom, -shift.y / zoom];
    const [cos, sin] = [Math.cos(pitch), Math.sin(pitch)];
    const down = Math.max(0.12, sin - above * cos);
    const reach = (distance * sin) / down;
    const ahead = reach * (cos + above * sin) - distance * cos;
    const aside = reach * across;
    return {
      x: point.x - (Math.sin(yaw) * ahead + Math.cos(yaw) * aside),
      y: point.y - (-Math.cos(yaw) * ahead + Math.sin(yaw) * aside),
      scale, yaw, pitch,
    };
  }

  // ---- 動かす ----

  jumpTo(view: View): void {
    this.stop();
    Object.assign(this, this.full(view));
    this.settle();
  }

  /** 画面の点 from にある地面を、to へ引き寄せる。 */
  drag(from: Point, to: Point): void {
    this.stop();
    const [a, b] = [this.onPlane(this.ray(from), this.level, 3), this.onPlane(this.ray(to), this.level, 3)];
    this.x += a.x - b.x;
    this.y += a.y - b.y;
    this.settle();
  }

  /** 画面の中央で測った移動量だけ、街をずらす。 */
  pan(dx: number, dy: number): void {
    const center = { x: this.width / 2, y: this.height / 2 };
    this.drag(center, { x: center.x + dx, y: center.y + dy });
  }

  /** 引きずった分だけ、向きと見下ろす角度を変える。 */
  turn(dx: number, dy: number): void {
    this.rotate(dx * 0.0048, dy * 0.0038);
  }

  rotate(yaw: number, pitch: number): void {
    this.stop();
    this.yaw += yaw;
    this.pitch += pitch;
    this.settle();
  }

  /** なめらかに回す。続けて呼ぶと、回す量が足される。 */
  turnBy(yaw: number, pitch = 0): void {
    this.flight = null;
    this.zoom = null;
    this.spin = { yaw: this.spin.yaw + yaw, pitch: clamp(this.pitch + this.spin.pitch + pitch, PITCH.min, PITCH.max) - this.pitch };
  }

  /** 画面の点に映る地面を動かさずに、近づくか離れる。 */
  zoomBy(factor: number, screen?: Point): void {
    this.flight = null;
    const pivot = screen ? this.onPlane(this.ray(screen), this.level, 2.2) : { x: this.x, y: this.y };
    this.zoom = { scale: clamp((this.zoom?.scale ?? this.scale) * factor, this.minScale, MAX_SCALE), pivot };
  }

  /** なめらかに移動する。to は毎コマ呼ぶので、画面の大きさが変わっても行き先がずれない。 */
  flyTo(to: () => View, seconds = 1.2): void {
    this.stop();
    this.flight = { from: this.full(this), to, seconds, elapsed: 0 };
  }

  update(seconds: number): void {
    if (this.flight) this.fly(seconds);
    else if (this.zoom) this.approach(seconds);
    const rest = Math.exp(-seconds * 11);
    const { yaw, pitch } = this.spin;
    this.yaw += yaw * (1 - rest);
    this.pitch += pitch * (1 - rest);
    this.spin = Math.abs(yaw) + Math.abs(pitch) < 0.0005 ? { yaw: 0, pitch: 0 } : { yaw: yaw * rest, pitch: pitch * rest };
    this.settle();
  }

  private stop(): void {
    this.zoom = null;
    this.flight = null;
    this.spin = { yaw: 0, pitch: 0 };
  }

  private full({ x, y, scale, yaw = this.yaw, pitch = this.pitch }: View): Required<View> {
    return { x, y, scale, yaw, pitch };
  }

  private fly(seconds: number): void {
    const flight = this.flight!;
    flight.elapsed = Math.min(flight.seconds, flight.elapsed + seconds);
    const t = ease(flight.elapsed / flight.seconds);
    const { from } = flight;
    const to = this.full({ ...flight.to() });
    this.scale = from.scale * (to.scale / from.scale) ** t;
    // 縮尺が変わるときは、行き先が画面の上をまっすぐ中央へ寄るように位置を決める
    const progress = Math.abs(to.scale / from.scale - 1) > 0.02 ? (1 / from.scale - 1 / this.scale) / (1 / from.scale - 1 / to.scale) : t;
    this.x = from.x + (to.x - from.x) * progress;
    this.y = from.y + (to.y - from.y) * progress;
    this.yaw = from.yaw + nearer(to.yaw - from.yaw) * t;
    this.pitch = from.pitch + (to.pitch - from.pitch) * t;
    if (flight.elapsed >= flight.seconds) this.flight = null;
  }

  private approach(seconds: number): void {
    const { scale, pivot } = this.zoom!;
    const rest = Math.log(scale / this.scale) * Math.exp(-seconds * 12);
    const next = Math.abs(rest) < 0.001 ? scale : scale / Math.exp(rest);
    const ratio = this.scale / next;
    this.x = pivot.x + (this.x - pivot.x) * ratio;
    this.y = pivot.y + (this.y - pivot.y) * ratio;
    this.scale = next;
    if (next === scale) this.zoom = null;
  }

  // ---- 位置の計算 ----

  private depthOf(point: Point, z: number): number {
    const { eye, forward } = this;
    return (point.x - eye.x) * forward.x + (point.y - eye.y) * forward.y + (z - eye.z) * forward.z;
  }

  /** 視線が、高さ z の平面に当たる所。遠すぎるときは、見つめる点までの距離の reach 倍で止める。 */
  private onPlane({ from, toward }: Ray, z: number, reach = REACH): Point {
    const flat = Math.hypot(toward.x, toward.y);
    const farthest = this.distance * reach;
    const down = -toward.z;
    const t = down > 0 ? (from.z - z) / down : Infinity;
    const length = Math.min(t * flat, farthest);
    return flat < 1e-9 ? { x: from.x, y: from.y } : { x: from.x + (toward.x / flat) * length, y: from.y + (toward.y / flat) * length };
  }

  /** 視線が城山の起伏に当たる所。当たらなければ null。 */
  private onHill({ from, toward }: Ray): Point | null {
    const { ground } = this;
    if (!ground || toward.z > -0.01) return null;
    const at = (t: number): Point3 => ({ x: from.x + toward.x * t, y: from.y + toward.y * t, z: from.z + toward.z * t });
    const [start, end] = [Math.max(0, (HILL_TOP - from.z) / toward.z), -from.z / toward.z];
    const steps = 60;
    let before = start;
    for (let i = 0; i <= steps; i++) {
      const t = start + ((end - start) * i) / steps;
      const point = at(t);
      if (ground.covers(point) && point.z < ground.at(point)) {
        let [high, low] = [before, t];
        for (let k = 0; k < 12; k++) {
          const middle = (high + low) / 2;
          const between = at(middle);
          if (between.z < ground.at(between)) low = middle;
          else high = middle;
        }
        return at(low);
      }
      before = t;
    }
    return null;
  }

  /** 映してよい範囲に収めて、カメラの位置と向きを求め直す。 */
  private settle(): void {
    this.scale = clamp(this.scale, this.minScale, MAX_SCALE);
    this.pitch = clamp(this.pitch, PITCH.min, PITCH.max);
    const { left, top, right, bottom } = this.play;
    this.x = clamp(this.x, left - MARGIN, right + MARGIN);
    this.y = clamp(this.y, top - MARGIN, bottom + MARGIN);
    this.level = this.ground?.at(this) ?? 0;
    const [sinYaw, cosYaw, sinPitch, cosPitch] = [Math.sin(this.yaw), Math.cos(this.yaw), Math.sin(this.pitch), Math.cos(this.pitch)];
    this.forward = { x: sinYaw * cosPitch, y: -cosYaw * cosPitch, z: -sinPitch };
    this.right = { x: cosYaw, y: sinYaw, z: 0 };
    this.up = { x: sinYaw * sinPitch, y: -cosYaw * sinPitch, z: cosPitch };
    const { distance, forward } = this;
    const eye = { x: this.x - forward.x * distance, y: this.y - forward.y * distance, z: this.level - forward.z * distance };
    // 城山の斜面にもぐらないように、カメラだけを持ち上げる
    this.eye = { ...eye, z: Math.max(eye.z, (this.ground?.at(eye) ?? 0) + 4) };
  }
}
