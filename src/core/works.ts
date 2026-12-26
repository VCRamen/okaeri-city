// 作業所、鉄骨、強化の決まり。画面には触れない。
// 鉄骨は、部品とも作業力とも交換できない。仲間に頼める仕事は、どれも自分の手でもできるので、作業力が 0 でも、時計が止まっていても進められる。

import type { Door } from './mates.ts';
import type { RepairBuilding, Use } from './repair/buildings.ts';
import { Job, MAKING, SIZES, fittingKindOf, sizeOf, type SavedJob, type Size } from './repair/job.ts';
import { Jobs } from './repair/jobs.ts';
import type { Town } from './town.ts';

export type Level = 1 | 2 | 3 | 4 | 5;
/** 強化の、いちばん上の Lv. はじめは FIRST_TOP までで、大仕事を終えると上がる（trials.ts）。 */
export const TOP_LEVEL: Level = 5;
export const FIRST_TOP: Level = 3;

/** 作業所にできる建物。店、住まい、公共の建物は、元の役目のまま残す。 */
const HALLS: ReadonlySet<Use> = new Set(['建物', '事務所', '倉庫']);
/** 直すと作業力の戻りが速くなり、強化もできる建物 */
const SHOPS: ReadonlySet<Use> = new Set(['店', '飲食店']);
/** 作業所は、最初の一角を取ると1軒。そのあとは、一角をこの数だけ取るごとに1軒ふえる。 */
const BLOCKS_PER_WORKSHOP = 10;

/** 1回の加工でできる鉄骨（本）。作業所の大きさと Lv. で決まる。 */
const MAKES: Readonly<Record<Size, Readonly<Record<Level, number>>>> = {
  small: { 1: 2, 2: 3, 3: 4, 4: 5, 5: 6 },
  medium: { 1: 5, 2: 8, 3: 10, 4: 13, 5: 16 },
  large: { 1: 12, 2: 18, 3: 24, 4: 30, 5: 36 },
};
/** 作業所1軒で、何もしなくてもできる鉄骨。1時間に1本で、受け取るまでは HOLD 本でとまる。手で組むより、仲間に頼むより、ずっと少なくしておく。 */
export const HOLD = 8;
const HOUR = 3_600_000;
/** 加工を仲間に、一度にまとめて頼める回数 */
const AT_ONCE = 5;
/** 加工か取り付けか線路の工事を、仲間に1回頼むのにかかる作業力。その場でする仕事なので、起動基地からの遠さは関係ない。 */
export const WORK_WP: Readonly<Record<Size, number>> = { small: 40, medium: 100, large: 240 };
/** 店の強化に要る鉄骨（本） */
const SHOP_STEEL = { 2: 4, 3: 10, 4: 20, 5: 35 } as const;
/** 作業所の強化に要る鉄骨が、強化する前の加工の何回分か */
const WORKSHOP_ROUNDS = { 2: 3, 3: 6, 4: 10, 5: 15 } as const;
/** 取り付けのパズルの大きさ */
const FITTING_SIZE = { 2: 'small', 3: 'medium', 4: 'large', 5: 'large' } as const;
const RAISED = [2, 3, 4, 5] as const;
/** 強化して上がった Lv. */
export type Raised = (typeof RAISED)[number];

export const canHost = ({ use }: Pick<RepairBuilding, 'use'>): boolean => HALLS.has(use);
export const isShop = ({ use }: Pick<RepairBuilding, 'use'>): boolean => SHOPS.has(use);
export const isLevel = (value: unknown): value is Level => value === 1 || (RAISED as readonly unknown[]).includes(value);
/** 次に上げる Lv. いちばん上なら null。 */
export const levelAfter = (level: Level): Raised | null => RAISED[level - 1] ?? null;

/** 取った一角の数から決まる、置ける作業所の数 */
export const workshopLimit = (taken: number): number => (taken === 0 ? 0 : 1 + Math.floor(taken / BLOCKS_PER_WORKSHOP));

