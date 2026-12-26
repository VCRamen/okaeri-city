// 道の灯の決まり。城山を越えて松江城へ届くこと、建物を直さずにどこまでも延ばせないことを確かめる。

import { describe, expect, it } from 'vitest';
import { LAMP_CHAIN, LAMP_LENGTH, LAMP_WP, canLight, planLamps } from '../src/core/lamp-roads.ts';
import { Play } from '../src/core/play.ts';
import { fromText, toText } from '../src/core/save.ts';
import { asleep, rebuild, toLight, wake, type Territory } from '../src/core/territory.ts';
import { WalkGraph } from '../src/core/walk-graph.ts';
import { distance } from '../src/core/geo.ts';
import { map, town } from './helpers/town.ts';

const graph = new WalkGraph(map);
const castle = town.find('way/299654325')!;
const plan = (territory: Territory, target: Parameters<typeof planLamps>[4] = castle) => planLamps(town, graph, map.roads, territory, target);
/** 届く距離が reach で、天守のほかの、建物づたいに届く建物を全部直した街 */
const spread = (reach: number, usesBridges = true) =>
  rebuild(town, { isAwake: true, reach, parts: 0, repaired: [...town.chainAt(reach, usesBridges)].filter((building) => building !== castle), taken: [] });
const start = (territory: Territory, wp = 0) => new Play(town, {}, { territory, robot: town.base, jobs: new Map(), savedAt: 0, power: { wp, at: 0 } }, () => 0);

