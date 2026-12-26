// 復興した地区を回る保守ロボットが、その地区から出ないこと。

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isInside } from '../src/core/geo.ts';
import { openMap } from '../src/core/map-file.ts';
import { Beat } from '../src/core/patrol.ts';
import { WalkGraph } from '../src/core/walk-graph.ts';

const map = openMap(JSON.parse(readFileSync(new URL('../public/maps/matsue.json', import.meta.url), 'utf8')));
const graph = new WalkGraph(map);

describe('保守ロボットの巡回', () => {
  it.each(map.districts.map((district) => [district.name, district] as const))('%sの中だけを歩き続ける', (_, district) => {
    const beat = new Beat(graph, district);
    for (let robot = 1; robot <= 4; robot++) {
      let spot = beat.startAt(robot);
      let walks = 0;
      for (let i = 0; i < 12; i++) {
        const route = beat.next(spot, robot + 1.37 * i);
        if (!route) continue;
        walks++;
        for (const point of route.points) expect(isInside(point, district.ring)).toBe(true);
        spot = route.to;
      }
      expect(walks).toBeGreaterThan(8);
    }
  });
});
