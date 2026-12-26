// 歩ける道のつながりと、最短経路の計算。

import { distance, toSegment, type Point } from './geo.ts';
import type { CityMap } from './map-file.ts';

/** 道の上の位置。edge の始点から along メートル進んだところ。 */
export interface Spot extends Point {
  readonly edge: number;
  readonly along: number;
}

/** 頂点と頂点を結ぶ、まっすぐな区間。 */
interface Edge {
  readonly a: number;
  readonly b: number;
  readonly length: number;
  /** CityMap.roads の番号 */
  readonly road: number;
  readonly isBridge: boolean;
}

export interface Route {
  readonly from: Spot;
  readonly to: Spot;
  /** 遠回りして通る位置。最短の経路なら null。 */
  readonly via: Spot | null;
  /** 通る点。始点と終点を含む。 */
  readonly points: readonly Point[];
  /** edges[i] は、points[i] から points[i + 1] までの区間の番号。 */
  readonly edges: readonly number[];
  /** reached[i] は、始点から points[i] までの距離。 */
  readonly reached: readonly number[];
  readonly length: number;
}

/** 車道と、それに沿う歩道との間隔（m） */
const BESIDE = 12;
/** 歩道へ行くのに、並ぶ車道へ行くよりこれだけ長く（m）なるなら、車道のほうへ行く。 */
const ROUNDABOUT = 50;
/** 建物へ行くとき、いちばん近い道より、これだけ離れた道（m）までなら前に立ったことにする。 */
const ASIDE = 15;
/** 建物から1 m離れて立つのを、何m余分に歩くのと同じとみなすか */
const ASIDE_COST = 3;
/** 歩き始めに、すぐ横の別の道へ渡れる幅（m） */
const STEP = 12;
/** 渡ることを考える、道のりの長さ（m）と、渡るなら短くなっていてほしい長さ（m） */
const LONG_WALK = 60;
const WORTH_CROSSING = 20;
/** 明かりの届いている所を、道に沿って探す間隔（m） */
const LOOK = 4;
/** 向きの差がこれより小さい道を、並んでいるとみなす（25度の余弦）。 */
const PARALLEL = 0.906;

export class WalkGraph {
  readonly nodes: readonly Point[];
  readonly edges: readonly Edge[];
  /** 頂点ごとの、そこから出る区間の番号 */
  private readonly exits: readonly number[][];

  constructor(map: Pick<CityMap, 'nodes' | 'roads'>) {
    const edges: Edge[] = [];
    const exits: number[][] = map.nodes.map(() => []);
    map.roads.forEach((road, roadIndex) => {
      if (!road.isWalkable) return;
      for (let i = 1; i < road.nodes.length; i++) {
        const a = road.nodes[i - 1]!;
        const b = road.nodes[i]!;
        exits[a]!.push(edges.length);
        exits[b]!.push(edges.length);
        edges.push({ a, b, length: distance(map.nodes[a]!, map.nodes[b]!), road: roadIndex, isBridge: road.isBridge });
      }
    });
    this.nodes = map.nodes;
    this.edges = edges;
    this.exits = exits;
  }

  /** 点にいちばん近い、道の上の位置。within メートル以内になければ null。 */
  nearest(point: Point, within: number): Spot | null {
    return this.spotsNear(point, within, () => true)[0] ?? null;
  }

  /** いちばん近い道の頂点。施設の位置は、配置案と同じくこの点に合わせる。 */
  nearestNode(point: Point): Spot {
    let best = -1;
    this.nodes.forEach((node, index) => {
      if (this.exits[index]!.length === 0) return;
      if (best < 0 || distance(node, point) < distance(this.nodes[best]!, point)) best = index;
    });
    return this.spotAtNode(best);
  }

  /** 歩ける道の頂点の番号 */
  get walkableNodes(): number[] {
    return [...this.exits.keys()].filter((node) => this.exits[node]!.length > 0);
  }

  spotAtNode(node: number): Spot {
    const edge = this.exits[node]![0]!;
    const { a, length } = this.edges[edge]!;
    return { ...this.nodes[node]!, edge, along: a === node ? 0 : length };
  }

  /** from から各頂点までの道のり。つながっていない頂点は Infinity。 */
  distances(from: Spot): Float64Array {
    return this.explore(from, () => false).cost;
  }

