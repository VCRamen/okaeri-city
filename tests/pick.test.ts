// 3Dの街で、画面の点から建物を選ぶ計算。手前の建物に隠れた建物を、まちがって選ばないことを確かめる。

import { describe, expect, it } from 'vitest';
import { isInside, middle, type Point } from '../src/core/geo.ts';
import { Camera3, type Ray } from '../src/view3d/camera3.ts';
import { Pillars, type Pillar } from '../src/view3d/pick.ts';
import { ground, solids } from './helpers/solids.ts';
import { map } from './helpers/town.ts';

const boxAt = (left: number, top: number, size: number, height: number, bottom = 0): Pillar => ({
  ring: [left, top, left + size, top, left + size, top + size, left, top + size],
  bottom,
  top: bottom + height,
});
const ray = (from: readonly [number, number, number], to: readonly [number, number, number]): Ray => ({
  from: { x: from[0], y: from[1], z: from[2] },
  toward: { x: to[0] - from[0], y: to[1] - from[1], z: to[2] - from[2] },
});

describe('柱に見立てた建物', () => {
  // 北から南へ、高い建物、低い建物の順に並べる
  const pillars = new Pillars([boxAt(0, 0, 10, 30), boxAt(0, 20, 10, 5)]);

  it('真上から指すと、その場所の建物を選ぶ', () => {
    expect(pillars.first(ray([5, 5, 100], [5, 5, 0]))).toBe(0);
    expect(pillars.first(ray([5, 25, 100], [5, 25, 0]))).toBe(1);
    expect(pillars.first(ray([5, 15, 100], [5, 15, 0]))).toBeNull();
  });

  it('手前の建物に隠れた建物は選ばず、上にのぞいた所なら選ぶ', () => {
    expect(pillars.first(ray([5, 60, 3], [5, 5, 3]))).toBe(1);
    expect(pillars.first(ray([5, 60, 20], [5, 5, 20]))).toBe(0);
    expect(pillars.first(ray([5, -30, 3], [5, 25, 3]))).toBe(0);
  });

  it('屋根の上や、くの字の建物のへこみを通り抜ける', () => {
    expect(pillars.first(ray([5, 60, 40], [5, -40, 32]))).toBeNull();
    const corner = new Pillars([{ ring: [0, 0, 20, 0, 20, 6, 6, 6, 6, 20, 0, 20], bottom: 0, top: 9 }]);
    expect(corner.first(ray([14, 14, 50], [14, 14, 0]))).toBeNull();
    expect(corner.first(ray([14, 40, 3], [14, 14, 3]))).toBe(0);
    expect(corner.first(ray([3, 14, 50], [3, 14, 0]))).toBe(0);
  });

  it('後ろにあるものや、地面より下のものは選ばない', () => {
    expect(pillars.first(ray([5, 60, 3], [5, 100, 3]))).toBeNull();
    expect(new Pillars([boxAt(0, 0, 10, 8, 20)]).first(ray([5, 50, 10], [5, 0, 10]))).toBeNull();
  });
});

describe('松江の街', () => {
  const pillars = map.buildings.map(({ ring }, i): Pillar => {
    const foot = ground.at(middle(ring));
    return { ring, bottom: foot, top: foot + solids[i]!.height };
  });
  const picker = new Pillars(pillars);
  const camera = new Camera3(map.play, ground);
  camera.resize(1600, 900);

  /** 視線を 0.1 m ずつたどって、最初に入る建物。計算の答え合わせに使う。 */
  function firstAlong({ from, toward }: Ray): number | null {
    const step = 0.1 / Math.hypot(toward.x, toward.y, toward.z);
    const candidates = pillars.map((pillar, i) => ({ ...pillar, i })).filter(({ ring }) => {
      // 視線から遠い建物は、たどる前に外す
      const at = middle(ring);
      const length = Math.hypot(toward.x, toward.y);
      return Math.abs((at.x - from.x) * toward.y - (at.y - from.y) * toward.x) / length < 90;
    });
    for (let t = 0; ; t += step) {
      const point = { x: from.x + toward.x * t, y: from.y + toward.y * t };
      const z = from.z + toward.z * t;
      if (z < 0 || t > 1e5 * step) return null;
      if (z > 60) continue;
      const hit = candidates.find(({ ring, bottom, top }) => z >= bottom && z <= top && isInside(point, ring));
      if (hit) return hit.i;
    }
  }

  it('視線を少しずつたどった答えと合う', () => {
    let hits = 0;
    let misses = 0;
    for (const [x, y, yaw, pitch] of [[1100, 1250, 0.3, 0.8], [1800, 1650, 2.2, 0.5], [760, 1000, 4.1, 0.35], [1500, 1500, 5.3, 1.2]] as const) {
      camera.jumpTo({ x, y, scale: 4.6, yaw, pitch });
      for (let i = 0; i < 12; i++) {
        const sight = camera.ray({ x: 100 + ((i * 577) % 1400), y: 250 + ((i * 311) % 600) });
        const expected = firstAlong(sight);
        const actual = picker.first(sight);
        if (expected === null) misses++;
        else hits++;
        // 壁をかすめる視線は、たどる刻みより薄くしか当たらないので、答え合わせから外す
        if (actual !== expected && isGrazing(sight, pillars[(actual ?? expected)!]!)) continue;
        expect(actual).toBe(expected);
      }
    }
    expect(hits).toBeGreaterThan(15);
    expect(misses).toBeGreaterThan(5);
  });

  it('真上から見れば、どの建物も選べる', () => {
    for (let i = 0; i < map.buildings.length; i += 97) {
      const inner = innerPoint(map.buildings[i]!.ring);
      const found = picker.first({ from: { ...inner, z: 500 }, toward: { x: 0, y: 0, z: -1 } });
      expect(found).not.toBeNull();
      expect(isInside(inner, map.buildings[found!]!.ring)).toBe(true);
    }
  });
});

it('長さを決めて調べると、それより遠くの柱には当たらない', () => {
  const picker = new Pillars([{ ring: [10, -5, 20, -5, 20, 5, 10, 5], bottom: 0, top: 8 }]);
  const ray: Ray = { from: { x: 0, y: 0, z: 2 }, toward: { x: 100, y: 0, z: 0 } };
  expect([picker.first(ray), picker.first(ray, 0.2), picker.first(ray, 0.05)]).toEqual([0, 0, null]);
});

/** 視線が柱の中を通る長さが、0.2 m に満たないか */
function isGrazing({ from, toward }: Ray, { ring, bottom, top }: Pillar): boolean {
  const step = 0.02 / Math.hypot(toward.x, toward.y, toward.z);
  let inside = 0;
  for (let t = Math.max(0, (top - from.z) / toward.z); from.z + toward.z * t >= bottom; t += step) {
    if (isInside({ x: from.x + toward.x * t, y: from.y + toward.y * t }, ring)) inside += 0.02;
  }
  return inside < 0.2;
}

/** 輪の中の1点。くの字の建物では、真ん中が輪の外に出ることがある。 */
function innerPoint(ring: ArrayLike<number>): Point {
  const center = middle(ring);
  if (isInside(center, ring)) return center;
  for (let i = 0; i < ring.length; i += 2) {
    for (const t of [0.1, 0.05, 0.02]) {
      const point = { x: ring[i]! + (center.x - ring[i]!) * t, y: ring[i + 1]! + (center.y - ring[i + 1]!) * t };
      if (isInside(point, ring)) return point;
    }
  }
  throw new Error('中の点が見つかりません');
}
