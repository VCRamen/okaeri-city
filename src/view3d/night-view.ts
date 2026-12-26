// 3Dの夜の街。暗い街を月明かりで描き、直した建物の窓と、取った一角の街灯をともす。

import {
  BufferAttribute, BufferGeometry, GreaterDepth, HalfFloatType, LinearFilter, Matrix4, Mesh, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderTarget, WebGLRenderer, type Object3D,
} from 'three';
import { bounds, distance, isInside, middle, type Box, type Point } from '../core/geo.ts';
import type { FarTown } from '../core/far-lights.ts';
import type { Lighting } from '../core/lighting.ts';
import type { CityMap } from '../core/map-file.ts';
import type { Figure } from '../core/mates.ts';
import type { Ground, Solid } from '../core/solids.ts';
import { countOf, type Territory } from '../core/territory.ts';
import type { Town } from '../core/town.ts';
import type { Route } from '../core/walk-graph.ts';
import type { WorksShown } from '../core/works.ts';
import { signOf } from '../view/shop-signs.ts';
import { STOP_REACH } from '../core/stops.ts';
import { Bridges } from './bridges.ts';
import { BusStops } from './bus-stops.ts';
import { FIELD_OF_VIEW, type Camera3, type Point3 } from './camera3.ts';
import { Crowd } from './crowd.ts';
import { makeCurtains, type Curtains } from './curtains.ts';
import { Embers } from './embers.ts';
import { Finish } from './finish.ts';
import { BLENDS, WAVES, makeMaterial, shared } from './glsl.ts';
import { buildHouses, roofBoxesOf, type Look } from './house-mesh.ts';
import { HouseStates, MARK, houseGeometry, houseMaterial } from './houses.ts';
import { makeBase, makeKeep, makeLantern, makePowerSign, makeRobot } from './landmarks.ts';
import { LAMP_ROAD_SECONDS, LampLights } from './lamp-lights.ts';
import { RailLights } from './rail-lights.ts';
import { ORDER, PLACE_TREE, buildScenery } from './scenery.ts';
import { ShrineLights } from './shrines.ts';
import { makeMountains, makeSky } from './sky.ts';
import { SPIN, solidMaterial } from './solid.ts';
import { Sparks, type Spark } from './sparks.ts';
import { Strokes, type Stroke } from './strokes.ts';
import { TownLight, bakeShade, still, type Own } from './town-light.ts';
import { WorksLights } from './works.ts';

/** 水面に映すものを分ける層 */
const MIRRORED = 1;
/** ロボットの実際の高さ（m）と、引いて見ても保つ、画面での高さ（ピクセル） */
const ROBOT = { height: 1.5, least: 40, far: 24 };
/** 直した建物の輪郭に走る光が、消えるまでの時間（秒） */
const FLASH = 2.4;
/** 直せる建物の印を、消しておく縮尺と、はっきり見せる縮尺 */
const MARKS = { none: 1.3, full: 3.4 };
/** 前から見えていたものの時刻。いま光り始めたようには見せない。 */
const LONG_AGO = -1000;
/** 移動の間に、直せる所の印が消えるまでと、戻るまでの時間（秒） */
const MARKS_FADE = 0.8;
/** まだともらないものの時刻 */
const DARK = 1e9;

const COLORS = {
  // 印は、にじみの出ない暗さに抑える。街の明かりより目立たせない
  open: [0.045, 0.15, 0.30], chosen: [0.30, 0.62, 0.95], hover: [0.20, 0.38, 0.56],
  bridge: [0.055, 0.18, 0.34], near: [0.10, 0.17, 0.25], lamps: [0.62, 0.36, 0.13], planned: [0.95, 0.60, 0.22], route: [0.10, 0.44, 0.86], flash: [4.2, 2.3, 0.85], gold: [5.2, 3.6, 1.2], weld: [1.5, 2.7, 4.2],
} as const satisfies Record<string, readonly [number, number, number]>;

type Look3 = Pick<Stroke, 'color' | 'width' | 'minWidth' | 'at' | 'fade'>;

interface Wave {
  readonly from: Point;
  readonly reach: number;
  readonly at: number;
  readonly seconds: number;
  readonly power: number;
}

export interface NightParts {
  readonly map: CityMap;
  readonly solids: readonly Solid[];
  readonly ground: Ground;
  readonly lighting: Lighting;
  readonly town: Town;
  /** 直す建物の、地図の建物での番号 */
  readonly houses: readonly number[];
  /** 起動基地の建っている街か。省くと、建っているものとする。 */
  readonly hasBase?: boolean;
}

/** 松江のまわりの山並みが見える街 */
const HOME_MOUNTAINS: ReadonlySet<string> = new Set(['matsue', 'nogi']);

/** 街の真ん中から見て、その方角（北が0、時計回り、ラジアン）の景色の端が海か。 */
function isOpenSea({ hasSea, scenery: { left, top, right, bottom }, water }: CityMap, { x, y }: Point, angle: number): boolean {
  if (!hasSea) return false;
  const [dx, dy] = [Math.sin(angle), -Math.cos(angle)];
  const far = Math.min(dx > 0 ? (right - x) / dx : dx < 0 ? (left - x) / dx : Infinity, dy > 0 ? (bottom - y) / dy : dy < 0 ? (top - y) / dy : Infinity) - 3;
  const edge = { x: x + dx * far, y: y + dy * far };
  return water.some(([outer, ...islands]) => isInside(edge, outer!) && !islands.some((island) => isInside(edge, island)));
}

