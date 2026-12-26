// 続きを残すファイルの形。端末に1件だけ置く。壊れていたり、地図が新しくなっていたりしても、読める分だけを引き継ぐ。

import { STRETCHES, reachAfter, stretchName, type SavedBeacon } from './beacon.ts';
import type { Power } from './crew.ts';
import type { Point } from './geo.ts';
import { lampRoad, type LampRoad } from './lamp-roads.ts';
import { clockName, sectionName, type SavedRailway, type StationPlan } from './railway.ts';
import { sizeOf, type SavedJob } from './repair/job.ts';
import { asleep, rebuild, type Territory } from './territory.ts';
import type { Town } from './town.ts';
import { stageName, type SavedTrials } from './trials.ts';
import { canHost, fittingName, framesFor, isLevel, isShop, levelAfter, makingName, smallerName, type Level, type SavedWorks } from './works.ts';

/** 遊びの状態のうち、閉じても残すもの */
export interface Progress {
  readonly territory: Territory;
  /** 主人公機のいる所 */
  readonly robot: Point;
  /** 解きかけの修理。建物か橋かバス停の番号ごと。 */
  readonly jobs: ReadonlyMap<number, SavedJob>;
  /** 保存した日時（ミリ秒） */
  readonly savedAt: number;
  /** 手持ちの作業力。仲間に頼めなかった頃の記録にはない。 */
  readonly power?: Power | undefined;
  /** 作業所と鉄骨と強化。段階6までの記録にはない。 */
  readonly works?: SavedWorks | undefined;
  /** 起動基地の強化。届く距離を延ばせなかった頃の記録にはない。 */
  readonly beacon?: SavedBeacon | undefined;
  /** 駅と線路。段階7までの記録にはない。 */
  readonly railway?: SavedRailway | undefined;
  /** 大仕事の進み。段階8までの記録にはない。 */
  readonly trials?: SavedTrials | undefined;
  /** 解きかけの道の灯。なければ省く。 */
  readonly lamp?: { readonly road: LampRoad; readonly job: SavedJob } | undefined;
}

/** いまいない街と、その続き。直した建物は、どの街のものも1つのファイルに残す。 */
export interface Neighbor {
  readonly town: Town;
  readonly progress: Progress;
}

/** まだ何も始めていない街の続き */
export const untouched = (town: Town): Progress => ({ territory: asleep(town), robot: town.base, jobs: new Map(), savedAt: 0 });

interface SaveFile {
  format: 1;
  /** 主人公機のいる街。robot は、この街の地図での位置。街が1つだった頃の記録にはない。 */
  here?: string;
  /** 地図の版 */
  map: string;
  savedAt: number;
  robot: [x: number, y: number];
  isAwake: boolean;
  parts: number;
  /** 直した建物。街ごとに、直した順。名札は OpenStreetMap の番号なので、どの街のものかは、地図と照らせば分かる。 */
  repaired: string[];
  /** 取った一角の名札。取った順。 */
  taken: string[];
  /** 街灯を直した橋。直した順。橋を直せなかった頃の記録にはない。 */
  bridges?: string[];
  /** 直したバス停。直した順。バスに乗れなかった頃の記録にはない。 */
  stops?: string[];
  /** [建物か橋かバス停、「別の問題にする」の回数、使った部品の数、盤面] */
  jobs: [string, number, number, number[]][];
  /** 市区町村の番号ごとの、作業力と、それを数えた日時。仲間に頼めなかった頃の記録にはない。 */
  power?: Record<string, [wp: number, at: number]>;
  /** 市区町村の番号ごとの、作業所と鉄骨と強化。段階6までの記録にはない。 */
  works?: Record<string, WorksFile>;
  /** 市区町村の番号ごとの、起動基地の強化。[終えた段の数、次の段に鉄骨を運び入れてあれば 1、解きかけの取り付け]。届く距離を延ばせなかった頃の記録にはない。 */
  beacon?: Record<string, [done: number, loaded: number, jobs: [string, number, number[]][]]>;
  /** 市区町村の番号ごとの、駅と線路。段階7までの記録にはない。 */
  railway?: Record<string, RailwayFile>;
  /** 街の名札ごとの、直した道の灯。1本ずつ、曲がり角の x と y を 0.1 m の単位で並べる。直した順。段階8までの記録にはない。 */
  lamps?: Record<string, number[][]>;
  /** 街の名札ごとの、解きかけの道の灯。[曲がり角、「別の問題にする」の回数、使った部品の数、盤面] */
  lampJobs?: Record<string, [number[], number, number, number[]]>;
  /** 大仕事。段階8までの記録にはない。 */
  trials?: TrialsFile;
}

