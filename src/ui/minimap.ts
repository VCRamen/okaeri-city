// 右上に出し続ける、街全体の小さな地図。陣地、直せる建物、バス停、作業所、強化した店、ロボット、いま見ている範囲を描く。押した所へ、見ている場所を移せる。

import type { TownPlan } from '../content/plan.ts';
import type { Coords, Point } from '../core/geo.ts';
import type { CityMap, RoadKind } from '../core/map-file.ts';
import type { RailwayShown } from '../core/railway.ts';
import { countOf, type Territory } from '../core/territory.ts';
import type { Town } from '../core/town.ts';
import type { WorksShown } from '../core/works.ts';
import type { Lens } from '../view/camera.ts';
import { SIGN_COLORS, WORKSHOP_COLOR, signOf } from '../view/shop-signs.ts';

export interface MinimapActions {
  /** 地点を、画面の真ん中に映す。押したときは、なめらかに移る。引きずっている間は、すぐに映す。 */
  goTo(point: Point, isDragging: boolean): void;
  zoom(factor: number): void;
}

const COLORS = {
  ground: '#141e29', water: '#080e16', shore: '#3b5b78', green: '#1b3029', building: '#2c3a49', road: '#52677d', rail: '#7b8da0',
  own: 'rgb(255 158 66 / 0.62)', gold: 'rgb(255 214 116 / 0.86)', near: '#8fb0cd', lit: '#ffe2ae', open: '#8fd6ff', mate: '#ffc266',
};
/** 描く道と、線の幅（ピクセル） */
const ROADS: Partial<Record<RoadKind, number>> = { trunk: 1.7, primary: 1.6, secondary: 1.3, tertiary: 0.9, unclassified: 0.5, residential: 0.35 };
const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;
/** 直した建物が光る時間（秒） */
const FLASH = 1.4;

export class Minimap {
  private readonly names: TownPlan['names'];
  private readonly canvas: HTMLCanvasElement;
  private readonly map: CityMap;
  private readonly town: Town;
  /** 変わらない地図と、陣地を、別の絵に描いておく。 */
  private readonly base = document.createElement('canvas');
  private readonly land = document.createElement('canvas');
  private territory: Territory | null = null;
  private works: WorksShown = { workshops: [], shops: [] };
  private railway: RailwayShown | null = null;
  /** 終えた大仕事の建物 */
  private cleared: ReadonlySet<number> = new Set();
  private flash: { at: Point; from: number } | null = null;
  /** 1 m を、何ピクセルで描くか */
  private scale = 0.1;
  private ratio = 1;
  private drawn = '';

