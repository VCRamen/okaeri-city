// 陣地と、次に直せる建物を地図に描く。取った一角は色と縁取り、明かりの届いた一角は境目の点線、直せる建物は光る輪郭で見せる。
// 作業所は白、強化した店は看板の色で囲む。

import { Container, Graphics } from 'pixi.js';
import { distance, middle, type Point } from '../core/geo.ts';
import type { RailwayShown } from '../core/railway.ts';
import { countOf, type Territory } from '../core/territory.ts';
import type { Town } from '../core/town.ts';
import type { WorksShown } from '../core/works.ts';
import { FAR, makeLines, makeTerritory, outline, type Line, type LineLayer, type Spread, type TerritoryLayer } from './layers.ts';
import { SIGN_COLORS, WORKSHOP_COLOR, signOf } from './shop-signs.ts';

/** 取った一角の色 */
const OWN = 0xffa94d;
/** 全棟を直した一角の縁。下に敷く太い線と、上に重ねる細い線。 */
const GOLD = { edge: 0xe0a92e, core: 0xfff0b8 };
/** 明かりの届いている一角の境目 */
const NEAR = 0x8fb0cd;
/** 直せる建物、カーソルの下の建物、選んでいる建物の輪郭 */
const OPEN = 0x5688b8;
const POINTED = 0xc3d3e2;
const CHOSEN = 0xb4dcff;
/** 取った一角へ、色が広がりきるまでの時間（秒） */
export const SPREAD_SECONDS = 1.7;
/** 直した建物から、明かりの輪が広がる時間（秒） */
const RING_SECONDS = 0.8;
/** 前から見えていたものの時刻。いま光り始めたようには見せない。 */
const LONG_AGO = -1000;

/** 値が low から high へ変わる間に 0 から 1 へ変わる。 */
const between = (value: number, low: number, high: number) => Math.min(1, Math.max(0, (value - low) / (high - low)));

export class TerritoryView {
  /** 道や建物の下に敷く、一角の色 */
  readonly ground = new Container();
  /** 建物の上に重ねる線 */
  readonly lines = new Container();
  /** 広がる輪、順に光らせる演出を省く。端末で、動きを減らすように設定されているとき。 */
  isCalm = false;

  private readonly town: Town;
  /** 直した建物から、明かりの届く距離（m） */
  private reach = 0;
  private readonly fill: TerritoryLayer;
  private readonly nearEdges: LineLayer;
  private readonly ownEdges: LineLayer;
  private readonly goldEdges: LineLayer;
  private readonly goldCores: LineLayer;
  private readonly openLines: LineLayer;
  /** 敷き直した線路の光と、次に工事する工区、着工までに直す範囲 */
  private readonly railLines = makeLines();
  private readonly planLines = makeLines();
  /** 直した道の灯と、これから延ばす道 */
  private readonly lampLines = makeLines();
  private readonly plannedLines = makeLines();
  private readonly worksLines = makeLines();
  private readonly chosenLine = makeLines();
  private readonly hoverLine = makeLines();
  private readonly ring = new Graphics();
  /** 光る輪郭の付いた建物と、光り始める時刻（秒）。橋とバス停も入る。 */
  private open = new Map<number, number>();
  private readonly taken = new Map<number, Spread>();
  private readonly filled = new Map<number, number>();
  private pulse: { from: Point; reach: number; at: number } | null = null;

  constructor(town: Town) {
    this.town = town;
    this.fill = makeTerritory(town.blocks.map(({ shape }) => shape), OWN, SPREAD_SECONDS);
    this.nearEdges = makeLines();
    this.ownEdges = makeLines([], { glow: OWN });
    this.goldEdges = makeLines([], { glow: GOLD.edge });
    this.goldCores = makeLines([], { glow: GOLD.core });
    this.openLines = makeLines([], { glow: OPEN });
    this.ground.addChild(this.fill.mesh);
    this.lines.addChild(this.nearEdges.mesh, this.ownEdges.mesh, this.goldEdges.mesh, this.goldCores.mesh, this.openLines.mesh, this.railLines.mesh, this.planLines.mesh, this.lampLines.mesh, this.plannedLines.mesh, this.worksLines.mesh, this.hoverLine.mesh, this.chosenLine.mesh, this.ring);
  }