interface TrialsFile {
  /** [直す建物、終えた段の数] */
  done: [string, number][];
  /** 解きかけの段。[名札、「別の問題にする」の回数、使った部品の数、盤面] */
  jobs: [string, number, number, number[]][];
}

interface RailwayFile {
  /** 時計と行先表示器を直した駅の、駅舎の建物 */
  awake: string[];
  /** [線路の名札、敷き終えた工区の数、いまの工区に鉄骨を運び入れてあれば 1、発車した回数] */
  lines: [string, number, number, number][];
  /** 解きかけの時計と線路。[名札、「別の問題にする」の回数、盤面] */
  jobs: [string, number, number[]][];
}

interface WorksFile {
  /** 手持ちの鉄骨（本） */
  steel: number;
  /** [作業所にした建物、Lv.、手で組み立てた回数、ひとりでにできる鉄骨を数え始めた日時]。作った順。日時は、自動ではできなかった頃の記録にはない。 */
  workshops: [string, number, number, number?][];
  /** [作業所より小さい骨組みの名札、手で組み立てた回数]。大きさを選べなかった頃の記録にはない。 */
  smaller?: [string, number][];
  /** [強化した店、Lv.] */
  shops: [string, number][];
  /** 強化の鉄骨を運び入れて、まだ取り付けていない建物 */
  loaded: string[];
  /** 解きかけの加工と取り付け。[名札、「別の問題にする」の回数、盤面] */
  jobs: [string, number, number[]][];
}

/** 続きを文字列にする。neighbors は、いまいない街の続き。destination を渡すと、その街の駅に着いたところとして残す。 */
export function toText(town: Town, map: string, progress: Progress, neighbors: readonly Neighbor[] = [], destination?: Town): string {
  const { territory, savedAt, power, works, beacon } = progress;
  const robot = destination ? stationSpot(destination) : progress.robot;
  const all: readonly Neighbor[] = [{ town, progress }, ...neighbors];
  const worksOfAll = all.flatMap(({ town: own, progress: { works: held } }) => (held ? [packWorks(own, held)] : []));
  const lampsOfAll = all.filter(({ progress: { territory: held } }) => held.lamps.length > 0);
  const lampJobs = all.flatMap(({ town: { id }, progress: { lamp } }) => (lamp ? [[id, [flat(lamp.road), lamp.job.attempt, lamp.job.paid, [...lamp.job.board]]] as const] : []));
  const trials = all.flatMap(({ town: own, progress: { trials: held } }) => (held && (held.done.size > 0 || held.jobs.size > 0) ? [packTrials(own, held)] : []));
  const railways = all.flatMap(({ town: own, progress: { railway } }) => (railway && own.station ? [packRailway(own.station, railway)] : []));
  const file: SaveFile = {
    format: 1,
    here: (destination ?? town).id,
    map,
    savedAt,
    robot: [Math.round(robot.x * 10) / 10, Math.round(robot.y * 10) / 10],
    isAwake: territory.isAwake,
    parts: territory.parts,
    repaired: all.flatMap(({ town: own, progress: { territory: held } }) => [...held.repaired].map((building) => own.idOf(building))),
    taken: all.flatMap(({ town: own, progress: { territory: held } }) => [...held.taken].map((block) => own.keyOf(block))),
    bridges: all.flatMap(({ town: own, progress: { territory: held } }) => [...held.litCrossings].map((crossing) => own.crossings[crossing]!.id)),
    stops: all.flatMap(({ town: own, progress: { territory: held } }) => [...held.litStops].map((stop) => own.stops[stop]!.id)),
    jobs: all.flatMap(({ town: own, progress: { jobs } }) => [...jobs].map(([site, { attempt, paid, board }]): SaveFile['jobs'][number] => [own.idOf(site), attempt, paid, [...board]])),
    ...(power && { power: { [town.city]: [power.wp, power.at] } }),
    ...(worksOfAll.length > 0 && { works: { [town.city]: joined(worksOfAll, works?.steel ?? 0) } }),
    ...(beacon && { beacon: { [town.city]: [beacon.done, beacon.isLoaded ? 1 : 0, packJobs(beacon.jobs)] } }),
    ...(railways.length > 0 && { railway: { [town.city]: { awake: railways.flatMap(({ awake }) => awake), lines: railways.flatMap(({ lines }) => lines), jobs: railways.flatMap(({ jobs }) => jobs) } } }),
    ...(lampsOfAll.length > 0 && { lamps: Object.fromEntries(lampsOfAll.map(({ town: { id }, progress: { territory: held } }) => [id, held.lamps.map(flat)])) }),
    ...(lampJobs.length > 0 && { lampJobs: Object.fromEntries(lampJobs) as unknown as NonNullable<SaveFile['lampJobs']> }),
    ...(trials.length > 0 && { trials: { done: trials.flatMap(({ done }) => done), jobs: trials.flatMap(({ jobs }) => jobs) } }),
  };
  return JSON.stringify(file);
}

