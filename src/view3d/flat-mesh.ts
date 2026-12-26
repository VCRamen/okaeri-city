// 地面に敷くもの（緑地、水面、道、線路）の形。先に足したものほど下になる順で、1つの立体にまとめる。
// 道は、遠くから見ても消えないように、画面での最小の幅をシェーダーで守る。そのため、頂点には中心線の位置と、横への張り出しを分けて持たせる。

import { ShapeUtils, Vector2 } from 'three';
import type { Coords, Point } from '../core/geo.ts';

export interface FlatMesh {
  /** x（東）、高さ、y（南）の順。道では、中心線の上の点。 */
  position: Float32Array;
  /** 中心線から横への張り出し（m）と、画面での最小の幅の半分（ピクセル） */
  side: Float32Array;
  /** sRGB の色と、面の種類 */
  color: Uint8Array;
  index: Uint32Array;
}

export interface Strip {
  readonly line: readonly Point[];
  readonly width: number;
  /** 縮小しても、画面でこれより細くしない（ピクセル） */
  readonly minWidth: number;
  readonly color: number;
  /** 両端を角のままにする。 */
  readonly square?: boolean;
}

/** 端と、急な曲がり角に置く丸の、角の数 */
const ROUND = 10;
/** これより急に曲がる角は、とがらせずに丸でつなぐ（向きの内積）。 */
const SHARP = 0.5;

export class FlatBuilder {
  private readonly position: number[] = [];
  private readonly side: number[] = [];
  private readonly color: number[] = [];
  private readonly index: number[] = [];
  private readonly heightAt: (point: Point) => number;

  /** heightAt は、その地点に敷く高さ（m）。省くと平ら。 */
  constructor(heightAt: (point: Point) => number = () => 0) {
    this.heightAt = heightAt;
  }

  get isEmpty(): boolean {
    return this.index.length === 0;
  }

  /** [外側の輪, 中の島…] の面。kind は、シェーダーで質感を分けるための番号。 */
  area(shape: readonly Coords[], color: number, kind = 0): void {
    const rings = shape.map((ring) => Array.from({ length: ring.length / 2 }, (_, i) => new Vector2(ring[2 * i]!, ring[2 * i + 1]!)));
    const [outer, ...holes] = rings;
    if (!outer || outer.length < 3) return;
    // triangulateShape は輪の向きを直すために並べ替えることがあるので、頂点を並べる前に呼ぶ
    const triangles = ShapeUtils.triangulateShape(outer, holes);
    const first = this.position.length / 3;
    for (const point of rings.flat()) this.vertex(point, 0, 0, 0, color, kind);
    for (const [a, b, c] of triangles as [number, number, number][]) this.index.push(first + a, first + b, first + c);
  }

  /** 四角い面 */
  box({ left, top, right, bottom }: { left: number; top: number; right: number; bottom: number }, color: number, kind = 0): void {
    this.area([[left, top, right, top, right, bottom, left, bottom]], color, kind);
  }

  strip({ line, width, minWidth, color, square = false }: Strip, kind = 0): void {
    const points = line.filter((p, i) => i === 0 || Math.hypot(p.x - line[i - 1]!.x, p.y - line[i - 1]!.y) > 0.01);
    if (points.length < 2) return;
    const [half, least] = [width / 2, minWidth / 2];
    /** 線分ごとの、進む向きに対して右への向き */
    const rights = points.slice(1).map((b, i) => {
      const a = points[i]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
    });
    const pair = (at: Point, { x, y }: Point) => {
      const first = this.position.length / 3;
      this.vertex(at, x * half, y * half, least, color, kind);
      this.vertex(at, -x * half, -y * half, least, color, kind);
      return first;
    };
    let last = pair(points[0]!, rights[0]!);
    points.slice(1).forEach((point, i) => {
      const [here, next] = [rights[i]!, rights[i + 1]];
      const bend = next ? here.x * next.x + here.y * next.y : 1;
      const isSharp = bend < SHARP;
      // 曲がり角では、両側の線の幅が変わらないように、張り出しを斜めに延ばす
      const joint = next && !isSharp ? { x: (here.x + next.x) / (1 + bend), y: (here.y + next.y) / (1 + bend) } : here;
      const end = pair(point, joint);
      this.index.push(last, last + 1, end, last + 1, end + 1, end);
      last = end;
      if (!next || !isSharp) return;
      this.disc(point, half, least, color, kind);
      last = pair(point, next);
    });
    if (square) return;
    this.disc(points[0]!, half, least, color, kind);
    this.disc(points.at(-1)!, half, least, color, kind);
  }

  done(): FlatMesh {
    return {
      position: new Float32Array(this.position),
      side: new Float32Array(this.side),
      color: new Uint8Array(this.color),
      index: new Uint32Array(this.index),
    };
  }

  private disc(at: Point, half: number, least: number, color: number, kind: number): void {
    const first = this.position.length / 3;
    for (let k = 0; k < ROUND; k++) {
      const angle = (k / ROUND) * Math.PI * 2;
      this.vertex(at, Math.cos(angle) * half, Math.sin(angle) * half, least, color, kind);
      if (k >= 2) this.index.push(first, first + k - 1, first + k);
    }
  }

  private vertex(at: Point, sideX: number, sideY: number, least: number, color: number, kind: number): void {
    this.position.push(at.x, this.heightAt(at), at.y);
    this.side.push(sideX, sideY, least);
    this.color.push((color >> 16) & 255, (color >> 8) & 255, color & 255, kind);
  }
}

/** 線を、every メートル以下の長さに刻む。起伏に沿わせるときに使う。 */
export function subdivide(line: readonly Point[], every: number): Point[] {
  return line.flatMap((b, i) => {
    if (i === 0) return [b];
    const a = line[i - 1]!;
    const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / every));
    return Array.from({ length: count }, (_, k) => ({ x: a.x + ((b.x - a.x) * (k + 1)) / count, y: a.y + ((b.y - a.y) * (k + 1)) / count }));
  });
}
