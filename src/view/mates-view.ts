// 上から見た地図の上の、仲間ロボットたち。動いている間だけ出す。3Dの街では、立体のロボットがいるので出さない。

import { Container, Graphics, GraphicsContext } from 'pixi.js';
import type { Figure } from '../core/mates.ts';
import { HELPER_BODY } from './pictures.ts';
import type { Backdrop } from './signs.ts';

/** これより引いた縮尺では、動く小さな灯りとして描く。 */
const BODY_FROM = 0.95;
/** 持って走る灯りと、溶接の光の、まわりと芯の色 */
const LIGHTS = { usual: [0xffb45e, 0xfff0cf], weld: [0x7fd0ff, 0xf2fbff] } as const;

interface Node {
  readonly place: Container;
  readonly body: Graphics;
  readonly light: Graphics;
}

export class MatesView {
  readonly layer = new Container({ eventMode: 'none' });
  private readonly nodes: Node[] = [];
  private body: GraphicsContext | null = null;
  private lights: Record<keyof typeof LIGHTS, GraphicsContext> | null = null;

  /** figures は、いま動いている仲間と、作業所で働く仲間。time は、働いている間の灯りをちらつかせるのに使う。 */
  update(view: Backdrop, figures: readonly Figure[], time: number): void {
    const { lens, isFlat } = view;
    const shown = isFlat ? figures : [];
    const isNear = lens.scale >= BODY_FROM;
    shown.forEach((figure, i) => {
      const { place, body, light } = (this.nodes[i] ??= this.add());
      const { doing, since } = figure;
      const { x, y } = lens.toScreen(figure);
      const hop = doing === 'cheer' ? Math.abs(Math.sin(since * 10.4)) * 7 : doing === 'run' ? Math.abs(Math.sin(since * 11)) * 2 : 0;
      place.position.set(x, y - (isNear ? hop : 0));
      place.visible = true;
      body.visible = isNear;
      const isWork = doing === 'work' || doing === 'weld';
      light.context = this.lights![isWork ? 'weld' : 'usual'];
      light.visible = !isNear || isWork;
      light.alpha = isWork ? 0.45 + 0.55 * Math.abs(Math.sin(time * 23 + figure.home + i)) : 1;
    });
    for (const { place } of this.nodes.slice(shown.length)) place.visible = false;
  }

  private add(): Node {
    this.body ??= new GraphicsContext().svg(HELPER_BODY);
    const draw = ([around, core]: readonly [number, number]) => new GraphicsContext().circle(0, 0, 4.5).fill({ color: around, alpha: 0.35 }).circle(0, 0, 2.2).fill(core);
    this.lights ??= { usual: draw(LIGHTS.usual), weld: draw(LIGHTS.weld) };
    const place = new Container();
    const [body, light] = [new Graphics(this.body), new Graphics(this.lights.usual)];
    body.pivot.set(11, 17);
    place.addChild(light, body);
    this.layer.addChild(place);
    return { place, body, light };
  }
}
