// 街の見せ方を束ねる。ふだんは3Dの街を見せ、M を押すと、上から見た地図に切り替える。どちらで見ていても、同じ呼び方で描き直せる。

import type { Application } from 'pixi.js';
import type { OpeningView } from '../content/plan.ts';
import type { FarTown } from '../core/far-lights.ts';
import { bounds, isInside, toSegment, type Box, type Coords, type Point } from '../core/geo.ts';
import type { LampRoad } from '../core/lamp-roads.ts';
import type { Lighting } from '../core/lighting.ts';
import type { CityMap } from '../core/map-file.ts';
import type { Figure, Range } from '../core/mates.ts';
import type { RailwayShown } from '../core/railway.ts';
import type { Ground, Solid } from '../core/solids.ts';
import type { Territory } from '../core/territory.ts';
import { housesIn, type Town } from '../core/town.ts';
import type { Route } from '../core/walk-graph.ts';
import type { WorksShown } from '../core/works.ts';
import { Camera3, USUAL } from '../view3d/camera3.ts';
import { IDLE_FROM } from '../view3d/crowd.ts';
import { Fineness, finestRatio } from '../view3d/fineness.ts';
import { NightView } from '../view3d/night-view.ts';
import { Pillars, type Pillar } from '../view3d/pick.ts';
import { Camera, type Angle, type Lens } from './camera.ts';
import { CityView, GROUND } from './city-view.ts';
import { TerritoryView } from './territory-view.ts';

/** 建物を選ぶときの縮尺。3Dでは斜めに見るので、地図より近づく。 */
const CLOSE = { deep: 4.6, flat: 2.4 };
/** 建物から少し外れた所を押しても選べる幅（画面のピクセル）。直せる建物は、広めに取る。 */
const PICK_OPEN = 9;
const PICK_ANY = 5;
/** 橋の、画面での最小の押せる幅（ピクセル）。中心からの距離。 */
const PICK_BRIDGE = 10;
/** バス停の、標識の高さ（m）と、押せる幅（m と、画面での最小のピクセル）。中心からの距離。 */
const STOP = { height: 2.6, half: 2, least: 7 };
/** 起動基地と、代わりに置く保守車両の、押せる範囲。半径（m）と高さ（m）、画面での最小の半径（ピクセル）。 */
const BASE = { radius: 9, height: 15, least: 18 };
const TRAIN = { radius: 7, height: 6, least: 18 };
/** 切り替えるときに、真上まで回り込む時間と、地図を重ねる時間（秒） */
const TILT = 0.55;
const FADE = 0.3;
/** 真上から見る向き。上から見た地図と、ぴったり重なる。 */
const TOP: Angle = { yaw: 0, pitch: Math.PI / 2 };
/** 修理の画面を開いている間は、後ろの街を、この回数に1回だけ描く。 */
const SELDOM = 8;

interface Deep {
  readonly canvas: HTMLCanvasElement;
  readonly camera: Camera3;
  readonly night: NightView;
  /** 街の全部の建物。地図の建物と同じ順。 */
  readonly pillars: readonly Pillar[];
  readonly picker: Pillars;
}

interface Flat {
  readonly city: CityView;
  readonly territory: TerritoryView;
}

export interface TownViewParts {
  readonly app: Application;
  readonly map: CityMap;
  readonly lighting: Lighting;
  readonly town: Town;
  readonly solids: readonly Solid[];
  readonly ground: Ground;
  /** 始まりの画面の眺め。省くと、街の全体を見渡す。 */
  readonly opening?: OpeningView;
  /** 起動基地の建っている街か。なければ、保守車両を起点にする。 */
  readonly hasBase?: boolean;
}

export class TownView {
  /** 起動基地か、代わりの保守車両のある所 */
  baseAt: Point;
  /** 演出を控えめにする。端末で、動きを減らすように設定されているとき。 */
  isCalm = false;
  /** 描く細かさを変えない。速さを測るときに使う。 */
  keepsFineness = false;
  /** 上から見た地図を出しているか */
  isFlat: boolean;
  /** 3Dを描けなくなって、地図に切り替えたときに呼ぶ。 */
  onLost: () => void = () => {};

