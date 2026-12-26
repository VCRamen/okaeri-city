// 瓦屋根をかける四角の切り分け。はみ出したり、屋根のない所が残ったりしないことを確かめる。

import { describe, expect, it } from 'vitest';
import { area, isInside, type Coords } from '../src/core/geo.ts';
import { housesIn } from '../src/core/town.ts';
import { canHost } from '../src/core/works.ts';
import { roofBoxesOf } from '../src/view3d/house-mesh.ts';
import { boxAround, roofRects, tidy, toPoints, type Rect } from '../src/view3d/roofs.ts';
import { deepestIn } from '../src/view3d/works.ts';
import { solids } from './helpers/solids.ts';
import { buildings, map } from './helpers/town.ts';

const sizeOf = ({ a, b }: Rect) => 4 * a * b;
const total = (rects: Rect[]) => rects.reduce((sum, rect) => sum + sizeOf(rect), 0);
/** 角度 turn だけ回した輪 */
const turned = (ring: number[], turn: number): number[] => ring.flatMap((_, i) => {
  if (i % 2 === 1) return [];
  const [x, y] = [ring[i]!, ring[i + 1]!];
  return [x * Math.cos(turn) - y * Math.sin(turn) + 300, x * Math.sin(turn) + y * Math.cos(turn) + 500];
});
const covers = (rects: Rect[], x: number, y: number) =>
  rects.some(({ x: cx, y: cy, ux, uy, a, b }) => Math.abs((x - cx) * ux + (y - cy) * uy) <= a + 0.05 && Math.abs(-(x - cx) * uy + (y - cy) * ux) <= b + 0.05);

describe('屋根をかける四角', () => {
  const [OBLONG, CORNER, YARD] = [
    [0, 0, 12, 0, 12, 7, 0, 7],
    [0, 0, 16, 0, 16, 6, 7, 6, 7, 14, 0, 14],
    [0, 0, 20, 0, 20, 15, 14, 15, 14, 6, 6, 6, 6, 15, 0, 15],
  ];

  it('四角い建物は、どの向きでも、そのままの大きさの1つ', () => {
    for (const turn of [0, 0.4, 1.3, 2.9]) {
      const [rect, ...rest] = roofRects(turned(OBLONG!, turn));
      expect(rest).toHaveLength(0);
      expect(rect!.a).toBeCloseTo(6);
      expect(rect!.b).toBeCloseTo(3.5);
    }
  });

  it('くの字は2つ、コの字は3つに切り分けて、すき間も重なりもない', () => {
    for (const turn of [0, 0.7, 2.2]) {
      for (const [ring, count] of [[CORNER!, 2], [YARD!, 3]] as const) {
        const rects = roofRects(turned(ring, turn));
        expect(rects).toHaveLength(count);
        expect(total(rects)).toBeCloseTo(area(ring), 1);
      }
    }
  });

  it('逆回りの輪でも、同じに切り分ける', () => {
    const reversed = toPoints(CORNER!).reverse().flatMap(({ x, y }) => [x, y]);
    expect(total(roofRects(reversed))).toBeCloseTo(area(CORNER!), 1);
  });

  it('一直線に並んだ角と、重なった角は、取り除く', () => {
    expect(tidy(toPoints([0, 0, 5, 0, 5.02, 0.01, 12, 0, 12, 7, 6, 7.03, 0, 7]))).toHaveLength(4);
  });

  it('輪郭を囲む四角は、輪郭をはみ出させない', () => {
    const ring = turned(YARD!, 0.9);
    const box = boxAround(toPoints(ring));
    for (const { x, y } of toPoints(ring)) expect(covers([box], x, y)).toBe(true);
  });
});

describe('松江の家', () => {
  const houses: Coords[] = map.buildings.filter((_, i) => solids[i]!.form === 'house').map(({ ring }) => ring);

  it('どの家も屋根がかかり、輪郭から大きくはみ出さない', () => {
    let sum = 0;
    let covered = 0;
    for (const ring of houses) {
      const rects = roofRects(ring);
      expect(rects.length).toBeGreaterThan(0);
      expect(rects.length).toBeLessThanOrEqual(8);
      for (const rect of rects) for (const value of Object.values(rect)) expect(Number.isFinite(value)).toBe(true);
      sum += area(ring);
      covered += total(rects);
    }
    // 街全体では、家の広さと屋根の広さがほぼ同じになる
    expect(covered / sum).toBeGreaterThan(1);
    expect(covered / sum).toBeLessThan(1.12);
  });

  it('家の中のどこにいても、頭の上に屋根がある', () => {
    let inside = 0;
    let open = 0;
    for (let i = 0; i < houses.length; i += 7) {
      const ring = houses[i]!;
      const rects = roofRects(ring);
      const { x, y, ux, uy, a, b } = boxAround(toPoints(ring));
      for (let k = 0; k < 25; k++) {
        const [along, across] = [((k % 5) - 2) * 0.45 * a, (Math.floor(k / 5) - 2) * 0.45 * b];
        const point = { x: x + ux * along - uy * across, y: y + uy * along + ux * across };
        if (!isInside(point, ring)) continue;
        inside++;
        if (!covers(rects, point.x, point.y)) open++;
      }
    }
    expect(inside).toBeGreaterThan(5000);
    expect(open / inside).toBeLessThan(0.005);
  });
});

describe('作業所のクレーン', () => {
  it('作業所にできるどの建物でも、屋根の内側の、機械室や水槽に重ならない所に立つ', () => {
    const houses = housesIn(map);
    let withBoxes = 0;
    buildings.forEach((building, i) => {
      if (!canHost(building)) return;
      const boxes = roofBoxesOf(building.ring, solids[houses[i]!]!, houses[i]!).map(({ corners }) => corners.flatMap(({ x, y }) => [x, y]));
      const spot = deepestIn(building.ring, boxes);
      expect(isInside(spot, building.ring), building.id).toBe(true);
      expect(boxes.some((box) => isInside(spot, box)), building.id).toBe(false);
      if (boxes.length > 0) withBoxes++;
    });
    expect(withBoxes).toBeGreaterThan(100);
  });
});
