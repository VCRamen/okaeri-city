// 駅と、隣の駅への線路の決まり。駅の時計を直し、まわりの建物をそろえ、線路を工区ごとに敷き直すと、保守車両を出せる。画面には触れない。
// 仲間に頼める仕事は、どれも自分の手でもできる。作業力が 0 でも、時計が止まっていても、発車までたどり着ける。

import { distance, type Point } from './geo.ts';
import { Job, LAYING, fittingKindOf, type SavedJob, type Size } from './repair/job.ts';
import { Jobs } from './repair/jobs.ts';
import type { Town } from './town.ts';
import { WORK_WP } from './works.ts';

/** 駅のまわりとして数える、駅の真ん中からの距離（m） */
export const AROUND = 300;
/** まわりの建物のうち、着工までに直しておく割合と、その棟数の上限 */
const SHARE = 0.2;
const MOST = 50;
/** 駅の時計と行先表示器のパズルの大きさ */
const CLOCK_SIZE: Size = 'medium';

/** 線路の1区切り。鉄骨を運び入れてから、線路を敷く。 */
export interface Section {
  /** 要る鉄骨（本） */
  readonly steel: number;
  /** 線路を敷くパズルの大きさ */
  readonly size: Size;
}

/** 街の駅と、そこから延ばす線路 */
export interface StationPlan {
  /** 駅舎の建物の ID */
  readonly building: string;
  /** 線路の名札。保存に使う。 */
  readonly line: string;
  readonly sections: readonly Section[];
}

/** いま進めている工区 */
export interface Work extends Section {
  /** 何番目の工区か。0 から数える。 */
  readonly index: number;
  /** 線路を敷くのを、仲間に頼むのにかかる作業力 */
  readonly wp: number;
}

/** 閉じても残すもの */
export interface SavedRailway {
  /** 駅の時計と行先表示器が動いているか */
  readonly isAwake: boolean;
  /** 線路を敷き終えた工区の数 */
  readonly done: number;
  /** いまの工区に、鉄骨を運び入れてあるか */
  readonly isLoaded: boolean;
  /** 保守車両で発車した回数 */
  readonly trips: number;
  /** 解きかけの時計と線路。名札ごと。 */
  readonly jobs: ReadonlyMap<string, SavedJob>;
}

/** 画面に出す、線路と駅のまわり */
export interface RailwayShown {
  /** 工区ごとの、線路の道筋。駅に近い順。 */
  readonly sections: readonly (readonly Point[])[];
  /** 明かりのともった工区の数 */
  readonly done: number;
  /** 次の工区を工事できるか */
  readonly isOpen: boolean;
  /** 着工までに直す、駅のまわりの範囲。もう示さなくてよければ null。 */
  readonly around: { readonly at: Point; readonly reach: number } | null;
}

export const clockName = ({ building }: StationPlan): string => `${building}/clock`;
export const sectionName = ({ building, line }: StationPlan, index: number): string => `${building}/${line}/${index + 1}`;

/** 着工までに直しておく棟数。around は、駅のまわりの建物の数。 */
export const goalFor = (around: number): number => Math.min(MOST, Math.ceil(around * SHARE));

/** 駅と線路の、いまの状態。鉄骨と作業力を払うことは、呼ぶ側（Play）が受け持つ。 */
export class Railway {
  readonly plan: StationPlan;
  /** 駅舎の、建物としての番号 */
  readonly station: number;
  /** 駅のまわりの建物。駅舎も入る。駅に近い順。 */
  readonly around: readonly number[];
  /** 着工までに直しておく棟数 */
  readonly goal: number;
  private awake: boolean;
  private count: number;
  private loaded: boolean;
  private rides: number;
  private readonly jobs: Jobs<string>;

  constructor(town: Town, plan: StationPlan, station: number, saved?: SavedRailway) {
    this.plan = plan;
    this.station = station;
    const center = town.centerOf(station);
    const far = (building: number) => distance(town.centerOf(building), center);
    this.around = [...town.buildings.keys()].filter((building) => far(building) <= AROUND).sort((a, b) => far(a) - far(b));
    this.goal = goalFor(this.around.length);
    this.awake = saved?.isAwake ?? false;
    this.count = saved?.done ?? 0;
    this.loaded = saved?.isLoaded ?? false;
    this.rides = saved?.trips ?? 0;
    this.jobs = new Jobs(saved?.jobs);
  }

  /** 駅の時計と行先表示器が動いているか */
  get isAwake(): boolean {
    return this.awake;
  }

  /** 線路を敷き終えた工区の数 */
  get done(): number {
    return this.count;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  get trips(): number {
    return this.rides;
  }

  /** 隣の駅まで、線路がつながったか */
  get isJoined(): boolean {
    return this.count === this.plan.sections.length;
  }

  /** 駅のまわりで、もう直した棟数 */
  nearCount(repaired: ReadonlySet<number>): number {
    return this.around.reduce((sum, building) => sum + (repaired.has(building) ? 1 : 0), 0);
  }

  /** 着工できるか。時計が動いていて、まわりの建物がそろっていること。もう工事を始めていれば、いつでも続けられる。 */
  canBuild(repaired: ReadonlySet<number>): boolean {
    return this.awake && (this.count > 0 || this.loaded || this.nearCount(repaired) >= this.goal);
  }

  /** 次に進める工区。もう全部つながっていれば null。 */
  get work(): Work | null {
    const section = this.plan.sections[this.count];
    return section ? { ...section, index: this.count, wp: WORK_WP[section.size] } : null;
  }

  /** 駅の時計と行先表示器の修理。建物とは別に、自分の手で直す。 */
  clockJob(): Job {
    const name = clockName(this.plan);
    return this.jobs.open(name, () => new Job(name, CLOCK_SIZE, fittingKindOf(name)));
  }

  isClockStarted(): boolean {
    return this.jobs.savedOf(clockName(this.plan)) !== null;
  }

  /** 直しきった時計を動かす。まだ直しきっていなければ false。 */
  wake(): boolean {
    const name = clockName(this.plan);
    if (this.awake || !this.jobs.find(name)?.isDone) return false;
    this.awake = true;
    this.jobs.drop(name);
    return true;
  }

  /** いまの工区に、鉄骨を運び入れたことにする。 */
  load(): void {
    this.loaded = true;
  }

  /** いまの工区の、線路を敷くパズル。先に鉄骨を運び入れておく。 */
  sectionJob(): Job {
    const { size, index } = this.work!;
    const name = sectionName(this.plan, index);
    return this.jobs.open(name, () => new Job(name, size, LAYING));
  }

  isSectionStarted(): boolean {
    return this.jobs.savedOf(sectionName(this.plan, this.count)) !== null;
  }

  /** 運び入れた鉄骨で、いまの工区の線路を敷き終える。敷き終えた工区の数を返す。運び入れていなければ null。 */
  lay(): number | null {
    if (!this.loaded) return null;
    this.jobs.drop(sectionName(this.plan, this.count));
    this.loaded = false;
    return ++this.count;
  }

  /** 保守車両で発車する。線路がつながっていなければ false。何も使わず、何度でも乗れる。 */
  depart(): boolean {
    if (!this.isJoined) return false;
    this.rides++;
    return true;
  }

  save(): SavedRailway {
    return { isAwake: this.awake, done: this.count, isLoaded: this.loaded, trips: this.rides, jobs: this.jobs.save() };
  }
}
