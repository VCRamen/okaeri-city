// 建物の立体。輪郭を壁として立ち上げ、瓦屋根か平らな屋根をのせる。画面には触れず、頂点の表だけを作る。

import { ShapeUtils, Vector2 } from 'three';
import { area, isInside, scatter, type Coords, type Point } from '../core/geo.ts';
import type { Form, Ground, Solid } from '../core/solids.ts';
import { boxAround, roofRects, tidy, toPoints, type Rect } from './roofs.ts';

/** 面の種類。シェーダーが、窓を描くか、瓦を描くかを決める。 */
export const SURFACE = { wall: 0, tiles: 1, flat: 2, gable: 3, box: 4 } as const;

/** 窓の並び方と明かりの色。シェーダーの番号と合わせる。 */
export const LOOKS = ['house', 'office', 'flats', 'shop', 'temple', 'store', 'school', 'hospital'] as const;
export type Look = (typeof LOOKS)[number];

export interface HouseMesh {
  /** x（東）、高さ、y（南）の順。 */
  position: Float32Array;
  normal: Int8Array;
  /** 壁では、壁の端からの長さ、地面からの高さ、壁の長さ、壁の高さ（m）。瓦屋根では、棟に沿った長さと、軒からの長さ。 */
  facade: Float32Array;
  /** 面の種類、窓の並び方、面ごとのばらつき（0〜255） */
  info: Uint8Array;
  house: Float32Array;
  index: Uint32Array;
}

interface Slope {
  /** 瓦屋根の勾配と、軒と妻側の張り出し（m） */
  pitch: number;
  eaves: number;
  verge: number;
}

const SLOPES: Record<'house' | 'temple' | 'shed', Slope> = {
  house: { pitch: 0.46, eaves: 0.55, verge: 0.35 },
  temple: { pitch: 0.72, eaves: 1.3, verge: 0.9 },
  shed: { pitch: 0.24, eaves: 0.3, verge: 0.2 },
};
/** 瓦屋根の盛り上がりの上限（m）。大きな建物の屋根が、壁より高くならないようにする。 */
const RISE = 5.5;
/** ビルの屋上の、立ち上がりの高さ（m） */
const PARAPET = 0.8;

type Vertex = readonly [x: number, height: number, y: number];

class Builder {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly facade: number[] = [];
  readonly info: number[] = [];
  readonly house: number[] = [];
  readonly index: number[] = [];
  /** いま組み立てている建物 */
  private now = { house: 0, look: 0 };
  private faces = 0;

  begin(house: number, look: Look): void {
    this.now = { house, look: LOOKS.indexOf(look) };
    this.faces = 0;
  }

  /** 平らな面を1つ足す。uv は頂点ごとの2つの値、size は面の全体に共通の2つの値。 */
  face(corners: readonly Vertex[], surface: number, uv: readonly (readonly [number, number])[], size: readonly [number, number], triangles?: readonly number[]): void {
    const first = this.position.length / 3;
    const [a, b, c] = corners as [Vertex, Vertex, Vertex];
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(nx, ny, nz) || 1;
    const seed = Math.floor(scatter(this.now.house * 7.31 + this.faces++ * 3.17) * 256);
    corners.forEach(([x, height, y], i) => {
      this.position.push(x, height, y);
      this.normal.push(Math.round((nx / length) * 127), Math.round((ny / length) * 127), Math.round((nz / length) * 127), 0);
      this.facade.push(uv[i]![0], uv[i]![1], size[0], size[1]);
      this.info.push(surface, this.now.look, seed, 0);
      this.house.push(this.now.house);
    });
    if (triangles) for (const i of triangles) this.index.push(first + i);
    else for (let i = 2; i < corners.length; i++) this.index.push(first, first + i - 1, first + i);
  }

  done(): HouseMesh {
    return {
      position: new Float32Array(this.position),
      normal: new Int8Array(this.normal),
      facade: new Float32Array(this.facade),
      info: new Uint8Array(this.info),
      house: new Float32Array(this.house),
      index: new Uint32Array(this.index),
    };
  }
}