/** 街に着いたときに、主人公機が立つ所 */
export function stationSpot(town: Town): Point {
  const station = town.station && town.find(town.station.building);
  return typeof station === 'number' ? town.centerOf(station) : town.base;
}

/** 保存した続きで、主人公機のいる街の名札。分からなければ null。 */
export function hereIn(text: string): string | null {
  const here: unknown = openFile(text)?.here;
  return typeof here === 'string' ? here : null;
}

/** 街を選ぶ画面に出す、続きのあらまし。地図を読まなくても分かる分だけ。 */
export interface Summary {
  readonly here: string | null;
  /** 直した建物と、取った一角の数 */
  readonly repaired: number;
  readonly taken: number;
}

export function summaryOf(text: string): Summary | null {
  const file = openFile(text);
  return file && { here: hereIn(text), repaired: file.repaired.length, taken: file.taken.length };
}

/** 街ごとの作業所と強化を、市区町村の1件にまとめる。鉄骨の手持ちは、街ごとには分けない。 */
const joined = (works: readonly WorksFile[], steel: number): WorksFile => ({
  steel,
  workshops: works.flatMap(({ workshops }) => workshops),
  smaller: works.flatMap(({ smaller = [] }) => smaller),
  shops: works.flatMap(({ shops }) => shops),
  loaded: works.flatMap(({ loaded }) => loaded),
  jobs: works.flatMap(({ jobs }) => jobs),
});

const packJobs = (jobs: ReadonlyMap<string, SavedJob>) => [...jobs].map(([name, { attempt, board }]): [string, number, number[]] => [name, attempt, [...board]]);

const flat = ({ corners }: LampRoad): number[] => corners.flatMap(({ x, y }) => [Math.round(x * 10), Math.round(y * 10)]);

const packTrials = (town: Town, { done, jobs }: SavedTrials): TrialsFile => ({
  done: [...done].map(([building, count]) => [town.idOf(building), count]),
  jobs: [...jobs].map(([name, { attempt, paid, board }]) => [name, attempt, paid, [...board]]),
});

function packWorks(town: Town, { steel, made, since, smaller, levels, loaded, jobs }: SavedWorks): WorksFile {
  return {
    steel,
    workshops: [...made].map(([building, count]): WorksFile['workshops'][number] => [town.idOf(building), levels.get(building) ?? 1, count, since.get(building) ?? 0]),
    smaller: [...smaller],
    shops: [...levels].filter(([building]) => !made.has(building)).map(([building, level]) => [town.idOf(building), level]),
    loaded: [...loaded].map((building) => town.idOf(building)),
    jobs: packJobs(jobs),
  };
}

