// 起動基地の強化。明かりの届く距離を延ばす。街のどこで直した建物にも、同じ距離が効く。画面には触れない。

import { Job, fittingKindOf, type SavedJob, type Size } from './repair/job.ts';
import { Jobs } from './repair/jobs.ts';
import { LIGHT_REACH } from './town.ts';
import { WORK_WP } from './works.ts';

/** 1段の強化 */
export interface Stretch {
  /** 強化したあとの、明かりの届く距離（m） */
  readonly reach: number;
  /** 要る鉄骨（本） */
  readonly steel: number;
  /** 取り付けのパズルの大きさ */
  readonly size: Size;
}

/** 強化の段。60 m で残りが1棟になり、75 m で街の全棟に届く。 */
export const STRETCHES: readonly Stretch[] = [
  { reach: 45, steel: 10, size: 'small' },
  { reach: 60, steel: 25, size: 'medium' },
  { reach: 75, steel: 50, size: 'large' },
];

/** 強化を done 段終えたときの、明かりの届く距離（m） */
export const reachAfter = (done: number): number => STRETCHES[done - 1]?.reach ?? LIGHT_REACH;
/** 取り付けのパズルを決める名札 */
export const stretchName = (done: number): string => `base/reach/${done + 1}`;

/** 閉じても残すもの */
export interface SavedBeacon {
  /** 終えた段の数 */
  readonly done: number;
  /** 次の段の鉄骨を、もう運び入れてあるか */
  readonly isLoaded: boolean;
  /** 解きかけの取り付け。名札ごと。 */
  readonly jobs: ReadonlyMap<string, SavedJob>;
}

/** 起動基地の、強化の進み。鉄骨と作業力を払うことは、呼ぶ側（Play）が受け持つ。 */
export class Beacon {
  private count: number;
  private loaded: boolean;
  private readonly jobs: Jobs<string>;

  constructor(saved?: SavedBeacon) {
    this.count = saved?.done ?? 0;
    this.loaded = saved?.isLoaded ?? false;
    this.jobs = new Jobs(saved?.jobs);
  }

  get done(): number {
    return this.count;
  }

  /** 直した建物から、明かりの届く距離（m） */
  get reach(): number {
    return reachAfter(this.count);
  }

  /** 次の強化と、取り付けを仲間に頼むのにかかる作業力。もう上限なら null。 */
  get next(): (Stretch & { readonly wp: number }) | null {
    const stretch = STRETCHES[this.count];
    return stretch ? { ...stretch, wp: WORK_WP[stretch.size] } : null;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  load(): void {
    this.loaded = true;
  }

  /** 取り付けのパズル。先に鉄骨を運び入れておく。 */
  job(): Job {
    const name = stretchName(this.count);
    return this.jobs.open(name, () => new Job(name, this.next!.size, fittingKindOf(name)));
  }

  isStarted(): boolean {
    return this.jobs.savedOf(stretchName(this.count)) !== null;
  }

  /** 運び入れた鉄骨を取り付けて、1段延ばす。延ばしたあとの距離を返す。運び入れていなければ null。 */
  raise(): number | null {
    if (!this.loaded) return null;
    this.jobs.drop(stretchName(this.count));
    this.loaded = false;
    this.count++;
    return this.reach;
  }

  save(): SavedBeacon {
    return { done: this.count, isLoaded: this.loaded, jobs: this.jobs.save() };
  }
}
