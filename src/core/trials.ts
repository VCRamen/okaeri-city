// 大仕事。城や神社のように、街の目印になる建物を、主人公機が自分の手で、何段かに分けて直す。画面には触れない。
// 仲間にも、部品の「すぐ直す」にも頼めない。途中でやめても、その段から続けられる。終えた件数で、店と作業所の強化の上限が上がる。

import { Job, type JobRule, type Kind, type SavedJob, type Size } from './repair/job.ts';
import { Jobs } from './repair/jobs.ts';
import type { Town } from './town.ts';
import type { Level } from './works.ts';

/** 1段の仕事 */
export interface TrialStage {
  readonly name: string;
  readonly kind: Kind;
  readonly size: Size;
  /** 手がかりなしの漏電探しにするか。いちばん最後の段に使う。 */
  readonly isBlind?: boolean;
}

/** 大仕事の1件。敷地に建物がいくつもあっても、いちばん大きな建物の1件で数える。 */
export interface TrialPlan {
  /** 直す建物の ID。保存に使う。 */
  readonly building: string;
  /** 街の目印としての名前。建物の名前より先に使う。 */
  readonly name: string;
  readonly stages: readonly TrialStage[];
  /** 全部の段を終えると見つかる、部品（個）と鉄骨（本） */
  readonly parts: number;
  readonly steel: number;
}

/** 1段で、部品を使って楽にできる回数。続けて押すだけでは終わらないようにする。 */
export const TRIAL_HELPS = 3;
/** 手がかりのない漏電探し。needs の2つ目は、仮に決めて矛盾を探す推理の数。 */
const BLIND: Readonly<Record<Size, NonNullable<JobRule['leaks']>>> = {
  small: { side: 5, count: 7, needs: [2, 0], given: 0 },
  medium: { side: 6, count: 10, needs: [3, 0], given: 0 },
  large: { side: 7, count: 14, needs: [3, 2], given: 0 },
};
/**
 * 続けて何段も解く、松江城の1〜4段目の盤。街の大きな建物と同じ盤では、難しすぎて長すぎた。
 * 神社（中）と、街の大きな建物の間の手応えにして、1段3〜5分を目安にする。
 */
const LIGHT: JobRule = {
  wiring: 7,
  units: { width: 5, height: 4, missing: 0, count: 4, canFlip: false },
  leaks: { side: 6, count: 10, needs: [3, 0], given: 3 },
};
/** 段の盤の決まり。中の段は、街の中くらいの建物と同じ盤にする。 */
const boardFor = ({ size, isBlind }: TrialStage): JobRule => (isBlind ? { leaks: BLIND[size] } : size === 'large' ? LIGHT : {});
/** 上限が Lv.4 と Lv.5 になる、終えた大仕事の件数 */
const OPENS: readonly { readonly level: Level; readonly count: number }[] = [{ level: 4, count: 1 }, { level: 5, count: 5 }];

/** 終えた大仕事の件数から決まる、強化の上限 */
export const topLevelFor = (cleared: number): Level => OPENS.reduce<Level>((top, { level, count }) => (cleared >= count ? level : top), 3);

/** 強化の上限が次に上がるまでの、あと何件かと、上がった先の Lv. もう上がらなければ null。 */
export function nextTop(cleared: number): { readonly level: Level; readonly rest: number } | null {
  const next = OPENS.find(({ count }) => cleared < count);
  return next ? { level: next.level, rest: next.count - cleared } : null;
}

/** 段の名札。軽くした段は名札を変え、前の盤の解きかけは捨てて、新しい盤を「楽にする」の回数も初めから出す。 */
export function stageName(building: string, index: number, stage: TrialStage | undefined): string {
  return `${building}/trial/${index + 1}${stage && boardFor(stage) === LIGHT ? '/light' : ''}`;
}

/** 閉じても残すもの */
export interface SavedTrials {
  /** 建物ごとの、終えた段の数 */
  readonly done: ReadonlyMap<number, number>;
  /** 解きかけの段。名札ごと。 */
  readonly jobs: ReadonlyMap<string, SavedJob>;
}

/** 全部の段を終えた件数 */
export const clearedIn = (town: Town, done: ReadonlyMap<number, number> = new Map()): number =>
  [...done].filter(([building, count]) => count >= (town.trialAt(building)?.stages.length ?? Infinity)).length;

/** 街の大仕事の進み。明かりが届いているかは、呼ぶ側（Play）が確かめる。 */
export class Trials {
  private readonly town: Town;
  private readonly count: Map<number, number>;
  private readonly jobs: Jobs<string>;

  constructor(town: Town, saved?: SavedTrials) {
    this.town = town;
    this.count = new Map(saved?.done);
    this.jobs = new Jobs(saved?.jobs);
  }

  /** 建物ごとの、終えた段の数 */
  get done(): ReadonlyMap<number, number> {
    return this.count;
  }

  doneOf(building: number): number {
    return this.count.get(building) ?? 0;
  }

  isCleared(building: number): boolean {
    return this.stageOf(building) === null && this.town.trialAt(building) !== null;
  }

  /** この街で終えた件数 */
  get cleared(): number {
    return clearedIn(this.town, this.count);
  }

  /** 次に直す段。もう全部終えたか、大仕事のない建物なら null。 */
  stageOf(building: number): (TrialStage & { readonly index: number }) | null {
    const index = this.doneOf(building);
    const stage = this.town.trialAt(building)?.stages[index];
    return stage ? { ...stage, index } : null;
  }

  /** いまの段のパズル */
  jobOf(building: number): Job {
    const stage = this.stageOf(building)!;
    const name = this.nameOf(building);
    return this.jobs.open(name, () => new Job(name, stage.size, stage.kind, { helps: TRIAL_HELPS, ...boardFor(stage) }));
  }

  /** いまの段の名札 */
  private nameOf(building: number): string {
    const index = this.doneOf(building);
    return stageName(this.town.idOf(building), index, this.town.trialAt(building)?.stages[index]);
  }

  isStarted(building: number): boolean {
    return this.jobs.savedOf(this.nameOf(building)) !== null;
  }

  /** 解き終えた段を加える。終えた段の数を返す。まだ解き終えていなければ null。 */
  advance(building: number): number | null {
    const stage = this.stageOf(building);
    if (!stage) return null;
    const name = this.nameOf(building);
    if (!this.jobs.find(name)?.isDone) return null;
    this.jobs.drop(name);
    this.count.set(building, stage.index + 1);
    return stage.index + 1;
  }

  save(): SavedTrials {
    return { done: new Map(this.count), jobs: this.jobs.save() };
  }
}