/** since から数え始めた作業所に、now までにたまる鉄骨（本） */
export const steelReady = (since: number | undefined, now: number): number => Math.max(0, Math.min(HOLD, Math.floor((now - (since ?? now)) / HOUR)));

/** たまった鉄骨を受け取ったあとの、数え始めの日時。1本に満たない分の時間は、次へ引き継ぐ。 */
export const sinceAfter = (since: number | undefined, now: number): number => {
  const steel = steelReady(since, now);
  return since === undefined || since > now || steel === HOLD ? now : since + steel * HOUR;
};

/** 次の作業所を作れるまでに、あと何か所の一角を取るか。いま作れるなら 0。workshops は、もうある作業所の数。 */
export const blocksToNext = (taken: number, workshops: number): number => Math.max(0, Math.max(1, workshops * BLOCKS_PER_WORKSHOP) - taken);

/** 強化の1段 */
export interface Raise {
  /** 強化したあとの Lv. */
  readonly to: Raised;
  /** 要る鉄骨（本） */
  readonly steel: number;
  /** 取り付けのパズルの大きさ */
  readonly size: Size;
  /** 仲間に取り付けを頼むのにかかる作業力 */
  readonly wp: number;
}

/** 街に見せる作業所か店の、Lv. と、戸口の位置 */
export interface Front {
  readonly building: number;
  readonly level: Level;
  readonly door: Pick<Door, 'x' | 'y' | 'out'>;
}

/** 街に見せる、作業所と、強化した店 */
export interface WorksShown {
  readonly workshops: readonly Front[];
  readonly shops: readonly Front[];
}

/** 加工と取り付けの、問題を決める名札 */
export const makingName = (id: string, made: number): string => `${id}/steel/${made}`;
/** 作業所より小さい骨組みを、手で組み立てた回数を数える名札。小さい骨組みの問題も、これで決める。 */
export const smallerName = (id: string, size: Size): string => `${id}/steel/${size}`;
/** その大きさの作業所で組み立てられる骨組み。小さい順で、最後が作業所と同じ大きさ。 */
export const framesFor = (size: Size): readonly Size[] => SIZES.slice(0, SIZES.indexOf(size) + 1);
export const fittingName = (id: string, to: Level): string => `${id}/raise/${to}`;

/** 閉じても残すもの */
export interface SavedWorks {
  readonly steel: number;
  /** 作業所ごとの、手で組み立てた回数。作った順。 */
  readonly made: ReadonlyMap<number, number>;
  /** 作業所ごとの、ひとりでにできる鉄骨を数え始めた日時（ミリ秒） */
  readonly since: ReadonlyMap<number, number>;
  /** 作業所より小さい骨組みを、手で組み立てた回数。smallerName ごと。 */
  readonly smaller: ReadonlyMap<string, number>;
  /** 強化した作業所と店の Lv. */
  readonly levels: ReadonlyMap<number, Level>;
  /** 強化の鉄骨を運び入れて、まだ取り付けていない建物 */
  readonly loaded: ReadonlySet<number>;
  /** 解きかけの加工と取り付け。名札ごと。 */
  readonly jobs: ReadonlyMap<string, SavedJob>;
}

/** 作業所と鉄骨と強化の、いまの状態。直してある建物だけを渡すことと、作業力を払うことは、呼ぶ側（Play）が受け持つ。 */
export class Works {
  private readonly town: Town;
  /** いまの、強化の上限。終えた大仕事の件数から、Play が決める。 */
  top: Level = FIRST_TOP;
  private stock: number;
  private readonly made: Map<number, number>;
  private readonly since: Map<number, number>;
  private readonly smaller: Map<string, number>;
  private readonly raised: Map<number, Level>;
  private readonly loaded: Set<number>;
  private readonly jobs: Jobs<string>;

  constructor(town: Town, saved?: SavedWorks) {
    this.town = town;
    this.stock = saved?.steel ?? 0;
    this.made = new Map(saved?.made);
    this.since = new Map(saved?.since);
    this.smaller = new Map(saved?.smaller);
    this.raised = new Map(saved?.levels);
    this.loaded = new Set(saved?.loaded);
    this.jobs = new Jobs(saved?.jobs);
  }