  /** 最短の経路。via を渡すと、そこを通る最短の経路。つながっていなければ null。 */
  route(from: Spot, to: Spot, via?: Spot): Route | null {
    if (!via) return this.shortest(from, to);
    const first = this.shortest(from, via);
    const second = this.shortest(via, to);
    if (!first || !second) return null;
    return {
      from,
      to,
      via,
      points: [...first.points, ...second.points.slice(1)],
      edges: [...first.edges, ...second.edges],
      reached: [...first.reached, ...second.reached.slice(1).map((d) => d + first.length)],
      length: first.length + second.length,
    };
  }

  /**
   * to へ行く経路。歩道は交差点とつながっていないことがある。そのせいで大きく回り込むことになるなら、
   * within メートル以内に並ぶ道へ行く。
   */
  toward(from: Spot, to: Spot, within: number): Route | null {
    const routes = [to, ...this.beside(to, within)].map((spot) => this.route(from, spot)).filter((route) => route !== null);
    const least = Math.min(...routes.map((route) => route.length));
    return routes.find((route) => route.length <= least + ROUNDABOUT) ?? null;
  }

  /**
   * 建物の前まで行く経路。point は建物の真ん中。公園の歩道のように、並ぶ車道とつながっていない所に立っていて大回りになるときは、
   * すぐ横の道へ渡ってから行く。canCross は、その間を歩いて渡れるか。within メートル以内に道がないか、道がつながっていなければ null。
   */
  visit(from: Spot, point: Point, within: number, canCross: (a: Point, b: Point) => boolean): Route | null {
    let best = this.front(from, point, within);
    if (!best || best.length < LONG_WALK) return best;
    const own = this.edges[from.edge]!;
    if (own.isBridge) return best;
    for (const start of this.spotsNear(from, STEP, (edge) => edge.road !== own.road && !edge.isBridge)) {
      const route = this.front(start, point, within);
      const gap = distance(from, start);
      if (!route || gap + route.length > best.length - WORTH_CROSSING || !canCross(from, start)) continue;
      best = {
        ...route,
        from,
        points: [{ x: from.x, y: from.y }, ...route.points],
        edges: [from.edge, ...route.edges],
        reached: [0, ...route.reached.map((walked) => gap + walked)],
        length: gap + route.length,
      };
    }
    return best;
  }

  /** 建物の前までの、道だけを通る経路。すぐ前の道が、大きく回り込まないと着けない道なら、少し離れた別の道に立つ。 */
  private front(from: Spot, point: Point, within: number): Route | null {
    const { cost } = this.explore(from, () => false);
    let best: Spot | null = null;
    let least = Infinity;
    let nearest = Infinity;
    for (const spot of this.spotsNear(point, within, () => true)) {
      const { a, b, length } = this.edges[spot.edge]!;
      const walk = spot.edge === from.edge ? Math.abs(spot.along - from.along) : Math.min(cost[a]! + spot.along, cost[b]! + length - spot.along);
      if (walk === Infinity) continue;
      nearest = Math.min(nearest, distance(spot, point));
      const aside = distance(spot, point) - nearest;
      if (aside > ASIDE) break;
      if (walk + aside * ASIDE_COST < least) [best, least] = [spot, walk + aside * ASIDE_COST];
    }
    return best && this.shortest(from, best);
  }

  /** via を通る経路。その道が途切れていて引き返すことになるなら、並ぶ道を通る。 */
  through(from: Spot, to: Spot, via: Spot): Route | null {
    const routes = [via, ...this.beside(via, BESIDE)].map((spot) => this.route(from, to, spot)).filter((route) => route !== null);
    const least = Math.min(...routes.map((route) => route.length));
    return routes.find((route) => !doublesBack(route)) ?? routes.find((route) => route.length === least) ?? null;
  }