function packRailway({ building, line }: StationPlan, { isAwake, done, isLoaded, trips, jobs }: SavedRailway): RailwayFile {
  return {
    awake: isAwake ? [building] : [],
    lines: [[line, done, isLoaded ? 1 : 0, trips]],
    jobs: packJobs(jobs),
  };
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isPower = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && value[0] >= 0;
const isBoard = (value: unknown): value is number[] => Array.isArray(value) && value.every(Number.isInteger);
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

/** 保存した文字列の、骨組みを確かめる。読めなければ null。 */
function openFile(text: string): SaveFile | null {
  let file: SaveFile;
  try {
    file = JSON.parse(text) as SaveFile;
  } catch {
    return null;
  }
  if (typeof file !== 'object' || file === null || file.format !== 1) return null;
  const { robot, isAwake, parts, repaired, taken, jobs, savedAt, bridges = [] } = file;
  const isSound = Array.isArray(robot) && robot.length === 2 && robot.every(Number.isFinite) && typeof isAwake === 'boolean'
    && isCount(parts) && isTexts(repaired) && isTexts(taken) && isTexts(bridges) && Array.isArray(jobs) && Number.isFinite(savedAt);
  return isSound ? file : null;
}

/** 保存した文字列から、town の街の続きを読む。読めないときは null。いまの地図にない建物と、ほかの街の建物は、読み飛ばす。 */
export function fromText(town: Town, text: string): Progress | null {
  const file = openFile(text);
  if (!file) return null;
  const { robot, isAwake, parts, repaired, taken, jobs, savedAt, bridges = [] } = file;

  const known = (ids: readonly string[]) => ids.map((id) => town.find(id)).filter((site) => site !== undefined);
  const blocks = new Map(town.blocks.map((_, block) => [town.keyOf(block), block]));
  const beacon = readBeacon(file.beacon?.[town.city]);
  const territory = rebuild(town, {
    reach: reachAfter(beacon?.done ?? 0),
    // 建物を直してあるなら、起動基地も動いている
    isAwake: isAwake || repaired.length > 0,
    parts,
    repaired: known(repaired).filter((site) => town.isBuilding(site)),
    crossings: known(bridges).filter((site) => town.crossingAt(site)).map((site) => site - town.buildings.length),
    stops: known(listOf(file.stops).filter((id) => typeof id === 'string')).map((site) => town.stopOf(site)).filter((stop) => stop !== null),
    taken: taken.map((key) => blocks.get(key)).filter((block) => block !== undefined),
    lamps: listOf(file.lamps?.[town.id]).map(readLamp).filter((road) => road !== null),
  });
  const own = new Map<number, SavedJob>();
  for (const job of jobs) {
    if (!Array.isArray(job)) continue;
    const [id, attempt, paid, board] = job;
    const site = town.find(id);
    if (site === undefined || town.trialAt(site) || territory.repaired.has(site) || territory.litCrossings.has(site - town.buildings.length) || territory.litStops.has(town.stopOf(site) ?? -1)) continue;
    if (isCount(attempt) && isCount(paid) && isBoard(board)) own.set(site, { attempt, paid, board });
  }
  // 作業力だけが読めないときは、ないものとして扱い、街の続きは残す
  const held: unknown = file.power?.[town.city];
  return {
    // 同じ市区町村の、ほかの街にいたときの位置は、この街では使えない
    territory, robot: typeof file.here === 'string' && file.here !== town.id ? stationSpot(town) : { x: robot[0], y: robot[1] }, jobs: own, savedAt,
    power: isPower(held) ? { wp: held[0], at: held[1] } : undefined,
    works: readWorks(town, territory, file.works?.[town.city]),
    beacon,
    railway: readRailway(town, territory, file.railway?.[town.city]),
    trials: readTrials(town, file.trials),
    lamp: readLampJob(file.lampJobs?.[town.id]),
  };
}

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const rowsOf = (value: unknown) => listOf(value).filter((row): row is unknown[] => Array.isArray(row));

/** 道の灯を1本読む。読めなければ null。 */
function readLamp(held: unknown): LampRoad | null {
  if (!isBoard(held) || held.length < 4 || held.length % 2 !== 0) return null;
  const road = lampRoad(Array.from({ length: held.length / 2 }, (_, i) => ({ x: held[2 * i]! / 10, y: held[2 * i + 1]! / 10 })));
  return road.length > 0 ? road : null;
}

function readLampJob(held: unknown): Progress['lamp'] {
  const [line, attempt, paid, board] = listOf(held);
  const road = readLamp(line);
  return road && isCount(attempt) && isCount(paid) && isBoard(board) ? { road, job: { attempt, paid, board } } : undefined;
}

/** 大仕事の進みを読む。いまの街にない建物の分は、読み飛ばす。 */
function readTrials(town: Town, held: unknown): SavedTrials | undefined {
  if (typeof held !== 'object' || held === null) return undefined;
  const file = held as Record<keyof TrialsFile, unknown>;
  const done = new Map<number, number>();
  for (const [id, count] of rowsOf(file.done)) {
    const site = typeof id === 'string' ? town.find(id) : undefined;
    const plan = site === undefined ? null : town.trialAt(site);
    if (plan && isCount(count) && count > 0) done.set(site!, Math.min(count, plan.stages.length));
  }
  const names = new Set([...town.trials].map(([site, { stages }]) => stageName(town.idOf(site), done.get(site) ?? 0, stages[done.get(site) ?? 0])));
  const jobs = new Map<string, SavedJob>();
  for (const [name, attempt, paid, board] of rowsOf(file.jobs)) {
    if (typeof name === 'string' && names.has(name) && isCount(attempt) && isCount(paid) && isBoard(board)) jobs.set(name, { attempt, paid, board });
  }
  return { done, jobs };
}

/** 解きかけの盤面を読む。いま開ける問題（names）の分だけを残す。 */
function readJobs(rows: unknown, names: ReadonlySet<string>): Map<string, SavedJob> {
  const jobs = new Map<string, SavedJob>();
  for (const [name, attempt, board] of rowsOf(rows)) {
    if (typeof name === 'string' && names.has(name) && isCount(attempt) && isBoard(board)) jobs.set(name, { attempt, paid: 0, board });
  }
  return jobs;
}

/** 起動基地の強化を読む。読めなければ、強化していないものとして扱う。 */
function readBeacon(held: unknown): SavedBeacon | undefined {
  const [done, loaded, jobs] = listOf(held);
  if (!isCount(done)) return undefined;
  const count = Math.min(done, STRETCHES.length);
  const isLoaded = loaded === 1 && count < STRETCHES.length;
  return { done: count, isLoaded, jobs: readJobs(jobs, new Set(isLoaded ? [stretchName(count)] : [])) };
}

/** 駅と線路を読む。駅舎を直していなければ、ないものとして扱う。 */
function readRailway(town: Town, { repaired }: Territory, held: unknown): SavedRailway | undefined {
  const plan = town.station;
  const station = plan && town.find(plan.building);
  if (typeof held !== 'object' || held === null || !plan || typeof station !== 'number' || !repaired.has(station)) return undefined;
  const file = held as Record<keyof RailwayFile, unknown>;
  const isAwake = listOf(file.awake).includes(plan.building);
  const [, done, loaded, trips] = rowsOf(file.lines).find(([line]) => isAwake && line === plan.line) ?? [];
  const count = isCount(done) ? Math.min(done, plan.sections.length) : 0;
  const isJoined = count === plan.sections.length;
  const isLoaded = loaded === 1 && !isJoined;
  return {
    isAwake, done: count, isLoaded, trips: isJoined && isCount(trips) ? trips : 0,
    jobs: readJobs(file.jobs, new Set([...(isAwake ? [] : [clockName(plan)]), ...(isLoaded ? [sectionName(plan, count)] : [])])),
  };
}

/** 作業所と鉄骨と強化を読む。読めない所は、ないものとして扱い、読める所と街の続きは残す。 */
function readWorks(town: Town, { repaired }: Territory, held: unknown): SavedWorks | undefined {
  if (typeof held !== 'object' || held === null) return undefined;
  const file = held as Record<keyof WorksFile, unknown>;
  const siteOf = (id: unknown): number | null => {
    const site = typeof id === 'string' ? town.find(id) : undefined;
    return site !== undefined && repaired.has(site) ? site : null;
  };
  const made = new Map<number, number>();
  const since = new Map<number, number>();
  const levels = new Map<number, Level>();
  const raise = (building: number, level: unknown) => isLevel(level) && level > 1 && levels.set(building, level);
  for (const [id, level, count, from] of rowsOf(file.workshops)) {
    const building = siteOf(id);
    if (building === null || !canHost(town.buildings[building]!)) continue;
    made.set(building, isCount(count) ? count : 0);
    if (isCount(from)) since.set(building, from);
    raise(building, level);
  }
  for (const [id, level] of rowsOf(file.shops)) {
    const building = siteOf(id);
    if (building !== null && isShop(town.buildings[building]!)) raise(building, level);
  }
  const canRaise = (building: number) => levelAfter(levels.get(building) ?? 1) !== null && (made.has(building) || isShop(town.buildings[building]!));
  const loaded = new Set(listOf(file.loaded).map(siteOf).filter((building): building is number => building !== null && canRaise(building)));
  const less = new Set([...made.keys()].flatMap((building) => framesFor(sizeOf(town.buildings[building]!.area)).slice(0, -1).map((size) => smallerName(town.idOf(building), size))));
  const smaller = new Map(rowsOf(file.smaller).filter((row): row is [string, number] => less.has(row[0] as string) && isCount(row[1])).map(([name, count]) => [name, count]));
  // 解きかけの盤面は、いま開ける問題の分だけを残す
  const names = new Set([
    ...[...made].map(([building, count]) => makingName(town.idOf(building), count)),
    ...[...less].map((name) => makingName(name, smaller.get(name) ?? 0)),
    ...[...loaded].map((building) => fittingName(town.idOf(building), levelAfter(levels.get(building) ?? 1)!)),
  ]);
  return { steel: isCount(file.steel) ? file.steel : 0, made, since, smaller, levels, loaded, jobs: readJobs(file.jobs, names) };
}