export class NightView {
  readonly canvas: HTMLCanvasElement;
  /** 演出を控えめにする。端末で、動きを減らすように設定されているとき。 */
  isCalm = false;
  readonly renderer: WebGLRenderer;
  readonly bridges: Bridges;

  private readonly parts: NightParts;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera();
  private readonly finish: Finish;
  private readonly reflection: WebGLRenderTarget;
  private readonly states: HouseStates;
  private readonly light: TownLight;
  private readonly bulbs: Sparks;
  private readonly beacons: Sparks;
  private readonly curtains: Curtains;
  private readonly sky: Mesh;
  private readonly landmarks: { house: number | null; lamp: number | null; mesh: Mesh }[];
  private readonly base: Mesh[];
  private readonly sign: Mesh;
  private readonly robot: { pose: Matrix4; meshes: Mesh[]; pool: Mesh; yaw: number; at: Point; size: number };
  private readonly openLines = new Strokes({ order: ORDER.lines });
  private readonly bridgeLines = new Strokes({ order: ORDER.lines });
  private readonly chosenLines = new Strokes({ hidden: 0.2, order: ORDER.lines + 4 });
  private readonly hoverLines = new Strokes({ hidden: 0.22, order: ORDER.lines + 3 });
  private readonly nearLines = new Strokes({ hidden: 0.1, order: ORDER.lines + 1 });
  private readonly routeLine = new Strokes({ hidden: 0.3, order: ORDER.lines + 2 });
  /** 直した道の灯と、これから延ばす道 */
  private readonly lampLines = new Strokes({ hidden: 0.2, order: ORDER.lines + 1 });
  private readonly plannedLines = new Strokes({ hidden: 0.4, order: ORDER.lines + 3 });
  private readonly lampLights: LampLights;
  private lampsAt = new Map<string, number>();
  /** 大仕事のある神社の、段ごとの明かりと、天守 */
  private readonly shrines = new Map<number, ShrineLights>();
  private keep: Mesh | null = null;
  private readonly flashLines = new Strokes({ hidden: 0.12, order: ORDER.lines + 5 });
  private readonly embers = new Embers(ORDER.sparks);
  private readonly crowd = new Crowd(ORDER);
  private readonly works: WorksLights;
  /** 敷き直した線路の灯と、保守車両 */
  readonly railway: RailLights;
  /** バス停と、バス */
  private readonly busStops: BusStops;
  private worksShown: WorksShown = { workshops: [], shops: [] };
  private flashes: { building: number; at: number; color: Look3['color'] }[] = [];
  private size = { width: 1, height: 1 };
  private open = new Map<number, number>();
  private openCrossings = new Map<number, number>();
  private openStops = new Map<number, number>();
  private readonly owns = new Map<number, Own>();
  private waves: Wave[] = [];
  private hovered: number | null = null;
  private chosen: readonly number[] = [];
  private lampVersion = -1;
  private isAwake = false;
  /** 直せる所の青い印を隠しているか、最後に切り替えた時刻と、いまの濃さ（0〜1） */
  private marks = { isHidden: false, level: 1, at: 0 };