  private readonly parts: TownViewParts;
  private readonly houses: readonly number[];
  /** 地図の建物の番号から、直す建物の番号を引く表 */
  private readonly buildingOf = new Map<number, number>();
  private readonly flatCamera: Camera;
  private deep: Deep | null;
  /** 上から見た地図は、初めて開いたときに作る。 */
  private flat: Flat | null = null;
  private readonly fineness = new Fineness();
  /** 切り替えている途中の、向かう先と、始めてからの時間（秒） */
  private change: { toFlat: boolean; passed: number } | null = null;
  /** 切り替えている途中に、また押されたか。終わったら、すぐ戻す。 */
  private turnsBack = false;
  /** 地図へ切り替える前の、3Dの街を見ていた向き */
  private angle: Angle = USUAL;
  private size = { width: 1, height: 1, ratio: 1 };
  private frames = 0;
  private shown: Territory | null = null;
  private works: WorksShown | null = null;
  private railway: RailwayShown | null = null;
  private chosen: readonly number[] = [];
  private planned: LampRoad | null = null;
  private route: { route: Route | null; walked: number } = { route: null, walked: 0 };

  constructor(parts: TownViewParts) {
    this.parts = parts;
    this.baseAt = parts.town.base;
    const { map } = parts;
    this.houses = housesIn(map);
    this.houses.forEach((house, building) => this.buildingOf.set(house, building));
    this.flatCamera = new Camera(map.play, map.scenery);
    this.deep = this.openDeep();
    this.isFlat = this.deep === null;
    if (this.isFlat) this.openFlat();
    this.showFlat(this.isFlat);
  }

  // ---- 見ている位置 ----

  /** いま使っているカメラ */
  get lens(): Lens {
    return this.isFlat || !this.deep ? this.flatCamera : this.deep.camera;
  }

  /** 3Dで見せられる端末か */
  get has3d(): boolean {
    return this.deep !== null;
  }

  /** 見せ方を切り替えている途中か */
  get isChanging(): boolean {
    return this.change !== null;
  }

  /** 建物を選ぶときの縮尺 */
  get closeScale(): number {
    return this.isFlat ? CLOSE.flat : CLOSE.deep;
  }

  /** 家の前に立つ仲間が見える範囲。引いた景色と、上から見た地図では、見えないので null。 */
  get nearby(): Range | null {
    const { x, y, width, scale } = this.lens;
    // 斜めに見下ろすので、画面の手前は、真ん中より大きく見える
    return (this.isFlat && !this.change) || scale < IDLE_FROM * 0.6 ? null : { at: { x, y }, within: Math.max(60, (0.8 * width) / scale) };
  }

  /** 画面を描くのに使っている、3Dの WebGL。速さを測るのに使う。 */
  get gl(): WebGL2RenderingContext | null {
    return (this.deep?.night.renderer.getContext() as WebGL2RenderingContext | undefined) ?? null;
  }

  resize(width: number, height: number, ratio: number): void {
    this.size = { width, height, ratio };
    this.flatCamera.resize(width, height);
    this.deep?.camera.resize(width, height);
    this.fit();
  }

  private fit(): void {
    const { width, height, ratio } = this.size;
    this.deep?.night.resize(width, height, finestRatio(width, height, ratio) * this.fineness.value);
  }

  /** 3Dの街と、上から見た地図を切り替える。切り替えている途中なら、終わってから戻す。 */
  toggle(): void {
    const { deep } = this;
    if (!deep) return;
    if (this.change) {
      this.turnsBack = !this.turnsBack;
      return;
    }
    if (this.isFlat) {
      const { x, y, scale } = this.flatCamera;
      deep.camera.jumpTo({ x, y, scale, ...TOP });
      deep.camera.flyTo(() => ({ x, y, scale, ...this.angle }), this.isCalm ? 0.01 : TILT + 0.25);
      this.isFlat = false;
      this.change = { toFlat: false, passed: 0 };
    } else {
      this.openFlat();
      const { x, y, scale, yaw, pitch } = deep.camera;
      this.angle = { yaw, pitch };
      if (!this.isCalm) deep.camera.flyTo(() => ({ x, y, scale, ...TOP }), TILT);
      this.change = { toFlat: true, passed: this.isCalm ? TILT : 0 };
    }
  }

