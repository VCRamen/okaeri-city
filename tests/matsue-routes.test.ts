// 松江の地図ファイルで計算した経路が、配置案（docs/MATSUE_LAYOUT.md 第4節）の距離と合い、
// 企画書（docs/history/GAME_DESIGN_v0.4.md 第4節）の4つの道順で、部品の入荷を待たずに両方の地区を直しきれるかを確かめる。

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACILITIES, RECORDS, SUPPLIES } from '../src/content/matsue.ts';
import { openMap, project, type MapFile } from '../src/core/map-file.ts';
import { begin, canConnect, connect, isRestored, obstacleTo, powerOf, repair, take, type Progress } from '../src/core/progress.ts';
import { WalkGraph, type Route, type Spot } from '../src/core/walk-graph.ts';

const file = JSON.parse(readFileSync(new URL('../public/maps/matsue.json', import.meta.url), 'utf8')) as MapFile;
const map = openMap(file);
const graph = new WalkGraph(map);

const at = (lat: number, lon: number): Spot => graph.nearestNode(project(map.projection, lat, lon));
const lakeSide = at(35.46748, 133.0519); // 宍道湖大橋の湖側の歩道
const townSide = at(35.4653, 133.0529); // 宍道湖大橋の街側の歩道

/** 施設、資材、街の記録と、通る歩道の位置 */
const places = new Map<string, Spot>([
  ...[...FACILITIES, ...SUPPLIES, ...RECORDS].map(({ id, lat, lon }) => [id, at(lat, lon)] as const),
  ['lakeSide', lakeSide],
]);
const [A, B, C, D, E, F] = FACILITIES.map(({ id }) => places.get(id)!) as [Spot, Spot, Spot, Spot, Spot, Spot];
const [chidori, lantern] = RECORDS.map(({ id }) => places.get(id)!) as [Spot, Spot];

const walk = (...stops: Spot[]): Route[] => stops.slice(1).map((to, i) => graph.route(stops[i]!, to)!);
const length = (...stops: Spot[]) => walk(...stops).reduce((sum, route) => sum + route.length, 0);
const bridgesOn = (route: Route) => new Set(route.edges.map((e) => map.roads[graph.edges[e]!.road]!.bridgeName).filter(Boolean));

describe('松江の徒歩経路', () => {
  it.each([
    ['A → B', [A, B], 513],
    ['B → C', [B, C], 493],
    ['B → 千鳥橋 → C', [B, chidori, C], 834],
    ['D → E', [D, E], 669],
    ['D → F', [D, F], 1033],
    ['E → F', [E, F], 551],
    ['B → D 松江大橋を渡る', [B, D], 811],
    ['B → D 宍道湖大橋から湖岸の道', [B, lakeSide, D], 1306],
    ['B → D 宍道湖大橋から街側の歩道', [B, townSide, D], 1124],
  ])('%s', (_, stops, expected) => {
    expect(Math.abs(length(...stops) - expected)).toBeLessThan(1);
  });

  it('配電所へは、松江大橋と湖岸の道のどちらからも着ける', () => {
    const direct = graph.route(B, D)!;
    expect(bridgesOn(direct)).toContain('松江大橋');

    const lakeside = graph.route(B, D, lakeSide)!;
    expect(bridgesOn(lakeside)).toContain('宍道湖大橋');
    expect(Math.min(...lakeside.points.map((p) => Math.hypot(p.x - lantern.x, p.y - lantern.y)))).toBeLessThan(5);
  });

  it('大橋川の対岸へは、4つの橋のどれかを渡らないと着けない', () => {
    const crossings = ['宍道湖大橋', '松江大橋', '松江新大橋', 'くにびき大橋'];
    const roads = map.roads.map((road) => ({ ...road, isWalkable: road.isWalkable && !crossings.includes(road.bridgeName) }));
    const cut = new WalkGraph({ nodes: map.nodes, roads });
    const from = cut.nearestNode(B);
    expect(cut.route(from, cut.nearestNode(C))).not.toBeNull();
    for (const facility of [D, E, F]) expect(cut.route(from, cut.nearestNode(facility))).toBeNull();
  });

  it('すべての歩ける道へ、起動基地から着ける', () => {
    const lost = graph.edges.filter((edge, index) => !graph.route(A, { ...map.nodes[edge.a]!, edge: index, along: 0 }));
    expect(lost).toEqual([]);
  });
});

