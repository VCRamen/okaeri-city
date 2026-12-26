// 地図ファイルから街の景色を組み立てる。座標はメートルのまま扱い、カメラの縮尺で画面に合わせる。

import { Container, Sprite } from 'pixi.js';
import { area, middle, scatter, type Coords, type Point } from '../core/geo.ts';
import { guideLamps } from '../core/lamps.ts';
import type { Lighting } from '../core/lighting.ts';
import type { CityMap, RoadKind } from '../core/map-file.ts';
import type { Route } from '../core/walk-graph.ts';
import type { Camera } from './camera.ts';
import { makeDetails, type Details } from './details.ts';
import type { TerritoryView } from './territory-view.ts';
import { glowTexture } from './glow.ts';
import {
  frame, makeAreas, makeHouses, makeLamps, makeLines, makeVeil, outline, type HouseLayer, type LampLayer, type Line, type LineLayer,
} from './layers.ts';

export const GROUND = 0x121a24;
const WATER = 0x0a111a;
const SHORE = 0x36506a;
const GREEN = 0x16251f;
const BRIDGE_EDGE = 0x8aa3bb;
/** 歩く道と、電気を送る道。色と線の種類の両方で見分ける。 */
const ROUTES = {
  walk: { color: 0xa8dcff, edge: 0x14283a },
  cable: { color: 0xffc27a, edge: 0x33210f },
} as const;
export type RouteKind = keyof typeof ROUTES;
/** 経路の線の幅（m）と、縮小したときの最小の幅（ピクセル） */
const ROUTE_WIDTH = 1.6;
const ROUTE_MIN_WIDTH = 4;
/** ケーブルに走らせた光が、消えるまでの時間（秒） */
const TRACE_FADE = 2.5;
/** 走る光の先端の大きさ（画面のピクセル） */
const TRACE_HEAD = 110;

const ROADS: Record<RoadKind, { width: number; minWidth: number; color: number }> = {
  path: { width: 2, minWidth: 0.6, color: 0x2e3c4c },
  service: { width: 3.5, minWidth: 0.6, color: 0x2c3949 },
  residential: { width: 5, minWidth: 0.8, color: 0x303f50 },
  unclassified: { width: 6, minWidth: 0.9, color: 0x344457 },
  tertiary: { width: 8, minWidth: 1.4, color: 0x3c4e62 },
  secondary: { width: 10, minWidth: 1.9, color: 0x465a70 },
  primary: { width: 12, minWidth: 2.3, color: 0x536a83 },
  trunk: { width: 14, minWidth: 2.5, color: 0x536a83 },
};

/** 値が low から high へ変わる間に 0 から 1 へ変わる。 */
const between = (value: number, low: number, high: number) => Math.min(1, Math.max(0, (value - low) / (high - low)));

/** 縮尺が変わっても細かくなりすぎないよう、もとの間隔から倍々に広げて選ぶ。 */
const spread = (spacing: number, minimum: number) => spacing * 2 ** Math.max(0, Math.ceil(Math.log2(minimum / spacing)));

const lineOf = (points: readonly Point[]): Coords => points.flatMap((p) => [p.x, p.y]);

/** 水際の線。湖と川の境目のように、水面どうしが接する辺には引かない。 */
function shoreLines(map: CityMap): Coords[] {
  const segments = new Map<string, Coords | null>();
  for (const ring of map.water.flat()) {
    const line = outline(ring);
    for (let i = 0; i < ring.length; i += 2) {
      const segment = line.slice(i, i + 4);
      const [x1, y1, x2, y2] = segment as unknown as [number, number, number, number];
      const key = x1 < x2 || (x1 === x2 && y1 < y2) ? `${x1},${y1},${x2},${y2}` : `${x2},${y2},${x1},${y1}`;
      segments.set(key, segments.has(key) ? null : segment);
    }
  }
  return [...segments.values()].filter((segment) => segment !== null);
}

/** ケーブルをたどって走る光 */
interface Trace {
  line: LineLayer;
  halo: LampLayer;
  length: number;
  /** 光の先端が通る点。道に沿って等間隔に並ぶ。 */
  path: readonly Point[];
  /** 走り始める時刻と、端まで届くのにかかる時間（秒） */
  start: number;
  seconds: number;
}

export class CityView {
  readonly world = new Container({ isRenderGroup: true, eventMode: 'none' });

