// 行き先と経由点の選び方、主人公機の移動、現在地の言い表し方を確かめる。

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACILITIES } from '../src/content/matsue.ts';
import { distance, isInside, type Point } from '../src/core/geo.ts';
import { openMap, project, type MapFile } from '../src/core/map-file.ts';
import { bridgesOn, whereabouts } from '../src/core/places.ts';
import { WALK_SPEED, advance, depart, type Robot } from '../src/core/robot.ts';
import { WalkGraph, doublesBack, type Spot } from '../src/core/walk-graph.ts';
import { MATSUE } from '../tools/matsue.ts';

const file = JSON.parse(readFileSync(new URL('../public/maps/matsue.json', import.meta.url), 'utf8')) as MapFile;
const map = openMap(file);
const graph = new WalkGraph(map);

const spotOf = (id: string): Spot => {
  const { lat, lon } = FACILITIES.find((f) => f.id === id)!;
  return graph.nearestNode(project(map.projection, lat, lon));
};
const base = spotOf('base');
const depot = spotOf('depot');
const substation = spotOf('substation');
const labelAt = (text: string): Point => map.labels.find((label) => label.text === text)!;

describe('施設', () => {
  it.each(FACILITIES.map((f) => [f.name, f] as const))('%sは自分の地区の中にあり、道に面している', (_, facility) => {
    const at = project(map.projection, facility.lat, facility.lon);
    expect(isInside(at, map.districts.find((d) => d.id === facility.district)!.ring)).toBe(true);
    expect(distance(at, spotOf(facility.id))).toBeLessThan(40);
  });
});

const roadNear = (point: Point): Spot => graph.nearest(point, 80)!;
/** 宍道湖大橋の湖側の歩道 */
const LAKESIDE = [[35.4676, 133.05186], [35.4671, 133.05201], [35.4665, 133.05215]] as const;

describe('経由点', () => {
  // 松江大橋の西側の歩道は、南詰の交差点とつながっていない。そこを選んでも引き返さないことを確かめる
  it.each(MATSUE.wideBridges)('%sの上なら、西端から東端までどこを選んでも、その橋で大橋川を1度だけ渡る', (bridge) => {
    const { x, y } = labelAt(bridge);
    for (let east = -12; east <= 12; east += 2) {
      const route = graph.through(base, substation, roadNear({ x: x + east, y }))!;
      expect(bridgesOn(map, graph, route).filter((name) => MATSUE.wideBridges.includes(name))).toEqual([bridge]);
      expect(doublesBack(route)).toBe(false);
      expect(route.length).toBeGreaterThanOrEqual(graph.route(base, substation)!.length);
    }
  });

  it.each(LAKESIDE)('宍道湖大橋の湖側の歩道（%f, %f）を選ぶと、湖岸の道に切り替わる', (lat, lon) => {
    const route = graph.through(depot, substation, roadNear(project(map.projection, lat, lon)))!;
    expect(Math.round(route.length)).toBe(1306);
  });
});

describe('道の途中の行き先', () => {
  const sidewalk = roadNear({ x: labelAt('松江大橋').x - 3, y: labelAt('松江大橋').y });

  it('見分けにくい縮尺で途切れた歩道を選んだら、並ぶ車道へまっすぐ行く', () => {
    const direct = graph.route(substation, sidewalk)!;
    const route = graph.toward(substation, sidewalk, 12)!;
    expect(route.length).toBeLessThan(direct.length - 100);
    expect(distance(route.to, sidewalk)).toBeLessThan(5);
  });

  it('近づいて選んだら、選んだ道へ行く', () => {
    for (const [lat, lon] of LAKESIDE) {
      const clicked = roadNear(project(map.projection, lat, lon));
      expect(graph.toward(substation, clicked, 4)!.to).toEqual(clicked);
    }
  });

  it('湖の上など、近くに道のない場所は選べない', () => {
    expect(graph.nearest(labelAt('宍道湖'), 30)).toBeNull();
  });
});

describe('主人公機', () => {
  const route = graph.route(base, substation)!;
  const start: Robot = { spot: base, walk: null };

  it('秒速10 mで進む', () => {
    const robot = advance(graph, depart(start, route), 12);
    expect(robot.walk!.walked).toBeCloseTo(12 * WALK_SPEED);
    expect(WALK_SPEED).toBe(10);
  });

  it('時間を細かく分けて進めても、同じ場所に着く', () => {
    const once = advance(graph, depart(start, route), 40);
    let many = depart(start, route);
    for (let i = 0; i < 2400; i++) many = advance(graph, many, 1 / 60);
    expect(distance(once.spot, many.spot)).toBeLessThan(0.001);
  });

  it('歩いている間は、いつも道の上にいる', () => {
    for (let robot = depart(start, route); robot.walk; robot = advance(graph, robot, 1.7)) {
      expect(distance(robot.spot, graph.nearest(robot.spot, 1)!)).toBeLessThan(0.001);
    }
  });

  it('着いたら止まり、そこから次の行き先へ出発できる', () => {
    const arrived = advance(graph, depart(start, route), route.length / WALK_SPEED + 5);
    expect(arrived).toEqual({ spot: substation, walk: null });
    expect(graph.route(arrived.spot, base)!.length).toBeCloseTo(route.length);
  });

  it('途中で止まっても、その場所から歩き直せる', () => {
    const halfway = advance(graph, depart(start, route), 30);
    const rest = graph.route(halfway.spot, substation)!;
    expect(rest.length).toBeCloseTo(route.length - 30 * WALK_SPEED);
  });
});

describe('現在地', () => {
  it('地区と町名で言い表す', () => {
    expect(whereabouts(map, graph, base)).toMatchObject({ district: '城下地区', town: '末次町', bridge: '' });
    expect(whereabouts(map, graph, substation)).toMatchObject({ district: '白潟・駅前地区', town: '魚町' });
  });

  it('橋の上では橋の名前が分かる', () => {
    expect(whereabouts(map, graph, roadNear(labelAt('松江新大橋'))).bridge).toBe('松江新大橋');
  });
});