/** 輪郭を、上から見て反時計回り（外向きの面が外を向く順）にそろえる。 */
function outward(ring: Coords): Point[] {
  const points = tidy(toPoints(ring));
  const turn = points.reduce((sum, p, i) => sum + p.x * points[(i + 1) % points.length]!.y - points[(i + 1) % points.length]!.x * p.y, 0);
  return turn > 0 ? points : points.reverse();
}

/** 輪郭に沿って、bottom から top まで壁を立てる。窓は、ground から wallTop までの間に並べる。 */
function addWalls(builder: Builder, points: readonly Point[], bottom: number, base: number, wallTop: number, parapet: number, surface: number): void {
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const top = wallTop + parapet;
    builder.face(
      [[a.x, bottom, a.y], [a.x, top, a.y], [b.x, top, b.y], [b.x, bottom, b.y]],
      surface,
      [[0, bottom - base], [0, top - base], [length, top - base], [length, bottom - base]],
      [length, wallTop - base],
    );
  });
}

function addFlatRoof(builder: Builder, points: readonly Point[], height: number): void {
  const triangles = ShapeUtils.triangulateShape(points.map(({ x, y }) => new Vector2(x, y)), []).flat();
  // どの面も上を向くように、最初の三角形の並びではなく、輪郭の向きから法線を決める
  const upward = triangles.reduce<number[]>((all, _, i) => (i % 3 === 0 ? [...all, triangles[i]!, triangles[i + 2]!, triangles[i + 1]!] : all), []);
  const first = upward[0] ?? 0;
  const order = [...points.keys()];
  // 法線は最初の3頂点から求めるので、確かな三角形を先頭に置く
  const lead = [first, upward[1] ?? 1, upward[2] ?? 2];
  const arranged = [...lead, ...order.filter((i) => !lead.includes(i))];
  const place = new Map(arranged.map((i, k) => [i, k]));
  builder.face(
    arranged.map((i): Vertex => [points[i]!.x, height, points[i]!.y]),
    SURFACE.flat,
    arranged.map((i) => [points[i]!.x, points[i]!.y] as const),
    [0, 0],
    upward.map((i) => place.get(i)!),
  );
}

/** 四角にかける瓦屋根。hip を 0 にすると切妻、1 にすると寄棟、その間は入母屋に近い形になる。 */
function addTiledRoof(builder: Builder, { x, y, ux, uy, a, b }: Rect, eave: number, { pitch, eaves, verge }: Slope, hip: number): void {
  const rise = Math.min(RISE, b * pitch);
  const slope = rise / b;
  const at = (along: number, across: number, height: number): Vertex => [x + ux * along - uy * across, height, y + uy * along + ux * across];
  const drop = eave - eaves * slope;
  const ridge = eave + rise;
  const [outA, outB] = [a + (hip > 0 ? eaves : verge), b + eaves];
  const long = Math.hypot(outB, rise + eaves * slope);
  // 棟の端。寄棟では、軒から同じ勾配で上がるので、短い辺の半分だけ内側に入る
  const inner = hip > 0 ? Math.max(0.05, a - b) : a + verge;
  for (const side of [1, -1]) {
    builder.face(
      [at(-outA * side, outB * side, drop), at(outA * side, outB * side, drop), at(inner * side, 0, ridge), at(-inner * side, 0, ridge)],
      SURFACE.tiles, [[-outA, 0], [outA, 0], [inner, long], [-inner, long]], [outA * 2, long],
    );
    if (hip > 0) {
      builder.face(
        [at(outA * side, outB * side, drop), at(outA * side, -outB * side, drop), at(inner * side, 0, ridge)],
        SURFACE.tiles, [[-outB, 0], [outB, 0], [0, long]], [outB * 2, long],
      );
    } else {
      builder.face(
        [at(a * side, b * side, eave - 0.05), at(a * side, -b * side, eave - 0.05), at(a * side, 0, ridge - 0.05)],
        SURFACE.gable, [[0, 0], [2 * b, 0], [b, rise]], [2 * b, rise],
      );
    }
  }
}