  /**
   * 明かりの届いている所（isLit）から to までの、道のりがいちばん短い経路。canUse は、通れる道（CityMap.roads の番号）か。
   * within メートルより遠いか、道がつながっていないか、to にもう明かりが届いていれば null。
   */
  fromNearest(to: Spot, isLit: (point: Point) => boolean, canUse: (road: number) => boolean, within: number): Route | null {
    if (isLit(to)) return null;
    const cost = new Float64Array(this.nodes.length).fill(Infinity);
    /** その頂点から to へ戻るときに通る区間。to のある区間へ、じかに戻るなら -1。 */
    const back = new Int32Array(this.nodes.length).fill(-1);
    const queue = new Queue();
    let least = within;
    let found: { spot: Spot; node: number | null } | null = null;
    /** 区間を start から end へたどり、明かりの届いている所があれば覚える。 */
    const look = (index: number, start: number, end: number, before: number, node: number | null) => {
      const { a, b, length } = this.edges[index]!;
      const [from, until] = [this.nodes[a]!, this.nodes[b]!];
      const far = Math.abs(end - start);
      for (let walked = 0; walked <= far; walked = walked === far ? Infinity : Math.min(far, walked + LOOK)) {
        if (before + walked >= least) return;
        const along = start + Math.sign(end - start) * walked;
        const ratio = length > 0 ? along / length : 0;
        const point = { x: from.x + (until.x - from.x) * ratio, y: from.y + (until.y - from.y) * ratio };
        if (!isLit(point)) continue;
        least = before + walked;
        found = { spot: { ...point, edge: index, along }, node };
        return;
      }
    };
    const visit = (node: number, total: number, edge: number) => {
      if (total >= cost[node]!) return;
      cost[node] = total;
      back[node] = edge;
      queue.push(node, total);
    };
    const own = this.edges[to.edge]!;
    look(to.edge, to.along, 0, 0, null);
    look(to.edge, to.along, own.length, 0, null);
    visit(own.a, to.along, -1);
    visit(own.b, own.length - to.along, -1);
    for (let node = queue.pop(); node >= 0 && cost[node]! < least; node = queue.pop()) {
      for (const index of this.exits[node]!) {
        const edge = this.edges[index]!;
        if (!canUse(edge.road)) continue;
        const isFromA = edge.a === node;
        look(index, isFromA ? 0 : edge.length, isFromA ? edge.length : 0, cost[node]!, node);
        visit(isFromA ? edge.b : edge.a, cost[node]! + edge.length, index);
      }
    }
    if (!found) return null;
    const { spot, node: first } = found as { spot: Spot; node: number | null };
    const nodes: number[] = [];
    const edges: number[] = [];
    for (let node = first; node !== null; ) {
      nodes.push(node);
      const index = back[node]!;
      if (index < 0) break;
      edges.push(index);
      node = this.edges[index]!.a === node ? this.edges[index]!.b : this.edges[index]!.a;
    }
    return this.trace(spot, to, nodes, edges);
  }

  /** 経路の始点から walked メートル進んだ位置。 */
  spotOn(route: Route, walked: number): Spot {
    if (walked >= route.length) return route.to;
    let i = 1;
    while (route.reached[i]! <= walked) i++;
    const a = route.points[i - 1]!;
    const b = route.points[i]!;
    const start = route.reached[i - 1]!;
    const ratio = (walked - start) / (route.reached[i]! - start);
    const x = a.x + (b.x - a.x) * ratio;
    const y = a.y + (b.y - a.y) * ratio;
    const edge = route.edges[i - 1]!;
    // 横の道へ渡っている間は、渡る前の道にいることにする
    const { a: first, length } = this.edges[edge]!;
    return { x, y, edge, along: Math.min(length, distance(this.nodes[first]!, { x, y })) };
  }

  /** 同じ向きに並ぶ道の上の位置。車道に沿う歩道や、歩道に沿う車道が入る。近い順。 */
  private beside(spot: Spot, within: number): Spot[] {
    const own = this.edges[spot.edge]!;
    const { x, y } = this.direction(own);
    return this.spotsNear(spot, Math.min(within, BESIDE), (edge) => {
      if (edge.road === own.road) return false;
      const other = this.direction(edge);
      return Math.abs(x * other.x + y * other.y) > PARALLEL;
    });
  }

  private direction({ a, b, length }: Edge): Point {
    const [from, to] = [this.nodes[a]!, this.nodes[b]!];
    return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  }

  /** 使える道ごとに、点にいちばん近い位置を求め、近い順に返す。 */
  private spotsNear(point: Point, within: number, canUse: (edge: Edge) => boolean): Spot[] {
    const byRoad = new Map<number, { spot: Spot; gap: number }>();
    this.edges.forEach((edge, index) => {
      const a = this.nodes[edge.a]!;
      const b = this.nodes[edge.b]!;
      const { gap, ratio } = toSegment(point, a, b);
      if (gap > within || gap >= (byRoad.get(edge.road)?.gap ?? Infinity) || !canUse(edge)) return;
      byRoad.set(edge.road, { spot: { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio, edge: index, along: edge.length * ratio }, gap });
    });
    return [...byRoad.values()].sort((a, b) => a.gap - b.gap).map(({ spot }) => spot);
  }

