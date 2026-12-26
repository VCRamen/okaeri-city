// 続きを残すファイルが、書いたとおりに読めて、壊れていても遊べる分を引き継ぐかを確かめる。

import { describe, expect, it } from 'vitest';
import { Job, PLAYED, SIZES, SIZE_RULES, sizeOf } from '../src/core/repair/job.ts';
import { randomFrom } from '../src/core/repair/random.ts';
import { fromText, toText, type Progress } from '../src/core/save.ts';
import { asleep, countOf, repair, wake, type Territory } from '../src/core/territory.ts';
import { look, scramble, solve } from './helpers/repair.ts';
import { base, buildings, town } from './helpers/town.ts';

/** 見た目と、固定した所を合わせた、盤面のすべて */
function boardOf(job: Job): string {
  const { puzzle } = job;
  const cells = 'side' in puzzle ? Array.from({ length: puzzle.side ** 2 }, (_, i) => i) : [];
  if (puzzle.kind === 'wiring') return look(puzzle) + cells.map((cell) => puzzle.isFixed(cell));
  if (puzzle.kind === 'leaks') return look(puzzle) + cells.map((cell) => [puzzle.markAt(cell), puzzle.isFixed(cell)]);
  if (puzzle.kind !== 'boards' && puzzle.kind !== 'units') throw new Error();
  return look(puzzle) + JSON.stringify(Array.from({ length: puzzle.count }, (_, id) => [puzzle.placeOf(id), puzzle.isFixed(id)]));
}

const played = (count: number): Territory => {
  let territory = wake(town, asleep(town));
  for (let i = 0; i < count; i++) ({ territory } = repair(town, territory, [...territory.open][0]!, 1));
  return territory;
};
const progressOf = (territory: Territory, jobs: Progress['jobs'] = new Map()): Progress => ({ territory, robot: base, jobs, savedAt: 1000 });

describe('解きかけの盤面', () => {
  describe.each(PLAYED)('%s', (kind) => {
    it.each(SIZES)('%s は、途中から同じ盤面に戻り、そのまま解ける', (size) => {
      buildings.slice(0, 40).forEach(({ id }, i) => {
        const random = randomFrom(id);
        const job = new Job(id, size, kind);
        for (let n = 0; n < i % 3; n++) job.change();
        for (let n = 0; n < Math.min(i % 4, SIZE_RULES[size].price - 1); n++) job.ease(99);
        scramble(job.puzzle, random);
        if (job.isDone) return;

        const saved = JSON.parse(JSON.stringify(job.save())) as ReturnType<Job['save']>;
        const again = new Job(id, size, kind);
        if (saved) again.restore(saved);
        expect(boardOf(again), id).toBe(boardOf(job));
        expect([again.attempt, again.paid, again.price, again.reward]).toEqual([job.attempt, job.paid, job.price, job.reward]);
        expect(again.save()).toEqual(saved);
        // でたらめに置いた分を外してから解く
        if (again.puzzle.kind === 'leaks') for (const cell of Array.from({ length: again.puzzle.side ** 2 }, (_, c) => c)) if (again.puzzle.markAt(cell)) again.puzzle.put(cell, null);
        if (again.puzzle.kind === 'boards' || again.puzzle.kind === 'units') for (let board = 0; board < again.puzzle.count; board++) again.puzzle.lift(board);
        if (job.paid === 0) expect(solve(again.puzzle), id).toBe(true);
      });
    }, 60_000);
  });

  it('手を付けていなければ、何も残さない', () => {
    const job = new Job(buildings[0]!.id, 'small', 'wiring');
    expect(job.save()).toBeNull();
    if (job.puzzle.kind !== 'wiring') throw new Error();
    job.puzzle.turn(0);
    expect(job.save()).not.toBeNull();
    job.puzzle.turn(0, -1);
    expect(job.save()).toBeNull();
  });

  it('壊れた盤面は、使った部品の数だけを引き継いで、初めから解く', () => {
    for (const kind of PLAYED) {
      const fresh = new Job(buildings[3]!.id, 'medium', kind);
      const length = fresh.puzzle.kind === 'wiring' || fresh.puzzle.kind === 'leaks' ? 36 : 12;
      for (const board of [[1], Array(length).fill(9), Array(length).fill(-1), Array(length).fill(3), Array(length).fill(0.5)]) {
        const job = new Job(buildings[3]!.id, 'medium', kind);
        job.restore({ attempt: 0, paid: 2, board });
        expect([job.isDone, job.paid, job.price]).toEqual([false, 2, 6]);
      }
      const rich = new Job(buildings[3]!.id, 'medium', kind);
      rich.restore({ attempt: 0, paid: 99, board: [] });
      expect(rich.price).toBe(1);
      expect(boardOf(rich)).toBe(boardOf(fresh));
    }
  });

  it('解き終えた盤面が残っていても、同じ問題を初めから出す', () => {
    const job = new Job(buildings[5]!.id, 'small', 'wiring');
    solve(job.puzzle);
    const again = new Job(buildings[5]!.id, 'small', 'wiring');
    again.restore(job.save()!);
    expect(again.isDone).toBe(false);
  });
});