  /** 街を眺めながら、ゆっくり横へ回る。始まりの画面で使う。 */
  orbit(time: number): void {
    const { lens, deep } = this;
    const { x, y, scale, yaw = 0, pitch = 0 } = deep && !this.isFlat ? deep.camera.opening : lens.wide;
    // 題字の横に街が来るように、右へ寄せる
    const shift = { x: lens.width * 0.19, y: deep ? lens.height * 0.04 : 0 };
    lens.jumpTo(lens.aim({ x, y }, scale, shift, { yaw: yaw + (this.isCalm ? 0 : 0.3 * Math.sin(time * 0.05)), pitch }));
  }

  // ---- 街を描き直す ----

  /** いまの陣地に描き直す。now を渡すと、前から増えた分を、from から順に光らせる。 */
  show(territory: Territory, now?: number, from?: Point): void {
    this.shown = territory;
    this.deep?.night.show(territory, now, from);
    this.flat?.territory.show(territory, now, from);
  }

  /** 選んでいる建物か橋かバス停を示す。まとめて頼むときは、いくつもある。 */
  choose(...sites: number[]): void {
    this.chosen = sites;
    this.deep?.night.choose(sites);
    this.flat?.territory.choose(sites);
  }

  hover(building: number | null): void {
    this.deep?.night.hover(building);
    this.flat?.territory.hover(building);
  }

  /** 直せる所の青い印を、隠すか、戻す。上から見た地図では、いつも見せる。 */
  hideMarks(isHidden: boolean, isInstant = false): void {
    this.deep?.night.hideMarks(isHidden, isInstant);
  }

  /** 直した建物を光らせて、明かりの届く所まで、光の輪を広げる。 */
  shine(building: number, now: number): void {
    const { town } = this.parts;
    const crossing = town.crossingAt(building);
    const half = crossing ? crossing.length / 2 : town.isBuilding(building) ? Math.sqrt(town.buildings[building]!.area) / 2 : STOP.half;
    this.deep?.night.shine(building, now);
    this.flat?.territory.shine(town.centerOf(building), half, now);
  }

  /** 作業所と、強化した店を描き直す。now を渡すと、変わった所を光らせる。 */
  showWorks(works: WorksShown, now?: number): void {
    this.works = works;
    this.deep?.night.showWorks(works, now);
    this.flat?.territory.showWorks(works);
  }

  /** 敷き直した線路と、次に工事する工区を描き直す。now を渡すと、増えた工区の灯を、駅の側から順にともす。 */
  showRailway(railway: RailwayShown, now?: number): void {
    this.railway = railway;
    this.deep?.night.railway.show(railway, now);
    this.flat?.territory.showRailway(railway);
  }

  /** 大仕事の、終えた段までの明かりをともす。now を渡すと、新しく終えた段が、now からともる。 */
  showTrials(done: ReadonlyMap<number, number>, now?: number): void {
    this.deep?.night.showTrials(done, now);
  }

  /** これから延ばす道の灯を示す。null で消す。 */
  showPlanned(road: LampRoad | null): void {
    this.planned = road;
    this.deep?.night.showPlanned(road && road.line);
    this.flat?.territory.showPlanned(road && road.corners);
  }

  /** 道の線が、画面で占める四角 */
  boxOfLine(line: readonly Point[]): Box {
    return bounds(line.flatMap((point) => {
      const { x, y } = this.lens.toScreen(point, this.isFlat ? 0 : this.heightAt(point));
      return [x, y];
    }));
  }

  /** 保守車両を置く。null でしまう。isRiding は、ロボットが乗っているか。 */
  placeTrain(train: { readonly at: Point; readonly heading: Point } | null, isRiding = false): void {
    this.deep?.night.placeTrain(train, isRiding);
  }

  /** バスを置く。null でしまう。isRiding は、ロボットが乗っているか。 */
  placeBus(bus: { readonly at: Point; readonly heading: Point } | null, isRiding = false): void {
    this.deep?.night.placeBus(bus, isRiding);
  }

  /** 鉄骨ができた作業所で、溶接の火花を大きく散らす。 */
  weld(workshop: number, now: number): void {
    this.deep?.night.weld(workshop, now);
  }