  /** from に近い頂点から順に、そこまでの道のりを求める。isDone が真になったら打ち切る。 */
  private explore(from: Spot, isDone: (cost: Float64Array, node: number) => boolean): { cost: Float64Array; came: Int32Array } {
    const start = this.edges[from.edge]!;
    const cost = new Float64Array(this.nodes.length).fill(Infinity);
    /** その頂点へ来たときに通った区間 */
    const came = new Int32Array(this.nodes.length).fill(-1);
    const queue = new Queue();
    const visit = (node: number, total: number, edge: number) => {
      if (total >= cost[node]!) return;
      cost[node] = total;
      came[node] = edge;
      queue.push(node, total);
    };
    visit(start.a, from.along, from.edge);
    visit(start.b, start.length - from.along, from.edge);
    for (let node = queue.pop(); node >= 0 && !isDone(cost, node); node = queue.pop()) {
      for (const index of this.exits[node]!) {
        const edge = this.edges[index]!;
        visit(edge.a === node ? edge.b : edge.a, cost[node]! + edge.length, index);
      }
    }
    return { cost, came };
  }

  private shortest(from: Spot, to: Spot): Route | null {
    if (from.edge === to.edge) return this.trace(from, to, [], []);

    const goal = this.edges[to.edge]!;
    const toGoalA = to.along;
    const toGoalB = goal.length - to.along;
    const best = (costs: Float64Array) => Math.min(costs[goal.a]! + toGoalA, costs[goal.b]! + toGoalB);
    const { cost, came } = this.explore(from, (costs, node) => costs[node]! >= best(costs));
    if (best(cost) === Infinity) return null;

    const nodes: number[] = [];
    const edges: number[] = [];
    let node = cost[goal.a]! + toGoalA <= cost[goal.b]! + toGoalB ? goal.a : goal.b;
    for (;;) {
      nodes.push(node);
      const index = came[node]!;
      const edge = this.edges[index]!;
      const previous = edge.a === node ? edge.b : edge.a;
      // 始点のある区間から直接来た頂点まで戻ったら終わり
      if (index === from.edge && cost[node] === (edge.a === node ? from.along : edge.length - from.along)) break;
      edges.push(index);
      node = previous;
    }
    return this.trace(from, to, nodes.reverse(), edges.reverse());
  }

  /** 始点、頂点の列、終点をつないで経路にする。長さのない区間は省く。 */
  private trace(from: Spot, to: Spot, nodes: number[], edges: number[]): Route {
    const points: Point[] = [{ x: from.x, y: from.y }];
    const used: number[] = [];
    const reached = [0];
    const add = (point: Point, edge: number) => {
      const step = distance(points.at(-1)!, point);
      if (step === 0) return;
      points.push({ x: point.x, y: point.y });
      used.push(edge);
      reached.push(reached.at(-1)! + step);
    };
    nodes.forEach((node, i) => add(this.nodes[node]!, i === 0 ? from.edge : edges[i - 1]!));
    add(to, to.edge);
    return { from, to, via: null, points, edges: used, reached, length: reached.at(-1)! };
  }
}

/** 同じ場所を2度通るか。 */
export function doublesBack({ points }: Route): boolean {
  return new Set(points.map(({ x, y }) => `${x},${y}`)).size < points.length;
}

/** 値の小さい順に取り出す列（二分ヒープ）。 */
class Queue {
  private readonly items: number[] = [];
  private readonly costs: number[] = [];

  push(item: number, cost: number): void {
    let i = this.items.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.costs[parent]! <= cost) break;
      this.items[i] = this.items[parent]!;
      this.costs[i] = this.costs[parent]!;
      i = parent;
    }
    this.items[i] = item;
    this.costs[i] = cost;
  }

  /** 空なら -1 */
  pop(): number {
    if (this.items.length === 0) return -1;
    const first = this.items[0]!;
    const item = this.items.pop()!;
    const cost = this.costs.pop()!;
    const size = this.items.length;
    if (size > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= size) break;
        if (child + 1 < size && this.costs[child + 1]! < this.costs[child]!) child++;
        if (this.costs[child]! >= cost) break;
        this.items[i] = this.items[child]!;
        this.costs[i] = this.costs[child]!;
        i = child;
      }
      this.items[i] = item;
      this.costs[i] = cost;
    }
    return first;
  }
}
