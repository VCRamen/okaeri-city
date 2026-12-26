// 復興した地区を巡回する、小さな保守ロボットの絵。

import { Container, Graphics } from 'pixi.js';
import type { District } from '../core/map-file.ts';
import { Beat } from '../core/patrol.ts';
import { advance, depart, type Robot } from '../core/robot.ts';
import type { WalkGraph } from '../core/walk-graph.ts';
import type { Camera } from './camera.ts';
import { HELPER_BODY } from './pictures.ts';

const COUNT = 4;
/** 主人公機の速さに対する割合 */
const PACE = 0.45;
/** これより引いた縮尺では、動く小さな灯りとして描く。 */
const BODY_FROM = 0.95;

interface Helper {
  robot: Robot;
  seed: number;
  node: Container;
  body: Container;
  light: Graphics;
}

export class PatrolView {
  readonly layer = new Container({ eventMode: 'none' });
  private readonly graph: WalkGraph;
  private readonly helpers: { beat: Beat; helper: Helper }[] = [];

  constructor(graph: WalkGraph) {
    this.graph = graph;
  }

  /** 地区に保守ロボットを出す。 */
  send(district: District): void {
    const beat = new Beat(this.graph, district);
    for (let i = 0; i < COUNT; i++) {
      const body = new Container();
      body.addChild(new Graphics().svg(HELPER_BODY));
      body.scale.set(0.85);
      body.pivot.set(11, 17);
      const light = new Graphics().circle(0, 0, 4.5).fill({ color: 0xffb45e, alpha: 0.35 }).circle(0, 0, 2.2).fill(0xfff0cf);
      const node = new Container();
      node.addChild(light, body);
      node.alpha = 0;
      this.layer.addChild(node);
      this.helpers.push({ beat, helper: { robot: { spot: beat.startAt(i + 1), walk: null }, seed: i + 1, node, body, light } });
    }
  }

  update(camera: Camera, seconds: number, time: number): void {
    for (const { beat, helper } of this.helpers) {
      if (!helper.robot.walk) {
        helper.seed += 1.37;
        const route = beat.next(helper.robot.spot, helper.seed);
        if (route) helper.robot = depart(helper.robot, route);
        else helper.robot = { spot: beat.startAt(helper.seed), walk: null };
      }
      helper.robot = advance(this.graph, helper.robot, seconds * PACE);
      const { x, y } = camera.toScreen(helper.robot.spot);
      const isNear = camera.scale >= BODY_FROM;
      helper.body.visible = isNear;
      helper.light.visible = !isNear;
      helper.node.alpha = Math.min(1, helper.node.alpha + seconds);
      helper.node.position.set(x, y - (isNear ? Math.abs(Math.sin(time * 6 + helper.seed)) * 1.2 : 0));
    }
  }
}