  /** 全棟がそろった一角の1棟を、金色に光らせる。 */
  glitter(building: number, now: number): void {
    this.deep?.night.glitter(building, now);
  }

  /** 一角を取ったときの、大きな光の輪 */
  sweep(from: Point, reach: number, now: number): void {
    this.deep?.night.sweep(from, reach, now, 2, 1.3);
  }

  showRoute(route: Route | null): void {
    this.route = { route, walked: 0 };
    this.deep?.night.showRoute(route);
    this.flat?.city.showRoute(route);
  }

  trimRoute(walked: number): void {
    this.route.walked = walked;
    this.deep?.night.trimRoute(walked);
    this.flat?.city.trimRoute(walked);
  }

  /** 毎コマ呼ぶ。heading は、ロボットの進む向き。止まっていれば null。mates は、街にいる仲間。 */
  update(seconds: number, time: number, robot: Point, heading: Point | null, mates: readonly Figure[]): void {
    const { deep, flat, flatCamera } = this;
    if (deep && !this.isFlat) deep.camera.update(seconds);
    else flatCamera.update(seconds);
    this.turnOver(seconds);
    if (flat && (this.isFlat || this.change)) {
      flat.territory.isCalm = this.isCalm;
      flat.city.update(flatCamera, this.parts.app.renderer.resolution, time);
    }
    if (!deep || (this.isFlat && !this.change)) return;
    deep.night.isCalm = this.isCalm;
    deep.night.moveRobot(robot, heading, seconds, time, deep.camera);
    deep.night.placeMates(mates, deep.camera);
    const isBehind = document.querySelector('dialog[open]') !== null;
    if (isBehind && ++this.frames % SELDOM !== 0) return;
    // 細かさを変えると画面が一度消えるので、描く前に済ませる
    if (!isBehind && !this.keepsFineness && this.fineness.feel(seconds)) this.fit();
    deep.night.render(deep.camera, time);
  }

  private turnOver(seconds: number): void {
    const { change, deep, flatCamera } = this;
    if (!change || !deep) return;
    change.passed += seconds;
    const { style } = this.parts.app.canvas;
    if (change.toFlat) {
      if (!this.isFlat && change.passed >= TILT) {
        // 真上まで来たら、同じ所を映す地図を重ね始める
        flatCamera.jumpTo({ x: deep.camera.x, y: deep.camera.y, scale: deep.camera.scale });
        this.isFlat = true;
        this.showFlat(true);
      }
      const shown = Math.min(1, (change.passed - TILT) / FADE);
      style.opacity = this.isFlat ? String(Math.max(0, shown)) : '';
      if (shown < 1) return;
    } else {
      const left = 1 - change.passed / FADE;
      style.opacity = String(Math.max(0, left));
      if (left > 0) return;
      this.showFlat(false);
    }
    style.opacity = '';
    this.change = null;
    if (!this.turnsBack) return;
    this.turnsBack = false;
    this.toggle();
  }

  // ---- 画面で指した所と、街の中の高さ ----

  /** 画面の点にある建物か橋かバス停。すぐ外を押したときは、直せる建物を先に選ぶ。 */
  siteAt(screen: Point, isOpen: (site: number) => boolean): number | null {
    const { town } = this.parts;
    const stop = this.stopAt(screen);
    if (stop !== null) return stop;
    if (!this.isFlat && this.deep) {
      const house = this.deep.picker.first(this.deep.camera.ray(screen));
      if (house !== null) return this.buildingOf.get(house) ?? null;
    }
    const bridge = this.bridgeAt(screen);
    if (bridge !== null) return bridge;
    const ground = this.lens.toGround(screen);
    const scale = this.lens.scaleAt(ground);
    if (scale <= 0) return null;
    return (this.isFlat ? town.at(ground, 0) : null) ?? town.at(ground, PICK_OPEN / scale, isOpen) ?? town.at(ground, PICK_ANY / scale);
  }

