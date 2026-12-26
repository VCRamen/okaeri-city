// 段階9「松江城に挑む」。起動基地のまわりから1棟ずつ直して、暗い3Dの街に明かりを広げる。仲間にも頼んで一角を取り、作業所で作った鉄骨で、店を強化し、松江駅から乃木へ線路を延ばして、列車で隣の街へ行く。道の灯を延ばして城山を越え、城と神社の大仕事を終えると、強化の上限が上がる。

import type { Application } from 'pixi.js';
import { leaveNote, type Arrival } from './arrival.ts';
import { chooseTown } from './choice.ts';
import { NO_STATION } from './content/no-station.ts';
import { BASE_PUZZLE, type TownPlan } from './content/plan.ts';
import { askPriceAt, type BlockPlan, tenth } from './core/crew.ts';
import { bounds, crosses, distance, middle, overlaps, type Box, type Point } from './core/geo.ts';
import { BusRoads, busSeconds } from './core/bus.ts';
import { farTown } from './core/far-lights.ts';
import type { Lighting } from './core/lighting.ts';
import { project, type CityMap } from './core/map-file.ts';
import { Mates } from './core/mates.ts';
import { LAMP_CHAIN, LAMP_LENGTH, LAMP_SIZE, LAMP_WP, lampKind, planLamps, type LampPlan, type LampRoad } from './core/lamp-roads.ts';
import { Play, type Repaired, type TrialDone } from './core/play.ts';
import type { RepairBuilding } from './core/repair/buildings.ts';
import { alongPath, cutPath, headOf, lengthOf, railPath } from './core/rail-path.ts';
import { AROUND, type RailwayShown } from './core/railway.ts';
import { randomFrom } from './core/repair/random.ts';
import { Wiring } from './core/repair/wiring.ts';
import { WALK_SPEED, advance, depart, type Robot } from './core/robot.ts';
import { STRETCHES } from './core/beacon.ts';
import { STOP_REACH } from './core/stops.ts';
import { BALANCE } from './core/balance.ts';
import { countOf, stopCount, takenIn, toLight, without, type Territory } from './core/territory.ts';
import { Timeline } from './core/timeline.ts';
import { nextTop } from './core/trials.ts';
import { housesIn, type Town } from './core/town.ts';
import type { Route, WalkGraph } from './core/walk-graph.ts';
import type { Size } from './core/repair/job.ts';
import { HOLD, blocksToNext, framesFor, isShop, workshopLimit, type Front, type Level } from './core/works.ts';
import { FRAME_NAMES, SIZE_NAMES, areaOf, nameOf, shapeOf } from './repair/words.ts';
import { Bgm } from './sound/bgm.ts';
import { soundStore } from './sound/store.ts';
import { readTracks } from './sound/tracks.ts';
import { Store } from './store.ts';
import {
  baseCard, doneBridgeCard, doneCard, doneStopCard, farBridgeCard, farCard, farStopCard, lampCard, openBridgeCard, openCard, openStopCard, planCard, restOf, rideStopCard, risingCard, shopCard, soonCard, soonLampCard, stationCard, trialCard, workshopCard, workshopName,
  type HostOffer, type LampOffer, type Offer, type RaiseOffer, type Reach, type Ride, type RouteShown, type StationOffer, type StretchOffer, type TopOffer, type TrialOffer,
} from './ui/cards.ts';
import { Desk } from './ui/desk.ts';
import { Hud } from './ui/hud.ts';
import { Minimap } from './ui/minimap.ts';
import { Credits } from './ui/credits.ts';
import { Keeper } from './ui/keeper.ts';
import { TownPicker, type TownChoice } from './ui/town-picker.ts';
import type { Angle } from './view/camera.ts';
import { listenToMap, type Controls } from './view/controls.ts';
import { MatesView } from './view/mates-view.ts';
import { busGlyph, facilityGlyph, lampGlyph } from './view/pictures.ts';
import { RobotView } from './view/robot-view.ts';
import { DISTRICT_UNTIL, Signs } from './view/signs.ts';
import type { TownView } from './view/town-view.ts';
import { USUAL } from './view3d/camera3.ts';
import { LAMP_ROAD_SECONDS } from './view3d/lamp-lights.ts';

interface Parts {
  app: Application;
  /** いまいる街の、ゲーム用のデータ */
  plan: TownPlan;
  map: CityMap;
  graph: WalkGraph;
  lighting: Lighting;
  town: Town;
  view: TownView;
  /** 同じ市区町村の、ほかの街 */
  neighbors: readonly { readonly map: CityMap; readonly town: Town }[];
  /** 隣の街から着いたところなら、着き方 */
  arrival: Arrival | null;
  /** 街を選ぶ画面に並べる街 */
  towns: () => readonly TownChoice[];
  /** 市区町村の番号から、名前を引く。 */
  cityName: (code: string) => string;
}

/** 起動基地か、代わりの保守車両を選んでいることを表す値。建物と橋とバス停は番号で表す（Town.crossings を参照）。 */
const BASE = 'base';
/** これから延ばす道の灯を選んでいることを表す値。どの道かは、road に持つ。 */
const ROAD = 'road';
/** 道を押したと見なす、道の真ん中からの距離（m） */
const PICK_ROAD = 6;
/** 1つ終えたあと、続きの札を開くまでの間（秒） */
const GO_ON = 3.4;
/** 起動基地が動いたときにともる街灯の、基地からの距離（m） */
const FIRST_LAMPS = 30;
/** 直しきったとき、離れた所にいるロボットが着くまでの時間の上限（秒） */
const HURRY = 1.2;
/** 一角を取ったときと、全棟がそろったときの、大きな字を出しておく時間（秒） */
const BLOCK_BANNER = 6;
/** 全棟がそろった一角で、光らせる建物の数の上限と、全部が光り終えるまでの時間（秒） */
const GLITTERS = 24;
const GLITTER_SECONDS = 1.8;
/** 一角の倍率の説明。倍率のないバランスでは、何も足さない。 */
const rateNote = BALANCE.blockRate.half > 1 ? `その一角の作業力の戻る速さは${BALANCE.blockRate.half}倍、全棟を直すと${BALANCE.blockRate.full}倍です。` : '';
/** 一角を取ったとき、囲む道の街灯がともりきるまでの時間（秒） */
const LAMPS_AROUND = 2.2;
/** 橋の街灯が、向こう岸までともりきる時間（秒） */
const LAMPS_ACROSS = 2;
/** 盤面を動かしてから、保存するまでの間（ミリ秒） */
const SAVE_AFTER = 700;
/** 開いたときに、もうともっている明かりの時刻（秒） */
const LONG_AGO = -1000;
/** 回すボタンを1回押したときに回す角度 */
const QUARTER = Math.PI / 4;
/** 窓がともってから、眠っていた仲間が出てくるまでの間（秒） */
const WAKES_AFTER = 0.5;
/** 初めて作業所を作れるようになったときの知らせ */
const firstRoom = (room: number) => `作業所を${room}軒作れます。左上の「作業所を選ぶ」を押すと、直した建物の中から選べます。鉄骨を作って、店と作業所を強化する所です。`;
/** 向き a から b までの、近いほうの回り方（ラジアン） */
const between = (a: number, b: number) => b - a - Math.PI * 2 * Math.round((b - a) / (Math.PI * 2));
/** 線路の工事の印 */
const RAIL_GLYPH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 3 5 21M15 3l4 18M7.6 6h8.8M6.7 10.500h10.600M5.700 15.200h12.600"/></svg>';
/** 列車で走る時間と、線路の先で街を振り返る時間（秒） */
const RIDE = { seconds: 19, look: 5 };
/** 隣の街の駅に着くまでと、着いて振り返る時間（秒） */
const ARRIVE = { seconds: 13, look: 7 };
/** 着く場面で、駅からどれだけ手前から走り始めるか（m） */
const RUN_IN = 650;
/** 街を移るときに、画面が暗くなるまでの時間（ミリ秒） */
const SHADE = 750;
/** 車両が走っていく、遊ぶ範囲の端からの距離（m）。カメラが付いていける所までにする。 */
const RIDE_OUT = 190;
/** ロボットがこれより近くにいるバス停へは、乗らずに歩く（m）。 */
const BESIDE_STOP = 60;
/** バスに乗っている間の縮尺の、建物を選ぶときの縮尺に対する割合 */
const BUS_VIEW = 1.25;
/** 街を映すときに、まわりへ空けておく幅（ピクセル）。まとめて頼む内訳は大きいので、札の分も空ける。 */
const ROOM = { usual: 200, plan: 760 };

/** 画面の全部。列車に乗っている間は、地名を出さない。 */
const WHOLE: Box = { left: -1e6, top: -1e6, right: 1e6, bottom: 1e6 };