/** ビルの屋上に置く、機械室や水槽の四隅と高さ。輪郭からはみ出さない所にだけ置く。 */
export function roofBoxesOf(ring: Coords, { form, height }: Solid, house: number): { corners: Point[]; tall: number }[] {
  const size = area(ring);
  if (form !== 'block' || height <= 9 || size <= 110) return [];
  const box = boxAround(outward(ring));
  const count = size > 900 ? 3 : size > 260 ? 2 : 1;
  return Array.from({ length: count }, (_, k) => {
    const luck = (n: number) => scatter(house * 3.7 + k * 11.3 + n);
    const [a, b, tall] = [1.4 + luck(1) * Math.min(3.2, box.a * 0.22), 1.2 + luck(2) * Math.min(1.8, box.b * 0.24), 2 + luck(3) * 1.6];
    const center = { along: (luck(4) - 0.5) * 1.3 * box.a, across: (luck(5) - 0.5) * 1.3 * box.b };
    const at = (along: number, across: number): Point => ({ x: box.x + box.ux * along - box.uy * across, y: box.y + box.uy * along + box.ux * across });
    const corners = [[-a, -b], [a, -b], [a, b], [-a, b]].map(([da, db]) => at(center.along + da!, center.across + db!));
    return { corners, tall };
  }).filter(({ corners }) => corners.every((corner) => isInside(corner, ring)));
}

const ROOFED: Partial<Record<Form, keyof typeof SLOPES>> = { house: 'house', temple: 'temple', shed: 'shed' };

/** 建物の土台の高さ。斜面では、低いほうの角まで壁を下ろす。 */
function footing(points: readonly Point[], ground: Ground): { bottom: number; base: number } {
  const heights = points.map((point) => ground.at(point));
  const [low, high] = [Math.min(...heights), Math.max(...heights)];
  return { bottom: low > 0 ? low - 0.5 : 0, base: high > 0 ? high : 0 };
}

/**
 * すべての建物を、1つの立体にまとめる。天守は、別に組み立てるので飛ばす。
 * lookOf は、建物の番号から、窓の並び方を決める。
 */
export function buildHouses(rings: readonly Coords[], solids: readonly Solid[], ground: Ground, lookOf: (house: number) => Look): HouseMesh {
  const builder = new Builder();
  rings.forEach((ring, house) => {
    const { form, height } = solids[house]!;
    if (form === 'keep') return;
    const points = outward(ring);
    if (points.length < 3) return;
    const { bottom, base } = footing(points, ground);
    const top = base + height;
    builder.begin(house, lookOf(house));
    const roofed = ROOFED[form];
    // 角の多い家は、無理に切り分けず、平らな屋根にする
    const rects = roofed && points.length <= 18 ? roofRects(ring) : [];
    if (form === 'canopy') {
      addWalls(builder, points, top - 0.35, top - 0.35, top, 0, SURFACE.box);
      addFlatRoof(builder, points, top);
    } else if (rects.length > 0) {
      addWalls(builder, points, bottom, base, top, 0, SURFACE.wall);
      const luck = scatter(house * 1.7 + 0.3);
      const hip = form === 'temple' || (form === 'house' && luck < 0.48) ? 1 : 0;
      for (const rect of rects) addTiledRoof(builder, rect, top, SLOPES[roofed!], rect.a - rect.b < 0.6 && form === 'house' ? 1 : hip);
    } else {
      addWalls(builder, points, bottom, base, top, form === 'block' ? PARAPET : 0.25, SURFACE.wall);
      addFlatRoof(builder, points, top);
      for (const { corners, tall } of roofBoxesOf(ring, solids[house]!, house)) {
        addWalls(builder, corners, top, top, top + tall, 0, SURFACE.box);
        addFlatRoof(builder, corners, top + tall);
      }
    }
  });
  return builder.done();
}