  constructor(canvas: HTMLCanvasElement, parts: NightParts) {
    const { map, solids, ground, lighting, town, houses, hasBase = true } = parts;
    this.canvas = canvas;
    this.parts = parts;
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    const { renderer } = this;

    this.finish = new Finish(Math.min(4, renderer.capabilities.maxSamples));
    this.reflection = new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true });
    this.states = new HouseStates(map.buildings.length);
    this.bridges = new Bridges(map);

    const looks = looksOf(map, solids, town, houses);
    const rings = map.buildings.map(({ ring }) => ring);
    const geometry = houseGeometry(buildHouses(rings, solids, ground, (house) => looks[house]!));
    const powers = looks.map((look, house) => (look === 'shop' ? 1.35 : look === 'temple' ? 0.7 : look === 'store' ? 0.5 : solids[house]!.form === 'canopy' ? 0.8 : 1));
    this.light = new TownLight(map.play, rings, powers, this.states.texture, town.blocks, lighting);

    const scenery = buildScenery(map, ground, this.bridges, lighting.lamps, town.base);
    const houseMesh = still(new Mesh(geometry, houseMaterial(this.states)), ORDER.solids);
    this.sky = makeSky();
    this.landmarks = this.makeLandmarks();
    bakeShade(renderer, map.play, [
      { geometry, place: 'in vec3 position; vec3 place() { return position; }' },
      ...this.landmarks.filter(({ house }) => house !== null).map(({ mesh }) => ({ geometry: mesh.geometry, place: 'in vec3 position; vec3 place() { return position; }' })),
      { geometry: scenery.trees, place: PLACE_TREE },
    ]);
    scenery.setReflection(this.reflection.texture);

    this.bulbs = new Sparks(scenery.bulbs.map((bulb, i) => ({ ...bulb, size: 0.62 + lighting.lamps[i]!.reach * 0.008, minSize: 1.5, color: [5.2, 3.35, 1.65] })), ORDER.sparks);
    this.beacons = new Sparks([...beaconsOf(map, solids, houses), ...(hasBase ? [{ ...town.base, z: ground.at(town.base) + 12.6, size: 0.8, minSize: 2, color: [5, 2.4, 0.9], blink: 2.8 } as const] : [])], ORDER.sparks);
    this.curtains = makeCurtains(town.blocks, ground, this.light.ownTexture);

    const homeZ = ground.at(town.base);
    const baseMesh = still(new Mesh(makeBase({ ...town.base, z: homeZ }), solidMaterial({ uniforms: { uFoot: { value: homeZ } } })), ORDER.solids);
    this.sign = still(new Mesh(makePowerSign(), solidMaterial({
      place: SPIN,
      uniforms: { uSpin: { value: [town.base.x, homeZ + 13.4, town.base.y, 0] }, uFoot: { value: homeZ } },
    })), ORDER.solids);
    this.base = [baseMesh, this.sign];
    for (const mesh of this.base) mesh.visible = hasBase;
    this.robot = makeRobotMeshes(town.base);
    this.railway = new RailLights({ order: ORDER, mirrored: MIRRORED, onGround: (point, above) => this.onGround(point, above) });
    this.busStops = new BusStops({ stops: town.stops, rings, order: ORDER.solids, mirrored: MIRRORED, onGround: (point, above) => this.onGround(point, above) });
    this.lampLights = new LampLights({ order: ORDER, mirrored: MIRRORED, onGround: (point, above) => this.onGround(point, above) });
    for (const building of town.trials.keys()) {
      if (solids[houses[building]!]!.form === 'keep') continue;
      this.shrines.set(building, new ShrineLights({ map, ring: town.buildings[building]!.ring, span: this.spanOf(houses[building]!), order: ORDER, mirrored: MIRRORED, onGround: (point, above) => this.onGround(point, above) }));
    }
    this.works = new WorksLights({
      town, order: ORDER, mirrored: MIRRORED,
      spanOf: (building) => this.spanOf(houses[building]!),
      roofBoxesOf: (building) => roofBoxesOf(town.buildings[building]!.ring, solids[houses[building]!]!, houses[building]!).map(({ corners }) => corners.flatMap(({ x, y }) => [x, y])),
    });

    const center = { x: (map.play.left + map.play.right) / 2, y: (map.play.top + map.play.bottom) / 2 };
    const mirrored: Object3D[] = [houseMesh, ...scenery.mirrored, ...this.landmarks.map(({ mesh }) => mesh), ...this.base, this.bulbs.mesh, this.beacons.mesh, ...this.robot.meshes.slice(1)];
    for (const object of mirrored) object.layers.enable(MIRRORED);
    this.scene.add(
      this.sky, makeMountains(center, HOME_MOUNTAINS.has(map.id), (angle) => isOpenSea(map, center, angle)), ...scenery.meshes, houseMesh,
      ...this.landmarks.map(({ mesh }) => mesh), ...this.base, this.works.group, this.railway.group, this.busStops.group, this.lampLights.group, ...[...this.shrines.values()].map(({ group }) => group), ...this.robot.meshes, this.robot.pool, ...this.crowd.meshes, this.bulbs.mesh, this.beacons.mesh, this.curtains.mesh, this.embers.mesh,
      ...[this.nearLines, this.lampLines, this.plannedLines, this.routeLine, this.openLines, this.bridgeLines, this.hoverLines, this.chosenLines, this.flashLines].flatMap(({ meshes }) => meshes),
    );
  }

  resize(width: number, height: number, ratio: number): void {
    const [w, h] = [Math.max(2, Math.round(width * ratio)), Math.max(2, Math.round(height * ratio))];
    if (this.size.width === w && this.size.height === h) return;
    this.size = { width: w, height: h };
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.finish.resize(w, h);
    this.reflection.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
  }

  /** 隣の街の灯を、遠くにともす。 */
  showFar({ lights, glows }: FarTown): void {
    if (lights.length === 0) return;
    // 遠くでは点にしか見えないので、かすんで消えない明るさにする
    const far = new Sparks([
      ...lights.map((light): Spark => ({ ...light, minSize: 1.7, color: [8.6, 5.3, 2.4] })),
      ...glows.map(({ power, ...glow }): Spark => ({ ...glow, minSize: 1, color: [0.30 * power, 0.17 * power, 0.07 * power] })),
    ], ORDER.sparks);
    far.light(() => LONG_AGO);
    far.mesh.layers.enable(MIRRORED);
    this.scene.add(far.mesh);
  }

  // ---- 陣地と印 ----

  /** 直した建物から、明かりの届く距離（m） */
  private reach = 0;

  /** いまの陣地に描き直す。now を渡すと、前に描いたときから増えた分を、from から順に光らせる。 */
  show(territory: Territory, now = LONG_AGO, from: Point = this.parts.town.base): void {
    const { town, houses } = this.parts;
    if (this.isCalm) now = LONG_AGO;
    this.isAwake = territory.isAwake;
    this.reach = territory.reach;
    const open = new Map<number, number>();
    for (const building of territory.open) open.set(building, this.open.get(building) ?? now + Math.min(1.2, distance(middle(town.buildings[building]!.ring), from) / 80));
    for (const building of this.open.keys()) if (!open.has(building)) this.states.mark(houses[building]!, MARK.none);
    this.open = open;
    for (const [building, at] of open) this.states.mark(houses[building]!, MARK.open, at);
    const crossings = new Map<number, number>();
    for (const crossing of territory.openCrossings) crossings.set(crossing, this.openCrossings.get(crossing) ?? now + 0.6);
    this.openCrossings = crossings;
    this.openLines.set([...open].flatMap(([building, at]) => this.roofline(building, { color: COLORS.open, width: 0.08, minWidth: 1, at })));
    const stops = new Map<number, number>();
    for (const stop of territory.openStops) stops.set(stop, this.openStops.get(stop) ?? now + 0.6);
    this.openStops = stops;
    this.bridgeLines.set([...[...crossings].map(([crossing, at]) => [town.siteOf(crossing), at] as const), ...[...stops].map(([stop, at]) => [town.stopSite(stop), at] as const)]
      .flatMap(([site, at]) => this.outline(site, { color: COLORS.bridge, width: 0.2, minWidth: 1.4, at })));
    this.busStops.light(territory.litStops, now);
    this.showLamps(territory.lamps, now);
    this.remark();

    town.blocks.forEach((_, block) => {
      const { isTaken, isFilled } = countOf(town, territory, block);
      if (!isTaken) return;
      const known = this.owns.get(block) ?? { at: now, from, filledAt: 1e9 };
      this.owns.set(block, isFilled && known.filledAt >= 1e9 ? { ...known, filledAt: now + (now === LONG_AGO ? 0 : 0.3) } : known);
    });
    this.light.setOwns(this.owns);
    const near = new Set([...territory.open, ...territory.repaired].map((building) => town.blockOf[building]!));
    this.nearLines.set([...near].filter((block) => !this.owns.has(block)).flatMap((block) => this.border(block)));
    this.nearLines.dash.set(6, 0.55);
  }

  /** 直した道の灯を、道の上の淡い光と、灯籠で見せる。 */
  private showLamps(roads: Territory['lamps'], now: number): void {
    this.lampLights.show(roads, now);
    this.lampsAt = new Map(roads.map(({ id }) => [id, this.lampsAt.get(id) ?? now]));
    this.lampLines.set(roads.flatMap(({ id, line, length }) => {
      const at = this.lampsAt.get(id)!;
      return this.alongRoad(line, COLORS.lamps, 0.5, 1.6).map((stroke) => ({ ...stroke, at: at + (stroke.from! / Math.max(1, length)) * LAMP_ROAD_SECONDS }));
    }));
  }

  /** これから延ばす道の灯を、点線で見せる。null で消す。 */
  showPlanned(line: readonly Point[] | null): void {
    this.plannedLines.set(line ? this.alongRoad(line, COLORS.planned, 1, 3.4) : []);
  }

  private alongRoad(line: readonly Point[], color: Look3['color'], width: number, minWidth: number): Stroke[] {
    let from = 0;
    return line.slice(1).map((b, i) => {
      const a = line[i]!;
      const stroke = { a: this.onGround(a, 0.35), b: this.onGround(b, 0.35), color, width, minWidth, from };
      from += distance(a, b);
      return stroke;
    });
  }

  /** 大仕事の、終えた段までの明かりをともす。now を渡すと、新しく終えた段が、now からともる。 */
  showTrials(done: ReadonlyMap<number, number>, now = LONG_AGO): void {
    if (this.isCalm) now = LONG_AGO;
    for (const [building, count] of done) {
      const shrine = this.shrines.get(building);
      if (shrine) shrine.show(count, now);
      else this.lightFloors(count, now);
    }
  }

  /** 天守の明かりを、下から count 段までともす。 */
  private lightFloors(count: number, now: number): void {
    const floors = (this.keep?.material as ReturnType<typeof makeMaterial> | undefined)?.uniforms.uFloors!.value as number[] | undefined;
    floors?.forEach((at, floor) => {
      if (floor < count && at >= DARK) floors[floor] = now;
    });
  }

  /** 選んでいる建物か橋かバス停を、太い線で囲む。まとめて頼むときは、いくつもある。 */
  choose(sites: readonly number[]): void {
    this.chosen = sites;
    this.chosenLines.set(sites.flatMap((site) => this.outline(site, { color: COLORS.chosen, width: 0.12, minWidth: 1.8 })));
    this.remark();
  }

  /** 直せる所の青い印を、隠すか、戻す。列車やバスから見る夜景では、街の明かりと見間違えるため。isInstant なら、すぐに変える。 */
  hideMarks(isHidden: boolean, isInstant = false): void {
    this.marks.isHidden = isHidden;
    if (isInstant || this.isCalm) this.marks.level = isHidden ? 0 : 1;
  }

  /** 印の濃さを、少しずつ変える。 */
  private fadeMarks(time: number): number {
    const { marks } = this;
    const step = Math.max(0, time - marks.at) / MARKS_FADE;
    marks.at = time;
    marks.level = marks.isHidden ? Math.max(0, marks.level - step) : Math.min(1, marks.level + step);
    return marks.level;
  }

  hover(building: number | null): void {
    this.hovered = building;
    this.hoverLines.set(building === null ? [] : this.outline(building, { color: COLORS.hover, width: 0.10, minWidth: 1.4 }));
    this.remark();
  }

  /** 直した建物を光らせる。輪郭に光が走り、粒が立ちのぼり、明かりの届く所まで光の輪が広がる。 */
  shine(building: number, now: number): void {
    if (this.isCalm) return;
    const { town, houses } = this.parts;
    const crossing = town.crossingAt(building);
    if (crossing) return this.sweep(crossing.center, crossing.length / 2 + crossing.reach, now, 2.2, 1);
    if (!town.isBuilding(building)) {
      this.sweep(town.centerOf(building), STOP_REACH + 20, now, 1.8, 1);
      return this.embers.burst(town.ringOf(building), this.onGround(town.centerOf(building)).z + 2.6, now);
    }
    const { ring, area } = town.buildings[building]!;
    this.sweep(town.centerOf(building), this.reach + Math.sqrt(area) / 2, now, 1.3, 1);
    this.flash(building, now, COLORS.flash);
    this.embers.burst(ring, this.spanOf(houses[building]!).top, now);
  }

  /** 全棟がそろった一角の1棟に、金色の光と粒を散らす。輪は広げない。 */
  glitter(building: number, now: number): void {
    if (this.isCalm) return;
    this.flash(building, now, COLORS.gold);
    this.embers.burst(this.parts.town.buildings[building]!.ring, this.spanOf(this.parts.houses[building]!).top, now);
  }

  /** 建物の輪郭に、光を走らせる。 */
  private flash(building: number, now: number, color: Look3['color']): void {
    this.flashes = [...this.flashes.filter(({ at }) => now < at + FLASH), { building, at: now, color }];
    this.flashLines.set(this.flashes.flatMap(({ building: lit, at, color: tint }) => this.outline(lit, { color: tint, width: 0.14, minWidth: 1.8, at, fade: 2.2 })));
  }

  /** 作業所のクレーンと白い窓、強化した店の看板と提灯を描き直す。now を渡すと、変わった分だけが、now からともる。 */
  showWorks(works: WorksShown, now = LONG_AGO): void {
    const { town, houses } = this.parts;
    this.worksShown = works;
    for (const { building, level } of works.workshops) this.states.raise(houses[building]!, level, null);
    for (const { building, level } of works.shops) this.states.raise(houses[building]!, level, signOf(town.idOf(building)));
    this.works.show(works, this.isCalm ? LONG_AGO : now);
    this.light.touch();
  }

  /** 屋根から、作業所のクレーンのてっぺんまでの高さ（m）。作業所でなければ 0。 */
  craneOf(building: number): number {
    return this.works.craneOf(building);
  }

  /** 鉄骨ができた作業所で、溶接の火花を散らし、輪郭に青白い光を走らせる。 */
  weld(workshop: number, now: number): void {
    const front = this.worksShown.workshops.find(({ building }) => building === workshop);
    if (this.isCalm || !front) return;
    const { x, y, out } = front.door;
    this.flash(workshop, now, COLORS.weld);
    this.embers.spray({ x: x - out.x * 0.7, y: y - out.y * 0.7, z: this.onGround(front.door).z + 0.9 }, out, now);
  }

  /** 光の輪を reach メートルまで広げる。 */
  sweep(from: Point, reach: number, now: number, seconds: number, power: number): void {
    if (this.isCalm) return;
    this.waves = [...this.waves.slice(1 - WAVES), { from, reach, at: now, seconds, power }];
  }

  private marked: number[] = [];

  /** 選んだ建物と、カーソルの下の建物に印を付け直す。 */
  private remark(): void {
    const { houses } = this.parts;
    for (const building of this.marked) {
      const at = this.open.get(building);
      this.states.mark(houses[building]!, at === undefined ? MARK.none : MARK.open, at);
    }
    this.marked = [];
    const wanted = [...(this.hovered === null ? [] : [[this.hovered, MARK.hover] as const]), ...this.chosen.map((site) => [site, MARK.chosen] as const)];
    for (const [building, mark] of wanted) {
      if (!this.parts.town.isBuilding(building)) continue;
      this.states.mark(houses[building]!, mark);
      this.marked.push(building);
    }
  }

  // ---- 歩く道とロボット ----

  showRoute(route: Route | null, walked = 0): void {
    let from = 0;
    const strokes: Stroke[] = [];
    if (route) {
      for (let i = 1; i < route.points.length; i++) {
        const [a, b] = [route.points[i - 1]!, route.points[i]!];
        const length = distance(a, b);
        const steps = Math.max(1, Math.ceil(length / 9));
        for (let k = 0; k < steps; k++) {
          const at = (t: number) => this.onGround({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, 0.35);
          strokes.push({ a: at(k / steps), b: at((k + 1) / steps), color: COLORS.route, width: 0.9, minWidth: 3.2, from: from + (length * k) / steps });
        }
        from += length;
      }
    }
    this.routeLine.set(strokes);
    this.trimRoute(walked);
  }

  trimRoute(walked: number): void {
    this.routeLine.hidden.x = walked;
  }

  /** heading は進む向き（長さ1）。止まっているときは null。 */
  moveRobot(at: Point, heading: Point | null, seconds: number, time: number, camera: Camera3): void {
    const { robot } = this;
    const step = distance(robot.at, at);
    robot.at = at;
    if (heading) {
      const wanted = Math.atan2(heading.x, -heading.y);
      const turn = wanted - robot.yaw - Math.PI * 2 * Math.round((wanted - robot.yaw) / (Math.PI * 2));
      robot.yaw += turn * (1 - Math.exp(-seconds * 9));
    }
    const spot = this.onGround(at);
    const px = camera.scaleAt(at, spot.z);
    const least = ROBOT.far + (ROBOT.least - ROBOT.far) * Math.min(1, px / 2);
    robot.size = Math.max(ROBOT.height, px > 0 ? least / px : ROBOT.height);
    const bob = heading && step > 0 && !this.isCalm ? Math.abs(Math.sin(time * 9)) * 0.06 : 0;
    robot.pose.compose(
      new Vector3(spot.x, spot.z + (0.1 + bob) * robot.size, spot.y),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -robot.yaw),
      new Vector3(robot.size, robot.size, robot.size),
    );
    (robot.pool.material as ReturnType<typeof makeMaterial>).uniforms.uPool!.value = [spot.x, spot.z + 0.15, spot.y, Math.min(robot.size, 9)];
  }

  /** 保守車両を線路の上に置く。乗っている間は、ロボットの姿を出さない。 */
  placeTrain(train: { readonly at: Point; readonly heading: Point } | null, isRiding: boolean): void {
    this.railway.place(train);
    for (const mesh of this.robot.meshes) mesh.visible = !isRiding;
  }

  /** バスを道の上に置く。null でしまう。乗っている間は、ロボットの姿を出さない。 */
  placeBus(bus: { readonly at: Point; readonly heading: Point } | null, isRiding: boolean): void {
    this.busStops.place(bus);
    for (const mesh of this.robot.meshes) mesh.visible = !isRiding;
  }

  /** 家の前に立つ仲間と、頼まれて動いている仲間を、いまいる所に置く。 */
  placeMates(figures: readonly Figure[], camera: Camera3): void {
    this.crowd.place(figures, camera, (point) => this.onGround(point).z, this.isCalm);
  }

  // ---- 描く ----

  render(view: Camera3, time: number): void {
    const { renderer, camera, size, finish, light, states } = this;
    const { lighting, houses, town } = this.parts;
    const { eye, focus } = view;
    shared.uTime.value = time;
    shared.uCalm.value = this.isCalm ? 1 : 0;
    states.follow(lighting);
    this.followLamps(time);

    camera.fov = (FIELD_OF_VIEW * 180) / Math.PI;
    camera.aspect = size.width / size.height;
    camera.near = Math.max(0.8, view.distance * 0.02);
    camera.far = view.distance + 30_000;
    camera.updateProjectionMatrix();
    camera.position.set(eye.x, eye.z, eye.y);
    camera.up.set(Math.sin(view.yaw), 1e-3 + Math.cos(view.pitch), -Math.cos(view.yaw));
    camera.lookAt(focus.x, focus.z, focus.y);
    camera.updateMatrixWorld();
    shared.uEye.value.copy(camera.position);
    camera.getWorldDirection(shared.uForward.value);
    (this.sky.material as ReturnType<typeof makeMaterial>).uniforms.uUnproject!.value = camera.matrixWorld.clone().multiply(camera.projectionMatrixInverse);

    const reach = view.distance;
    shared.uHaze.value.set(reach * 1.15 + 500, 1 / (reach * 1.7 + 2600));
    shared.uFar.value = 1 - Math.min(1, Math.max(0, (view.scale - 0.5) / 2.6));
    let lit = 0;
    for (const house of houses) if (lighting.houseTimes[house]! <= time) lit++;
    shared.uShare.value = Math.min(1, (lit / town.buildings.length) ** 0.6);
    this.updateWaves(time);
    const level = this.fadeMarks(time);
    const marks = level * Math.min(1, Math.max(0, (view.scale - MARKS.none) / (MARKS.full - MARKS.none)));
    shared.uMarks.value = marks;
    this.openLines.fade(marks);
    // 橋は、街の広がる向きを決める所なので、少し引いた景色まで見せる
    this.bridgeLines.fade(level * Math.min(1, Math.max(0, (view.scale - 0.6) / 0.8)));
    this.nearLines.fade(level * Math.min(1, Math.max(0, (view.scale - 0.5) / 0.6)));
    this.plannedLines.dash.set(Math.max(3.2, 17 / view.scale), 0.6);
    this.plannedLines.hidden.y = this.isCalm ? 0 : (-time * 6) % this.plannedLines.dash.x;
    this.routeLine.dash.set(Math.max(3.2, 15 / view.scale), 0.62);
    this.routeLine.hidden.y = this.isCalm ? 0 : (time * 5) % this.routeLine.dash.x;
    const spin = (this.sign.material as ReturnType<typeof makeMaterial>).uniforms.uSpin!.value as number[];
    spin[3] = this.isCalm || !this.isAwake ? view.yaw : time * 0.7;
    this.works.turn(time, this.isCalm);
    this.railway.update(view.scale);

    light.update(renderer, time);

    // 水面に映った姿。同じカメラで、上下を逆さにした街を描く
    shared.uMirror.value = -1;
    shared.uSize.value.set(this.reflection.width, this.reflection.height);
    shared.uZoom.value = this.reflection.height / (2 * Math.tan(FIELD_OF_VIEW / 2));
    camera.layers.set(MIRRORED);
    renderer.setRenderTarget(this.reflection);
    renderer.setClearColor(0, 0);
    renderer.clear(true, true, false);
    renderer.render(this.scene, camera);

    shared.uMirror.value = 1;
    shared.uSize.value.set(size.width, size.height);
    shared.uZoom.value = size.height / (2 * Math.tan(FIELD_OF_VIEW / 2));
    camera.layers.set(0);
    renderer.setRenderTarget(finish.scene);
    renderer.setClearColor(0, 1);
    renderer.clear(true, true, false);
    renderer.render(this.scene, camera);
    finish.show(renderer);
  }

  /** 街灯と目印の明かりの時刻を、写し取る。 */
  private followLamps(time: number): void {
    const { lighting } = this.parts;
    const baseAt = (mesh: Mesh) => (mesh.material as ReturnType<typeof makeMaterial>).uniforms.uLitAt!;
    for (const mesh of this.base) {
      const lit = baseAt(mesh);
      if (this.isAwake && lit.value > time) lit.value = time > 1 ? time : LONG_AGO;
    }
    if (this.lampVersion === lighting.version) return;
    this.lampVersion = lighting.version;
    this.bulbs.light((i) => lighting.lampTimes[i]!);
    const beacons = this.beaconHouses;
    this.beacons.light((i) => (beacons[i] === undefined ? LONG_AGO : lighting.houseTimes[beacons[i]!]! + 1));
    for (const { house, lamp, mesh } of this.landmarks) baseAt(mesh).value = Math.min(1e9, house !== null ? lighting.houseTimes[house]! : lighting.lampTimes[lamp!]!);
  }

  private get beaconHouses(): (number | undefined)[] {
    const { map, solids, houses } = this.parts;
    return (this.knownBeacons ??= [...beaconsOf(map, solids, houses).map(({ house }) => house), undefined]);
  }

  private knownBeacons: (number | undefined)[] | null = null;

  private updateWaves(time: number): void {
    this.waves = this.waves.filter(({ at, seconds }) => time < at + seconds);
    shared.uWaves.value.forEach((slot, i) => {
      const wave = this.waves[i];
      if (!wave || time < wave.at) return slot.set(0, 0, 0, 0);
      const t = (time - wave.at) / wave.seconds;
      return slot.set(wave.from.x, wave.from.y, wave.reach * (1 - (1 - t) ** 2.2), wave.power * (1 - t) ** 1.3);
    });
  }

  // ---- 形 ----

  /** 地面か、橋の上の点 */
  onGround(point: Point, above = 0): Point3 {
    return { x: point.x, y: point.y, z: Math.max(this.parts.ground.at(point), this.bridges.at(point)) + above };
  }

  /** 建物の足元と、壁の上の縁の高さ（m）。house は、地図の建物での番号。 */
  spanOf(house: number): { bottom: number; top: number } {
    const { map, solids, ground } = this.parts;
    const { height } = solids[house]!;
    const { ring } = map.buildings[house]!;
    let [low, high] = [Infinity, 0];
    for (let i = 0; i < ring.length; i += 2) {
      const z = ground.at({ x: ring[i]!, y: ring[i + 1]! });
      [low, high] = [Math.min(low, z), Math.max(high, z)];
    }
    return { bottom: low, top: high + height };
  }

  /** 建物の、上の縁だけの線 */
  private roofline(building: number, look: Look3): Stroke[] {
    const { ring } = this.parts.town.buildings[building]!;
    const z = this.spanOf(this.parts.houses[building]!).top + 0.08;
    return Array.from({ length: ring.length / 2 }, (_, i) => {
      const next = (2 * i + 2) % ring.length;
      return { a: { x: ring[2 * i]!, y: ring[2 * i + 1]!, z }, b: { x: ring[next]!, y: ring[next + 1]!, z }, ...look };
    });
  }

  /** 建物を囲む光の線。上の縁と、柱の角と、足元。橋では、両側の縁。バス停では、標識ごとの足元。 */
  private outline(building: number, look: Look3): Stroke[] {
    const crossing = this.parts.town.crossingAt(building);
    if (crossing) {
      return crossing.sides.flatMap((side) => {
        const edge = side.map((point, i) => ({ ...point, z: this.onGround(crossing.line[i]!).z + 0.5 }));
        return edge.slice(1).map((b, i) => ({ a: edge[i]!, b, ...look }));
      });
    }
    const stop = this.parts.town.stopAt(building);
    if (stop) {
      return stop.poles.flatMap(({ x, y, toRoad }) => {
        const spot = (i: number) => this.onGround({ x: x - toRoad.x * 1.2 + 3.2 * Math.cos((i * Math.PI) / 6), y: y - toRoad.y * 1.2 + 3.2 * Math.sin((i * Math.PI) / 6) }, 0.3);
        return Array.from({ length: 12 }, (_, i) => ({ a: spot(i), b: spot(i + 1), ...look }));
      });
    }
    const { ring } = this.parts.town.buildings[building]!;
    const { bottom, top } = this.spanOf(this.parts.houses[building]!);
    const soft = { ...look, color: look.color.map((c) => c * 0.42) as unknown as Stroke['color'] };
    const strokes: Stroke[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const next = (i + 2) % ring.length;
      const [a, b] = [{ x: ring[i]!, y: ring[i + 1]! }, { x: ring[next]!, y: ring[next + 1]! }];
      strokes.push({ a: { ...a, z: top + 0.08 }, b: { ...b, z: top + 0.08 }, ...look });
      strokes.push({ a: { ...a, z: bottom }, b: { ...a, z: top }, ...soft });
      strokes.push({ a: { ...a, z: bottom + 0.12 }, b: { ...b, z: bottom + 0.12 }, ...soft });
    }
    return strokes;
  }

  /** 明かりの届いた一角の境目。地面に点線で描く。 */
  private border(block: number): Stroke[] {
    return this.parts.town.blocks[block]!.shape.flatMap((rings) => rings.flatMap((ring) => {
      let from = 0;
      const strokes: Stroke[] = [];
      for (let i = 0; i < ring.length; i += 2) {
        const next = (i + 2) % ring.length;
        const [a, b] = [{ x: ring[i]!, y: ring[i + 1]! }, { x: ring[next]!, y: ring[next + 1]! }];
        strokes.push({ a: this.onGround(a, 0.2), b: this.onGround(b, 0.2), color: COLORS.near, width: 0.3, minWidth: 1.2, from });
        from += distance(a, b);
      }
      return strokes;
    }));
  }

  /** 天守と大灯籠。どちらも、その街にあるときだけ建てる。 */
  private makeLandmarks(): { house: number | null; lamp: number | null; mesh: Mesh }[] {
    const { solids, ground, lighting } = this.parts;
    const found: { house: number | null; lamp: number | null; mesh: Mesh }[] = [];
    const house = solids.findIndex(({ form }) => form === 'keep');
    if (house >= 0) found.push({ house, lamp: null, mesh: (this.keep = this.makeKeepOf(house)) });
    const lamp = lighting.lamps.findIndex(({ reach }) => reach >= 60);
    if (lamp >= 0) {
      const lampAt = lighting.lamps[lamp]!;
      const at = { x: lampAt.x, y: lampAt.y, z: ground.at(lampAt) };
      found.push({ house: null, lamp, mesh: still(new Mesh(makeLantern(at), solidMaterial({ uniforms: { uFoot: { value: at.z } } })), ORDER.solids) });
    }
    return found;
  }

  private makeKeepOf(house: number): Mesh {
    const { map, ground } = this.parts;
    const box: Box = bounds(map.buildings[house]!.ring);
    const keepAt = { x: (box.left + box.right) / 2, y: box.top + 12.2, z: 0 };
    keepAt.z = ground.at(keepAt);
    return still(new Mesh(makeKeep(keepAt), solidMaterial({
      flood: `
      // 大仕事では、石垣と付櫓、1階、2階、3階の窓が、段を終えるたびに下から順にともる
      vec4 byFloor = vec4(greaterThan(vec4(uTime), uFloors)) * smoothstep(vec4(0.0), vec4(1.1), vec4(uTime) - uFloors);
      color += albedo * vec3(1.0, 0.74, 0.44) * byFloor.x * (1.0 - on) * (0.30 + 0.95 * (1.0 - max(0.0, normal.y))) * 1.25 * exp(-vFoot / 5.5);
      float ownFloor = vFoot < 13.0 ? byFloor.y : vFoot < 18.0 ? byFloor.z : vFoot < 23.0 ? byFloor.w : 0.0;
      // 石垣の下から照らす光。上へ行くほど弱まる
      color += albedo * vec3(1.0, 0.74, 0.44) * on * (0.30 + 0.95 * (1.0 - max(0.0, normal.y))) * (1.05 * exp(-vFoot / 16.0) + 0.42) * 1.5;
      on = max(on, ownFloor);`,
      head: 'uniform vec4 uFloors;',
      uniforms: { uFoot: { value: keepAt.z }, uFloors: { value: [DARK, DARK, DARK, DARK] } },
    })), ORDER.solids);
  }
}

