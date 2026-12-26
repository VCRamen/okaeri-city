// 空のベンチの置き場所。公園の小道に沿って、建物や水面に重ならずに置かれることを確かめる。

import { describe, expect, it } from 'vitest';
import { benchesIn } from '../src/core/benches.ts';
import { distance, isInside, type Coords, type Point } from '../src/core/geo.ts';
import { map, town } from './helpers/town.ts';

const benches = benchesIn(map);
const keep = map.labels.find(({ text }) => text === '松江城 天守')!;
const isOn = (at: Point, [outer, ...holes]: readonly Coords[]) => isInside(at, outer!) && !holes.some((hole) => isInside(at, hole));

describe('空のベンチ', () => {
  it('公園の中にあり、建物にも水面にも重ならない', () => {
    expect(benches.length).toBeGreaterThan(100);
    for (const bench of benches) {
      expect(map.green.some(([ring]) => isInside(bench, ring!))).toBe(true);
      expect(map.buildings.some(({ ring }) => isInside(bench, ring))).toBe(false);
      expect(map.water.some((area) => isOn(bench, area))).toBe(false);
    }
  });

  it('いつも同じ所にあり、起動基地からすぐの所にも1つある', () => {
    expect(benchesIn(map)).toEqual(benches);
    expect(Math.min(...benches.map((bench) => distance(bench, town.base)))).toBeLessThan(30);
  });

  it('城山公園のベンチは、園芸ロボットの日誌のとおり、天守のほうを向く', () => {
    const park = map.green.find(([ring]) => isInside(keep, ring!))!;
    const inPark = benches.filter((bench) => isInside(bench, park[0]!) && distance(bench, keep) > 30);
    expect(inPark.length).toBeGreaterThan(20);
    for (const { x, y, face } of inPark) {
      expect(Math.hypot(face.x, face.y)).toBeCloseTo(1);
      const far = distance({ x, y }, keep);
      expect((face.x * (keep.x - x) + face.y * (keep.y - y)) / far).toBeCloseTo(1);
    }
  });
});
