// 3Dの街のカメラと、上から見た地図のカメラ。指した所と、映っている所がずれないことを確かめる。

import { beforeEach, describe, expect, it } from 'vitest';
import { distance, type Point } from '../src/core/geo.ts';
import { Camera, type Lens, type View } from '../src/view/camera.ts';
import { Camera3, USUAL } from '../src/view3d/camera3.ts';
import { ground } from './helpers/solids.ts';
import { map } from './helpers/town.ts';

const RADIAN = Math.PI / 180;
const SIZE = { width: 1600, height: 900 };
/** 京橋川のあたり。遊ぶ範囲の端から離れているので、動かしても端で止まらない。 */
const SPOT: Point = { x: 1100, y: 1250 };
const near = (actual: Point, expected: Point, gap = 0.01) => expect(distance(actual, expected)).toBeLessThan(gap);
const settle = (lens: Lens, seconds = 3) => {
  for (let i = 0; i < seconds * 60; i++) lens.update(1 / 60);
};
const cornersOf = ({ ring }: { ring: ArrayLike<number> }) => Array.from({ length: ring.length / 2 }, (_, i) => ({ x: ring[2 * i]!, y: ring[2 * i + 1]! }));

const LENSES: [string, () => Lens][] = [
  ['3Dの街', () => new Camera3(map.play, ground)],
  ['上から見た地図', () => new Camera(map.play, map.scenery)],
];

describe.each(LENSES)('%sのカメラ', (_, make) => {
  let lens: Lens;
  beforeEach(() => {
    lens = make();
    lens.resize(SIZE.width, SIZE.height);
    lens.jumpTo({ ...SPOT, scale: 4 });
  });

  it('見つめている地点が、画面の真ん中に映る', () => {
    near(lens.toScreen(SPOT), { x: 800, y: 450 });
    expect(lens.scaleAt(SPOT)).toBeCloseTo(4);
  });

  it('画面の点から求めた地面は、同じ点に映る', () => {
    for (const [x, y] of [[0, 899], [1599, 899], [800, 450], [300, 200], [1500, 260]] as const) near(lens.toScreen(lens.toGround({ x, y })), { x, y });
  });

  it('引きずると、つかんだ地面がカーソルについてくる', () => {
    const [from, to] = [{ x: 500, y: 600 }, { x: 760, y: 420 }];
    const held = lens.toGround(from);
    lens.drag(from, to);
    near(lens.toGround(to), held);
  });

  it('拡大しても縮小しても、カーソルの下の地面は動かない', () => {
    const cursor = { x: 1150, y: 640 };
    const under = lens.toGround(cursor);
    for (const factor of [2.5, 1 / 4]) {
      lens.zoomBy(factor, cursor);
      settle(lens);
      near(lens.toGround(cursor), under);
    }
    expect(lens.scale).toBeCloseTo(4 * 2.5 / 4);
  });

  it('決められた範囲より、近づかず、離れない', () => {
    lens.zoomBy(1000);
    settle(lens);
    const closest = lens.scale;
    lens.zoomBy(1 / 100_000);
    settle(lens);
    expect(lens.scale).toBeCloseTo(lens.minScale);
    expect(closest / lens.scale).toBeGreaterThan(40);
    expect(lens.scale).toBeLessThanOrEqual(lens.wide.scale + 1e-9);
  });

  it('どこまで引きずっても、街を見失わない', () => {
    for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      for (let i = 0; i < 60; i++) lens.pan(x * 700, y * 700);
      const { left, top, right, bottom } = map.play;
      expect(lens.x).toBeGreaterThanOrEqual(left - 300);
      expect(lens.x).toBeLessThanOrEqual(right + 300);
      expect(lens.y).toBeGreaterThanOrEqual(top - 300);
      expect(lens.y).toBeLessThanOrEqual(bottom + 300);
    }
  });

  it('頼んだ所へ飛び、ぴったり止まる', () => {
    const goal: View = { x: 1700, y: 1600, scale: 9 };
    lens.flyTo(() => goal, 1.5);
    settle(lens, 1);
    expect(lens.scale).toBeLessThan(9);
    settle(lens, 1);
    near(lens, { x: goal.x, y: goal.y });
    expect(lens.scale).toBeCloseTo(9);
  });

  it('札をよけて、画面の真ん中からずらした所に、地点を映せる', () => {
    for (const shift of [{ x: 240, y: 0 }, { x: -300, y: 130 }, { x: 0, y: -200 }]) {
      lens.jumpTo(lens.aim(SPOT, 6, shift));
      near(lens.toScreen(SPOT), { x: 800 + shift.x, y: 450 + shift.y });
    }
  });
});

