// 海岸線から海の形を作る処理と、街を2つの地区に分ける処理を確かめる。海岸線は、進む向きの右側が海。

import { describe, expect, it } from 'vitest';
import { area, isInside, type Point } from '../src/core/geo.ts';
import { makeSea, splitBox } from '../tools/shapes.ts';

const box = { left: 0, top: 0, right: 100, bottom: 100 };
const line = (...pairs: [number, number][]): Point[] => pairs.map(([x, y]) => ({ x, y }));
const flat = (ring: readonly Point[]) => ring.flatMap(({ x, y }) => [x, y]);
const isSea = (sea: Point[][][], x: number, y: number) => sea.some(([outer, ...islands]) => isInside({ x, y }, flat(outer!)) && !islands.some((island) => isInside({ x, y }, flat(island))));

describe('海', () => {
  it('西から東へ進む海岸線では、南が海になる。向きを逆にすると、北が海になる', () => {
    const coast = line([-20, 40], [50, 50], [120, 40]);
    const south = makeSea([coast], box);
    expect([isSea(south, 50, 80), isSea(south, 50, 20)]).toEqual([true, false]);
    const north = makeSea([[...coast].reverse()], box);
    expect([isSea(north, 50, 80), isSea(north, 50, 20)]).toEqual([false, true]);
    expect(area(flat(south[0]![0]!)) + area(flat(north[0]![0]!))).toBeCloseTo(10_000, 0);
  });

  it('ばらばらに切れた海岸線をつないで、岬と島のある海を作る', () => {
    // 北から突き出た岬。海は、そのまわりの三方
    const cape = [line([70, -10], [70, 60]), line([30, 60], [30, -10]), line([70, 60], [30, 60])].map((part) => part.reverse()).reverse();
    const island = line([50, 80], [60, 80], [60, 90], [50, 90], [50, 80]).reverse();
    const sea = makeSea([...cape, island], box);
    expect([isSea(sea, 10, 50), isSea(sea, 90, 50), isSea(sea, 50, 70)]).toEqual([true, true, true]);
    expect([isSea(sea, 50, 30), isSea(sea, 55, 85)]).toEqual([false, false]);
  });

  it('両岸が別々に範囲を横切るときは、間の海峡だけが海になる', () => {
    const sea = makeSea([line([-5, 30], [105, 30]), line([105, 60], [-5, 60])], box);
    expect([isSea(sea, 50, 15), isSea(sea, 50, 45), isSea(sea, 50, 80)]).toEqual([false, true, false]);
  });

  it('島だけが見えるときは、まわりの全部が海になる。海岸線がなければ、海はない', () => {
    const sea = makeSea([line([40, 40], [40, 60], [60, 60], [60, 40], [40, 40])], box);
    expect([isSea(sea, 5, 5), isSea(sea, 95, 95), isSea(sea, 50, 50)]).toEqual([true, true, false]);
    expect(makeSea([], box)).toEqual([]);
  });
});

describe('地区の分け方', () => {
  it('横切る線で、重なりも隙間もない2つに分ける', () => {
    for (const cut of [line([0, 40], [50, 50], [100, 30]), line([30, 0], [40, 100]), line([0, 20], [20, 0])]) {
      const rings = splitBox(box, cut).map(flat);
      expect(area(rings[0]!) + area(rings[1]!)).toBeCloseTo(10_000, 5);
      for (const [x, y] of [[5, 5], [95, 95], [95, 5], [5, 95]] as const) expect(rings.filter((ring) => isInside({ x, y }, ring))).toHaveLength(1);
    }
  });
});