  /**
   * いまの陣地に描き直す。now を渡すと、前に描いたときから増えた分を、from から順に光らせる。渡さなければ、演出なしでそのまま見せる。
   */
  show(territory: Territory, now = LONG_AGO, from: Point = this.town.base): void {
    const { town } = this;
    if (this.isCalm) now = LONG_AGO;
    this.reach = territory.reach;
    const open = new Map<number, number>();
    for (const building of territory.open) {
      open.set(building, this.open.get(building) ?? now + Math.min(1.2, distance(middle(town.buildings[building]!.ring), from) / 80));
    }
    for (const crossing of territory.openCrossings) open.set(town.siteOf(crossing), this.open.get(town.siteOf(crossing)) ?? now + 0.6);
    for (const stop of territory.openStops) open.set(town.stopSite(stop), this.open.get(town.stopSite(stop)) ?? now + 0.6);
    this.open = open;
    this.openLines.set([...open.keys()].map((site) => ({ points: outline(town.ringOf(site)), color: OPEN, alpha: 0, width: 0.3, minWidth: 1.4 })));
    const opened = [...open.values()];
    this.openLines.light((index) => opened[index]!);

    this.lampLines.set(territory.lamps.map(({ corners }) => ({ points: corners.flatMap(({ x, y }) => [x, y]), color: GOLD.core, alpha: 1, width: 2, minWidth: 2.4 })));

    const looks = town.blocks.map((_, block) => countOf(town, territory, block));
    looks.forEach(({ isTaken, isFilled }, block) => {
      if (isTaken && !this.taken.has(block)) this.taken.set(block, { at: now, from });
      if (isFilled && !this.filled.has(block)) this.filled.set(block, now + (now === LONG_AGO ? 0 : 0.3));
    });
    this.fill.take((block) => this.taken.get(block) ?? null);
    const near = new Set([...territory.open, ...territory.repaired].map((building) => town.blockOf[building]!));
    this.nearEdges.set(this.edges([...near].filter((block) => !looks[block]!.isTaken), { color: NEAR, alpha: 0.6, width: 0, minWidth: 1.3 }));
    this.light(this.ownEdges, [...this.taken.keys()].filter((block) => !this.filled.has(block)), { color: OWN, alpha: 0, width: 0.4, minWidth: 1.7 },
      (block) => this.taken.get(block)!.at + 0.5);
    this.light(this.goldEdges, [...this.filled.keys()], { color: GOLD.edge, alpha: 0, width: 0.8, minWidth: 4.6 }, (block) => this.filled.get(block)!);
    this.light(this.goldCores, [...this.filled.keys()], { color: GOLD.core, alpha: 0, width: 0.25, minWidth: 1.3 }, (block) => this.filled.get(block)! + 0.25);
  }

  /** 作業所と、強化した店を囲む。Lv. が上がるほど太くする。 */
  showWorks({ workshops, shops }: WorksShown): void {
    const { town } = this;
    this.worksLines.set([
      ...shops.flatMap(({ building, level }) => this.ringOf(building, { color: SIGN_COLORS[signOf(town.idOf(building))]!, width: 0.25 * level, minWidth: 0.5 + 0.7 * level })),
      ...workshops.flatMap(({ building, level }) => this.ringOf(building, { color: WORKSHOP_COLOR, width: 0.4 + 0.2 * level, minWidth: 1.6 + 0.5 * level })),
    ]);
  }