export function startGame({ app, plan: here, map, graph, lighting, town, view, neighbors, arrival, towns, cityName }: Parts): void {
  const { base } = here;
  const stationInfo = here.station ?? NO_STATION;
  const home = graph.nearestNode(town.base);
  /** 直す建物の、地図の建物での番号 */
  const houses = housesIn(map);
  const store = new Store(town, map.version, neighbors.map((one) => one.town));
  const { progress, neighbors: kept, isBroken } = store.read();
  const play = new Play(town, here.firstKinds, progress, undefined, kept);
  const basePuzzle = new Wiring(2, randomFrom(BASE_PUZZLE));
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  let robot: Robot = { spot: (progress && graph.nearest(progress.robot, 60)) ?? home, walk: null };
  /** 歩く速さの倍率。直しきったときに、離れた所にいれば急がせる。 */
  let pace = 1;
  let selected: number | typeof BASE | typeof ROAD | null = null;
  /** 選んでいる、これから延ばす道の灯。goal は、向かっている建物。道を選んだだけなら null。 */
  let road: (LampPlan & { readonly goal: number | null }) | null = null;
  /** 直すことが決まり、灯がともるのを待っている道の灯。名札ごと。 */
  const soonRoads = new Map<string, Repaired>();
  let hovered: number | null = null;
  /** 左上に数を出す、いまいる一角 */
  let block = town.blockAt(robot.spot);
  /** 直すことが決まり、明かりがともるのを待っている建物と橋とバス停。保存の上では、もう直っている。 */
  const soon = new Map<number, Repaired>();
  /** 強化が決まり、取り付けが終わるのを待っている建物と、いま見せている Lv. 保存の上では、もう強化してある。 */
  const rising = new Map<number, Level>();
  /** 地図と操作画面に出している陣地、強化、仲間。soon と rising の分は、明かりがともるまで入れない。 */
  let shown: Territory = play.territory;
  let levels: ReadonlyMap<number, Level> = play.works.levels;
  let crew = play.crewWith(shown.repaired, levels);
  /** 札に出している作業力 */
  let wp = 0;
  /** 画面に出している、作業所にひとりでにたまった鉄骨 */
  let ready = 0;
  /** 札に内訳を出している、まとめ依頼。見せたとおりに頼めるように、出している間は変えない。 */
  let plan: BlockPlan | null = null;
  const mates = new Mates(town, graph);
  /** 作業所と、その戸口で溶接を続ける仲間の数。Lv. が上がるとふえる。 */
  let welders: ReadonlyMap<number, number> = new Map();
  /** 「次の建物」を探し始める所と、そこから見て選び終えた建物 */
  let anchor: Point = robot.spot;
  let visited = new Set<number>();
  let isPlaying = false;
  /** 橋を直せることを、もう伝えたか */
  let toldBridge = play.territory.litCrossings.size > 0 || play.neighbors.some((one) => one.progress.territory.litCrossings.size > 0);
  /** 作業力が尽きたときの立て直し方を、もう伝えたか */
  let toldEmpty = false;
  /** 道の灯の延ばし方を、もう伝えたか */
  let toldRoad = play.territory.lamps.length > 0;
  /** バス停を直せることを、もう伝えたか */
  let toldStop = play.territory.litStops.size > 0 || play.neighbors.some((one) => one.progress.territory.litStops.size > 0);
  const busRoads = new BusRoads(map);
  /** バスに乗っている間のようす。from は、走り出す時刻。 */
  let bus: { readonly to: number; readonly path: readonly Point[]; readonly length: number; readonly from: number; at: Point; heading: Point } | null = null;
  /** 街の駅。駅舎は、ふつうの建物として直したあとに、時計を直す。 */
  const { railway } = play;
  const station = railway?.station ?? null;
  /** 隣の街。線路の先にある。 */
  const neighbor = neighbors.find((one) => one.town.id === stationInfo.town)?.town ?? null;
  const farStation = project(map.projection, stationInfo.lat, stationInfo.lon);
  /** 着いたときに振り返る先。隣の街の、直した建物の真ん中。まだなければ、隣の駅。 */
  let farAt = farStation;
  /** 駅から隣の街のほうへ延びる線路 */
  const track = station === null ? [] : railPath(map.rails, town.centerOf(station), farStation);
  /** 駅舎の屋根を出てすぐの、保守車両が待つ所。track の始まりからの長さ（m）。 */
  const stand = station === null ? 0 : Array.from({ length: 200 }, (_, i) => i * 3).find((far) => town.gapTo(station, alongPath(track, far).at) > 12) ?? 0;
  /** 保守車両が走る先。カメラが付いていける所までにする。track の始まりからの長さ（m）。 */
  const edge = (() => {
    const { left, top, right, bottom } = map.play;
    const isNear = ({ x, y }: Point) => x > left - RIDE_OUT && x < right + RIDE_OUT && y > top - RIDE_OUT && y < bottom + RIDE_OUT;
    const whole = track.length > 1 ? lengthOf(track) : 0;
    let far = stand;
    while (far < whole && isNear(alongPath(track, far).at)) far += 5;
    return Math.min(far, whole);
  })();
  /** この街で敷く工区ごとの線路。もう敷いてある街では、車両が走る所までを1つにする。 */
  const sections = !railway ? [] : railway.plan.sections.length > 0 ? cutPath(track, railway.plan.sections.length) : [headOf(track, edge)];
  /** 街を移るために、ページを開き直しているところか */
  let isLeaving = false;
  /** 駅の札で、残っていた記録を開いているか */
  let readsDiary = false;
  /** 列車に乗っている間のようす。isIn は、隣の街から着くところか。 */
  let ride: { readonly from: number; readonly isIn: boolean; at: Point; heading: Point; isTold: boolean } | null = null;
  let time = 0;
  const timeline = new Timeline();

  // 起動基地のない街では、駅に止まっている保守車両が起点になる
  if (base.id === 'train' && track.length > 1) view.baseAt = alongPath(track, stand).at;
  const signs = new Signs(map, [{ facility: base, at: base.id === 'train' ? view.baseAt : home, body: view.baseAt }], []);
  if (station !== null) signs.linkPicture(stationInfo.name, station);
  // 目印の絵の名前には、「松江城 天守」のように、建物の名前が続く
  for (const [site, { name }] of town.trials) for (const { text } of map.labels) if (text.startsWith(name)) signs.linkPicture(text, site);
  for (const one of play.neighbors) {
    const there = neighbors.find((other) => other.town === one.town)!;
    const far = farTown(one.town, one.progress.territory, there.map.projection, map.projection);
    view.showFar(far);
    if (one.town === neighbor && far.center) farAt = far.center;
  }
  const robotView = new RobotView();
  const matesView = new MatesView();
  app.stage.addChild(robotView.light, matesView.layer, signs.layer, robotView.layer);

  const root = document.querySelector<HTMLElement>('#ui')!;
  const bgm = new Bgm(readTracks(), soundStore);
  const hud = new Hud(root, map, here, {
    start,
    restart() {
      store.clear();
      chooseTown(here.from ?? here.id);
      location.reload();
    },
    towns() {
      // 札の棟数に、いま直した分も入れる
      save();
      picker.open();
    },
    keep: () => keeper.open(),
    credits: () => credits.open(),
    byHand,
    atOnce,
    ask,
    toLamp,
    toTrial,
    plan: showPlan,
    askAll,
    host,
    unhost,
    collect,
    make: makeSteel,
    askSteel,
    raise,
    askRaise,
    stretch: extend,
    askStretch: askExtend,
    toBase: selectBase,
    layTrack,
    askTrack,
    depart: leave,
    travel: () => play.isConnected && !ride && !bus && move('quick'),
    diary() {
      readsDiary = !readsDiary;
      showCard();
    },
    toAround,
    toBeside,
    toStation: () => station !== null && select(station),
    ride: takeBus,
    toHost,
    toWorkshop() {
      if (play.works.workshops.length > 0) return cycle(play.works.workshops);
      hud.showNotice(`作業所は、${stationInfo.to}の街にあります。${here.name}で一角を取ると、こちらにも作業所を作れることがあります。`, 12);
    },
    toShop: () => cycle(shopsToRaise()),
    closeCard: cancel,
    next,
    zoom: (factor) => view.lens.zoomBy(factor),
    showRobot: () => lookAt(robot.spot, Math.max(view.lens.scale, view.closeScale)),
    showAll,
    toggleNames() {
      signs.showsNames = !signs.showsNames;
      return signs.showsNames;
    },
    // カメラが左へ向くと、街は右回りに見える
    turn: (way) => view.lens.turnBy(-way * QUARTER),
    faceNorth,
    toggleMap,
  }, progress && {
    repaired: play.territory.repaired.size + play.neighbors.reduce((sum, one) => sum + one.progress.territory.repaired.size, 0),
    taken: play.territory.taken.size + play.elsewhere.taken, savedAt: progress.savedAt, wp: play.countWp(),
    workshops: workshopsNow(), steel: play.works.steel,
  }, isBroken, view.has3d, arrival !== null, bgm);
  const minimap = new Minimap(hud.minimap, map, town, here.names, {
    goTo(point, isDragging) {
      if (isDragging) view.lens.jumpTo(framing([spotBox(point)], view.lens.scale)());
      else lookAt(point, view.lens.scale, 0.5);
    },
    zoom: (factor) => view.lens.zoomBy(factor),
  });
  const desk = new Desk(root, bgm);
  const picker = new TownPicker(root, towns, here.id, (id) => {
    if (isLeaving) return;
    save();
    if (!chooseTown(id)) return hud.showNotice('このブラウザーに保存できないので、ほかの街へは移れません。', 12);
    isLeaving = true;
    hud.dim(true);
    window.setTimeout(() => location.reload(), SHADE);
  });
  // 始まりの画面だけから開くので、入れ替えた続きを、遊びかけの状態で書きつぶすことはない
  const keeper = new Keeper(root, cityName, () => {
    if (isLeaving) return;
    isLeaving = true;
    location.reload();
  });
  const credits = new Credits(root, map);
  let controls: Controls | null = null;

  // ---- 始まり ----

  function start(): void {
    if (isPlaying) return;
    isPlaying = true;
    signs.onlyPictures = false;
    controls = listenToMap(app.canvas, () => view.lens, { pick, hover, cancel, toggleMap });
    hud.begin();
    if (arrival) return arrive(arrival);
    const { isAwake } = play.territory;
    lookAt(robot.spot, view.closeScale, isAwake ? 2.6 : 3.2, USUAL);
    if (!isAwake) timeline.add(time + 2.7, () => selected === null && selectBase());
    // 仲間のいなかった版からの続きでは、直してある建物の分の仲間が、もういる
    if (progress && !progress.power && crew.mates > 0) {
      hud.showNotice(`これまでに直した建物で、${crew.mates}体のロボットが仲間になりました。直せる建物を選ぶと、「仲間に頼む」も選べます。`, 20);
    } else if (roomNow() > 0 && workshopsNow() === 0) hud.showNotice(firstRoom(roomNow()), 20);
  }

  /** 保存した街の明かりを、演出なしでともす。 */
  function relight(): void {
    const { isAwake, repaired, taken, litCrossings, litStops } = play.territory;
    if (isAwake) lighting.lightAround(home, FIRST_LAMPS, LONG_AGO);
    for (const building of repaired) lighting.lightOne(houses[building]!, LONG_AGO);
    for (const own of taken) lighting.lightBlock(town.blocks[own]!.shape, town.base, LONG_AGO, 0);
    for (const crossing of litCrossings) lighting.lightBridge(crossing, town.base, LONG_AGO, 0);
    for (const stop of litStops) lighting.lightStop(stop, LONG_AGO);
    for (const { line } of play.territory.lamps) lighting.lightRoad(line, LONG_AGO, 0);
    if (railway?.isAwake) signs.lightPicture(stationInfo.name, LONG_AGO);
  }

  // ---- 保存 ----

  let waiting = 0;
  let isWarned = false;

  function save(): void {
    window.clearTimeout(waiting);
    waiting = 0;
    if (!isPlaying || isLeaving || !play.territory.isAwake) return;
    if (store.write(play.progress(robot.spot, Date.now()), play.neighbors) || isWarned) return;
    isWarned = true;
    hud.showNotice('このブラウザーに保存できません。閉じると、ここからの続きは残りません。', 15);
  }

  function saveSoon(): void {
    if (!waiting) waiting = window.setTimeout(save, SAVE_AFTER);
  }

  addEventListener('pagehide', () => {
    save();
    bgm.leave();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save();
    bgm.sleep(document.hidden);
  });
  for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, () => bgm.touch(), { capture: true });

  // ---- 建物を選ぶ ----

  function select(building: number): void {
    selected = building;
    road = null;
    view.showPlanned(null);
    plan = null;
    signs.highlight(null);
    view.choose(building);
    drawRailway();
    view.hover(null);
    block = town.blockOf[building] ?? block;
    showStatus();
    const busStop = town.stopOf(building);
    if ((isOpen(building) && !(busStop !== null && needsBus(busStop))) || play.works.isWorkshop(building) || play.works.isLoaded(building) || play.canTry(building) || building === station) walkTo(building);
    else stop();
    showCard();
    keepInView(bounds(town.ringOf(building)), view.boxOf(building));
  }

  function selectBase(): void {
    selected = BASE;
    road = null;
    view.showPlanned(null);
    plan = null;
    view.choose();
    signs.highlight(base.id);
    drawRailway();
    showCard();
    keepInView(spotBox(view.baseAt), view.baseBox());
  }

  /** 選ぶのをやめる。歩いている途中なら立ち止まる。 */
  function cancel(): void {
    if (ride) return skipRide();
    if (bus) return getOff();
    clearChoice();
    stop();
  }

  function clearChoice(): void {
    selected = null;
    road = null;
    plan = null;
    view.choose();
    view.showPlanned(null);
    signs.highlight(null);
    drawRailway();
    hud.closeCard();
  }

  /** 札に出す建物。町名は、左上に出す一角の名前とそろえる。 */
  const shownAs = (building: number): RepairBuilding => ({ ...town.buildings[building]!, town: town.blocks[town.blockOf[building]!]!.town, ...(building === station && { name: stationInfo.name }), ...(town.trialAt(building) && { name: town.trialAt(building)!.name }) });

  function showCard(): void {
    if (selected !== null) hud.openCard(cardText());
  }

  /** 選んだもので、いまできることを書いた札 */
  function cardText(): string {
    if (selected === null) return '';
    if (selected === BASE) return baseCard(base, play.territory.isAwake, play.beacon.reach, stretchOffer(), base.id === 'train' ? stationInfo.to : null);
    if (selected === ROAD) return roadCard();
    const crossing = town.crossingAt(selected);
    const stop = town.stopOf(selected);
    if (stop !== null) return stopCard(stop);
    if (soon.has(selected)) return soonCard(crossing ?? shownAs(selected));
    if (crossing) {
      const own = town.crossings.indexOf(crossing);
      if (shown.litCrossings.has(own)) return doneBridgeCard(crossing);
      if (isOpen(selected)) return openBridgeCard(crossing, offerOf(selected));
      return farBridgeCard(crossing, toLight(town, shown, selected), town.besideCrossing(own).some((building) => town.chainAt(shown.reach).has(building)));
    }
    const building = shownAs(selected);
    if (plan) return planCard(building.town, plan, countWp());
    if (town.trialAt(selected)) return trialCard(building, trialOffer(selected), toLight(town, shown, selected), lampOffer(selected));
    if (shown.repaired.has(selected)) return repairedCard(selected, building);
    if (isOpen(selected)) return openCard(building, offerOf(selected), selected === station ? `直すと、駅の時計と行先表示器も直せるようになります。${railway!.isJoined ? `時計が動くと、${stationInfo.to}との区間が開通します。` : '隣の駅へ線路を延ばす、はじめの一歩です。'}` : '');
    return farCard(building, toLight(town, shown, selected), town.chainAt(shown.reach, false).has(selected) ? 'land' : town.chainAt(shown.reach).has(selected) ? 'bridge' : town.chainAt(shown.reach, true, true).has(selected) ? 'bus' : 'none', reachFor(selected), play.gainOf(selected, shown), lampOffer(selected));
  }

  // ---- 道の灯の札 ----

  /** 前に求めた、次の1本。陣地か目あてが変わるまで使い回す。 */
  let lastLamp: { territory: Territory; target: number; plan: LampPlan | null } | null = null;

  /** 明かりの届いていない建物へ延ばす、次の1本 */
  function lampTo(target: number): LampPlan | null {
    if (isOpen(target) || shown.repaired.has(target)) return null;
    if (lastLamp?.territory !== shown || lastLamp.target !== target) lastLamp = { territory: shown, target, plan: planLamps(town, graph, map.roads, shown, target) };
    return lastLamp.plan;
  }

  const lampOffer = (target: number): LampOffer | null => lampTo(target);

  function roadOffer({ road: own }: LampPlan): Offer {
    return {
      kind: lampKind(own), price: play.lampPrice(own), parts: shown.parts, gain: play.lampGain(own, shown), isStarted: play.isLampStarted(own),
      crew: { ...handsOf(LAMP_WP), mates: crew.mates, together: 0 },
    };
  }

  function roadCard(): string {
    if (!road) return '';
    if (soonRoads.has(road.road.id)) return soonLampCard();
    return lampCard({ length: road.road.length, hops: road.hops, goal: road.goal === null ? null : nameOf(shownAs(road.goal)), reach: shown.reach }, roadOffer(road));
  }

  // ---- 大仕事の札 ----

  function trialOffer(site: number): TrialOffer {
    return {
      plan: town.trialAt(site)!, done: play.trials.doneOf(site), canTry: play.canTry(site) && (isOpen(site) || shown.repaired.has(site)), isStarted: play.trials.stageOf(site) !== null && play.trials.isStarted(site),
      wp: play.trialWp(site), gain: shown.repaired.has(site) ? null : play.gainOf(site, shown), top: topOffer(),
    };
  }

  /** 強化の上限が、次に上がるまでの残り。もう上がらなければ null。 */
  function topOffer(): TopOffer | null {
    const next = nextTop(play.cleared);
    return next && { ...next, left: town.trials.size + play.neighbors.reduce((sum, one) => sum + one.town.trials.size, 0) - play.cleared };
  }

  // ---- バス停の札 ----

  /** 直すと明かりの届く、まだ暗い建物の数 */
  const darkAround = (stop: number) => town.besideStop(stop).filter((building) => !shown.repaired.has(building)).length;
  /** ロボットがいま向かっている所。止まっていれば、いまいる所。 */
  const robotEnd = (): Point => robot.walk?.route.to ?? robot.spot;
  const rideTo = (from: number, stop: number): Ride => ({ stop, name: town.stops[stop]!.name, gap: town.stopGap(from, stop), dark: darkAround(stop) });

  /** そのバス停へ行くのに乗るバス停。ロボットにいちばん近い、直したバス停を選ぶ。行き先も直してあれば、どこからでも乗れる。なければ null。 */
  function boardingFor(stop: number): number | null {
    const at = robotEnd();
    const from = (shown.litStops.has(stop) ? [...shown.litStops] : town.stopsAround(stop).filter((other) => shown.runningStops.has(other)));
    const far = (other: number) => distance(town.stops[other]!.center, at);
    return from.reduce<number | null>((best, other) => (best === null || far(other) < far(best) ? other : best), null);
  }

  const isBeside = (stop: number) => distance(town.stops[stop]!.center, robotEnd()) <= BESIDE_STOP;

  /** 直せるバス停のうち、バスに乗らないと着けないもの。まわりに直した建物があるか、途中まで直したか、もうそばにいれば、歩いて行ける。 */
  function needsBus(stop: number): boolean {
    return shown.openStops.has(stop) && !isBeside(stop) && !play.isStarted(town.stopSite(stop)) && !town.besideStop(stop).some((building) => shown.repaired.has(building)) && boardingFor(stop) !== null;
  }

  function stopCard(stop: number): string {
    const own = town.stops[stop]!;
    const site = town.stopSite(stop);
    if (soon.has(site)) return soonCard(own, darkAround(stop));
    if (shown.litStops.has(stop)) {
      const from = isBeside(stop) ? null : boardingFor(stop);
      const rides = town.stopsAround(stop).filter((other) => shown.openStops.has(other)).map((other) => rideTo(stop, other));
      const beyond = town.stopsAround(stop).filter((other) => !shown.litStops.has(other) && !shown.openStops.has(other)).length;
      return doneStopCard(own, darkAround(stop), from === null || from === stop ? null : rideTo(from, stop), shown.runningStops.has(stop) ? rides : [], stopCount(town, shown, stop), beyond);
    }
    if (!isOpen(site)) return farStopCard(own, toLight(town, shown, site), darkAround(stop));
    const from = boardingFor(stop);
    return needsBus(stop) && from !== null ? rideStopCard(rideTo(from, stop), town.stops[from]!.name) : openStopCard(own, offerOf(site), darkAround(stop), stopCount(town, shown, stop));
  }

  /** 明かりの届いていない建物に届かせるには、届く距離をいくつまで延ばせばよいか。 */
  function reachFor(building: number): Reach {
    const now = shown.reach;
    const rest = STRETCHES.map(({ reach }) => reach).filter((reach) => reach > now);
    const isNext = rest.length > 0 && town.near(building, rest[0]).some((other) => shown.repaired.has(other));
    const needed = isNext ? rest[0]! : town.chainAt(now).has(building) ? null : rest.find((reach) => town.chainAt(reach).has(building)) ?? null;
    return { now, needed, isNext, base: base.name };
  }

  function stretchOffer(): StretchOffer | null {
    const { next, isLoaded } = play.beacon;
    return next && {
      to: next.reach, size: next.size, steel: next.steel, stock: play.works.steel, isLoaded, isStarted: play.beacon.isStarted(), crew: handsOf(next.wp), mates: crew.mates,
      hasWorkshop: workshopsNow() > 0,
    };
  }

  function offerOf(site: number): Offer {
    const price = play.askPriceOf(site);
    return {
      kind: play.kindOf(site), price: play.priceOf(site), parts: shown.parts, gain: play.gainOf(site, shown), isStarted: play.isStarted(site),
      crew: price === null ? undefined : { mates: crew.mates, price, wp: countWp(), limit: crew.limit, together: planOf(site).asked.length },
    };
  }

  /** 直してある建物の札。作業所では鉄骨を作り、店では強化を選べる。 */
  function repairedCard(site: number, building: RepairBuilding): string {
    if (site === station) return stationCard(building, stationOffer());
    const { works } = play;
    const isWorkshop = works.isWorkshop(site);
    if (rising.has(site)) return risingCard(building, works.levelOf(site), isWorkshop);
    const order = [...play.territory.repaired].indexOf(site) + 1;
    const raise = raiseOfferOf(site);
    if (isWorkshop) {
      const making = {
        level: works.levelOf(site), makes: works.yieldOf(site), crew: handsOf(works.makingWp(site)), times: works.timesFor(site, countWp()), ready: play.readySteel(site), refund: works.refundOf(site) + play.readySteel(site),
        frames: framesFor(works.sizeOf(site)).map((size) => ({ size, makes: works.yieldOf(site, undefined, size), isStarted: works.isMaking(site, size) })),
      };
      return workshopCard(building, making, raise && { ...raise, next: works.yieldOf(site, raise.to) }, topOffer());
    }
    return isShop(building) ? shopCard(building, order, works.levelOf(site), raise, topOffer(), play.blockPaceOf(town.blockOf[site]!, shown.repaired, levels).rate) : doneCard(building, order, hostOfferOf(site));
  }

  const clockText = () => new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });

  function stationOffer(): StationOffer {
    const { isAwake, isLoaded, done, goal, work } = railway!;
    return {
      isAwake, isClockStarted: railway!.isClockStarted(), clock: clockText(), board: stationInfo.board, diary: stationInfo.diary, readsDiary, to: stationInfo.to,
      platform: stationInfo.platform, route: routeNow(),
      near: { count: railway!.nearCount(shown.repaired), goal, reach: AROUND }, canBuild: railway!.canBuild(shown.repaired), done, total: railway!.plan.sections.length,
      work: work && {
        size: work.size, steel: work.steel, stock: play.works.steel, isLoaded, isStarted: railway!.isSectionStarted(), crew: handsOf(work.wp), mates: crew.mates,
        hasWorkshop: workshopsNow() > 0,
      },
    };
  }

  /** 路線図。どちらの街でも、松江を左に描く。 */
  function routeNow(): RouteShown {
    const { name } = here;
    return { stops: base.id === 'base' ? [name, stationInfo.to] : [stationInfo.to, name], here: name, isOpen: play.isConnected };
  }

  const handsOf = (price: number) => ({ price, wp: countWp(), limit: crew.limit });

  function raiseOfferOf(site: number): RaiseOffer | null {
    const { works } = play;
    const raise = works.raiseOf(site);
    return raise && {
      to: raise.to, steel: raise.steel, stock: works.steel, isLoaded: works.isLoaded(site), crew: handsOf(raise.wp),
      maker: works.isWorkshop(site) ? 'here' : workshopsNow() > 0 ? 'away' : 'none',
    };
  }

  /** 作業所にできる建物なら、できる鉄骨と、まわりの建物を頼む作業力がどう変わるか。 */
  function hostOfferOf(site: number): HostOffer | null {
    const { works } = play;
    const blocks = blocksToNext(shown.taken.size + play.elsewhere.taken, workshopsNow());
    // 街の全部の一角を取っても、もう作れない
    if (!play.isHall(site) || shown.taken.size + blocks > town.blocks.length) return null;
    const priceWith = (hubs: readonly number[]) => askPriceAt(town, town.centerOf(site), 'small', hubs);
    return { makes: works.yieldOf(site), crew: handsOf(works.makingWp(site)), near: [priceWith(play.hubs), priceWith([...play.hubs, site])], canMove: works.workshops.length > 0, blocks };
  }

  /** 直せる建物と橋とバス停を、いまいる一角から先に、近い順に選ぶ。続けて押すと、次のものへ進む。バスで行く所と大仕事は、ほかになくなったら選ぶ。 */
  function next(): void {
    if (ride || bus) return;
    if (!play.territory.isAwake) return selectBase();
    const stops = [...shown.openStops];
    const near = [...shown.open, ...[...shown.openCrossings].map((crossing) => town.siteOf(crossing)), ...stops.filter((stop) => !needsBus(stop)).map((stop) => town.stopSite(stop))].filter(isOpen);
    const usual = near.filter((site) => !town.trialAt(site));
    const far = stops.map((stop) => town.stopSite(stop)).filter(isOpen);
    const open = usual.length > 0 ? usual : far.length > 0 ? far : near;
    if (open.length === 0) return hud.showNotice(soon.size > 0 ? '仲間が直しています。窓がともると、次の建物に明かりが届きます。' : '明かりの届く建物は、すべて直しました。');
    if (open.every((building) => visited.has(building))) visited = new Set();
    const rest = open.filter((building) => !visited.has(building));
    const here = rest.filter((building) => town.blockOf[building] === block);
    const gap = (building: number) => distance(town.centerOf(building), anchor);
    const nearest = (here.length > 0 ? here : rest).reduce((best, building) => (gap(building) < gap(best) ? building : best));
    visited.add(nearest);
    select(nearest);
  }

  // ---- 歩く ----

  /** 歩いて横切れないもの */
  const barriers = [...map.water.flat(), ...map.buildings.map(({ ring }) => ring)];
  const canCross = (a: Point, b: Point) => !barriers.some((ring) => crosses(a, b, ring));

  /** 橋の、いまいる所から近いほうのたもとまでの経路 */
  function routeToBridge(line: readonly Point[]): Route | null {
    const routes = [line[0]!, line.at(-1)!].map((end) => {
      const spot = graph.nearest(end, 30);
      return spot && graph.route(robot.spot, spot);
    }).filter((route) => route !== null);
    return routes.sort((a, b) => a.length - b.length)[0] ?? null;
  }

  function walkTo(building: number): void {
    const crossing = town.crossingAt(building);
    const route = crossing ? routeToBridge(crossing.line) : graph.visit(robot.spot, town.centerOf(building), 150, canCross);
    if (!route) return stop();
    robot = depart(robot, route);
    pace = 1;
    view.showRoute(robot.walk && route);
  }

  function stop(): void {
    robot = { spot: robot.spot, walk: null };
    view.showRoute(null);
  }

  /** 着くまで急がせる。着くまでの秒数を返す。 */
  function hurry(): number {
    if (!robot.walk) return 0;
    const seconds = (robot.walk.route.length - robot.walk.walked) / WALK_SPEED;
    pace = Math.max(1, seconds / HURRY);
    return seconds / pace;
  }

  let heading: Point | null = null;

  function walk(seconds: number): void {
    if (!robot.walk) return;
    const before = robot.spot;
    robot = advance(graph, robot, seconds * pace);
    const step = distance(before, robot.spot);
    if (step > 0) heading = { x: (robot.spot.x - before.x) / step, y: (robot.spot.y - before.y) / step };
    if (robot.walk) return view.trimRoute(robot.walk.walked);
    view.showRoute(null);
    saveSoon();
  }

  // ---- 直す ----

  function byHand(): void {
    if (selected === BASE) return repairBase();
    if (selected === ROAD) return repairRoad();
    if (selected === null) return;
    if (town.trialAt(selected)) return tryStage(selected);
    if (selected === station && shown.repaired.has(station)) return railway!.isAwake ? undefined : repairClock();
    if (!isOpen(selected)) return;
    const building = selected;
    const crossing = town.crossingAt(building);
    const stop = town.stopAt(building);
    if (stop && needsBus(town.stopOf(building)!)) return takeBus(town.stopOf(building)!);
    const target = crossing || stop ? null : shownAs(building);
    const name = target ? nameOf(target) : stop ? `${stop.name}のバス停` : `${crossing!.name}の街灯`;
    const job = play.jobOf(building);
    hud.closeCard();
    desk.open({
      name,
      size: job.size,
      detail: target ? `${SIZE_NAMES[job.size]}　${areaOf(target)}` : stop ? `まわりに暗い建物 ${darkAround(town.stopOf(building)!)}棟` : `橋　長さ${Math.round(crossing!.length)} m`,
      picture: stop ? busGlyph('currentColor') : shapeOf(target ?? crossing!),
      title: `${name}を直す`,
      done: '復旧成功！',
      puzzle: () => job.puzzle,
      parts: {
        offer: () => ({ price: job.price, parts: play.territory.parts, reward: job.reward }),
        ease: () => play.ease(building) && refresh(),
        finish: () => play.finish(building) && refresh(),
      },
      change: () => job.change(),
      moved: saveSoon,
      solved: () => settle(building),
      closed: () => (soon.has(building) ? lightUp(building) : showCard()),
    });
  }

  function atOnce(): void {
    if (selected === ROAD && road) {
      if (!play.finishLamp(road.road) || !settleRoad(road.road)) return;
      refresh();
      return lightUpRoad(road);
    }
    if (typeof selected !== 'number' || !isOpen(selected) || !play.finish(selected)) return;
    settle(selected);
    refresh();
    lightUp(selected);
  }

  /** 直した建物を街に加えて、演出より先に保存する。 */
  function settle(site: number): void {
    const done = play.complete(site);
    if (!done) return;
    soon.set(site, done);
    save();
  }

  /** 画面に出す陣地と仲間を、いまの分に直す。使った部品と作業力はすぐに減らし、直した建物は、窓がともるまで入れない。 */
  function refresh(): void {
    shown = without(town, play.territory, soon, new Set(soonRoads.keys()));
    levels = new Map([...play.works.levels, ...rising]);
    crew = play.crewWith(shown.repaired, levels);
    showStatus();
  }

  // ---- 仲間に頼む ----

  /** 画面に出す作業力。これから加わる仲間の分は、窓がともってから入れる。 */
  const countWp = () => Math.max(0, [...soon.values(), ...soonRoads.values()].reduce((left, one) => left - one.wp, play.countWp()));

  /** その建物のある一角で、いままとめて頼める建物。仲間が向かっている建物と、その隣でまだ明かりの届いていない建物は入れない。 */
  const planOf = (building: number) => play.planOf(town.blockOf[building]!, crew.mates > 0 ? countWp() : 0, shown.open);

  /** まとめて頼む内訳を、頼む建物を街で囲んで見せる。しまうときは、1棟の札に戻す。 */
  function showPlan(isShown: boolean): void {
    if (typeof selected !== 'number') return;
    plan = isShown ? planOf(selected) : null;
    if (plan?.asked.length === 0) plan = null;
    view.choose(...(plan?.asked ?? [selected]));
    showCard();
    if (!plan || plan.asked.every((building) => isInClear(view.boxOf(building)))) return;
    view.lens.flyTo(framing(plan.asked.map((building) => bounds(town.ringOf(building))), view.lens.scale, undefined, ROOM.plan), 0.9);
  }

  function ask(): void {
    if (selected === ROAD && road) return askRoad(road);
    if (typeof selected === 'number') send([selected]);
  }

  function askAll(): void {
    if (plan) send(plan.asked);
  }

  /** 作業力を払い、演出より先に保存する。窓は、仲間が着いて働いたあとに、1棟ずつともる。 */
  function send(buildings: readonly number[]): void {
    const price = buildings.reduce((sum, building) => sum + (play.askPriceOf(building) ?? Infinity), 0);
    if (crew.mates === 0 || price > countWp() || !buildings.every(isOpen)) return showCard();
    const times = calm.matches ? buildings.map(() => time) : mates.send(buildings, shown.repaired, time);
    // ともる順に頼んでおくと、一角を取った知らせと、棟数がそろう
    const order = buildings.map((building, i) => ({ building, at: times[i]! })).sort((a, b) => a.at - b.at);
    for (const { building, at } of order) {
      const done = play.ask(building);
      if (!done) continue;
      soon.set(building, done);
      timeline.add(at, () => light(building));
    }
    save();
    moveOn(buildings[0]!);
    refresh();
  }

  /** 直し終えた建物から離れて、次を選べるようにする。 */
  function moveOn(site: number): void {
    clearChoice();
    visited = new Set();
    anchor = town.centerOf(site);
  }

  // ---- 道の灯 ----

  /** 選んだ建物へ延ばす、道の灯の次の1本を選ぶ。 */
  function toLamp(): void {
    if (typeof selected !== 'number') return;
    const next = lampTo(selected);
    if (next) selectRoad(next, selected);
  }

  function selectRoad(next: LampPlan, goal: number | null): void {
    clearChoice();
    selected = ROAD;
    road = { ...next, goal };
    const { corners, line } = next.road;
    view.showPlanned(next.road);
    const start = graph.nearest(corners[0]!, 5);
    const route = start && graph.route(robot.spot, start);
    if (route) {
      robot = depart(robot, route);
      pace = 1;
      view.showRoute(robot.walk && route);
    } else stop();
    showCard();
    keepInView(bounds(line.flatMap(({ x, y }) => [x, y])), view.boxOfLine(line));
  }

  /** 街の道を押したとき。明かりの届いていない道なら、そこまで延ばす道の灯を選ぶ。選べる道でなければ false。 */
  function pickRoad(screen: Point): boolean {
    if (!shown.isAwake) return false;
    const spot = graph.nearest(view.lens.toGround(screen), PICK_ROAD);
    if (!spot) return false;
    const next = planLamps(town, graph, map.roads, shown, spot);
    if (next) {
      selectRoad(next, null);
      return true;
    }
    if (!toldRoad && shown.repaired.size > 0) {
      toldRoad = true;
      hud.showNotice(`明かりの届いていない道を押すと、道の灯をのばせます。1本で${LAMP_LENGTH} mまで、続けて${LAMP_CHAIN}本までです。`, 12);
    }
    return false;
  }

  function repairRoad(): void {
    if (!road || soonRoads.has(road.road.id)) return;
    const own = road;
    const job = play.lampJob(own.road);
    hud.closeCard();
    desk.open({
      name: '道の灯',
      size: LAMP_SIZE,
      detail: `道ばたの街灯　長さ${Math.round(own.road.length)} m`,
      picture: lampGlyph('currentColor'),
      title: '道の灯を直す',
      done: '復旧成功！',
      puzzle: () => job.puzzle,
      parts: {
        offer: () => ({ price: job.price, parts: play.territory.parts, reward: 0 }),
        ease: () => play.easeLamp(own.road) && refresh(),
        finish: () => play.finishLamp(own.road) && refresh(),
      },
      change: () => job.change(),
      moved: saveSoon,
      solved: () => settleRoad(own.road),
      closed: () => (soonRoads.has(own.road.id) ? lightUpRoad(own) : showCard()),
    });
  }

  /** 直した道の灯を街に加えて、演出より先に保存する。 */
  function settleRoad(own: LampRoad): boolean {
    const done = play.completeLamp(own);
    if (!done) return false;
    soonRoads.set(own.id, done);
    save();
    return true;
  }

  /** 道の灯を、いちばん近くの仲間に頼む。 */
  function askRoad(own: LampPlan & { readonly goal: number | null }): void {
    if (crew.mates === 0 || LAMP_WP > countWp()) return showCard();
    const done = play.askLamp(own.road);
    if (!done) return showCard();
    soonRoads.set(own.road.id, done);
    save();
    const start = own.road.corners[0]!;
    const far = (building: number) => distance(town.centerOf(building), start);
    const helper = [...shown.repaired].reduce<number | null>((best, building) => (best === null || far(building) < far(best) ? building : best), null);
    timeline.add(calm.matches || helper === null ? time : mates.fit(helper, shown.repaired, time), () => lightRoad(own));
    moveOnRoad(own);
    refresh();
  }

  function moveOnRoad({ road: { corners } }: LampPlan): void {
    clearChoice();
    visited = new Set();
    anchor = corners.at(-1)!;
  }

  function lightUpRoad(own: LampPlan & { readonly goal: number | null }): void {
    moveOnRoad(own);
    timeline.add(time + hurry(), () => lightRoad(own));
  }

  /** 灯が、明かりに近い端から順にともる。向かっている建物があれば、続きの1本か、その建物を選ぶ。 */
  function lightRoad({ road: { id, line, corners }, goal }: LampPlan & { readonly goal: number | null }): void {
    const { opened, openedCrossings, openedStops, wp: joined } = soonRoads.get(id)!;
    const [start, end] = [corners[0]!, corners.at(-1)!];
    soonRoads.delete(id);
    toldRoad = true;
    refresh();
    lighting.lightRoad(line, time, calm.matches ? 0 : LAMP_ROAD_SECONDS);
    drawTerritory(time, start);
    if (!calm.matches) view.sweep(end, shown.reach + 30, time + LAMP_ROAD_SECONDS * 0.8);
    if (joined >= 1) gainAt(end, view.heightAt(end) + 2, `作業力 ＋${Math.floor(joined)}`);
    const reached = [opened.length > 0 && `建物${opened.length}棟`, openedCrossings.length > 0 && `橋${openedCrossings.length}つ`, openedStops.length > 0 && `バス停${openedStops.length}か所`].filter(Boolean);
    const isThere = goal !== null && isOpen(goal);
    const left = goal === null || isThere ? null : lampTo(goal);
    hud.celebrate('道の灯がともりました', isThere ? `${nameOf(shownAs(goal))}に、明かりが届きました`
      : left ? `${nameOf(shownAs(goal!))}まで、あと${left.hops}本です`
      : reached.length > 0 ? `${reached.join('、')}に、新しく明かりが届きました` : 'この先へも、続けてのばせます');
    if (goal === null) return;
    timeline.add(time + GO_ON, () => {
      if (selected !== null || desk.isOpen || ride || bus) return;
      const next = lampTo(goal);
      if (next) selectRoad(next, goal);
      else select(goal);
    });
  }

  // ---- 大仕事 ----

  /** まだ終えていない大仕事を選ぶ。続けて押すと、次の1件へ進む。全部終えたら、終えた所を順に選ぶ。 */
  function toTrial(): void {
    const all = [...town.trials.keys()];
    const left = all.filter((site) => !play.trials.isCleared(site));
    if (all.length === 0) return hud.showNotice(`大仕事は、${stationInfo.to}の街にあります。`, 10);
    // すぐ挑める所から選ぶ
    cycle(left.length > 0 ? left.sort((a, b) => Number(isOpen(b)) - Number(isOpen(a))) : all);
  }

  /** いまの段を、自分の手で解く。 */
  function tryStage(site: number): void {
    const { trials } = play;
    const stage = trials.stageOf(site);
    if (!stage || !play.canTry(site) || !(isOpen(site) || shown.repaired.has(site))) return;
    const { name, stages } = town.trialAt(site)!;
    const job = trials.jobOf(site);
    let result: TrialDone | null = null;
    hud.closeCard();
    desk.open({
      name: stage.name,
      size: stage.size,
      detail: `${name}　${stage.index + 1}/${stages.length}段${stage.isBlind ? '<br>手がかりのない問題です' : ''}`,
      picture: shapeOf(town.buildings[site]!),
      title: `${name}の${stage.name}を直す`,
      done: stage.index + 1 < stages.length ? `${stage.index + 1}段目 復旧成功！` : '全段 復旧成功！',
      puzzle: () => job.puzzle,
      parts: {
        offer: () => ({ price: 0, parts: play.territory.parts, reward: 0, helps: job.helps }),
        ease: () => play.easeTrial(site) && refresh(),
        finish: null,
      },
      change: () => job.change(),
      note: '楽にしても、もらえるものは変わりません。途中でやめても、この段の続きから始められます。',
      moved: saveSoon,
      solved() {
        result = play.completeTrial(site);
        if (result?.repaired) soon.set(site, result.repaired);
        save();
      },
      closed() {
        if (!result) return showCard();
        const done = result;
        const robotAt = robot.walk?.route.to ?? robot.spot;
        moveOn(site);
        timeline.add(time + hurry(), () => showStage(site, done, robotAt));
      },
    });
  }

  /** 終えた段の明かりをともす。最後の段なら、建物の全体に明かりが戻る。 */
  function showStage(site: number, { done, total, wp: own, parts, steel, repaired, top }: TrialDone, robotAt: Point): void {
    const { name, stages } = town.trialAt(site)!;
    const from = town.centerOf(site);
    const isLast = done === total;
    const before = shown;
    const { size: takenBefore } = before.taken;
    if (repaired) light(site, robotAt);
    else refresh();
    drawTrials(time);
    view.shine(site, time);
    minimap.shine(from, time);
    if (!isLast) {
      showGain(site, `作業力 ＋${own}`);
      hud.celebrate(`${stages[done - 1]!.name}が直りました`, `${name}　${done}/${total}段　次は、${stages[done]!.name}です`);
      timeline.add(time + GO_ON, () => selected === null && !desk.isOpen && !ride && !bus && select(site));
      return;
    }
    const joined = Math.floor(own + (repaired?.wp ?? 0));
    showGain(site, `部品 ＋${parts + (repaired?.found ?? 0)}　鉄骨 ＋${steel}　作業力 ＋${joined}`);
    view.lens.flyTo(framing([bounds(town.ringOf(site))], view.closeScale * 0.85), 2);
    view.sweep(from, 260, time + 0.4);
    hud.celebrate(`${name}に明かりが戻りました`, top ? `店と作業所を、Lv.${top} まで強化できるようになりました` : `大仕事を${play.cleared}件終えました`);
    if (shown.taken.size > takenBefore) hud.showNotice(`${name}のある一角も、自分のものになりました。囲む道に明かりが戻っています。${rateNote}`, 14);
    else if (repaired && repaired.filled !== null) hud.showNotice(`${name}のある一角も、全棟がそろいました。${blockNote(repaired.filled, before)}`, 14);
    else if (top && shopsToRaise().length > 0) hud.showNotice('左上の「強化する店へ」を押すと、強化できる店を順に選べます。', 14);
  }

  /** 大仕事の明かりと、街と右上の地図の印を描き直す。now を渡すと、新しく終えた段が、now からともる。 */
  function drawTrials(now?: number): void {
    if (town.trials.size === 0) return;
    const { trials } = play;
    view.showTrials(trials.done, now);
    minimap.showTrials(new Set([...town.trials.keys()].filter((site) => trials.isCleared(site))));
    signs.setTrials(play.territory.isAwake ? [...town.trials].filter(([site]) => !trials.isCleared(site)).map(([building, { name, stages }]) => {
      const done = trials.doneOf(building);
      return { building, at: town.centerOf(building), text: done > 0 ? `${name}　${done}/${stages.length}段` : name };
    }) : []);
  }

  function repairBase(): void {
    if (play.territory.isAwake) return;
    hud.closeCard();
    desk.open({
      name: base.name,
      detail: `${base.place}・復興設備`,
      picture: facilityGlyph(base.id, 'currentColor'),
      title: `${base.name}を直す`,
      done: '復旧成功！',
      puzzle: () => basePuzzle,
      parts: null,
      change: null,
      moved() {},
      solved() {
        play.wake();
        save();
      },
      closed: (isSolved) => (isSolved ? wakeUp() : showCard()),
    });
  }

  /** 起動基地が動き、最初の一灯がともって、まわりの建物の輪郭が光る。 */
  function wakeUp(): void {
    clearChoice();
    refresh();
    lighting.lightAround(home, FIRST_LAMPS, time);
    drawTerritory(time + 0.9, town.base);
    drawBase();
    drawTrials();
    view.lens.flyTo(framing(town.starters.map((building) => bounds(town.buildings[building]!.ring))), 1.8);
    if (!calm.matches) view.sweep(town.base, 140, time + 0.5);
    hud.showNotice(`まわりの${shown.open.size}棟に明かりが届きました。青い縁の建物をクリックして、1棟ずつ直してください。`, 20);
  }

  // ---- 作業所と強化 ----

  /** 両方の街の、作業所の数 */
  function workshopsNow(): number {
    return play.works.workshops.length + play.elsewhere.workshops;
  }

  /** 画面の上で、作業所をあと何軒作れるか */
  const roomNow = () => Math.max(0, workshopLimit(shown.taken.size + play.elsewhere.taken) - workshopsNow());

  /** 一覧から、いま選んでいるものの次を選ぶ。選んでいなければ、先頭を選ぶ。 */
  function cycle(sites: readonly number[]): void {
    const at = typeof selected === 'number' ? sites.indexOf(selected) : -1;
    if (sites.length > 0) select(sites[(at + 1) % sites.length]!);
  }

  /** 作業所にできる建物を、大きい順に選ぶ。大きいほど、1回にたくさん作れる。 */
  function toHost(): void {
    const area = (building: number) => town.buildings[building]!.area;
    const halls = [...shown.repaired].filter((building) => play.canHost(building)).sort((a, b) => area(b) - area(a));
    if (halls.length === 0) return hud.showNotice('作業所にできる建物が、まだありません。用途の分からない建物、事務所、倉庫のどれかを直すと、選べます。', 12);
    cycle(halls);
  }

  /** 強化できる店。Lv. の低い順に、起動基地に近い順。 */
  function shopsToRaise(): number[] {
    const { works } = play;
    const far = (building: number) => distance(town.centerOf(building), town.base);
    return [...shown.repaired].filter((building) => isShop(town.buildings[building]!) && !rising.has(building) && works.raiseOf(building))
      .sort((a, b) => works.levelOf(a) - works.levelOf(b) || far(a) - far(b));
  }

  /** 選んだ建物を、作業所にする。 */
  function host(): void {
    if (typeof selected !== 'number' || !play.openWorkshop(selected)) return;
    const site = selected;
    save();
    refresh();
    drawWorks(time);
    view.shine(site, time);
    minimap.shine(town.centerOf(site), time);
    walkTo(site);
    showCard();
    hud.showNotice(`${workshopName(shownAs(site))}ができました。鉄骨を組み立てると、店と作業所を強化できます。`, 12);
  }

  /** 作業所にひとりでにたまった鉄骨を、全部受け取る。 */
  function collect(): void {
    const steel = play.collectSteel();
    if (steel === 0) return;
    save();
    showStatus();
    hud.rewriteCard(cardText());
    hud.showNotice(`作業所でできていた鉄骨を、${steel}本受け取りました。`, 6);
  }

  /** 選んだ作業所をたたみ、別の建物を選べるようにする。強化に使った鉄骨と、たまっていた鉄骨は、全部受け取る。 */
  function unhost(): void {
    if (typeof selected !== 'number' || rising.has(selected)) return;
    const name = workshopName(shownAs(selected));
    const steel = play.closeWorkshop(selected);
    if (steel === null) return;
    save();
    refresh();
    drawWorks(time);
    if (steel > 0) showGain(selected, `鉄骨 ＋${steel}`);
    showCard();
    hud.showNotice(`${name}をたたみました。左上の「作業所を選ぶ」か、街の建物をクリックして、次の作業所を選べます。`, 12);
  }

  /** 選んだ作業所で、鉄骨を手で組み立てる。1組できるたびに、次の問題に替わる。 */
  function makeSteel(size: Size): void {
    const { works } = play;
    if (typeof selected !== 'number' || !works.isWorkshop(selected) || rising.has(selected)) return;
    const site = selected;
    const target = shownAs(site);
    const job = works.makingOf(site, size);
    let made = 0;
    hud.closeCard();
    desk.open({
      name: workshopName(target),
      detail: `加工（${FRAME_NAMES[size]}）　1組できると、鉄骨${works.yieldOf(site, undefined, size)}本`,
      picture: shapeOf(target),
      title: `${workshopName(target)}で鉄骨を組み立てる`,
      done: '完成！',
      puzzle: () => job.puzzle,
      parts: {
        offer: () => ({ price: 0, parts: play.territory.parts, reward: 0 }),
        ease: () => play.easeMaking(site, size) && refresh(),
        finish: null,
      },
      change: () => job.change(),
      note: '楽にしても、できる数は変わりません。',
      moved: saveSoon,
      solved() {
        made = works.takeMade(site, size);
        save();
      },
      closed(isSolved) {
        if (isSolved) takeSteel(site, made);
        showCard();
      },
    });
  }

  /** 加工を、仲間に頼む。作業所の中でする仕事なので、すぐにできあがる。 */
  function askSteel(times: number): void {
    if (typeof selected !== 'number' || play.works.makingWp(selected) * times > countWp()) return showCard();
    const made = play.askSteel(selected, times);
    if (made === 0) return showCard();
    save();
    takeSteel(selected, made);
    showCard();
  }

  /** できた鉄骨を、手持ちに加えて見せる。 */
  function takeSteel(site: number, made: number): void {
    showStatus();
    view.weld(site, time);
    showGain(site, `鉄骨 ＋${made}`);
  }

  /** 強化の鉄骨を運び入れて、手で取り付ける。鉄骨が減るのは、始めるときの1度だけ。 */
  function raise(): void {
    if (typeof selected !== 'number' || rising.has(selected)) return;
    const { works } = play;
    const site = selected;
    const next = works.raiseOf(site);
    if (!next || !works.load(site)) return showCard();
    save();
    showStatus();
    const target = shownAs(site);
    const name = works.isWorkshop(site) ? workshopName(target) : nameOf(target);
    const job = works.fittingOf(site);
    walkTo(site);
    hud.closeCard();
    desk.open({
      name,
      detail: `強化　Lv.${next.to} への取り付け`,
      picture: shapeOf(target),
      title: `${name}を Lv.${next.to} へ強化する`,
      done: `Lv.${next.to} 強化成功！`,
      puzzle: () => job.puzzle,
      parts: null,
      change: () => job.change(),
      moved: saveSoon,
      solved() {
        const before = works.levelOf(site);
        if (play.completeRaise(site) === null) return;
        rising.set(site, before);
        save();
      },
      closed(isSolved) {
        if (!isSolved) return showCard();
        moveOn(site);
        timeline.add(time + hurry(), () => rise(site));
      },
    });
  }

  /** 強化の取り付けを、仲間に頼む。店へは、作業所の仲間が鉄骨を運ぶ。 */
  function askRaise(): void {
    if (typeof selected !== 'number' || rising.has(selected)) return;
    const { works } = play;
    const site = selected;
    const before = works.levelOf(site);
    if ((works.raiseOf(site)?.wp ?? Infinity) > countWp() || play.askRaise(site) === null) return showCard();
    rising.set(site, before);
    save();
    const helpers = works.isWorkshop(site) || works.workshops.length === 0 ? shown.repaired : works.workshops;
    timeline.add(calm.matches ? time : mates.fit(site, helpers, time), () => rise(site));
    moveOn(site);
    refresh();
  }

  /** 取り付けが終わり、店の看板や作業所の明かりが、1段明るくなる。 */
  function rise(site: number): void {
    const before = crew;
    rising.delete(site);
    refresh();
    drawWorks(time);
    view.shine(site, time);
    minimap.shine(town.centerOf(site), time);
    hud.rewriteCard(cardText());
    const { works } = play;
    showGain(site, works.isWorkshop(site)
      ? `Lv.${works.levelOf(site)}　加工1回で鉄骨${works.yieldOf(site)}本`
      : `Lv.${works.levelOf(site)}　上限 ＋${crew.limit - before.limit}　戻る速さ ＋${tenth(crew.pace - before.pace)}`);
  }

  // ---- 起動基地の強化 ----

  /** 鉄骨を運び入れて、明かりの届く距離を延ばす強化を、手で取り付ける。鉄骨が減るのは、始めるときの1度だけ。 */
  function extend(): void {
    const { next } = play.beacon;
    if (!next || !play.loadStretch()) return showCard();
    save();
    showStatus();
    const job = play.beacon.job();
    hud.closeCard();
    desk.open({
      name: base.name,
      detail: `明かりの届く距離　${play.beacon.reach} m → ${next.reach} m`,
      picture: facilityGlyph(base.id, 'currentColor'),
      title: `${base.name}を強化して、明かりの届く距離を延ばす`,
      done: '強化成功！',
      puzzle: () => job.puzzle,
      parts: {
        offer: () => ({ price: 0, parts: play.territory.parts, reward: 0 }),
        ease: () => play.easeStretch() && refresh(),
        finish: null,
      },
      change: () => job.change(),
      note: '運び入れた鉄骨は、そのまま使えます。',
      moved: saveSoon,
      solved() {
        play.completeStretch();
        save();
      },
      closed: (isSolved) => (isSolved ? spread() : showCard()),
    });
  }

  /** 明かりの届く距離を延ばす強化を、仲間に頼む。 */
  function askExtend(): void {
    if ((play.beacon.next?.wp ?? Infinity) > countWp() || play.askStretch() === null) return showCard();
    save();
    spread();
  }

  /** 街じゅうの直した建物から、明かりが遠くまで届くようになる。新しく直せる建物を見せる。 */
  function spread(): void {
    const before = shown.open;
    clearChoice();
    visited = new Set();
    refresh();
    drawTerritory(time + 0.3, town.base);
    if (!calm.matches) view.sweep(town.base, 400, time);
    const opened = [...shown.open].filter((building) => !before.has(building));
    if (opened.length > 0) view.lens.flyTo(framing(opened.map((building) => bounds(town.ringOf(building)))), 1.8);
    hud.celebrate(`明かりが${shown.reach} m先まで届くようになりました`, opened.length > 0 ? `新しく${opened.length}棟を直せるようになりました` : 'これから直す建物のまわりにも、遠くまで届きます');
  }

  /** 列車やバスに乗っている間は、操作画面と、直せる所の青い印をしまって、景色だけを見せる。 */
  function showRide(isRiding: boolean): void {
    hud.ride(isRiding);
    view.hideMarks(isRiding);
    if (isRiding) hover(null);
  }

  // ---- バス ----

  /** 直したバス停から、バスで行く。何も使わない。遠くにいるときは、ロボットが乗り場まで急ぐ。 */
  function takeBus(to: number): void {
    const from = boardingFor(to);
    if (ride || bus || from === null || from === to || !(shown.litStops.has(to) || isOpen(town.stopSite(to)))) return;
    if (!isBeside(from)) walkTo(town.stopSite(from));
    const wait = hurry();
    clearChoice();
    const path = busRoads.between(town.stops[from]!, town.stops[to]!);
    bus = { to, path, length: lengthOf(path), from: time + wait + 0.35, ...alongPath(path, 0) };
    if (calm.matches) return getOff();
    showRide(true);
  }

  /** 走るバスをカメラで追う。見ている向きは変えない。 */
  function runBus(seconds: number): void {
    if (!bus) return;
    const t = Math.min(1, Math.max(0, (time - bus.from) / busSeconds(bus.length)));
    Object.assign(bus, alongPath(bus.path, bus.length * t * t * (3 - 2 * t)));
    view.placeBus(bus, t > 0);
    const { lens } = view;
    const near = 1 - Math.exp(-seconds * 4);
    const to = lens.aim(bus.at, lens.scale * ((view.closeScale * BUS_VIEW) / lens.scale) ** near, { x: 0, y: 0 });
    lens.jumpTo({ ...to, x: lens.x + (to.x - lens.x) * near, y: lens.y + (to.y - lens.y) * near });
    if (t >= 1) getOff();
  }

  /** 着いたバス停の前に降りて、そこを次の起点にする。途中で押したときは、走る所をとばす。 */
  function getOff(): void {
    if (!bus) return;
    const { to } = bus;
    const { center } = town.stops[to]!;
    bus = null;
    showRide(false);
    view.placeBus(null);
    robot = { spot: graph.nearest(center, 150) ?? robot.spot, walk: null };
    view.showRoute(null);
    block = town.blockAt(robot.spot);
    anchor = center;
    visited = new Set();
    saveSoon();
    select(town.stopSite(to));
  }

  // ---- 駅と線路 ----

  /** 駅の時計と行先表示器を、手で直す。 */
  function repairClock(): void {
    const job = railway!.clockJob();
    hud.closeCard();
    desk.open({
      name: stationInfo.name,
      detail: '駅の時計と行先表示器',
      picture: facilityGlyph('station', 'currentColor'),
      title: `${stationInfo.name}の時計と行先表示器を直す`,
      done: '復旧成功！',
      puzzle: () => job.puzzle,
      parts: null,
      change: () => job.change(),
      moved: saveSoon,
      solved() {
        play.wakeStation();
        save();
      },
      closed(isSolved) {
        if (isSolved) wakeStation();
        else showCard();
      },
    });
  }

  /** 時計が動き、駅名標と行先表示器がともる。少しあとに、残っていた記録を開いて見せる。 */
  function wakeStation(): void {
    readsDiary = true;
    clearChoice();
    timeline.add(time + 3.4, () => selected === null && select(station!));
    signs.lightPicture(stationInfo.name, time);
    view.shine(station!, time);
    minimap.shine(town.centerOf(station!), time);
    drawRailway();
    showStatus();
    if (play.isConnected) hud.celebrate(`${routeNow().stops.join('と')}の区間が開通しました`, `左上の「${stationInfo.to}へ行く」で、いつでもすぐに行き来できます`);
    else hud.celebrate(`${stationInfo.name}の時計が動きはじめました`, `行先表示器に、${stationInfo.board.stops.map(({ name }) => name).join('と')}の名前がともりました`);
  }

  /** 鉄骨を運び入れて、いまの工区の線路を手で敷く。鉄骨が減るのは、始めるときの1度だけ。 */
  function layTrack(): void {
    if (!railway?.work || !play.loadSection()) return showCard();
    save();
    showStatus();
    const { index } = railway.work;
    const job = railway.sectionJob();
    hud.closeCard();
    desk.open({
      name: `${stationInfo.to}への線路`,
      detail: `第${index + 1}工区　全部で${sections.length}工区`,
      picture: RAIL_GLYPH,
      title: `${stationInfo.to}への線路の、第${index + 1}工区を敷く`,
      done: `第${index + 1}工区 完成！`,
      puzzle: () => job.puzzle,
      parts: {
        offer: () => ({ price: 0, parts: play.territory.parts, reward: 0 }),
        ease: () => play.easeSection() && refresh(),
        finish: null,
      },
      change: () => job.change(),
      note: '運び入れた鉄骨は、そのまま使えます。',
      moved: saveSoon,
      solved() {
        play.completeSection();
        save();
      },
      closed: (isSolved) => (isSolved ? joinSection(index) : showCard()),
    });
  }

  /** いまの工区を、仲間に頼む。 */
  function askTrack(): void {
    const index = railway?.work?.index;
    if (index === undefined || railway!.work!.wp > countWp() || play.askSection() === null) return showCard();
    save();
    joinSection(index);
  }

  /** 線路が1区切り延び、灯が駅の側から順にともる。 */
  function joinSection(index: number): void {
    clearChoice();
    refresh();
    drawRailway(time);
    const box = bounds(sections[index]!.flatMap(({ x, y }) => [x, y]));
    if (!calm.matches) view.sweep(sections[index]![0]!, 160, time);
    view.lens.flyTo(framing([box], view.closeScale), 1.6);
    const left = sections.length - index - 1;
    hud.celebrate(`第${index + 1}工区がつながりました`, left > 0 ? `${stationInfo.to}まで、あと${left}工区です` : `${stationInfo.name}から、${stationInfo.to}へ発車できます`);
    if (left === 0) placeTrain();
    hud.showNotice(left > 0 ? `左上の「${stationInfo.name}へ」を押すと、次の工区へ進めます。` : `保守車両が、${stationInfo.platform}で待っています。左上の「${stationInfo.name}へ」を押すと、発車できます。`, 14);
  }

  /** 線路がつながっていれば、駅に保守車両を止めておく。 */
  function placeTrain(): void {
    view.placeTrain(railway?.isJoined ? alongPath(track, stand) : null);
  }

  /** 駅のまわりで、直せる建物のうち、駅にいちばん近いものを選ぶ。 */
  /** 選んだバス停のまわりで、いま直せる建物のうち、いちばん近いものを選ぶ。 */
  function toBeside(): void {
    const stop = typeof selected !== 'number' ? null : town.stopOf(selected);
    if (stop === null) return;
    const { center } = town.stops[stop]!;
    const far = (building: number) => distance(town.centerOf(building), center);
    const [building] = town.besideStop(stop).filter(isOpen).sort((a, b) => Number(town.trialAt(a) !== null) - Number(town.trialAt(b) !== null) || far(a) - far(b));
    if (building !== undefined) select(building);
    else hud.showNotice(soon.size > 0 ? '仲間が直しています。窓がともると、次の建物に明かりが届きます。' : 'バス停のまわりに、いま直せる建物がありません。建物づたいに、明かりを広げてください。', 12);
  }

  function toAround(): void {
    const building = railway?.around.find((one) => isOpen(one) && !town.trialAt(one)) ?? railway?.around.find(isOpen);
    if (building !== undefined) select(building);
    else hud.showNotice('駅のまわりに、いま直せる建物がありません。まわりの建物づたいに、明かりを広げてください。', 12);
  }

  /** 保守車両で発車する。何も使わない。 */
  function leave(): void {
    if (ride || bus || !railway?.depart()) return;
    save();
    // 上から見た地図では車両を出さないので、3Dの街に戻してから走る
    if (view.isFlat) view.toggle();
    const wait = hurry();
    clearChoice();
    showRide(true);
    ride = { from: time + wait + 0.6, isIn: false, ...alongPath(track, stand), isTold: false };
  }

  /** 走る車両をカメラで追う。街を出るころと、隣の街に着くころに振り返って、ともした明かりを見せる。 */
  function runTrain(seconds: number): void {
    if (!ride) return;
    const part = (value: number, low: number, high: number) => {
      const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
      return t * t * (3 - 2 * t);
    };
    const { isIn } = ride;
    const { seconds: whole, look } = isIn ? ARRIVE : RIDE;
    const passed = time - ride.from;
    const t = calm.matches ? 1 : Math.min(1, Math.max(0, passed / whole));
    // 着くときは、走っている所から始まって、駅でゆっくり止まる
    const far = isIn ? (1 - t) ** 2 : part(t, 0, 1);
    const { at, heading: out } = alongPath(track, stand + (isIn ? Math.min(RUN_IN, edge - stand) : edge - stand) * far);
    Object.assign(ride, { at, heading: isIn ? { x: -out.x, y: -out.y } : out });
    view.placeTrain(ride, isIn || passed > 0);
    const back = isIn ? part(t, 0.5, 1) : part(t, 0.38, 0.9);
    const { lens } = view;
    // 後ろから追う。街を出るころは、起動基地と駅の間の駅に近いほうへ、着くころは、来たほうの街へ振り返る
    const center = town.centerOf(station!);
    const { x, y } = isIn ? farAt : { x: center.x * 0.75 + town.base.x * 0.25, y: center.y * 0.75 + town.base.y * 0.25 };
    const behind = Math.atan2(ride.heading.x, -ride.heading.y) + 0.5;
    const home = Math.atan2(x - ride.at.x, ride.at.y - y);
    const goal = isIn ? { pitch: 0.225, scale: 3.4 } : { pitch: 0.28, scale: 2.4 };
    const wanted = { yaw: behind + between(behind, home) * back, pitch: 0.56 + (goal.pitch - 0.56) * back, scale: 8.5 + (goal.scale - 8.5) * back };
    const { yaw = wanted.yaw, pitch = wanted.pitch } = lens;
    const near = calm.matches ? 1 : 1 - Math.exp(-seconds * 3);
    const turn = between(yaw, wanted.yaw);
    const angle = { yaw: yaw + turn * near, pitch: pitch + (wanted.pitch - pitch) * near };
    const to = lens.aim(ride.at, lens.scale * (wanted.scale / lens.scale) ** near, { x: 0, y: lens.height * 0.2 * back }, angle);
    lens.jumpTo({ ...to, x: lens.x + (to.x - lens.x) * near, y: lens.y + (to.y - lens.y) * near });
    if (t >= 1 && !ride.isTold) {
      ride = { ...ride, from: time - whole, isTold: true };
      if (isIn) hud.celebrate(`${stationInfo.name}に着きました`, farAt === farStation ? `線路の先の${stationInfo.to}は、まだ暗いままです` : `振り返ると、あなたが明かりを戻した${stationInfo.to}の街が光っています`);
      else hud.celebrate(`${here.name}の街を出ました`, '振り返ると、あなたが明かりを戻した街が見えます');
    }
    if (ride.isTold && time - ride.from > whole + look) skipRide();
  }

  /** 乗っている場面を終える。途中で押したときは、残りをとばす。 */
  function skipRide(): void {
    if (!ride) return;
    if (ride.isIn) settleIn();
    else move('ride');
  }

  /** 隣の街へ移る。行き先の駅に着いたところとして保存し、その街でページを開き直す。何も使わない。 */
  function move(how: Arrival): void {
    if (isLeaving) return;
    if (!neighbor || !store.write(play.progress(robot.spot, Date.now()), play.neighbors, neighbor)) {
      // 保存できないと、行き先へ続きを渡せない
      ride = null;
      showRide(false);
      placeTrain();
      lookAt(town.centerOf(station!), view.closeScale, calm.matches ? 0.01 : 2.4, USUAL);
      return hud.showNotice('このブラウザーに保存できないので、隣の街へは移れません。街の続きは、このまま遊べます。', 16);
    }
    isLeaving = true;
    window.clearTimeout(waiting);
    chooseTown(neighbor.id);
    leaveNote(how);
    hud.dim(true);
    window.setTimeout(() => location.reload(), SHADE);
  }

  /** 隣の街から着く。列車で来たときは、駅へ入って、来たほうの街を振り返る。 */
  function arrive(how: Arrival): void {
    // 重い準備が済んで、街を描き始めてから明るくする
    timeline.add(time + 0.25, () => hud.dim(false));
    if (how === 'quick' || !view.has3d || edge <= stand) return settleIn();
    const { at, heading: out } = alongPath(track, Math.min(edge, stand + RUN_IN));
    ride = { from: time + 0.3, isIn: true, at, heading: { x: -out.x, y: -out.y }, isTold: false };
    showRide(true);
    // 暗がりが明けたときには、もう印が見えないようにする
    view.hideMarks(true, true);
    view.lens.jumpTo({ ...at, scale: 8.5, yaw: Math.atan2(-out.x, out.y) + 0.5, pitch: 0.56 });
  }

  /** 着いた駅に降りる。初めての街では、駅舎を選んで、直し始められるようにする。 */
  function settleIn(): void {
    const isFirst = shown.repaired.size === 0;
    const isRide = ride !== null;
    ride = null;
    showRide(false);
    placeTrain();
    const seconds = calm.matches || !isRide ? 0.01 : 2.4;
    lookAt(town.centerOf(station!), view.closeScale, seconds, USUAL);
    save();
    if (isFirst) timeline.add(time + seconds + 3.5, () => selected === null && select(station!));
    hud.showNotice(isFirst
      ? `保守車両の電源で、駅のまわりの${shown.open.size}棟に明かりが届きました。${stationInfo.to}の仲間と、部品や鉄骨は、ここでも使えます。`
      : `${stationInfo.name}に着きました。部品と鉄骨と作業力は、${stationInfo.to}と同じものを使えます。`, isFirst ? 20 : 9);
  }

  // ---- 明かりをともす ----

  /** 自分で直した建物や橋やバス停に、ロボットが着くのを待って、明かりをともす。 */
  function lightUp(site: number): void {
    const robotAt = robot.walk?.route.to ?? robot.spot;
    moveOn(site);
    timeline.add(time + hurry(), () => light(site, robotAt));
  }

  /** 明かりをともし、範囲と一角の数を書き直す。橋の街灯は、robotAt に近いほうからともる。 */
  function light(site: number, robotAt: Point = robot.spot): void {
    const { taken, filled, found, opened, openedStops, startedStops, wp: joined } = soon.get(site)!;
    const crossing = town.crossingAt(site);
    const stop = town.stopOf(site);
    const from = town.centerOf(site);
    const before = shown;
    const paceBefore = crew.pace;
    const roomBefore = roomNow();
    const allBefore = before.repaired.size + play.neighbors.reduce((sum, one) => sum + one.progress.territory.repaired.size, 0);
    soon.delete(site);
    refresh();
    if (crossing) lighting.lightBridge(town.crossings.indexOf(crossing), robotAt, time, calm.matches ? 0 : LAMPS_ACROSS);
    else if (stop !== null) lighting.lightStop(stop, time);
    else {
      lighting.lightOne(houses[site]!, time);
      if (!calm.matches) mates.wake(site, time + WAKES_AFTER);
    }
    view.shine(site, time);
    minimap.shine(from, time);
    drawTerritory(time + 0.2, from);
    hud.rewriteCard(cardText());
    if (filled !== null) bgm.cheer();
    const faster = tenth(crew.pace - paceBefore);
    showGain(site, [found > 0 ? `部品 ＋${found}` : '', joined >= 1 ? `作業力 ＋${Math.floor(joined)}` : '', faster > 0 ? `戻る速さ ＋${faster}` : ''].filter(Boolean).join('　'));
    if (stop !== null) {
      const own = town.stops[stop]!;
      const reached = [`${opened.length > 0 ? `まわりの${opened.length}棟に、新しく明かりが届きました` : ''}`, openedStops.length > 0 ? `ここから${openedStops.length}か所のバス停へ行けます` : startedStops.length === 0 ? `まわりをあと${stopCount(town, shown, stop).rest}棟直すと、次のバス停へバスが出ます` : ''].filter(Boolean);
      const ring = town.besideStop(stop).map((building) => bounds(town.ringOf(building)));
      admireBox(around([...ring, bounds(own.ring)]), from);
      hud.celebrate('バス停に明かりが戻りました', `${own.name}　${reached.join('。') || '近くの建物を、仲間に少ない作業力で頼めます'}`);
      // 初めて直したときは、行き先を開いて見せる
      if (shown.litStops.size === 1) timeline.add(time + 3, () => selected === null && !bus && !ride && select(site));
    } else if (crossing) {
      admireBox(bounds(crossing.ring), from);
      hud.celebrate(`${crossing.name}に明かりが戻りました`, opened.length > 0 ? `橋のまわりの${opened.length}棟に、新しく明かりが届きました` : '橋の街灯がともりました');
    } else if (taken !== null) {
      const { shape, town: name } = town.blocks[taken]!;
      lighting.lightBlock(shape, from, time + 0.3, calm.matches ? 0 : LAMPS_AROUND);
      admire(taken, from);
      hud.celebrate(`${name}の一角を取りました`, blockNote(taken, before) || '囲む道に明かりが戻りました', BLOCK_BANNER);
      if (startedStops.length > 0) hud.showNotice(`バス停が働き出しました。${startedNote(startedStops, openedStops.length)}`, 14);
      if (roomNow() > roomBefore) hud.showNotice(workshopsNow() === 0 ? firstRoom(roomNow()) : `一角を全部で${shown.taken.size + play.elsewhere.taken}か所取ったので、作業所をもう1軒作れます。`, 20);
    } else if (filled !== null) {
      admire(filled, from);
      glitter(filled, from);
      hud.celebrate(`${town.blocks[filled]!.town}の一角　全棟復旧`, blockNote(filled, before) || '全棟に明かりが戻りました', BLOCK_BANNER);
    } else if (startedStops.length > 0) hud.celebrate('バス停が働き出しました', startedNote(startedStops, openedStops.length));
    else if (site === station) hud.showNotice(`${stationInfo.name}に明かりが戻りました。駅を選ぶと、止まっている時計と行先表示器を直せます。`, 14);
    else if (railway && !railway.isJoined && railway.canBuild(shown.repaired) && !railway.canBuild(before.repaired)) hud.showNotice(`駅のまわりの${railway.goal}棟に明かりが戻りました。${stationInfo.name}から、${stationInfo.to}への線路の工事を始められます。`, 16);
    else if (allBefore === 0) hud.showNotice('眠っていたロボットが目を覚まして、仲間になりました。次の建物からは、「仲間に頼む」も選べます。', 14);
    else if (allBefore === 1) hud.showNotice('一角の半分より多くを直すと、その一角はあなたのものになり、囲む道にも明かりが戻ります。' + rateNote, 14);
    else if (!toldBridge && shown.openCrossings.size > 0) {
      toldBridge = true;
      const names = [...shown.openCrossings].map((own) => town.crossings[own]!.name);
      hud.showNotice(`${names[0]}に明かりが届きました。橋をクリックして街灯を直すと、向こう岸の建物も直せるようになります。`, 14);
    } else if (!toldStop && shown.openStops.size > 0) {
      toldStop = true;
      hud.showNotice(`${town.stops[[...shown.openStops][0]!]!.name}のバス停に明かりが届きました。水色の札をクリックして直し、まわりの建物も直すと、次のバス停へバスが出ます。`, 16);
    } else if (crew.mates > 1 && countWp() < 20 && !toldEmpty) {
      toldEmpty = true;
      hud.showNotice('作業力が残り少なくなりました。時間でも戻りますが、手で直しきると、その場でふえます。', 14);
    } else if (before.parts < 3 && shown.parts >= 3) hud.showNotice('部品が3個たまりました。小さな建物なら「すぐ直す」を選べます。', 10);
  }

  /** 一角の建物が生む作業力が、何倍になって、どれだけふえたか。before は、直す前の陣地。 */
  function blockNote(own: number, before: Territory): string {
    const was = play.blockPaceOf(own, before.repaired, levels);
    const now = play.blockPaceOf(own, shown.repaired, levels);
    return [
      now.rate > was.rate ? `この一角の作業力の戻る速さが${now.rate}倍に　1時間に ${was.pace.toFixed(1)} → ${now.pace.toFixed(1)}` : '',
      shown.taken.size > before.taken.size && BALANCE.blockParts > 0 ? `部品 ＋${BALANCE.blockParts}個` : '',
    ].filter(Boolean).join('　');
  }

  /** 全棟がそろった一角の家並みを、from に近いほうから金色に光らせる。多いときは、間を抜いて同じ長さにする。 */
  function glitter(own: number, from: Point): void {
    if (calm.matches) return;
    const far = (building: number) => distance(town.centerOf(building), from);
    const members = [...town.blocks[own]!.members].sort((a, b) => far(a) - far(b));
    const step = Math.max(1, members.length / GLITTERS);
    const chosen = members.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step));
    chosen.forEach((building, i) => timeline.add(time + 0.3 + (i / chosen.length) * GLITTER_SECONDS, () => view.glitter(building, time)));
  }

  /** 働き出したバス停の知らせ。opened は、新しく行けるようになったバス停の数。 */
  const startedNote = (stops: readonly number[], opened: number) =>
    `${stops.map((stop) => town.stops[stop]!.name).join('、')}　${opened > 0 ? `新しく${opened}か所のバス停へ、バスで行けます` : '近くのバス停と、バスがつながりました'}`;

  /** 増えたものを、建物の上に浮かび上がらせる。 */
  function showGain(site: number, text: string): void {
    gainAt(town.centerOf(site), view.topOf(site), text);
  }

  function gainAt(at: Point, height: number, text: string): void {
    const top = view.lens.toScreen(at, height);
    if (text && isOnScreen(top)) hud.gain(text, top);
  }

  /** 一角の全体が見える所まで引いて、光が広がるのを見せる。次の建物を選んでいるときと、ほかの所を見ているときは、邪魔をしない。 */
  function admire(own: number, from: Point): void {
    admireBox(bounds(town.blocks[own]!.shape.flatMap(([outer]) => [...Array.from(outer!)])), from);
  }

  function admireBox(box: Box, from: Point): void {
    view.sweep(from, Math.max(box.right - box.left, box.bottom - box.top) + 60, time + 0.25);
    if (selected === null && isOnScreen(view.lens.toScreen(from, view.heightAt(from)))) view.lens.flyTo(framing([box], view.lens.scale), 2);
  }

  // ---- 書き直す ----

  /** 陣地を、街と右上の地図に描き直す。now を渡すと、増えた分を from から順に光らせる。 */
  function drawTerritory(now?: number, from?: Point): void {
    view.show(shown, now, from);
    minimap.show(shown);
    drawCounts();
    drawStops();
    drawRailway();
  }

  /** 直せるバス停と、直したバス停に、札を置く。 */
  function drawStops(): void {
    const sign = (isLit: boolean) => (stop: number) => ({ site: town.stopSite(stop), at: town.stops[stop]!.center, name: town.stops[stop]!.name, isLit, rest: isLit ? stopCount(town, shown, stop).rest : 0 });
    signs.setStops([...[...shown.openStops].map(sign(false)), ...[...shown.litStops].map(sign(true))]);
  }

  /** 敷き直した線路と、次に工事する工区か、着工までに直す範囲を描き直す。now を渡すと、増えた工区の灯を順にともす。 */
  function drawRailway(now?: number): void {
    if (!railway) return;
    const canBuild = railway.canBuild(shown.repaired);
    const next: RailwayShown = {
      // 工区のない街では、線路はもう敷いてある
      sections, done: railway.plan.sections.length === 0 ? sections.length : railway.done, isOpen: canBuild && !railway.isJoined,
      around: aroundStop() ?? (railway.isAwake && !railway.isJoined && !canBuild ? { at: town.centerOf(railway.station), reach: AROUND } : null),
    };
    const key = `${next.done} ${next.isOpen} ${next.around ? `${next.around.at.x} ${next.around.at.y}` : ''}`;
    if (key === drawnRailway) return;
    drawnRailway = key;
    view.showRailway(next, calm.matches ? undefined : now);
    minimap.showRailway(next);
  }

  let drawnRailway = '';

  /** 選んだバス停から、まだ次のバスが出ていなければ、数える範囲。 */
  function aroundStop(): RailwayShown['around'] {
    const stop = typeof selected !== 'number' ? null : town.stopOf(selected);
    if (stop === null || !shown.litStops.has(stop) || shown.runningStops.has(stop)) return null;
    const { center, poles } = town.stops[stop]!;
    return { at: center, reach: STOP_REACH + Math.max(...poles.map((pole) => distance(pole, center))) };
  }

  /** 作業所と、強化した店を、街と右上の地図に描き直す。now を渡すと、変わった所を光らせる。 */
  function drawWorks(now?: number): void {
    const front = (building: number): Front => ({ building, level: levels.get(building) ?? 1, door: mates.doorOf(building) });
    const workshops = play.works.workshops.map(front);
    const shops = [...levels.keys()].filter((building) => isShop(town.buildings[building]!)).map(front).filter(({ level }) => level > 1);
    welders = new Map(workshops.map(({ building, level }) => [building, level]));
    view.showWorks({ workshops, shops }, now);
    minimap.showWorks({ workshops, shops });
    signs.setWorkshops(workshops.map(({ building, level }) => ({ building, level, at: town.centerOf(building) })));
  }

  function drawBase(): void {
    signs.setState(base.id, play.territory.isAwake ? 'running' : 'dark', !play.territory.isAwake);
  }

  /** 明かりの届いた一角に、残りの棟数を置く。 */
  function drawCounts(): void {
    const near = new Set([...shown.open, ...shown.repaired].map((building) => town.blockOf[building]!));
    signs.setBlocks([...near].flatMap((own) => {
      const count = countOf(town, shown, own);
      return count.isFilled ? [] : [{ block: own, at: town.blocks[own]!, text: restOf(count), isOwn: count.isTaken }];
    }));
  }

  function showStatus(): void {
    hud.showStatus({
      town: town.blocks[block]!.town,
      count: countOf(town, shown, block),
      pace: play.blockPaceOf(block, shown.repaired, levels),
      districts: map.districts.map(({ name }, i) => ({ name, ...takenIn(town, shown, i + 1) })),
      parts: shown.parts,
    });
    const workshops = play.works.workshops.length;
    ready = play.readySteel();
    hud.showWorks(shown.taken.size + play.elsewhere.taken > 0 || workshopsNow() > 0 ? { steel: play.works.steel, room: roomNow(), ready, hold: HOLD * workshopsNow(), workshops, shops: workshopsNow() > 0 ? shopsToRaise().length : 0, reach: shown.reach, trials: town.trials.size > 0 ? { done: play.trials.cleared, total: town.trials.size, top: play.works.top } : here.station ? null : 'none' } : null);
    showRailwayStatus();
    showWp();
  }

  /** 駅と線路の進み。最初の一角を取るか、駅のまわりに手を付けたら見せる。 */
  function showRailwayStatus(): void {
    // 駅の時計や線路のない街でも、ボタンの場所は同じにして、灰色で置いておく
    if (!railway) return hud.showRailway(shown.taken.size === 0 ? null : { title: here.stationName ?? '駅', count: '', note: here.stationName ? 'まだ直せません' : 'この街にはありません', route: null, isClosed: true });
    const near = railway.nearCount(shown.repaired);
    const route = routeNow();
    if (railway.isJoined) {
      const note = route.isOpen ? '' : railway.isAwake ? '発車できます' : shown.repaired.has(railway.station) ? '時計が止まっています' : 'まだ暗い';
      return hud.showRailway({ title: `${stationInfo.to}への線路`, count: route.isOpen ? '開通' : '全通', note, route });
    }
    if (shown.taken.size === 0 && near === 0) return hud.showRailway(null);
    if (railway.canBuild(shown.repaired)) return hud.showRailway({ title: `${stationInfo.to}への線路`, count: `${railway.done}/${sections.length}工区`, note: '工事を進める', route: null });
    hud.showRailway({ title: '駅のまわり', count: `${near}/${railway.goal}棟`, note: !shown.repaired.has(railway.station) ? 'まだ暗い' : railway.isAwake ? '' : '時計が止まっています', route: null });
  }

  function showWp(): void {
    wp = Math.floor(countWp());
    hud.showCrew(crew.mates > 0 ? { ...crew, wp } : null);
  }

  /** 駅の札に出している時刻 */
  let minute = '';

  /** 作業力と、作業所にたまる鉄骨は、時間がたつだけでも増える。数が変わったら、札のボタンも合わせる。 */
  function followTime(): void {
    if (selected !== null && selected === station && railway!.isAwake && minute !== (minute = clockText())) hud.rewriteCard(cardText());
    if (Math.floor(countWp()) === wp && play.readySteel() === ready) return;
    showStatus();
    hud.rewriteCard(cardText());
  }

  // ---- 街の映し方と、クリックの受け方 ----

  const spotBox = ({ x, y }: Point): Box => ({ left: x, top: y, right: x, bottom: y });

  /** 地点が、操作画面に隠れない範囲の真ん中に来るように映す。 */
  function lookAt(point: Point, scale: number, seconds = 1, angle?: Angle): void {
    view.lens.flyTo(framing([spotBox(point)], scale, angle), seconds);
  }

  /** 全部を囲む四角 */
  const around = (boxes: readonly Box[]): Box =>
    boxes.reduce((a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }));

  /** 四角の全部が、操作画面に隠れずに映る位置と縮尺。closest より近づかない。room は、左右に空けておく幅の合計（ピクセル）。 */
  function framing(boxes: readonly Box[], closest = view.closeScale * 1.4, angle?: Angle, room = ROOM.usual) {
    const { lens } = view;
    const whole = around(boxes);
    const center = { x: (whole.left + whole.right) / 2, y: (whole.top + whole.bottom) / 2 };
    return () => {
      const { left, top, right, bottom } = hud.clearing;
      const { width, height } = lens.extent(whole);
      const fit = Math.min(Math.max(320, right - left - room) / Math.max(1, width), (bottom - top - 160) / Math.max(1, height), closest);
      return lens.aim(center, Math.max(lens.minScale, fit), { x: (left + right - lens.width) / 2, y: (top + bottom - lens.height) / 2 }, angle);
    };
  }

  function toggleMap(): void {
    if (!ride && !bus) view.toggle();
  }

  function showAll(): void {
    const { lens } = view;
    lens.flyTo(() => lens.wide, 1.8);
  }

  function faceNorth(): void {
    const { yaw = 0 } = view.lens;
    view.lens.turnBy(-(yaw - Math.PI * 2 * Math.round(yaw / (Math.PI * 2))));
  }

  /** 選んだものが画面の端に寄っているときだけ、真ん中へ映す。seen は、画面で占める四角。 */
  function keepInView(box: Box, seen: Box): void {
    if (isInClear(seen) && !isWide()) return;
    view.lens.flyTo(framing([box], Math.max(view.closeScale, view.lens.scale)), 0.9);
  }

  /** 画面の端に寄らず、左上の状況と右上の地図にも隠れずに、はっきり見えているか */
  function isInClear(seen: Box): boolean {
    const { left, top, right, bottom } = hud.clearing;
    const { x, y } = middle([seen.left, seen.top, seen.right, seen.bottom]);
    const spot: Box = { left: x - 20, top: y - 20, right: x + 20, bottom: y + 20 };
    return x > left + 60 && x < right - 60 && y > top + 60 && y < bottom - 60 && !hud.corners.some((corner) => overlaps(corner, spot));
  }

  const isOnScreen = ({ x, y }: Point) => x > 0 && y > 0 && x < view.lens.width && y < view.lens.height;

  const isWide = () => view.lens.scale < DISTRICT_UNTIL;
  const isOnBase = (screen: Point) => view.isOnBase(screen) || signs.targetAt(screen) !== null;
  /** 明かりが届いていて、いま直せるか。窓がともるのを待っている建物と、その先の建物は、まだ直せない。 */
  const isOpen = (site: number) => !soon.has(site) && (shown.open.has(site) || shown.openCrossings.has(site - town.buildings.length) || shown.openStops.has(town.stopOf(site) ?? -1));

  function openBridgeAt(screen: Point): number | null {
    const bridge = view.bridgeAt(screen);
    return bridge !== null && isOpen(bridge) ? bridge : null;
  }

  function pick(screen: Point): void {
    if (ride) return skipRide();
    if (bus) return getOff();
    if (isOnBase(screen)) return selectBase();
    // 作業所とバス停の札は、引いた景色でも選べる
    const workshop = signs.buildingAt(screen);
    if (workshop !== null && workshop !== selected) return select(workshop);
    // 橋は引いた景色でも見分けられるので、直せる橋なら、そのまま選ぶ
    const bridge = isWide() ? openBridgeAt(screen) : null;
    if (bridge !== null && bridge !== selected) return select(bridge);
    // 引いた景色では建物を見分けられないので、まず押した所へ寄る
    if (isWide() && workshop === null) return lookAt(view.lens.toGround(screen), view.closeScale);
    const building = workshop ?? view.siteAt(screen, isOpen);
    if (building === null) {
      // 何も選んでいないときに道を押したら、道の灯を延ばす
      if (selected === null && pickRoad(screen)) return;
      return cancel();
    }
    // 選んである建物をもう一度押しても、何もしない。直し方は、札のボタンでだけ決める
    if (building !== selected) select(building);
  }

  function hover(screen: Point | null): void {
    if (ride || bus) screen = null;
    const isBase = screen !== null && isOnBase(screen);
    const building = screen && !isBase ? (signs.buildingAt(screen) ?? (isWide() ? openBridgeAt(screen) : view.siteAt(screen, isOpen))) : null;
    app.canvas.style.cursor = isBase || building !== null ? 'pointer' : '';
    if (building === hovered) return;
    hovered = building;
    view.hover(building === selected ? null : building);
  }

  view.isCalm = calm.matches;
  view.onLost = () => {
    hud.leave3d();
    hud.showNotice('3Dの表示が止まったので、上から見た地図に切り替えました。ページを開き直すと、3Dに戻ります。', 20);
  };
  relight();
  drawTerritory();
  drawWorks();
  drawBase();
  drawTrials();
  drawRailway();
  placeTrain();
  showStatus();
  if (arrival) start();

  app.ticker.add(({ deltaMS, elapsedMS }) => {
    // 隠れていたタブに戻ったときは、止まっていた間の分を進めない
    const seconds = Math.min(deltaMS, 100) / 1000;
    time += seconds;
    timeline.update(time);
    bgm.update(elapsedMS / 1000, desk.isOpen ? 'puzzle' : ride ? 'train' : 'night');
    walk(seconds);
    view.isCalm = calm.matches;
    // 始まりの画面では、湖ごしに街を眺めながら、ゆっくり回る
    if (!isPlaying) view.orbit(time);
    controls?.update(seconds);
    runTrain(seconds);
    runBus(seconds);
    // バスが走り出すまでは、乗り場へ急ぐロボットを見せる
    const riding = ride ?? (bus && time >= bus.from ? bus : null);
    const spot = riding?.at ?? robot.spot;
    const facing = riding?.heading ?? (robot.walk ? heading : null);
    const { moving, standing, welding } = mates.appear(view.nearby, shown.repaired, time, welders);
    view.update(seconds, time, spot, facing, [...moving, ...welding, ...standing]);
    matesView.update(view, [...moving, ...welding], time);
    if (selected !== null) hud.placeCard(selected === BASE ? view.baseBox() : selected === ROAD ? view.boxOfLine(road!.road.line) : around((plan?.asked ?? [selected]).map((site) => view.boxOf(site))));
    signs.update(view, spot, ride || bus ? [WHOLE] : isPlaying ? hud.covers : [], seconds, time);
    robotView.show({ goal: robot.walk?.route.to ?? null, via: null, hover: null });
    robotView.update(view, spot, facing, time);
    if (!isPlaying) return;
    followTime();
    hud.update(isWide(), view.lens.scale, view.isFlat, view.lens.yaw ?? 0);
    minimap.update(view.lens, spot, selected === null ? null : selected === BASE ? town.base : selected === ROAD ? road!.road.corners.at(-1)! : town.centerOf(selected), moving, time);
  });

  if (import.meta.env.DEV) {
    // 開発中だけ、ブラウザーの開発者ツールから中身を見られるようにする
    Object.assign(window, {
      game: {
        app, map, graph, view, signs, lighting, minimap, town, play, desk, bgm, houses, basePuzzle, mates, soon, rising,
        robot: () => robot,
        route: (): Route | null => robot.walk?.route ?? null,
        selected: () => selected,
        shown: () => shown,
        block: () => block,
        time: () => time,
        plan: () => plan,
        road: () => road, toLamp, selectRoad, lampTo, toTrial, tryStage,
        select, next, pick, save, track, sections, leave, move, skipRide, repairClock, layTrack, askTrack, extend, askExtend, selectBase,
        ride: () => ride, bus: () => bus, takeBus, getOff,
      },
    });
  }
}
