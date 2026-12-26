// 全棟の明かりをともし、すべての一角を取り、作業所を置けるだけ置いて、店をすべて強化した街で、仲間を走らせながら、1コマを描くのにかかる時間を測る。
// 開き方: ゲームのアドレスの末尾に ?check を付ける。ほかの街は ?check&town=osaka のように、名札を付ける。

import type { Application, WebGLRenderer } from 'pixi.js';
import { distance } from './core/geo.ts';
import type { Lighting } from './core/lighting.ts';
import { Mates } from './core/mates.ts';
import { rebuild } from './core/territory.ts';
import type { Town } from './core/town.ts';
import type { WalkGraph } from './core/walk-graph.ts';
import { TOP_LEVEL, canHost, isShop, workshopLimit, type Front } from './core/works.ts';
import type { TownView } from './view/town-view.ts';

interface Measure {
  name: string;
  frames: number;
  /** コマの間隔の平均と、遅いほうから5%の境目（ミリ秒） */
  interval: number;
  slowest: number;
  /** 1コマの描画にかかった時間（ミリ秒）。GPU の値を取れないブラウザーでは null。 */
  cpu: number;
  gpu: number | null;
}

/** 1つの見え方で集めた、1コマごとの時間（ミリ秒） */
interface Times {
  intervals: number[];
  cpu: number[];
  gpu: number[];
}

/** 松江では、城下地区の真ん中あたり。街全体のほかは、ここを映す。ほかの街では、起動基地のまわり。 */
const MATSUE = { x: 934, y: 1032 };
const centerOf = (town: Town) => (town.id === 'matsue' ? MATSUE : town.base);
/** ほかのソフトの忙しい時間が1つの見え方に偏らないよう、短く区切って、この回数だけ順番に測る。 */
const ROUNDS = 4;

interface Scene {
  readonly name: string;
  readonly isFlat: boolean;
  /** null で、街全体 */
  readonly scale: number | null;
}

const SCENES: readonly Scene[] = [
  { name: '3D 街全体', isFlat: false, scale: null },
  { name: '3D 建物を選ぶ高さ', isFlat: false, scale: 4.6 },
  { name: '3D 足元', isFlat: false, scale: 18 },
  { name: '上から見た地図', isFlat: true, scale: null },
];

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
/**
 * ほかのソフトが GPU を使っていると、待たされた分だけ長く出る。短く出ることはないので、速いほうから4分の1の値を、このゲームの分とみなす。
 */
const quarter = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 4)]!;
const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

/** 測っている間に走らせる仲間。1回に、映している所のまわりの、この棟数へ送る。 */
const ASKED = 24;
interface Crowd {
  readonly mates: Mates;
  readonly homes: ReadonlySet<number>;
  readonly targets: readonly number[];
  /** 作業所と、そこで働く仲間の数 */
  readonly workshops: ReadonlyMap<number, number>;
  /** 次に送る時刻（秒） */
  next: number;
}

export function startCheck(app: Application, view: TownView, lighting: Lighting, town: Town, graph: WalkGraph, name: string): void {
  app.ticker.stop();
  view.isCalm = true;
  view.keepsFineness = true;
  const scenes = SCENES.filter(({ isFlat }) => isFlat || view.has3d);
  const seconds = Number(new URLSearchParams(location.search).get('check')) || 4;

  const panel = document.createElement('section');
  panel.className = 'check';
  document.querySelector('#ui')!.append(panel);

  lighting.lightEverything(-1000);
  // 一角をすべて取り、直せる建物の輪郭も、実際に遊ぶときより多く出しておく
  const buildings = [...town.buildings.keys()];
  const territory = rebuild(town, { isAwake: true, parts: 0, repaired: buildings.filter((building) => building % 3 > 0), taken: [...town.blocks.keys()] });
  view.show(territory);
  const gap = (building: number) => distance(town.centerOf(building), centerOf(town));
  const mates = new Mates(town, graph);
  const done = [...territory.repaired].sort((a, b) => gap(a) - gap(b));
  const halls = done.filter((building) => canHost(town.buildings[building]!));
  const room = workshopLimit(town.blocks.length);
  // 作業所は、近い順に並べた中から、同じ数ずつとばして選び、街全体に散らす
  const workshops = Array.from({ length: room }, (_, i) => halls[Math.floor((i * halls.length) / room)]!);
  const frontOf = (building: number): Front => ({ building, level: TOP_LEVEL, door: mates.doorOf(building) });
  view.showWorks({ workshops: workshops.map(frontOf), shops: done.filter((building) => isShop(town.buildings[building]!)).map(frontOf) }, -1000);
  const crowd: Crowd = {
    mates, homes: territory.repaired, targets: [...territory.open].sort((a, b) => gap(a) - gap(b)).slice(0, ASKED),
    workshops: new Map(workshops.map((building) => [building, TOP_LEVEL])), next: 0,
  };
  let round = 0;
  const run = async () => {
    round++;
    panel.innerHTML = '<h1>描画の速さを測っています</h1><p>街が動き終わるまで、このタブを開いたままにしてください。</p>';
    const times = scenes.map((): Times => ({ intervals: [], cpu: [], gpu: [] }));
    for (let i = 0; i < ROUNDS; i++) {
      for (const [k, scene] of scenes.entries()) await measure(app, view, town, crowd, scene, seconds / ROUNDS, times[k]!);
    }
    const results = scenes.map(({ name }, k) => sumUp(name, times[k]!));
    report(panel, name, results, view.gl ?? pixiGl(app), app, () => void run());
    document.documentElement.dataset.check = JSON.stringify(results);
    void idle();
  };

  /** 測り終えたら、もう一度測るまで、明かりをともした街をゆっくり映し続ける。 */
  const idle = async () => {
    const mine = round;
    open(view, scenes[0]!);
    for (;;) {
      const now = await nextFrame();
      if (mine !== round) return;
      draw(app, view, town, crowd, scenes[0]!, now / 1000, now / 1000 / 6);
    }
  };

  void run();
}