describe('続きを残すファイル', () => {
  it('書いて読むと、同じ所から続けられる', () => {
    const territory = played(30);
    const building = [...territory.open][2]!;
    const job = new Job(buildings[building]!.id, sizeOf(buildings[building]!.area));
    job.change();
    job.ease(1);
    const saved = progressOf(territory, new Map([[building, job.save()!]]));
    const read = fromText(town, toText(town, '2026-09-20', saved))!;
    expect([...read.territory.repaired]).toEqual([...territory.repaired]);
    expect([...read.territory.taken]).toEqual([...territory.taken]);
    expect(new Set(read.territory.open)).toEqual(new Set(territory.open));
    expect([read.territory.parts, read.territory.isAwake, read.savedAt]).toEqual([territory.parts, true, 1000]);
    expect(read.robot.x).toBeCloseTo(base.x, 0);
    expect(read.jobs).toEqual(saved.jobs);
  });

  it('街の全部を直した記録も、小さく収まる', () => {
    let territory = wake(town, asleep(town));
    while (territory.open.size > 0) ({ territory } = repair(town, territory, territory.open.values().next().value!, 1));
    expect(toText(town, 'v', progressOf(territory)).length).toBeLessThan(60_000);
  });

  it('読めないものは null にする', () => {
    const good = JSON.parse(toText(town, 'v', progressOf(played(3)))) as Record<string, unknown>;
    expect(fromText(town, JSON.stringify(good))).not.toBeNull();
    for (const text of ['', '{', 'null', '3', '[]', '{}']) expect(fromText(town, text), text).toBeNull();
    for (const change of [{ format: 2 }, { parts: -1 }, { parts: 'x' }, { repaired: [1] }, { taken: null }, { robot: [1] }, { jobs: {} }, { savedAt: null }, { isAwake: 1 }]) {
      expect(fromText(town, JSON.stringify({ ...good, ...change })), JSON.stringify(change)).toBeNull();
    }
  });

  it('いまの地図にない建物や一角は、読み飛ばす', () => {
    const territory = played(8);
    const file = JSON.parse(toText(town, 'v', progressOf(territory))) as { repaired: string[]; taken: string[]; jobs: unknown[] };
    file.repaired.splice(3, 0, 'way/1', 'constructor');
    file.taken.push('block/1');
    file.jobs = [['way/1', 1, 0, []], ['way/2'], null, 5, [file.repaired[0], 1, 1, []]];
    const read = fromText(town, JSON.stringify(file))!;
    expect([...read.territory.repaired]).toEqual([...territory.repaired]);
    expect([...read.territory.taken]).toEqual([...territory.taken]);
    expect(read.jobs.size).toBe(0);
  });

  it('取った一角は、区分けが変わっても取ったまま残る。過半数に届いた一角は、部品を増やさずに加える', () => {
    const territory = played(40);
    const [first] = territory.taken;
    const other = town.blocks.findIndex((_, block) => territory.counts[block] === 0);
    const file = JSON.parse(toText(town, 'v', progressOf(territory))) as { taken: string[] };
    file.taken = [town.keyOf(other)];
    const read = fromText(town, JSON.stringify(file))!;
    expect(read.territory.taken).toEqual(new Set([other, ...territory.taken]));
    expect(countOf(town, read.territory, other)).toMatchObject({ repaired: 0, isTaken: true, toTake: 0 });
    expect(read.territory.taken.has(first!)).toBe(true);
    expect(read.territory.parts).toBe(territory.parts);
  });
});