  /** 手持ちの鉄骨（本） */
  get steel(): number {
    return this.stock;
  }

  /** 作業所にした建物。作った順。 */
  get workshops(): readonly number[] {
    return [...this.made.keys()];
  }

  /** 強化した建物の Lv. ここにない建物は Lv.1。 */
  get levels(): ReadonlyMap<number, Level> {
    return this.raised;
  }

  isWorkshop(building: number): boolean {
    return this.made.has(building);
  }

  levelOf(building: number): Level {
    return this.raised.get(building) ?? 1;
  }

  /** 建物を作業所にする。now は、いまの日時（ミリ秒）。 */
  open(building: number, now: number): void {
    this.made.set(building, 0);
    this.since.set(building, now);
  }

  // ---- ひとりでにできる鉄骨 ----

  /** まだ数え始めていない作業所と、時計が戻って数え始めが先の日時になった作業所を、いまから数え直す。 */
  wind(now: number): void {
    for (const building of this.made.keys()) if ((this.since.get(building) ?? Infinity) > now) this.since.set(building, now);
  }

  /** この作業所にたまっていて、まだ受け取っていない鉄骨（本） */
  readyOf(building: number, now: number): number {
    return steelReady(this.since.get(building), now);
  }

  /** たまっている鉄骨を、手持ちに加える。受け取った本数を返す。1本に満たない分の時間は、次へ引き継ぐ。 */
  collect(building: number, now: number): number {
    const steel = this.readyOf(building, now);
    if (steel > 0) this.since.set(building, sinceAfter(this.since.get(building), now));
    this.receive(steel);
    return steel;
  }

  /** 受け取った鉄骨を、手持ちに加える。 */
  receive(steel: number): void {
    this.stock += steel;
  }

  /** 作業所をたたむと戻る鉄骨（本）。強化に使った分と、運び入れてある分の全部。 */
  refundOf(building: number): number {
    const level = this.levelOf(building);
    const spent = RAISED.filter((to) => to <= level).reduce((sum, to) => sum + this.raiseSteel(building, to), 0);
    return spent + (this.loaded.has(building) ? this.raiseOf(building)!.steel : 0);
  }

  /** 作業所をたたんで、元の建物に戻す。使った鉄骨は全部戻り、解きかけの加工と取り付けはなくなる。戻った本数を返す。 */
  close(building: number): number {
    const steel = this.refundOf(building);
    for (const size of framesFor(this.sizeOf(building))) {
      this.jobs.drop(this.makingName(building, size));
      this.smaller.delete(smallerName(this.town.idOf(building), size));
    }
    for (const to of RAISED) this.jobs.drop(this.fittingName(building, to));
    this.loaded.delete(building);
    this.raised.delete(building);
    this.made.delete(building);
    this.since.delete(building);
    this.stock += steel;
    return steel;
  }

  // ---- 加工 ----

  /** 作業所の大きさ。手で組み立てるときは、これより小さい骨組みも選べる。 */
  sizeOf(building: number): Size {
    return sizeOf(this.town.buildings[building]!.area);
  }

  /** 1回の加工でできる鉄骨（本）。size は、組み立てる骨組みの大きさ。 */
  yieldOf(building: number, level = this.levelOf(building), size = this.sizeOf(building)): number {
    return MAKES[size][level];
  }

  /** 加工を仲間に1回頼むのにかかる作業力 */
  makingWp(building: number): number {
    return WORK_WP[this.sizeOf(building)];
  }

  /** wp の作業力で、加工をまとめて頼める回数 */
  timesFor(building: number, wp: number): number {
    return Math.min(AT_ONCE, Math.floor(wp / this.makingWp(building)));
  }

  /** いま組み立てる鉄骨。組み立て終えるたびに、次の問題に替わる。解きかけの盤面は、大きさごとに残る。 */
  makingOf(building: number, size = this.sizeOf(building)): Job {
    const name = this.makingName(building, size);
    return this.jobs.open(name, () => new Job(name, size, MAKING));
  }