  /** 線路の下に、つながった工区は暖かい光、次の工区は水色の点線を敷く。 */
  showRailway({ sections, done, isOpen, around }: RailwayShown): void {
    const lineOf = (points: readonly Point[]) => points.flatMap(({ x, y }) => [x, y]);
    this.railLines.set(sections.slice(0, done).map((part) => ({ points: lineOf(part), color: OWN, alpha: 0.85, width: 7, minWidth: 7 })));
    const circle = around && Array.from({ length: 73 }, (_, i) => ({ x: around.at.x + around.reach * Math.cos((i / 36) * Math.PI), y: around.at.y + around.reach * Math.sin((i / 36) * Math.PI) }));
    this.planLines.set([
      ...(isOpen ? [{ points: lineOf(sections[done]!), color: CHOSEN, alpha: 0.8, width: 7, minWidth: 7 }] : []),
      ...(circle ? [{ points: lineOf(circle), color: NEAR, alpha: 0.9, width: 0, minWidth: 1.8 }] : []),
    ]);
  }

  /** これから延ばす道の灯を、点線で示す。null で消す。 */
  showPlanned(corners: readonly Point[] | null): void {
    this.plannedLines.set(corners ? [{ points: corners.flatMap(({ x, y }) => [x, y]), color: GOLD.edge, alpha: 1, width: 2.4, minWidth: 4 }] : []);
  }

  /** 選んでいる建物の輪郭を、太い線で囲む。まとめて頼むときは、いくつもある。 */
  choose(buildings: readonly number[]): void {
    this.chosenLine.set(buildings.flatMap((building) => this.ringOf(building, { color: CHOSEN, width: 0.6, minWidth: 3 })));
  }

  /** カーソルの下にある建物の輪郭を描く。 */
  hover(building: number | null): void {
    this.hoverLine.set(this.ringOf(building, { color: POINTED, width: 0.4, minWidth: 1.8 }));
  }

  /** 直した建物から、明かりの届く所まで輪を広げる。 */
  shine(from: Point, size: number, now: number): void {
    this.pulse = this.isCalm ? null : { from, reach: this.reach + size, at: now };
  }

  update(scale: number, time: number): void {
    // 広域では、建物が粒になる。色だけで陣地が分かるように、引くほど濃くする
    this.fill.deepen(0.4 - 0.27 * between(scale, 0.5, 2.4));
    this.nearEdges.dash(9 / scale, 0.55);
    this.planLines.dash(16 / scale, 0.55);
    this.plannedLines.dash(16 / scale, 0.6);
    this.nearEdges.mesh.alpha = between(scale, 0.55, 0.95);
    // 引いた景色では、直せる建物の印を消して、街の明かりだけを見せる
    this.openLines.mesh.alpha = between(scale, 0.95, 1.8);
    this.ring.clear();
    if (!this.pulse) return;
    const passed = (time - this.pulse.at) / RING_SECONDS;
    if (passed >= 1) this.pulse = null;
    else if (passed > 0) {
      const { from, reach } = this.pulse;
      this.ring.circle(from.x, from.y, reach * (1 - (1 - passed) ** 2)).stroke({ width: 2.4 / scale, color: 0xffd9a0, alpha: (1 - passed) * 0.85 });
    }
  }

  private ringOf(building: number | null, look: Omit<Line, 'points'>): Line[] {
    return building === null ? [] : [{ points: outline(this.town.ringOf(building)), ...look }];
  }

  private edges(blocks: readonly number[], look: Omit<Line, 'points'>): Line[] {
    return blocks.flatMap((block) => this.town.blocks[block]!.shape.flatMap((rings) => rings.map((ring) => ({ points: outline(ring), ...look }))));
  }

  private light(layer: LineLayer, blocks: readonly number[], look: Omit<Line, 'points'>, when: (block: number) => number): void {
    layer.set(this.edges(blocks, look));
    const owner = blocks.flatMap((block) => this.town.blocks[block]!.shape.flatMap((rings) => rings.map(() => block)));
    layer.light((index) => (owner[index] === undefined ? FAR : when(owner[index]!)));
  }
}
