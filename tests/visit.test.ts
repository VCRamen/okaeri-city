// ロボットが、選んだ建物の前まで歩けるかを、松江の全棟で確かめる。

import { describe, expect, it } from 'vitest';
import { crosses, distance, type Point } from '../src/core/geo.ts';
import { advance, depart, WALK_SPEED } from '../src/core/robot.ts';
import { WalkGraph, type Route, type Spot } from '../src/core/walk-graph.ts';
import { base, buildings, map, town } from './helpers/town.ts';

const graph = new WalkGraph(map);
const home = graph.nearestNode(base);
const all = [...buildings.keys()];
const never = () => false;
const always = () => true;
const roadOf = (spot: Spot) => graph.edges[spot.edge]!.road;
/** 道の上を歩かずに、横の道へ渡って始まる経路か */
const startsAside = ({ points, from }: Route) => {
  const edge = graph.edges[from.edge]!;
  const [a, b] = [graph.nodes[edge.a]!, graph.nodes[edge.b]!];
  return distance(a, points[1]!) + distance(points[1]!, b) > edge.length + 1e-6;
};

describe('建物の前まで歩く', () => {
  it('3,866棟のどれにも、60 m以内に、起動基地から歩いて来られる道がある', () => {
    const reached = graph.distances(home);
    const far = all.filter((building) => {
      const spot = graph.nearest(town.centerOf(building), 60);
      return !spot || reached[graph.edges[spot.edge]!.a] === Infinity;
    });
    expect(all).toHaveLength(3866);
    expect(far).toEqual([]);
  });

  it('いちばん近い道が大きな回り道になるなら、少し離れた道に立つ', () => {
    const [first, , third] = town.starters as [number, number, number];
    const from = graph.visit(home, town.centerOf(first), 150, never)!.to;
    const goal = town.centerOf(third);
    const front = graph.nearest(goal, 150)!;
    const route = graph.visit(from, goal, 150, never)!;
    // 向かいの建物の前の車道は、公園の歩道とつながっていない
    expect(graph.route(from, front)!.length).toBeGreaterThan(300);
    expect(route.length).toBeLessThan(30);
    expect(distance(route.to, goal) - distance(front, goal)).toBeLessThan(15);
  });

  it('立つ場所は、いちばん近い道から15 m以内で、そこへの最短の経路になる', () => {
    let from = home;
    for (const building of [...town.chain].filter((_, i) => i % 40 === 0)) {
      const goal = town.centerOf(building);
      const front = graph.nearest(goal, 150)!;
      const route = graph.visit(from, goal, 150, never)!;
      expect(route.from).toEqual(from);
      expect(distance(route.to, goal) - distance(front, goal)).toBeLessThanOrEqual(15);
      expect(route.length).toBeCloseTo(graph.route(from, route.to)!.length, 6);
      expect(route.length).toBeLessThanOrEqual(graph.route(from, front)!.length + 1e-6);
      from = route.to;
    }
  });

  it('そばに道のない所へは行けない', () => {
    expect(graph.visit(home, { x: base.x, y: base.y + 700 }, 60, always)).toBeNull();
  });
});

describe('横の道へ渡ってから歩く', () => {
  // 公園の歩道は、すぐ横の車道と、東の端でしかつながっていない
  const park = town.starters.map((building) => graph.visit(home, town.centerOf(building), 150, never)!.to).find((spot) => map.roads[roadOf(spot)]!.kind === 'path')!;
  const hall = town.centerOf(2);

  it('大回りになるときは、すぐ横の道へ渡って短くする', () => {
    const around = graph.visit(park, hall, 150, never)!;
    const across = graph.visit(park, hall, 150, always)!;
    expect(around.length).toBeGreaterThan(300);
    expect(across.length).toBeLessThan(150);
    expect(startsAside(around)).toBe(false);
    expect(startsAside(across)).toBe(true);
    expect(distance(across.points[0]!, across.points[1]!)).toBeLessThanOrEqual(12);
    expect(across.from).toEqual(park);
  });

  it('渡れないと言われたら、道だけを歩く', () => {
    const asked: [Point, Point][] = [];
    const route = graph.visit(park, hall, 150, (a, b) => {
      asked.push([a, b]);
      return false;
    })!;
    expect(asked.length).toBeGreaterThan(0);
    expect(route).toEqual(graph.visit(park, hall, 150, never));
  });

  it('近い建物へは、渡らずに道を歩く', () => {
    for (const building of town.starters) {
      const goal = town.centerOf(building);
      const plain = graph.visit(park, goal, 150, never)!;
      if (plain.length < 60) expect(graph.visit(park, goal, 150, always)).toEqual(plain);
    }
  });

  it('歩いている間、位置が飛ばず、最後は建物の前の道に立つ', () => {
    const route = graph.visit(park, hall, 150, always)!;
    expect(route.reached).toHaveLength(route.points.length);
    expect(route.edges).toHaveLength(route.points.length - 1);
    expect(route.reached.at(-1)).toBeCloseTo(route.length, 6);
    let robot = depart({ spot: park, walk: null }, route);
    for (let step = 0; robot.walk && step < 10000; step++) {
      const { spot } = robot;
      robot = advance(graph, robot, 1 / 60);
      expect(distance(spot, robot.spot)).toBeLessThanOrEqual(WALK_SPEED / 60 + 1e-6);
      const { along, edge } = robot.spot;
      expect(along).toBeGreaterThanOrEqual(0);
      expect(along).toBeLessThanOrEqual(graph.edges[edge]!.length);
    }
    expect(robot.walk).toBeNull();
    expect(distance(graph.nearest(robot.spot, 1)!, robot.spot)).toBeCloseTo(0, 6);
    expect(distance(robot.spot, hall)).toBeLessThan(60);
  });

  it('渡っている途中で行き先を変えても、その場から続きを歩ける', () => {
    const robot = advance(graph, depart({ spot: park, walk: null }, graph.visit(park, hall, 150, always)!), 0.4);
    for (const building of town.starters) {
      const route = graph.visit(robot.spot, town.centerOf(building), 150, always)!;
      expect(route.points[0]).toEqual({ x: robot.spot.x, y: robot.spot.y });
      expect(route.reached.at(-1)).toBeCloseTo(route.length, 6);
    }
  });
});

describe('線と輪の交わり', () => {
  const square = [0, 0, 10, 0, 10, 10, 0, 10];

  it('縁をまたぐ線だけを、交わると数える', () => {
    expect(crosses({ x: -5, y: 5 }, { x: 5, y: 5 }, square)).toBe(true);
    expect(crosses({ x: -5, y: 5 }, { x: 15, y: 5 }, square)).toBe(true);
    expect(crosses({ x: 2, y: 2 }, { x: 8, y: 8 }, square)).toBe(false);
    expect(crosses({ x: -5, y: 5 }, { x: -1, y: 5 }, square)).toBe(false);
    expect(crosses({ x: -5, y: -5 }, { x: -5, y: 15 }, square)).toBe(false);
  });
});
