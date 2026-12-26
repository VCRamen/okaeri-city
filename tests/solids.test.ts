// 建物の高さと形、城山の起伏、橋の弧。3Dの街の土台になるデータが、地図と食い違わないことを確かめる。

import { describe, expect, it } from 'vitest';
import { distance, isInside } from '../src/core/geo.ts';
import { openSolids, type SolidsFile } from '../src/core/solids.ts';
import { Bridges } from '../src/view3d/bridges.ts';
import { ground, solids, solidsFile } from './helpers/solids.ts';
import { map, town } from './helpers/town.ts';

const keep = map.labels.find(({ text }) => text === '松江城 天守')!;

describe('建物の高さと形', () => {
  it('地図と同じ版で、すべての建物にある', () => {
    expect(solidsFile.version).toBe(map.version);
    expect(solidsFile.attribution).toBe(map.attribution);
    expect(solids).toHaveLength(map.buildings.length);
  });

  it('どれも、建物としてありえる高さ', () => {
    for (const { form, height } of solids) {
      expect(form).toBeDefined();
      expect(height).toBeGreaterThanOrEqual(2);
      expect(height).toBeLessThanOrEqual(90);
    }
  });

  it('天守は1棟だけで、松江城の場所にある', () => {
    const keeps = solids.flatMap(({ form }, i) => (form === 'keep' ? [i] : []));
    expect(keeps).toHaveLength(1);
    expect(isInside(keep, map.buildings[keeps[0]!]!.ring)).toBe(true);
  });

  it('知らない形式のファイルは、読まずに知らせる', () => {
    expect(() => openSolids({ ...solidsFile, format: 2 } as unknown as SolidsFile)).toThrow('対応していません');
  });
});

describe('城山の起伏', () => {
  it('天守のあたりがいちばん高く、公園の外は平ら', () => {
    expect(ground.at(keep)).toBeGreaterThan(24);
    expect(ground.at(town.base)).toBe(0);
    for (const { ring } of map.districts) for (let i = 0; i < ring.length; i += 2) expect(ground.at({ x: ring[i]!, y: ring[i + 1]! })).toBeLessThan(1);
  });

  it('どこにも段差がない', () => {
    for (let x = ground.left - 20; x < ground.right + 20; x += 13) {
      for (let y = ground.top - 20; y < ground.bottom + 20; y += 13) {
        // 1 m 進むあいだに 1 m より多くは上がらない
        expect(Math.abs(ground.at({ x: x + 1, y }) - ground.at({ x, y }))).toBeLessThan(1);
        expect(Math.abs(ground.at({ x, y: y + 1 }) - ground.at({ x, y }))).toBeLessThan(1);
      }
    }
  });

  it('堀の水面にはかからない', () => {
    for (const [shore, ...islands] of map.water) {
      for (let i = 0; i < shore!.length; i += 2) {
        const point = { x: shore![i]!, y: shore![i + 1]! };
        if (ground.covers(point) && islands.length === 0) expect(ground.at(point)).toBeLessThan(2.5);
      }
    }
  });
});

describe('橋の弧', () => {
  const bridges = new Bridges(map);
  const named = (name: string) => bridges.arches.find(({ roads }) => roads.some(({ road }) => road.bridgeName === name))!;

  it('大橋川と湖にかかる大きな橋は、弧を描く', () => {
    for (const name of ['宍道湖大橋', '松江大橋', '松江新大橋', 'くにびき大橋']) expect(named(name), name).toBeDefined();
  });

  it('たもとは道と同じ高さで、真ん中がいちばん高い', () => {
    for (const arch of bridges.arches) {
      const { from, u, length } = arch;
      const at = (ratio: number) => bridges.heightOn(arch, { x: from.x + u.x * length * ratio, y: from.y + u.y * length * ratio });
      expect(at(0)).toBeCloseTo(0);
      expect(at(1)).toBeCloseTo(0);
      expect(at(0.5)).toBeCloseTo(arch.rise);
      expect(at(0.25)).toBeLessThan(at(0.5));
      expect(arch.rise).toBeLessThanOrEqual(7);
    }
  });

  it('橋の上だけが高く、岸に下りると平ら', () => {
    const { from, u, length, rise } = named('松江大橋');
    expect(bridges.at({ x: from.x + (u.x * length) / 2, y: from.y + (u.y * length) / 2 })).toBeCloseTo(rise, 0);
    expect(bridges.at({ x: from.x - u.x * 20, y: from.y - u.y * 20 })).toBe(0);
    expect(bridges.at(town.base)).toBe(0);
    expect(distance(from, town.base)).toBeGreaterThan(100);
  });
});