  constructor(canvas: HTMLCanvasElement, map: CityMap, town: Town, names: TownPlan['names'], actions: MinimapActions) {
    this.names = names;
    this.canvas = canvas;
    this.map = map;
    this.town = town;
    canvas.style.aspectRatio = String((map.play.right - map.play.left) / (map.play.bottom - map.play.top));
    new ResizeObserver(() => this.fit()).observe(canvas);

    const groundAt = (event: PointerEvent): Point => {
      const { left, top } = canvas.getBoundingClientRect();
      return { x: map.play.left + (event.clientX - left) / this.scale, y: map.play.top + (event.clientY - top) / this.scale };
    };
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      actions.goTo(groundAt(event), false);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (canvas.hasPointerCapture(event.pointerId) && Math.hypot(event.movementX, event.movementY) > 0) actions.goTo(groundAt(event), true);
    });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      actions.zoom(Math.exp(-Math.max(-240, Math.min(240, event.deltaY)) * 0.0022));
    }, { passive: false });
  }

  /** いまの陣地に描き直す。 */
  show(territory: Territory): void {
    this.territory = territory;
    this.drawLand();
  }

  /** 作業所と、強化した店を描き直す。 */
  showWorks(works: WorksShown): void {
    this.works = works;
    this.drawLand();
  }

  /** 大仕事の印を描き直す。cleared は、終えた建物。 */
  showTrials(cleared: ReadonlySet<number>): void {
    this.cleared = cleared;
    this.drawLand();
  }

  /** 敷き直した線路と、駅のまわりの範囲を描き直す。 */
  showRailway(railway: RailwayShown): void {
    this.railway = railway;
    this.drawLand();
  }

  /** 直した建物の所を、一度光らせる。 */
  shine(at: Point, now: number): void {
    this.flash = { at, from: now };
  }

  /** 毎コマ呼ぶ。変わったものがなければ、描き直さない。mates は、いま動いている仲間。 */
  update(lens: Lens, robot: Point, chosen: Point | null, mates: readonly Point[], time: number): void {
    const corners = lens.corners();
    if (this.flash && time > this.flash.from + FLASH) this.flash = null;
    const key = [...corners, robot, chosen ?? { x: 0, y: 0 }, ...mates].map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ') + (this.flash ? time : '');
    if (key === this.drawn) return;
    this.drawn = key;

    const context = this.canvas.getContext('2d')!;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(this.base, 0, 0);
    context.drawImage(this.land, 0, 0);
    context.scale(this.ratio, this.ratio);
    const at = (point: Point) => this.toMap(point);

    // いま見ている範囲
    context.beginPath();
    for (const corner of corners) context.lineTo(at(corner).x, at(corner).y);
    context.closePath();
    context.fillStyle = 'rgb(210 232 255 / 0.10)';
    context.fill();
    context.lineJoin = 'round';
    context.strokeStyle = 'rgb(8 14 22 / 0.75)';
    context.lineWidth = 3.4;
    context.stroke();
    context.strokeStyle = '#e6f1fb';
    context.lineWidth = 1.4;
    context.stroke();

    if (this.flash) {
      const t = Math.max(0, (time - this.flash.from) / FLASH);
      const { x, y } = at(this.flash.at);
      context.beginPath();
      context.arc(x, y, 2 + 13 * (1 - (1 - t) ** 2), 0, Math.PI * 2);
      context.strokeStyle = `rgb(255 220 160 / ${(1 - t) * 0.95})`;
      context.lineWidth = 2;
      context.stroke();
    }
    if (chosen) ring(context, at(chosen), 4.4, '#ffffff', 1.6);
    for (const mate of mates) {
      const { x, y } = at(mate);
      context.beginPath();
      context.arc(x, y, 1.9, 0, Math.PI * 2);
      context.fillStyle = COLORS.mate;
      context.fill();
      ring(context, { x, y }, 1.9, '#0c131b', 0.8);
    }
    const { x, y } = at(robot);
    context.beginPath();
    context.arc(x, y, 3.6, 0, Math.PI * 2);
    context.fillStyle = '#ffffff';
    context.fill();
    ring(context, { x, y }, 3.6, '#0c131b', 1.4);
    ring(context, { x, y }, 5, '#8fd6ff', 1.2);
  }

  private toMap({ x, y }: Point): Point {
    return { x: (x - this.map.play.left) * this.scale, y: (y - this.map.play.top) * this.scale };
  }

  private fit(): void {
    const { clientWidth, clientHeight } = this.canvas;
    if (clientWidth === 0) return;
    this.ratio = Math.max(1, devicePixelRatio);
    this.scale = clientWidth / (this.map.play.right - this.map.play.left);
    for (const canvas of [this.canvas, this.base, this.land]) {
      canvas.width = Math.round(clientWidth * this.ratio);
      canvas.height = Math.round(clientHeight * this.ratio);
    }
    this.drawBase();
    this.drawLand();
  }

  private open(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const context = canvas.getContext('2d')!;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.scale(this.ratio, this.ratio);
    context.lineJoin = 'round';
    context.lineCap = 'round';
    this.drawn = '';
    return context;
  }

  private trace(context: CanvasRenderingContext2D, line: Coords, isClosed = true): void {
    for (let i = 0; i < line.length; i += 2) {
      const { x, y } = this.toMap({ x: line[i]!, y: line[i + 1]! });
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    if (isClosed) context.closePath();
  }

  private drawBase(): void {
    const { map } = this;
    const context = this.open(this.base);
    context.fillStyle = COLORS.ground;
    context.fillRect(0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
    const areas = (rings: readonly Coords[], color: string) => {
      context.beginPath();
      for (const line of rings) this.trace(context, line);
      context.fillStyle = color;
      context.fill('evenodd');
    };
    for (const shape of map.green) areas(shape, COLORS.green);
    context.beginPath();
    for (const { ring: line } of map.buildings) this.trace(context, line);
    context.fillStyle = COLORS.building;
    context.fill();
    for (const shape of map.water) {
      areas(shape, COLORS.water);
      context.strokeStyle = COLORS.shore;
      context.lineWidth = 0.8;
      context.stroke();
    }
    context.strokeStyle = COLORS.road;
    for (const [kind, width] of Object.entries(ROADS)) {
      context.beginPath();
      for (const road of map.roads) {
        if (road.kind === kind && !road.isHidden) this.trace(context, road.nodes.flatMap((n) => [map.nodes[n]!.x, map.nodes[n]!.y]), false);
      }
      context.lineWidth = width;
      context.stroke();
    }
    context.beginPath();
    for (const rail of map.rails) this.trace(context, rail, false);
    context.setLineDash([3, 2]);
    context.strokeStyle = COLORS.rail;
    context.lineWidth = 1;
    context.stroke();
    context.setLineDash([]);
  }

  private drawLand(): void {
    const { town, territory } = this;
    const context = this.open(this.land);
    if (territory) {
      const near = new Set([...territory.open, ...territory.repaired].map((building) => town.blockOf[building]!));
      town.blocks.forEach(({ shape }, block) => {
        const { isTaken, isFilled } = countOf(town, territory, block);
        if (!isTaken && !near.has(block)) return;
        context.beginPath();
        for (const line of shape.flat()) this.trace(context, line);
        if (isTaken) {
          context.fillStyle = isFilled ? COLORS.gold : COLORS.own;
          context.fill('evenodd');
        } else {
          context.setLineDash([2.5, 2]);
          context.strokeStyle = COLORS.near;
          context.lineWidth = 0.8;
          context.stroke();
          context.setLineDash([]);
        }
      });
      const dots = (buildings: Iterable<number>, color: string, size: number) => {
        context.fillStyle = color;
        for (const building of buildings) {
          const { x, y } = this.toMap(town.centerOf(building));
          context.fillRect(x - size / 2, y - size / 2, size, size);
        }
      };
      const lines = (crossings: Iterable<number>, color: string) => {
        context.beginPath();
        for (const crossing of crossings) this.trace(context, town.crossings[crossing]!.line.flatMap(({ x, y }) => [x, y]), false);
        context.strokeStyle = color;
        context.lineWidth = 2;
        context.stroke();
      };
      lines(territory.litCrossings, COLORS.lit);
      lines(territory.openCrossings, COLORS.open);
      context.beginPath();
      for (const { corners } of territory.lamps) this.trace(context, corners.flatMap(({ x, y }) => [x, y]), false);
      context.strokeStyle = COLORS.lit;
      context.lineWidth = 1.5;
      context.stroke();
      dots(territory.repaired, COLORS.lit, 1.7);
      dots(territory.open, COLORS.open, 2.2);
      // バス停は、直したものを暖かい丸、直せるものを水色の輪で描く
      const discs = (stops: Iterable<number>, fill: string, edge: string) => {
        for (const stop of stops) {
          const { x, y } = this.toMap(town.stops[stop]!.center);
          context.beginPath();
          context.arc(x, y, 2.6, 0, Math.PI * 2);
          context.fillStyle = fill;
          context.fill();
          ring(context, { x, y }, 2.6, edge, 1.2);
        }
      };
      discs(territory.openStops, COLORS.water, COLORS.open);
      discs(territory.litStops, COLORS.mate, '#0c131b');
      for (const { building, level } of this.works.shops) dots([building], hex(SIGN_COLORS[signOf(town.idOf(building))]!), 1.1 + 0.5 * level);
      for (const { building } of this.works.workshops) diamond(context, this.toMap(town.centerOf(building)), 3.9);
    }
    for (const building of town.trials.keys()) star(context, this.toMap(town.centerOf(building)), 5.6, this.cleared.has(building));
    if (this.railway) this.drawRailway(context, this.railway);
    const base = this.toMap(town.base);
    context.beginPath();
    context.arc(base.x, base.y, 3.2, 0, Math.PI * 2);
    context.fillStyle = territory?.isAwake ? '#ffb866' : '#7f93a7';
    context.fill();
    ring(context, base, 3.2, '#0c131b', 1);
    this.write(context);
  }

  /** つながった工区は明るい線、次に工事する工区は水色の点線で描く。 */
  private drawRailway(context: CanvasRenderingContext2D, { sections, done, isOpen, around }: RailwayShown): void {
    const line = (parts: RailwayShown['sections'], color: string, width: number) => {
      context.beginPath();
      for (const part of parts) this.trace(context, part.flatMap(({ x, y }) => [x, y]), false);
      context.strokeStyle = color;
      context.lineWidth = width;
      context.stroke();
    };
    if (done > 0) {
      line(sections.slice(0, done), '#0c131b', 4.4);
      line(sections.slice(0, done), COLORS.lit, 2.2);
    }
    context.setLineDash([3, 3]);
    if (isOpen) line(sections.slice(done, done + 1), COLORS.open, 2.4);
    if (around) ring(context, this.toMap(around.at), around.reach * this.scale, COLORS.open, 1.2);
    context.setLineDash([]);
  }

  private write(context: CanvasRenderingContext2D): void {
    context.font = '700 10.5px "BIZ UDPGothic", "Yu Gothic UI", sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const { text, of, at } of this.names) {
      const place = at ?? this.map.labels.find((label) => label.text === of);
      if (!place) continue;
      const { x, y } = this.toMap(place);
      context.lineWidth = 3;
      context.strokeStyle = 'rgb(8 14 22 / 0.9)';
      context.strokeText(text, x, y);
      context.fillStyle = '#dfeaf4';
      context.fillText(text, x, y);
    }
  }
}

/** 大仕事の印。終えたものは塗り、まだのものは縁だけにする。 */
function star(context: CanvasRenderingContext2D, { x, y }: Point, size: number, isFilled: boolean): void {
  context.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    const radius = i % 2 === 0 ? size : size * 0.45;
    context.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
  }
  context.closePath();
  context.strokeStyle = '#0c131b';
  context.lineWidth = 3.4;
  context.stroke();
  context.fillStyle = isFilled ? '#ffd674' : '#141e29';
  context.fill();
  context.strokeStyle = '#ffd674';
  context.lineWidth = 1.2;
  context.stroke();
}

/** 作業所の印 */
function diamond(context: CanvasRenderingContext2D, { x, y }: Point, size: number): void {
  context.beginPath();
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) context.lineTo(x + dx * size, y + dy * size);
  context.closePath();
  context.strokeStyle = '#0c131b';
  context.lineWidth = 2.4;
  context.stroke();
  context.fillStyle = hex(WORKSHOP_COLOR);
  context.fill();
}

function ring(context: CanvasRenderingContext2D, { x, y }: Point, radius: number, color: string, width: number): void {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}