  /** 画面の点に映っている橋 */
  bridgeAt(screen: Point): number | null {
    const { town } = this.parts;
    const { lens } = this;
    let nearest: number | null = null;
    let shortest = Infinity;
    town.crossings.forEach(({ line, sides }, crossing) => {
      const heights = this.deckOf(crossing);
      const half = Math.hypot(sides[0][0]!.x - sides[1][0]!.x, sides[0][0]!.y - sides[1][0]!.y) / 2;
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!];
        const [za, zb] = [heights[i - 1]!, heights[i]!];
        const scale = Math.min(lens.scaleAt(a, za), lens.scaleAt(b, zb));
        if (scale <= 0) continue;
        const { gap } = toSegment(screen, lens.toScreen(a, za), lens.toScreen(b, zb));
        if (gap > Math.max(PICK_BRIDGE, half * scale) || gap >= shortest) continue;
        [nearest, shortest] = [town.siteOf(crossing), gap];
      }
    });
    return nearest;
  }

  /** 画面の点に映っているバス停。建物の陰に隠れているものは選ばない。 */
  private stopAt(screen: Point): number | null {
    const { town } = this.parts;
    const { lens } = this;
    let nearest: number | null = null;
    let shortest = Infinity;
    town.stops.forEach(({ poles }, stop) => {
      for (const pole of poles) {
        const foot = this.isFlat ? 0 : this.heightAt(pole);
        const scale = lens.scaleAt(pole, foot);
        if (scale <= 0) continue;
        const { gap } = toSegment(screen, lens.toScreen(pole, foot), lens.toScreen(pole, this.isFlat ? 0 : foot + STOP.height));
        if (gap > Math.max(STOP.least, STOP.half * scale) || gap >= shortest || this.isHidden(pole, foot + STOP.height / 2)) continue;
        [nearest, shortest] = [town.stopSite(stop), gap];
      }
    });
    return nearest;
  }

  /** カメラから見て、その点の手前に建物があるか */
  private isHidden({ x, y }: Point, z: number): boolean {
    if (this.isFlat || !this.deep) return false;
    const { camera: { eye }, picker } = this.deep;
    return picker.first({ from: eye, toward: { x: x - eye.x, y: y - eye.y, z: z - eye.z } }, 0.99) !== null;
  }

  private readonly decks = new Map<number, readonly number[]>();

  /** 橋の道筋に沿った、路面の高さ（m）。上から見た地図では 0。 */
  private deckOf(crossing: number): readonly number[] {
    const { line } = this.parts.town.crossings[crossing]!;
    if (this.isFlat) return line.map(() => 0);
    const known = this.decks.get(crossing) ?? line.map((point) => this.heightAt(point));
    this.decks.set(crossing, known);
    return known;
  }

  /** 隣の街の灯を、遠くにともす。 */
  showFar(town: FarTown): void {
    this.deep?.night.showFar(town);
  }

  private get baseSize(): typeof BASE {
    return this.parts.hasBase === false ? TRAIN : BASE;
  }

  /** 画面の点が、3Dの起動基地の上か。地図では、印のほうで選ぶ。 */
  isOnBase(screen: Point): boolean {
    if (this.isFlat) return false;
    const { baseAt: base, baseSize: { least, radius, height } } = this;
    const foot = this.heightAt(base);
    const reach = Math.max(least, radius * this.lens.scaleAt(base, foot));
    return toSegment(screen, this.lens.toScreen(base, foot), this.lens.toScreen(base, foot + height)).gap < reach;
  }

  /** 建物が、画面で占める四角。橋では、真ん中のまわり。 */
  boxOf(building: number): Box {
    const crossing = this.parts.town.crossingAt(building);
    if (crossing) {
      const { x, y } = crossing.center;
      return this.onScreen([x - 6, y - 6, x + 6, y - 6, x + 6, y + 6, x - 6, y + 6], [this.topOf(building)]);
    }
    const stop = this.parts.town.stopAt(building);
    if (stop) return this.onScreen(stop.ring, this.isFlat ? [0] : [this.heightAt(stop.center), this.topOf(building)]);
    const { ring } = this.parts.town.buildings[building]!;
    const pillar = this.deep?.pillars[this.houses[building]!];
    return this.onScreen(ring, this.isFlat || !pillar ? [0] : [pillar.bottom, this.topOf(building)]);
  }

  /** 起動基地が、画面で占める四角 */
  baseBox(): Box {
    const { x, y } = this.baseAt;
    const foot = this.heightAt({ x, y });
    // 前の道で待っているロボットも、札で隠さない
    return this.onScreen([x - 8, y - 8, x + 18, y - 8, x + 18, y + 16, x - 8, y + 16], this.isFlat ? [0] : [foot, foot + this.baseSize.height]);
  }

  /** 建物のてっぺんの高さ（m）。作業所では、屋根のクレーンの上まで。上から見た地図では 0。 */
  topOf(building: number): number {
    const { deep } = this;
    if (this.isFlat || !deep) return 0;
    const { town } = this.parts;
    if (town.stopAt(building)) return this.heightAt(town.centerOf(building)) + STOP.height;
    const crossing = town.crossingAt(building);
    return crossing ? this.heightAt(crossing.center) : deep.pillars[this.houses[building]!]!.top + deep.night.craneOf(building);
  }

  /** 地面か橋の高さ（m） */
  heightAt(point: Point): number {
    return this.deep ? this.deep.night.onGround(point).z : 0;
  }

  /** そこにある建物のてっぺんの高さ（m）。建物がなければ、地面の高さ。 */
  roofAt(point: Point): number {
    const pillar = this.deep?.pillars.find(({ ring }) => isInside(point, ring));
    return pillar?.top ?? this.heightAt(point);
  }

  private onScreen(ring: Coords, heights: readonly number[]): Box {
    const spots: number[] = [];
    for (const z of heights) {
      for (let i = 0; i < ring.length; i += 2) {
        const { x, y } = this.lens.toScreen({ x: ring[i]!, y: ring[i + 1]! }, z);
        spots.push(x, y);
      }
    }
    return bounds(spots);
  }

  // ---- 2つの見せ方を用意する ----

  private openDeep(): Deep | null {
    const { app, map, lighting, town, solids, ground, opening, hasBase } = this.parts;
    const canvas = document.createElement('canvas');
    canvas.className = 'town';
    try {
      const night = new NightView(canvas, { map, solids, ground, lighting, town, houses: this.houses, hasBase });
      app.canvas.before(canvas);
      canvas.addEventListener('webglcontextlost', () => this.closeDeep());
      const pillars = map.buildings.map(({ ring }, house) => ({ ring, ...night.spanOf(house) }));
      return { canvas, camera: new Camera3(map.play, ground, opening), night, pillars, picker: new Pillars(pillars) };
    } catch (error) {
      console.error('3Dの街を表示できないので、上から見た地図を使います。', error);
      canvas.remove();
      return null;
    }
  }

  /** 3Dを描けなくなったら、上から見た地図だけで続ける。 */
  private closeDeep(): void {
    if (!this.deep) return;
    const { camera, canvas } = this.deep;
    this.flatCamera.jumpTo({ x: camera.x, y: camera.y, scale: camera.scale });
    canvas.remove();
    this.deep = null;
    this.change = null;
    this.isFlat = true;
    this.openFlat();
    this.showFlat(true);
    this.parts.app.canvas.style.opacity = '';
    this.onLost();
  }

  /** 上から見た地図を作り、いまの街に合わせる。 */
  private openFlat(): void {
    if (this.flat) return;
    const { app, map, lighting, town } = this.parts;
    const territory = new TerritoryView(town);
    const city = new CityView(map, lighting, territory);
    app.stage.addChildAt(city.world, 0);
    if (this.shown) territory.show(this.shown);
    if (this.works) territory.showWorks(this.works);
    if (this.railway) territory.showRailway(this.railway);
    territory.choose(this.chosen);
    territory.showPlanned(this.planned && this.planned.corners);
    city.showRoute(this.route.route, 'walk', this.route.walked);
    this.flat = { city, territory };
  }

  private showFlat(isShown: boolean): void {
    // 透かすときは黒にする。色が残っていると、3Dの街に足されて、白っぽくかすむ
    const { background } = this.parts.app.renderer;
    background.color = isShown ? GROUND : 0x000000;
    background.alpha = isShown ? 1 : 0;
    if (this.flat) this.flat.city.world.visible = isShown;
  }
}
