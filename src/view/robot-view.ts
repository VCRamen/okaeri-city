// 主人公機と、行き先の印。地図の上の位置に、画面では一定の大きさで表示する。

import { Container, Graphics, Sprite } from 'pixi.js';
import type { Point } from '../core/geo.ts';
import { glowTexture } from './glow.ts';
import { ROBOT_BODY } from './pictures.ts';
import type { Backdrop } from './signs.ts';

const ROUTE = 0xa8dcff;

export class RobotView {
  /** 足元の明かり。建物より上、地名より下に重ねる。 */
  readonly light = new Sprite({ texture: glowTexture(), anchor: 0.5, blendMode: 'screen' });
  readonly layer = new Container({ eventMode: 'none' });
  private readonly body = new Container();
  private readonly eyes = new Graphics().circle(15, 16.5, 2.3).circle(25, 16.5, 2.3).fill(0xffc981);
  private readonly goal = pin(9, 3.4);
  private readonly via = pin(6.5, 2.4);
  private readonly hover = new Graphics().circle(0, 0, 5.5).stroke({ width: 2, color: ROUTE, alpha: 0.8 });
  private readonly marks: { node: Container; at: Point | null }[];

  constructor() {
    const drawing = new Container();
    drawing.addChild(new Graphics().svg(ROBOT_BODY), this.eyes);
    drawing.scale.set(0.8);
    drawing.position.set(-16, -33);
    this.body.addChild(drawing);
    this.marks = [this.goal, this.via, this.hover].map((node) => ({ node, at: null }));
    this.layer.addChild(this.hover, this.goal, this.via, this.body);
  }

  show(marks: { goal: Point | null; via: Point | null; hover: Point | null }): void {
    this.marks[0]!.at = marks.goal;
    this.marks[1]!.at = marks.via;
    this.marks[2]!.at = marks.hover;
  }

  /** ahead は進む向き（長さ1）。止まっているときは null。3Dの街では、立体のロボットがいるので、行き先の印だけを出す。 */
  update(view: Backdrop, at: Point, ahead: Point | null, time: number): void {
    const { lens, isFlat, isChanging } = view;
    for (const { node, at: point } of this.marks) {
      node.visible = point !== null && !isChanging;
      if (point) place(node, lens.toScreen(point, isFlat ? 0 : view.heightAt(point)));
    }
    this.body.visible = this.light.visible = isFlat;
    if (!isFlat) return;
    const screen = lens.toScreen(at);
    this.body.position.set(screen.x, screen.y - (ahead ? Math.abs(Math.sin(time * 9)) * 2 : 0));
    this.eyes.position.set((ahead?.x ?? 0) * 2.4, (ahead?.y ?? 0) * 1.4);
    this.light.position.set(screen.x, screen.y);
    this.light.width = this.light.height = Math.min(420, Math.max(120, 90 * lens.scale));
  }
}

function place(node: Container, { x, y }: Point): void {
  node.position.set(x, y);
}

function pin(radius: number, dot: number): Graphics {
  return new Graphics()
    .circle(0, 0, radius)
    .fill({ color: 0x0c131b, alpha: 0.8 })
    .stroke({ width: 2.5, color: ROUTE })
    .circle(0, 0, dot)
    .fill(ROUTE);
}