describe('3Dの街のカメラ', () => {
  const camera = new Camera3(map.play, ground);
  beforeEach(() => {
    camera.resize(SIZE.width, SIZE.height);
    camera.jumpTo({ ...SPOT, scale: 4, ...USUAL });
  });

  it('どんな形の画面でも、「街全体」に2つの地区が収まる', () => {
    for (const [width, height] of [[1920, 1080], [3440, 1440], [1280, 720], [1024, 768], [800, 600], [900, 1200]] as const) {
      camera.resize(width, height);
      camera.jumpTo(camera.wide);
      for (const { x, y } of map.districts.flatMap(cornersOf).map((corner) => camera.toScreen(corner))) {
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(width);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(height);
      }
    }
  });

  it('「街全体」より、さらに2倍ほど引ける', () => {
    expect(camera.wide.scale / camera.minScale).toBeGreaterThan(2);
  });

  it('北を向くと、北にあるものが上に、東にあるものが右に映る', () => {
    camera.jumpTo({ ...SPOT, scale: 4, yaw: 0, pitch: 50 * RADIAN });
    const [north, east] = [camera.toScreen({ x: SPOT.x, y: SPOT.y - 50 }), camera.toScreen({ x: SPOT.x + 50, y: SPOT.y })];
    expect(north.x).toBeCloseTo(800);
    expect(north.y).toBeLessThan(400);
    expect(east.x).toBeGreaterThan(900);
  });

  it('遠くのものほど、小さく映る', () => {
    const ahead = (meters: number) => ({ x: SPOT.x + Math.sin(USUAL.yaw) * meters, y: SPOT.y - Math.cos(USUAL.yaw) * meters });
    const scales = [-60, 0, 60, 300].map((meters) => camera.scaleAt(ahead(meters)));
    expect(scales).toEqual([...scales].sort((a, b) => b - a));
  });

  it('高いものは、画面の上のほうへ伸びて映る', () => {
    const [foot, top] = [camera.toScreen(SPOT), camera.toScreen(SPOT, 20)];
    expect(top.x).toBeCloseTo(foot.x);
    expect(foot.y - top.y).toBeGreaterThan(20);
  });

  it('カメラより後ろにあるものは、画面のどこにも映らない', () => {
    const behind = { x: SPOT.x - Math.sin(USUAL.yaw) * 900, y: SPOT.y + Math.cos(USUAL.yaw) * 900 };
    expect(camera.toScreen(behind).x).toBeLessThan(-1e5);
    expect(camera.scaleAt(behind)).toBe(0);
  });

  it('回しても傾けても、見つめている地点は動かず、真横や真下の先までは傾かない', () => {
    camera.turnBy(Math.PI / 4);
    camera.turnBy(Math.PI / 4);
    settle(camera);
    near(camera, SPOT);
    expect(camera.yaw - USUAL.yaw).toBeCloseTo(Math.PI / 2);
    for (const pitch of [9, -9]) {
      camera.rotate(0, pitch);
      expect(camera.pitch).toBeGreaterThan(10 * RADIAN);
      expect(camera.pitch).toBeLessThan(Math.PI / 2);
      near(camera.toScreen(camera.focus, camera.focus.z), { x: 800, y: 450 });
    }
  });

  it('向きを変えて飛ぶときは、近いほうへ回る', () => {
    camera.jumpTo({ ...SPOT, scale: 4, yaw: 170 * RADIAN, pitch: 0.8 });
    camera.flyTo(() => ({ ...SPOT, scale: 4, yaw: -170 * RADIAN, pitch: 0.8 }), 1);
    settle(camera, 0.5);
    expect(Math.cos(camera.yaw)).toBeLessThan(-0.98);
  });

  it('城山の上でも、指した所と映っている所がずれない', () => {
    const keep = map.labels.find(({ text }) => text === '松江城 天守')!;
    expect(ground.at(keep)).toBeGreaterThan(20);
    camera.jumpTo({ x: keep.x, y: keep.y, scale: 5, yaw: 0.4, pitch: 60 * RADIAN });
    near(camera.toScreen(keep, ground.at(keep)), { x: 800, y: 450 });
    for (const [x, y] of [[800, 450], [600, 500], [980, 380]] as const) {
      const point = camera.toGround({ x, y });
      near(camera.toScreen(point, ground.at(point)), { x, y }, 0.5);
    }
  });

  it('どこからどう見ても、カメラが城山にもぐらない', () => {
    for (let x = ground.left; x < ground.right; x += 60) {
      for (let y = ground.top; y < ground.bottom; y += 60) {
        for (const yaw of [0, 2, 4]) {
          camera.jumpTo({ x, y, scale: 48, yaw, pitch: 0 });
          expect(camera.eye.z).toBeGreaterThan(ground.at(camera.eye) + 3);
        }
      }
    }
  });
});
