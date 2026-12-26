// 手を付けた修理をまとめて持つ。開いたものと、保存から読んだまま、まだ開いていないものがある。画面には触れない。

import type { Job, SavedJob } from './job.ts';

export class Jobs<Key> {
  private readonly opened = new Map<Key, Job>();
  private readonly kept: Map<Key, SavedJob>;

  constructor(kept: Iterable<readonly [Key, SavedJob]> = []) {
    this.kept = new Map(kept);
  }

  /** 途中でやめていれば続きから、なければ create で作って開く。 */
  open(key: Key, create: () => Job): Job {
    const known = this.opened.get(key);
    if (known) return known;
    const job = create();
    const saved = this.kept.get(key);
    if (saved) job.restore(saved);
    this.kept.delete(key);
    this.opened.set(key, job);
    return job;
  }

  /** もう開いてある修理。なければ undefined。 */
  find(key: Key): Job | undefined {
    return this.opened.get(key);
  }

  /** 解きかけの盤面。手を付けていなければ null。 */
  savedOf(key: Key): SavedJob | null {
    const job = this.opened.get(key);
    return job ? job.save() : (this.kept.get(key) ?? null);
  }

  drop(key: Key): void {
    this.opened.delete(key);
    this.kept.delete(key);
  }

  /** 保存する中身。手を付けていないものは入れない。 */
  save(): Map<Key, SavedJob> {
    const jobs = new Map(this.kept);
    for (const [key, job] of this.opened) {
      const saved = job.save();
      if (saved) jobs.set(key, saved);
    }
    return jobs;
  }
}