const pixiGl = (app: Application) => (app.renderer as WebGLRenderer).gl;

/** 測る見え方に切り替える。 */
function open(view: TownView, { isFlat }: Scene): void {
  if (view.isFlat !== isFlat) view.toggle();
}

/** 小さな円を描くように動かしながら、縮尺もわずかに変えて、1コマを描く。 */
function draw(app: Application, view: TownView, town: Town, crowd: Crowd, { scale }: Scene, time: number, t: number): void {
  const { lens } = view;
  if (!view.isChanging) {
    const { yaw = 0, pitch = 0, ...at } = scale === null ? lens.wide : { ...centerOf(town), scale, yaw: 0.3, pitch: 0.7 };
    const reach = 0.06 * (lens.width / at.scale);
    lens.jumpTo({ x: at.x + reach * Math.cos(t * 2), y: at.y + reach * Math.sin(t * 2), scale: at.scale * (1.03 + 0.03 * Math.sin(t * 3)), yaw: yaw + 0.1 * Math.sin(t), pitch });
  }
  const { mates, homes, targets, workshops } = crowd;
  if (time >= crowd.next) crowd.next = Math.max(...mates.send(targets, homes, time)) - 1;
  const { moving, standing, welding } = mates.appear(view.nearby, homes, time, workshops);
  view.update(1 / 60, time, town.base, null, [...moving, ...welding, ...standing]);
  app.render();
}

async function measure(app: Application, view: TownView, town: Town, crowd: Crowd, scene: Scene, seconds: number, { intervals, cpu, gpu }: Times): Promise<void> {
  const gl = scene.isFlat ? pixiGl(app) : view.gl!;
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const queries: WebGLQuery[] = [];
  const collect = () => {
    while (queries.length > 0 && gl.getQueryParameter(queries[0]!, gl.QUERY_RESULT_AVAILABLE)) {
      const query = queries.shift()!;
      gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
  };

  open(view, scene);
  // 開き始めは準備の時間が混ざるので、少し動かしてから数える
  for (let i = 0; i < 40; i++) draw(app, view, town, crowd, scene, (await nextFrame()) / 1000, 0);

  const start = await nextFrame();
  let last = start;
  while (last - start < seconds * 1000) {
    const now = await nextFrame();
    const before = performance.now();
    const query = timer ? gl.createQuery() : null;
    if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    draw(app, view, town, crowd, scene, now / 1000, (now - start) / 1000);
    if (query) {
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      queries.push(query);
    }
    cpu.push(performance.now() - before);
    intervals.push(now - last);
    collect();
    last = now;
  }
  // GPU の時間は、数コマ遅れて届く
  for (let i = 0; i < 30 && queries.length > 0; i++) {
    await nextFrame();
    collect();
  }
}

function sumUp(name: string, { intervals, cpu, gpu }: Times): Measure {
  intervals.sort((a, b) => a - b);
  return {
    name,
    frames: intervals.length,
    interval: average(intervals),
    slowest: intervals[Math.floor(intervals.length * 0.95)]!,
    cpu: quarter(cpu),
    gpu: gpu.length > 0 ? quarter(gpu) : null,
  };
}

function report(panel: HTMLElement, name: string, results: Measure[], gl: WebGL2RenderingContext, app: Application, again: () => void): void {
  const ms = (value: number | null) => (value === null ? '—' : value.toFixed(value < 10 ? 2 : 1));
  const wide = results[0]!;
  // コマの間隔は、画面の更新回数やブラウザーの間引きでも延びる。描画の時間が分かるときは、そちらで判定する
  const cost = wide.gpu === null ? wide.interval : wide.cpu + wide.gpu;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const gpuName = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  panel.innerHTML = `
    <h1>街全体の1コマに${ms(cost)}ミリ秒${cost < 17 ? '。なめらかに動きます' : 'かかっています'}</h1>
    <p>${name}の建物と街灯すべてに明かりをともし、すべての一角を取り、店をすべて強化し、仲間を走らせた状態で測りました。なめらかに動く目安は16.7ミリ秒以下です。</p>
    <table>
      <thead><tr><th></th><th>計算</th><th>描画（GPU）</th><th>コマの間隔</th><th>遅い5%</th></tr></thead>
      <tbody>${results
        .map((r) => `<tr><th>${r.name}</th><td>${ms(r.cpu)}</td><td>${ms(r.gpu)}</td><td>${ms(r.interval)}</td><td>${ms(r.slowest)}</td></tr>`)
        .join('')}</tbody>
    </table>
    <p class="note">単位はミリ秒。計算と描画は、ほかのソフトの分が混ざりにくいように、速いほうから4分の1の値。画面 ${app.canvas.width}×${app.canvas.height}<br><span></span></p>
    <p><button type="button">もう一度測る</button> <a href="./">街へ戻る</a></p>`;
  panel.querySelector('span')!.textContent = gpuName;
  panel.querySelector('button')!.addEventListener('click', again);
}