describe('道の灯', () => {
  it.each([30, 45])('届く距離が%i mでも、松江城まで続けて延ばせる', (reach) => {
    let territory = spread(reach);
    expect(territory.open.has(castle)).toBe(false);
    const first = plan(territory)!;
    expect(first.hops).toBeLessThanOrEqual(LAMP_CHAIN);
    expect(first.isInReach).toBe(true);
    const play = start(territory);
    for (let i = 0; i < first.hops; i++) {
      const { road } = plan(play.territory)!;
      expect(road.length).toBeLessThanOrEqual(LAMP_LENGTH + 1);
      expect(play.completeLamp(road)).toBeNull();
      play.lampJob(road).puzzle.finish();
      // 解き終えるまでは、部品も作業力も時計も使わない
      expect(play.completeLamp(road)!.found).toBe(0);
    }
    territory = play.territory;
    expect(territory.lamps).toHaveLength(first.hops);
    expect(territory.open.has(castle)).toBe(true);
    expect(territory.taken).toEqual(spread(reach).taken);
    expect(toLight(town, territory, castle)).toBeLessThanOrEqual(reach);
  });

  it('届く距離を60 mまで延ばすと、城山の中の建物づたいでも、松江城に届く', () => {
    expect(town.chainAt(60).has(castle)).toBe(true);
  });

  it('明かりの届いている所から始まり、つながった道をたどる', () => {
    const territory = spread(30);
    const { road } = plan(territory)!;
    const begin = road.corners[0]!;
    expect(Math.min(...[...territory.repaired].filter((building) => distance(town.centerOf(building), begin) < 150).map((building) => town.gapTo(building, begin)))).toBeLessThanOrEqual(30);
    for (const point of road.line) expect(graph.nearest(point, 0.3)).not.toBeNull();
    expect(canLight(town, territory, road)).toBe(true);
  });

  it('前の道は明るいのに壁まで届いていない建物にも、道の灯で届く', () => {
    let count = 0;
    for (const building of [...town.buildings.keys()].filter((_, i) => i % 5 === 0)) {
      const door = graph.nearest(town.centerOf(building), 150);
      if (!door || town.gapTo(building, door) > 29) continue;
      // 前の道には明かりが届き、目あての建物の壁には届かない1棟だけを直す
      const lit = town.at(door, 29, (other) => other !== building && town.gapBetween(building, other) > 31);
      if (lit === null) continue;
      const territory = rebuild(town, { isAwake: true, reach: 30, parts: 0, repaired: [lit], taken: [] });
      if (territory.open.has(building)) continue;
      const next = plan(territory, building);
      // 道がそこで途切れていて、離れた所から延ばせないものは除く
      if (!next) continue;
      count++;
      expect(next.isInReach).toBe(true);
      // 道がぐるりと回っていると、2本かかることもある。言ったとおりの本数で届くこと
      let lamps = [next.road];
      const after = () => rebuild(town, { isAwake: true, reach: 30, parts: 0, repaired: [lit], taken: [], lamps });
      expect(canLight(town, territory, next.road)).toBe(true);
      for (let i = 1; i < next.hops; i++) {
        const { road } = plan(after(), building)!;
        expect(canLight(town, after(), road)).toBe(true);
        lamps = [...lamps, road];
      }
      expect(after().open.has(building)).toBe(true);
    }
    expect(count).toBeGreaterThan(20);
  });

  it('街灯を直していない橋は渡らない', () => {
    const territory = spread(30, false);
    const across = [...town.chain].filter((building) => !town.chainByLand.has(building));
    for (const building of across.filter((_, i) => i % 40 === 0)) {
      const next = plan(territory, building);
      if (!next) continue;
      for (const crossing of town.crossings) expect(next.road.line.some((point) => distance(point, crossing.center) < 2)).toBe(false);
    }
  });

  it('建物を直さずに、決まった本数より先へは延ばせない', () => {
    // 起動基地を動かしただけの街から、遠くの建物へ延ばし続ける
    const play = start(wake(town, asleep(town)), 1e6);
    const far = [...town.buildings.keys()].filter((building) => distance(town.centerOf(building), town.base) > 500 && distance(town.centerOf(building), town.base) < 620);
    let count = 0;
    for (const building of far) {
      for (let i = 0; i < 9; i++) {
        const next = plan(play.territory, building);
        if (!next) break;
        play.lampJob(next.road).puzzle.finish();
        if (!play.completeLamp(next.road)) throw new Error('延ばせない道を勧めた');
        count++;
        expect(distance(next.road.corners.at(-1)!, town.base)).toBeLessThan(100 + LAMP_CHAIN * LAMP_LENGTH + 1);
      }
      if (count > 12) break;
    }
    expect(count).toBeGreaterThan(1);
    expect(play.territory.repaired.size).toBe(0);
    // 490棟を1つずつ調べるので、ほかのテストと同時に走ると30秒を超えることがある
  }, 120_000);

  it('延ばした先の建物を直すと、そこからまた延ばせる', () => {
    const play = start(spread(30));
    const open = [...town.buildings.keys()].find((building) => plan(play.territory, building)?.hops === 1)!;
    const { road } = plan(play.territory, open)!;
    play.lampJob(road).puzzle.finish();
    play.completeLamp(road);
    expect(play.isOpen(open)).toBe(true);
  });

  it('仲間に頼むか、部品ですぐ直せる。手で直すと作業力がふえ、部品は見つからない', () => {
    const asked = start(spread(30), LAMP_WP);
    const { road } = plan(asked.territory)!;
    expect(asked.askLamp(road)).not.toBeNull();
    expect(Math.floor(asked.countWp())).toBe(0);
    expect(asked.askLamp(road)).toBeNull();

    const paid = start({ ...spread(30), parts: 3 });
    expect(paid.finishLamp(road)).toBe(true);
    expect(paid.completeLamp(road)!.wp).toBe(0);
    expect(paid.territory.parts).toBe(0);

    const own = start(spread(30));
    expect(own.lampHandWp(road)).toBe(10);
    own.lampJob(road).puzzle.finish();
    expect(own.completeLamp(road)!.wp).toBeCloseTo(10);
    expect(own.territory.parts).toBe(0);
  });

  it('直した道の灯と、解きかけの街灯が、保存しても残る', () => {
    const play = start({ ...spread(30), parts: 5 });
    const { road } = plan(play.territory)!;
    play.lampJob(road).puzzle.finish();
    play.completeLamp(road);
    const { road: next } = plan(play.territory)!;
    play.easeLamp(next);
    const text = toText(town, 'test', play.progress(town.base, 0));
    const read = fromText(town, text)!;
    expect(read.territory.lamps.map(({ id, corners }) => [id, corners])).toEqual(play.territory.lamps.map(({ id, corners }) => [id, corners]));
    expect([...read.territory.open].sort()).toEqual([...play.territory.open].sort());
    const again = new Play(town, {}, read, () => 0);
    expect(plan(again.territory)!.road.id).toBe(next.id);
    expect(again.lampPrice(next)).toBe(2);
  });
});
