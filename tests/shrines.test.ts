// 神社の参道が、地図の空いている所に収まること。

import { expect, it } from 'vitest';
import { distance, isInside, toSegment } from '../src/core/geo.ts';
import { approachOf } from '../src/view3d/shrines.ts';
import { map, town } from './helpers/town.ts';

const shrines = [...town.trials].filter(([, { name }]) => name.endsWith('神社')).map(([building]) => building);

it.each(shrines)('参道は、社殿から外へ延び、建物にも車道にも重ならない（建物 %i）', (building) => {
  const approach = approachOf(map, town.buildings[building]!.ring)!;
  expect(approach.length).toBeGreaterThanOrEqual(5);
  expect(distance(approach.from, approach.to)).toBeCloseTo(approach.length, 5);
  for (let far = 1; far <= approach.length; far += 0.5) {
    const at = { x: approach.from.x + approach.out.x * far, y: approach.from.y + approach.out.y * far };
    expect(map.buildings.some(({ ring }) => isInside(at, ring))).toBe(false);
    expect(map.roads.some(({ kind, isHidden, nodes }) => kind !== 'path' && !isHidden && nodes.slice(1).some((node, i) => toSegment(at, map.nodes[nodes[i]!]!, map.nodes[node]!).gap < 2))).toBe(false);
  }
});

it('まわりに空きのない建物では、参道を作らない', () => {
  const alone = { ...map, buildings: [], water: [], roads: [], nodes: [] };
  const wall = (x: number, y: number) => ({ ...map.buildings[0]!, ring: [x, y, x + 10, y, x + 10, y + 10, x, y + 10] });
  const packed = { ...alone, buildings: [wall(0, 0), wall(12, 0), wall(-12, 0), wall(0, 12), wall(0, -12)] };
  expect(approachOf(packed, packed.buildings[0]!.ring)).toBeNull();
  expect(approachOf({ ...alone, buildings: [wall(0, 0)] }, wall(0, 0).ring)?.length).toBe(22);
});