  isMaking(building: number, size = this.sizeOf(building)): boolean {
    return this.jobs.savedOf(this.makingName(building, size)) !== null;
  }

  /** 手で組み立て終えた鉄骨を、手持ちに加える。できた本数を返す。まだ終えていなければ 0。 */
  takeMade(building: number, size = this.sizeOf(building)): number {
    const name = this.makingName(building, size);
    if (!this.jobs.find(name)?.isDone) return 0;
    this.jobs.drop(name);
    if (size === this.sizeOf(building)) this.made.set(building, this.made.get(building)! + 1);
    else {
      const key = smallerName(this.town.idOf(building), size);
      this.smaller.set(key, (this.smaller.get(key) ?? 0) + 1);
    }
    return this.add(building, 1, size);
  }

  /** 加工の times 回分の鉄骨を、手持ちに加える。できた本数を返す。 */
  add(building: number, times: number, size = this.sizeOf(building)): number {
    const steel = this.yieldOf(building, this.levelOf(building), size) * times;
    this.stock += steel;
    return steel;
  }

  /** 線路の工事に、鉄骨を出す。足りなければ false。 */
  spend(steel: number): boolean {
    if (this.stock < steel) return false;
    this.stock -= steel;
    return true;
  }

  // ---- 強化 ----

  /** 次の強化。強化できない建物か、もう上限なら null。 */
  raiseOf(building: number): Raise | null {
    const to = levelAfter(this.levelOf(building));
    if (to === null || to > this.top || !(this.isWorkshop(building) || isShop(this.town.buildings[building]!))) return null;
    const size = FITTING_SIZE[to];
    return { to, steel: this.raiseSteel(building, to), size, wp: WORK_WP[size] };
  }

  /** 強化の鉄骨を、もう運び入れてあるか */
  isLoaded(building: number): boolean {
    return this.loaded.has(building);
  }

  /** 強化の鉄骨を運び入れる。もう入れてあれば何もしない。足りなければ false。 */
  load(building: number): boolean {
    const raise = this.raiseOf(building);
    if (!raise) return false;
    if (this.loaded.has(building)) return true;
    if (this.stock < raise.steel) return false;
    this.stock -= raise.steel;
    this.loaded.add(building);
    return true;
  }

  /** 取り付けのパズル。先に鉄骨を運び入れておく。 */
  fittingOf(building: number): Job {
    const { to, size } = this.raiseOf(building)!;
    const name = this.fittingName(building, to);
    return this.jobs.open(name, () => new Job(name, size, fittingKindOf(name)));
  }

  isFitting(building: number): boolean {
    const raise = this.raiseOf(building);
    return raise !== null && this.jobs.savedOf(this.fittingName(building, raise.to)) !== null;
  }

  /** 運び入れた鉄骨を取り付けて、Lv. を上げる。運び入れていなければ null。 */
  raise(building: number): Level | null {
    const raise = this.raiseOf(building);
    if (!raise || !this.loaded.delete(building)) return null;
    this.jobs.drop(this.fittingName(building, raise.to));
    this.raised.set(building, raise.to);
    return raise.to;
  }

  save(): SavedWorks {
    return { steel: this.stock, made: new Map(this.made), since: new Map(this.since), smaller: new Map(this.smaller), levels: new Map(this.raised), loaded: new Set(this.loaded), jobs: this.jobs.save() };
  }

  /** Lv.to へ上げるのに要る鉄骨（本） */
  private raiseSteel(building: number, to: Raised): number {
    return this.isWorkshop(building) ? this.yieldOf(building, 1) * WORKSHOP_ROUNDS[to] : SHOP_STEEL[to];
  }

  private makingName(building: number, size: Size): string {
    const id = this.town.idOf(building);
    if (size === this.sizeOf(building)) return makingName(id, this.made.get(building)!);
    const name = smallerName(id, size);
    return makingName(name, this.smaller.get(name) ?? 0);
  }

  private fittingName(building: number, to: Level): string {
    return fittingName(this.town.idOf(building), to);
  }
}
