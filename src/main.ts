import { Application } from 'pixi.js';
import { takeNote } from './arrival.ts';
import { chosenTown, townToOpen } from './choice.ts';
import type { TownPlan } from './content/plan.ts';
import { planFrom, type TownCard, type TownFile, type TownList } from './content/town-file.ts';
import { TOWNS } from './content/towns.ts';
import { openBlocks, type BlocksFile } from './core/blocks.ts';
import { crossingsIn } from './core/crossings.ts';
import { stopsIn } from './core/stops.ts';
import { Lighting } from './core/lighting.ts';
import { openMap, project, type CityMap, type MapFile } from './core/map-file.ts';
import { openBuildings, type BuildingsFile } from './core/repair/buildings.ts';
import { openSolids, type SolidsFile } from './core/solids.ts';
import { Town } from './core/town.ts';
import { WalkGraph } from './core/walk-graph.ts';
import { startGame } from './game.ts';
import { mapUrl } from './maps-url.ts';
import { claimSave } from './one-tab.ts';
import { hereNow, keptIn } from './store.ts';
import { choicesFor } from './ui/town-picker.ts';
import { GROUND } from './view/city-view.ts';
import { TownView } from './view/town-view.ts';

const query = new URLSearchParams(location.search);
const isCheck = query.has('check');

/** 地図を読めなかったか。始められなかったわけを、画面で書き分けるのに使う。 */
let isOffline = false;

async function read<T>(name: string): Promise<T> {
  try {
    const response = await fetch(mapUrl(name));
    if (!response.ok) throw new Error(`${name} を読み込めませんでした（${response.status}）`);
    return (await response.json()) as T;
  } catch (error) {
    isOffline = true;
    throw error;
  }
}

/** 駅名か緯度経度から足した街の一覧。読めなければ、手で作った街だけで始める。 */
async function readAdded(): Promise<readonly TownCard[]> {
  try {
    return (await read<TownList>('towns.json')).towns;
  } catch (error) {
    console.warn(error);
    isOffline = false;
    return [];
  }
}

/** 街の地図と建物を読む。 */
async function openTown({ id, base, city, station, bridges, trials }: TownPlan): Promise<{ map: CityMap; town: Town }> {
  const [mapFile, buildingsFile, blocksFile] = await Promise.all([read<MapFile>(`${id}.json`), read<BuildingsFile>(`${id}-buildings.json`), read<BlocksFile>(`${id}-blocks.json`)]);
  const map = openMap(mapFile);
  return { map, town: new Town(openBuildings(buildingsFile).buildings, openBlocks(blocksFile), project(map.projection, base.lat, base.lon), crossingsIn(map, bridges), city.code, station, stopsIn(map), id, trials) };
}

async function open(): Promise<void> {
  // 速さを測る画面は保存に触れないので、ほかのタブで遊んでいても開ける
  if (!isCheck) await claimSave();
  const added = isCheck ? [] : await readAdded();
  const here = isCheck ? query.get('town') ?? TOWNS[0].id : townToOpen(chosenTown(), TOWNS, added, hereNow);
  const planOf = async (id: string): Promise<TownPlan> => TOWNS.find((one) => one.id === id) ?? planFrom(await read<TownFile>(`${id}-town.json`));
  const plan = await planOf(here);
  // 部品と仲間を分け合う、同じ市区町村の街。直した建物は、遠くの灯にも使う
  const others = isCheck ? [] : await Promise.all([...TOWNS, ...added].filter(({ id, city }) => id !== here && city.code === plan.city.code).map(({ id }) => planOf(id)));
  const app = new Application();
  const [{ map, town }, solidsFile, neighbors] = await Promise.all([
    openTown(plan),
    read<SolidsFile>(`${plan.id}-solids.json`),
    Promise.all(others.map(openTown)),
    app.init({
      // 独自のシェーダーが WebGL 用なので、ほかの方式には切り替えない
      preference: ['webgl'],
      background: GROUND,
      // 3Dの街の上に重ねるので、何も描いていない所は透かす
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      eventFeatures: { move: false, globalMove: false, click: false, wheel: false },
    }),
  ]);

  /** 市区町村の番号から、画面に出す名前を引く。いまの一覧にない街の続きは、番号のまま出す。 */
  const cityName = (code: string) => {
    const one = [...TOWNS, ...added].find(({ city }) => city.code === code);
    return one ? `${one.prefecture}${one.city.name}` : `いまはない街（${code}）`;
  };
  const graph = new WalkGraph(map);
  const lighting = new Lighting(map, graph, plan.landmarks(map));
  document.querySelector('#map')!.append(app.canvas);
  const view = new TownView({ app, map, lighting, town, ...openSolids(solidsFile), opening: plan.opening, hasBase: plan.base.id === 'base' });

  const resize = () => {
    app.renderer.resize(innerWidth, innerHeight, devicePixelRatio);
    view.resize(innerWidth, innerHeight, devicePixelRatio);
  };
  addEventListener('resize', resize);
  resize();

  if (isCheck) {
    const { startCheck } = await import('./check.ts');
    startCheck(app, view, lighting, town, graph, plan.name);
  } else {
    startGame({ app, plan, map, graph, lighting, town, view, neighbors, arrival: takeNote(), towns: () => choicesFor(TOWNS, added, here, keptIn), cityName });
  }
}

open().catch((error: unknown) => {
  console.error(error);
  const message = document.createElement('p');
  message.className = 'failure';
  message.textContent = isOffline ? '街の地図を読み込めませんでした。通信を確かめて、もう一度開いてください。続きは残っています。' : '街を表示できませんでした。ブラウザーを最新にして、もう一度開いてください。';
  document.querySelector('#ui')!.append(message);
});