  private readonly lighting: Lighting;
  private readonly territory: TerritoryView;
  private shownVersion = -1;
  private readonly houseLayer: HouseLayer;
  private readonly lampLayer: LampLayer;
  private readonly walls: LineLayer;
  private readonly sleepers: LineLayer;
  private readonly borders: LineLayer;
  private readonly details: Details;
  private readonly cables = new Container();
  private readonly traceLayer = new Container();
  private readonly traceHead = new Sprite({ texture: glowTexture(), anchor: 0.5, blendMode: 'screen' });
  private traces: Trace[] = [];
  /** 走らせた光を消し始める時刻（秒） */
  private traceEnd = Infinity;
  private readonly routeEdge = makeLines();
  private readonly routeLine = makeLines();

  constructor(map: CityMap, lighting: Lighting, territory: TerritoryView) {
    this.lighting = lighting;
    this.territory = territory;
    const water = map.water.map((shape) => ({ shape, color: WATER }));
    const shores = makeLines(shoreLines(map).map((points) => ({ points, color: SHORE, width: 0.8, minWidth: 1.1 })));

    const drawn = map.roads.filter((road) => !road.isHidden);
    const roadLines = [
      ...map.outerRoads.map(({ kind, line }) => ({ kind, points: line })),
      ...drawn.map((road) => ({ kind: road.kind, points: lineOf(road.nodes.map((n) => map.nodes[n]!)), isBridge: road.isBridge })),
    ].sort((a, b) => ROADS[a.kind].width - ROADS[b.kind].width);
    const bridgeEdges: Line[] = drawn
      .filter((road) => road.isBridge)
      .map((road) => ({
        points: lineOf(road.nodes.map((n) => map.nodes[n]!)),
        color: BRIDGE_EDGE,
        width: ROADS[road.kind].width + 2,
        minWidth: ROADS[road.kind].minWidth + 1.6,
        square: true,
      }));

    const railLines = (color: number, width: number, minWidth: number) => map.rails.map((points) => ({ points, color, width, minWidth }));
    this.sleepers = makeLines(railLines(0x17212c, 1.9, 1.4));

    this.houseLayer = makeHouses(
      map.buildings.map(({ ring }, index) => ({ ring, center: middle(ring), reach: 13 + Math.sqrt(area(ring)) * 0.75, shade: scatter(index) })),
      { dark: [0x1f2b39, 0x2a3849], warm: [0xc98540, 0xf0bd78], roof: 0x5d4632, glow: 0xffa552 },
    );
    this.walls = makeLines(
      map.buildings.map(({ ring }) => ({ points: outline(ring), color: 0x4a5e75, alpha: 0.8, width: 0.3, minWidth: 0.9 })),
      { glow: 0xffd08c },
    );
    this.lampLayer = makeLamps(lighting.lamps, { glow: 0xffb464, bulb: 0xfff0cf, size: [0.4, 0.75], post: 0x60758b });
    this.details = makeDetails(map);

    this.borders = makeLines(map.districts.map(({ ring }) => ({ points: outline(ring), color: 0xb7cbe0, alpha: 0.55, width: 0, minWidth: 1.4 })));

    // 街の光は、水面の形に抜いて重ねる。明かりが増えるほど、暗い湖と川の輪郭がはっきりする
    const waterShape = makeAreas(water);
    const lights = new Container();
    lights.addChild(this.houseLayer.glow, this.lampLayer.mesh);
    lights.setMask({ mask: waterShape, inverse: true });

    this.world.addChild(
      makeAreas(map.green.map((shape) => ({ shape, color: GREEN }))),
      this.details.trees,
      territory.ground,
      makeAreas(water),
      shores.mesh,
      makeLines(bridgeEdges).mesh,
      makeLines(roadLines.map(({ kind, points }) => ({ points, ...ROADS[kind] }))).mesh,
      this.details.ground,
      this.houseLayer.houses,
      this.walls.mesh,
      waterShape,
      lights,
      territory.lines,
      makeLines(railLines(0x8c9fb3, 3.4, 2.6)).mesh,
      this.sleepers.mesh,
      this.cables,
      this.traceLayer,
      makeVeil(map.play, map.scenery, 0x0b1017),
      this.borders.mesh,
      this.routeEdge.mesh,
      this.routeLine.mesh,
    );
  }

  /** 経路を描く。walked は、すでに歩いた長さ（m）。 */
  showRoute(route: Route | null, kind: RouteKind = 'walk', walked = 0): void {
    const points = route ? lineOf(route.points) : [];
    const { color, edge } = ROUTES[kind];
    this.routeEdge.set([{ points, color: edge, width: 4, minWidth: 10 }]);
    this.routeLine.set([{ points, color, width: ROUTE_WIDTH, minWidth: ROUTE_MIN_WIDTH }]);
    this.trimRoute(walked);
  }

  trimRoute(walked: number): void {
    this.routeEdge.hideUntil(walked);
    this.routeLine.hideUntil(walked);
  }