/** ロボット。建物に隠れても、影だけは見えるようにする。 */
function makeRobotMeshes(home: Point): { pose: Matrix4; meshes: Mesh[]; pool: Mesh; yaw: number; at: Point; size: number } {
  const pose = new Matrix4();
  const geometry = makeRobot();
  const place = `uniform mat4 uPose;
  void place(inout vec3 at, inout vec3 facing) { at = (uPose * vec4(at, 1.0)).xyz; facing = normalize(mat3(uPose) * facing); }`;
  const body = solidMaterial({
    place, uniforms: { uPose: { value: pose }, uLitAt: { value: LONG_AGO } },
    // 自分の灯りで、体がいつも少し明るい
    flood: 'color += albedo * vec3(0.30, 0.29, 0.27) * (0.55 + 0.45 * normal.y);',
  });
  const ghost = makeMaterial(
    `in vec3 position; uniform mat4 uPose; void main() { gl_Position = project((uPose * vec4(position, 1.0)).xyz); }`,
    `out vec4 outColor; void main() { outColor = vec4(0.045, 0.085, 0.13, 0.0); }`,
    { uniforms: { uPose: { value: pose } }, ...BLENDS.add, transparent: false, depthFunc: GreaterDepth },
  );
  const pool = still(new Mesh(poolGeometry(), makeMaterial(
    `in vec3 position; uniform vec4 uPool; out vec2 vAt;
    void main() { vAt = position.xz; gl_Position = project(uPool.xyz + position * uPool.w * 3.2); }`,
    `in vec2 vAt; out vec4 outColor;
    void main() { float gap = dot(vAt, vAt); outColor = vec4(vec3(1.0, 0.70, 0.40) * 0.16 * max(0.0, 1.0 - gap) * max(0.0, 1.0 - gap), 0.0); }`,
    { uniforms: { uPool: { value: [home.x, 0, home.y, 1] } }, ...BLENDS.add, side: 2 },
  )), ORDER.sparks - 1);
  return { pose, meshes: [still(new Mesh(geometry, ghost), ORDER.solids + 1), still(new Mesh(geometry, body), ORDER.solids + 2)], pool, yaw: Math.PI, at: home, size: 1 };
}