/** 施設の前に着いて、接続元からの最短の道で電気を送り、直す。 */
function fix(progress: Progress, id: string, now = 0): Progress {
  const { source } = FACILITIES.find((facility) => facility.id === id)!;
  return repair(source ? connect(progress, id, graph.route(places.get(source)!, places.get(id)!)!) : progress, id, now);
}

/** 一度も入荷を受け取らず、街の記録も読まずに、両方の地区を直し終えたか */
function expectWhole(progress: Progress): void {
  for (const { id } of map.districts) expect(isRestored(progress, id)).toBe(true);
  expect(progress.restored.size).toBe(2);
  expect([...progress.status.values()].map(({ made }) => made)).toEqual([0, 0, 0, 0, 0, 0]);
  expect(progress.found).toEqual([]);
  expect(progress.parts).toBe(0);
  expect(powerOf(progress)).toEqual({ used: 5, supply: 6 });
}

describe('部品の入荷を止めたままの完走', () => {
  // 立ち寄る順と、そこを発つときの部品の残り。資材の場所では拾い、施設では電気を送って直す
  it.each([
    ['城下地区を先に完成', 4487, ['castle', 'station'],
      'park 1, kitasomon 3, ohashi 5, substation 2, workshop 0, kitatera 2, terrsa 4, station 0'],
    ['城下地区を先に完成し、湖岸の道で対岸へ', 5199, ['castle', 'station'],
      'park 1, kitasomon 3, lakeSide 3, lantern 3, substation 0, ohashi 2, workshop 0, kitatera 2, terrsa 4, station 0'],
    ['白潟・駅前地区を先に完成', 5435, ['station', 'castle'],
      'ohashi 5, substation 2, workshop 0, kitatera 2, terrsa 4, station 0, kitasomon 2, park 0'],
    ['駅時計を最優先', 5567, ['station', 'castle'],
      'ohashi 5, substation 2, terrsa 4, station 0, kitatera 2, workshop 0, kitasomon 2, park 0'],
  ])('%s（%i m）', (_, expected, order, stops) => {
    let progress = begin(FACILITIES, SUPPLIES);
    let here = A;
    let walked = 0;
    for (const stop of `base 5, depot 3, ${stops}`.split(', ')) {
      const [id, left] = stop.split(' ') as [string, string];
      walked += graph.route(here, places.get(id)!)!.length;
      here = places.get(id)!;
      progress = progress.status.has(id) ? fix(progress, id) : take(progress, id);
      expect(progress.status.get(id)?.state ?? 'running').toBe('running');
      expect(`${id} ${progress.parts}`).toBe(`${id} ${left}`);
    }
    expect(Math.abs(walked - expected)).toBeLessThan(1);
    expect([...progress.restored.keys()]).toEqual(order);
    expectWhole(progress);
  });

  it('どの順に直しても、電力が足りなくなることはなく、資材を拾えば両方の地区を直しきれる', () => {
    let finished = 0;
    const visit = (progress: Progress): void => {
      const next = FACILITIES.filter(({ id }) => progress.status.get(id)!.state === 'powered' || canConnect(progress, id));
      if (next.length === 0) {
        finished++;
        return expectWhole(progress);
      }
      for (const { id } of next) {
        expect(obstacleTo(progress, id)).toBeNull();
        visit(fix(progress, id));
      }
    };
    visit(SUPPLIES.reduce((progress, { id }) => take(progress, id), begin(FACILITIES, SUPPLIES)));
    // 起動基地と回収所のあとは、公園の入る順が4通り、工房と駅の順が2通り
    expect(finished).toBe(8);
  });
});