  /** 送電した道に、接続元から施設へ向かって誘導灯をともす。from と seconds は、ともし始める時刻とかかる時間（秒）。 */
  layCable(route: Route, from: number, seconds: number): void {
    const lamps = guideLamps(route);
    const guide = makeLamps(lamps, { glow: 0xff9d3f, bulb: 0xffdfa6, size: [0.65, 1.5] });
    guide.light((index) => from + (index / lamps.length) * seconds);
    this.cables.addChild(guide.mesh);
  }

  /** つないだ順に、接続元から施設へ光を走らせる。1本に seconds 秒ずつかける。順番が見分けられるよう、誘導灯は先に消しておく。 */
  traceCables(routes: readonly Route[], from: number, seconds: number): void {
    this.traceEnd = Infinity;
    this.traces = routes.map((route, i) => {
      const start = from + i * seconds;
      const path = guideLamps(route);
      const dots = path.filter((_, k) => k % 3 === 1).map((lamp) => ({ ...lamp, reach: 60 }));
      const halo = makeLamps(dots, { glow: 0xb0692c, bulb: 0, size: [0, 0] });
      halo.light((k) => start + (k / dots.length) * seconds);
      // 線は始点の側からしか隠せないので、逆向きに並べて、まだ届いていない側を隠す
      const line = makeLines([{ points: lineOf([...route.points].reverse()), color: 0xfff0cc, width: 2, minWidth: 3.2 }]);
      this.traceLayer.addChild(halo.mesh, line.mesh);
      return { line, halo, length: route.length, path, start, seconds };
    });
    this.traceLayer.addChild(this.traceHead);
  }

  /** 走らせている光をすべて端まで届かせ、hold 秒たったら薄くして消す。 */
  settleTraces(now: number, hold: number): void {
    for (const trace of this.traces) {
      if (trace.start + trace.seconds <= now) continue;
      trace.start = now - trace.seconds;
      trace.halo.light(() => now);
    }
    this.traceEnd = now + hold;
  }

  update(camera: Camera, resolution: number, time: number): void {
    const { scale } = camera;
    this.world.scale.set(scale);
    this.world.position.set(camera.width / 2 - camera.x * scale, camera.height / 2 - camera.y * scale);
    frame.uniforms.uScale = scale * resolution;
    frame.uniforms.uPixelRatio = resolution;
    frame.uniforms.uTime = time;

    const { lighting } = this;
    if (this.shownVersion !== lighting.version) {
      this.shownVersion = lighting.version;
      this.houseLayer.light((index) => lighting.houseTimes[index]!);
      this.walls.light((index) => lighting.houseTimes[index]!);
      this.lampLayer.light((index) => lighting.lampTimes[index]!);
    }

    this.runTraces(scale, time);
    this.territory.update(scale, time);

    this.sleepers.dash(spread(24, 11 / scale), 0.5);
    this.borders.dash(9 / scale, 0.5);
    this.borders.mesh.alpha = 1 - between(scale, 0.9, 1.6);
    this.borders.mesh.visible = this.borders.mesh.alpha > 0;
    this.walls.mesh.alpha = between(scale, 1.6, 3);
    this.walls.mesh.visible = this.walls.mesh.alpha > 0;
    this.houseLayer.approach(between(scale, 1.6, 5));
    this.details.update(scale);
    const routePeriod = Math.max(ROUTE_WIDTH, ROUTE_MIN_WIDTH / scale) * 4;
    this.routeLine.dash(routePeriod, 0.62, ((time * 1.6) % 1) * routePeriod);
  }

  /** ケーブルを走る光を進める。走らせる間だけ誘導灯を消し、光が薄れるのに合わせて戻す。 */
  private runTraces(scale: number, time: number): void {
    const [first] = this.traces;
    if (!first) return;
    this.traceHead.visible = false;
    for (const { line, length, path, start, seconds } of this.traces) {
      const ratio = between(time, start, start + seconds);
      line.hideUntil(length * (1 - ratio));
      if (ratio === 0 || ratio === 1) continue;
      this.traceHead.visible = true;
      this.traceHead.position.copyFrom(path[Math.floor(ratio * path.length)]!);
      this.traceHead.width = this.traceHead.height = TRACE_HEAD / scale;
    }
    const shown = time < this.traceEnd ? 1 : 1 - between(time, this.traceEnd, this.traceEnd + TRACE_FADE);
    this.traceLayer.alpha = shown;
    this.traceLayer.visible = shown > 0;
    this.cables.alpha = 1 - shown * between(time, first.start - 1.3, first.start - 0.3);
  }
}