function poolGeometry(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

/** 建物ごとの、窓の並び方。修理する建物は種類から、ほかは立体の形から決める。 */
function looksOf(map: CityMap, solids: readonly Solid[], town: Town, houses: readonly number[]): Look[] {
  const looks = map.buildings.map((_, house): Look => {
    const { form, height } = solids[house]!;
    if (form === 'temple' || form === 'keep') return 'temple';
    if (form === 'shed' || form === 'canopy') return 'store';
    if (form === 'house') return 'house';
    return height > 9 && house % 5 < 2 ? 'office' : 'flats';
  });
  const byUse: Partial<Record<string, Look>> = {
    店: 'shop', 飲食店: 'shop', 事務所: 'office', 寺社: 'temple', 医院: 'hospital', 宿: 'flats', 学校: 'school', 住まい: 'flats', 集会所: 'office', 倉庫: 'store',
  };
  houses.forEach((house, building) => {
    const look = byUse[town.buildings[building]!.use];
    if (look && solids[house]!.form !== 'keep' && !(look === 'flats' && solids[house]!.form === 'house')) looks[house] = look;
  });
  return looks;
}

/** 高いビルの屋上の、赤い灯り。明かりの戻ったビルだけでともる。 */
function beaconsOf(map: CityMap, solids: readonly Solid[], houses: readonly number[]): (Spark & { house: number })[] {
  return houses.filter((house) => solids[house]!.height > 28 && solids[house]!.form === 'block').map((house) => {
    const { ring } = map.buildings[house]!;
    return { house, x: ring[0]!, y: ring[1]!, z: solids[house]!.height + 1.6, size: 0.7, minSize: 1.4, color: [4, 0.25, 0.12], blink: 3.4 };
  });
}
