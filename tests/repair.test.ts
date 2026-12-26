// 建物の一覧と、修理の決まりが、企画書（GAME_DESIGN.md 第3節、第4節）のとおりかを確かめる。

import { describe, expect, it } from 'vitest';
import { flipped, posesOf, turned } from '../src/core/repair/boards.ts';
import { Job, PLAYED, SIZES, kindOf, sizeOf, type Kind, type Size } from '../src/core/repair/job.ts';
import type { Panels } from '../src/core/repair/panels.ts';
import { heightOf, widthOf } from '../src/core/repair/rubble.ts';
import { SIDES, beside, countWires, rotate } from '../src/core/repair/circuit.ts';
import { buildings, look } from './helpers/repair.ts';
import { findRoute } from '../src/core/repair/route.ts';

describe('建物のデータ', () => {
  it('二つの地区の3,866棟があり、IDは重ならない', () => {
    expect(buildings).toHaveLength(3866);
    expect(new Set(buildings.map(({ id }) => id)).size).toBe(3866);
    expect(SIZES.map((size) => buildings.filter(({ area }) => sizeOf(area) === size).length)).toEqual([3112, 652, 102]);
  });

  it('パズルの種類が、どの大きさの建物にもほぼ均等に散らばる', () => {
    for (const size of SIZES) {
      const own = buildings.filter(({ area }) => sizeOf(area) === size);
      for (const kind of PLAYED) {
        const share = own.filter(({ id }) => kindOf(id) === kind).length / own.length;
        expect(share).toBeGreaterThan(0.15);
        expect(share).toBeLessThan(0.35);
      }
    }
  });
});

describe('修理の決まり', () => {
  /** はめ込みの、いまの盤面から電灯へ届くつなぎ方 */
  const routeFrom = (puzzle: Panels) => {
    const cells = Array.from({ length: puzzle.side ** 2 }, (_, i) => i);
    return findRoute({
      side: puzzle.side,
      source: puzzle.source,
      lamps: cells.filter((i) => puzzle.isLamp(i)),
      wires: cells.map((i) => puzzle.wiresAt(i)),
      stock: new Map(puzzle.forms.map((form) => [form, puzzle.stockOf(form)])),
    });
  };
  const first = (kind: Kind, size: Size = 'small') => new Job(buildings[0]!.id, size, kind);

  it('部品を使わずに直しきったときだけ、部品が見つかる', () => {
    const job = first('wiring', 'large');
    expect(job.reward).toBe(8);
    expect(job.ease(0)).toBe(0);
    expect(job.reward).toBe(8);
    expect(job.ease(1)).toBe(1);
    expect(job.reward).toBe(0);
    expect(job.price).toBe(19);
  });

  it('別の問題にしても、種類と、使った部品の数は変わらない', () => {
    const job = first('boards', 'medium');
    const before = look(job.puzzle);
    job.ease(1);
    job.change();
    expect(look(job.puzzle)).not.toBe(before);
    expect([job.kind, job.price]).toEqual(['boards', 7]);
  });

  it('配線は、十字のマスを作らず、固定したマスは回らない', () => {
    const { puzzle } = first('wiring', 'large');
    if (puzzle.kind !== 'wiring') throw new Error();
    for (let i = 0; i < 64; i++) expect(countWires(puzzle.wiresAt(i))).toBeLessThan(4);
    const [fixed] = puzzle.ease();
    expect(puzzle.isFixed(fixed!)).toBe(true);
    expect(puzzle.turn(fixed!)).toBe(false);
  });

  it('はめるパネルは、使った分だけ手持ちが減り、回しても減らず、外すと戻ってくる', () => {
    const { puzzle } = first('panels', 'large');
    if (puzzle.kind !== 'panels') throw new Error();
    const total = () => puzzle.forms.reduce((sum, form) => sum + puzzle.stockOf(form), 0);
    // 残っているのは、電源と電灯だけ。パネルは、空いたマスの数より6枚多く配る
    expect(puzzle.blanks.size + puzzle.lamps.total).toBe(15);
    const all = puzzle.blanks.size + 6;
    expect(total()).toBe(all);
    const [cell] = puzzle.blanks;
    const [a, b] = puzzle.forms;
    expect(puzzle.turn(cell!)).toBe(false);
    expect(puzzle.place(cell!, a!)).toBe(true);
    expect(puzzle.place(cell!, b!)).toBe(true);
    expect([total(), puzzle.wiresAt(cell!)]).toEqual([all - 1, b]);
    expect(puzzle.turn(cell!)).toBe(true);
    expect([total(), puzzle.wiresAt(cell!)]).toEqual([all - 1, rotate(b!, 1)]);
    expect(puzzle.lift(cell!)).toBe(true);
    expect(total()).toBe(all);
    expect(puzzle.place(puzzle.source, a!)).toBe(false);
    const [fixed] = puzzle.ease();
    expect([puzzle.lift(fixed!), puzzle.turn(fixed!), puzzle.place(fixed!, a!), total()]).toEqual([false, false, false, all - 2]);
  });

  it('はめ込みは、どんなつなぎ方でも、電灯が全部つけば完成になる', () => {
    for (const size of SIZES) {
      let isShorter = false;
      for (const { id } of buildings.slice(0, 100)) {
        const { puzzle } = new Job(id, size, 'panels');
        if (puzzle.kind !== 'panels') throw new Error();
        // もとの配線とは関係なく、いちばん少ない枚数のつなぎ方を探してはめる
        const route = routeFrom(puzzle)!;
        expect(puzzle.lamps.lit).toBe(0);
        const last = [...route.keys()].at(-1)!;
        for (const [cell, wires] of route) {
          expect(puzzle.isSolved).toBe(false);
          expect(puzzle.place(cell, wires), id).toBe(true);
        }
        expect(puzzle.isSolved, id).toBe(true);
        puzzle.lift(last);
        expect(puzzle.isSolved, id).toBe(false);
        if (route.size < puzzle.blanks.size) isShorter = true;
      }
      expect(isShorter).toBe(true);
    }
  });

  it('はめ込みを楽にしても、すでに光っている線は変えずに、その続きをはめる', () => {
    let kept = 0;
    for (const { id } of buildings.slice(0, 200)) {
      const { puzzle } = new Job(id, 'medium', 'panels');
      if (puzzle.kind !== 'panels') throw new Error();
      // もとの配線とは違うかもしれない、適当なパネルを、電源のとなりへ1枚つなぐ
      const [next, back] = SIDES.filter((to) => puzzle.wiresAt(puzzle.source) & to).map((to) => [beside(puzzle.side, puzzle.source, to)!, rotate(to, 2)] as const)[0]!;
      const wires = [3, 6, 12, 9].find((pose) => pose & back && SIDES.every((to) => !(pose & to) || beside(puzzle.side, next, to) !== null))!;
      puzzle.place(next, wires);
      const canGoOn = routeFrom(puzzle) !== null;
      puzzle.ease();
      // その1枚からはどうやっても届かないときだけ、別のつなぎ方に替わってよい
      if (canGoOn) expect(puzzle.wiresAt(next), id).toBe(wires);
      if (canGoOn) kept++;
      while (!puzzle.isSolved) expect(puzzle.ease().length).toBeGreaterThan(0);
    }
    expect(kept).toBeGreaterThan(100);
  });

  it('はめ込みの電灯は、大きな建物ほど多い', () => {
    const lamps = SIZES.map((size) => buildings.slice(0, 100).map(({ id }) => {
      const { puzzle } = new Job(id, size, 'panels');
      return puzzle.kind === 'panels' ? puzzle.lamps.total : 0;
    }));
    expect(lamps.map((own) => [Math.min(...own), Math.max(...own)])).toEqual([[2, 3], [4, 4], [5, 5]]);
  });

  it('基板は、どの大きさでも裏返せない', () => {
    for (const size of SIZES) {
      const { puzzle } = first('units', size);
      if (puzzle.kind !== 'units') throw new Error();
      expect([puzzle.flip(0), puzzle.turn(0)]).toEqual([false, true]);
    }
  });

  it('保留にしたパズルは、どの建物にも出ない', () => {
    const shelved: readonly Kind[] = ['links', 'panels', 'rubble'];
    expect(buildings.some(({ id }) => shelved.includes(kindOf(id)))).toBe(false);
  });

  it('がれきは枠に収まって重ならず、引っかかった部材は動かない', () => {
    for (const size of SIZES) {
      const { puzzle } = first('rubble', size);
      if (puzzle.kind !== 'rubble') throw new Error();
      const cells = puzzle.beams.flatMap((beam) =>
        Array.from({ length: widthOf(beam) * heightOf(beam) }, (_, i) => `${beam.x + (i % widthOf(beam))},${beam.y + Math.floor(i / widthOf(beam))}`));
      expect(new Set(cells).size).toBe(cells.length);
      for (const beam of puzzle.beams) expect(beam.x + widthOf(beam) <= puzzle.side && beam.y + heightOf(beam) <= puzzle.side).toBe(true);
      const stuck = puzzle.beams.find(({ id }) => puzzle.blockerOf(id))!;
      expect(puzzle.pull(stuck.id)).not.toBeNull();
      expect(puzzle.isLeft(stuck.id)).toBe(true);
      expect(puzzle.snags).toBe(1);
    }
  });

  it('板は、穴からはみ出したり重なったりせず、外して置き直せる', () => {
    const { puzzle } = first('boards');
    if (puzzle.kind !== 'boards') throw new Error();
    puzzle.finish();
    const places = Array.from({ length: puzzle.count }, (_, id) => puzzle.placeOf(id)!);
    expect(puzzle.lift(0)).toBe(true);
    expect(puzzle.covered).toBe(puzzle.hole.size - puzzle.shapeOf(0).cells.length);
    expect(puzzle.place(0, { x: -1, y: 0 })).toBe(false);
    expect(puzzle.place(0, places[1]!)).toBe(false);
    expect(puzzle.place(0, places[0]!)).toBe(true);
    expect(puzzle.isSolved).toBe(true);
  });

  it('板は、4回回すか2回裏返すと元に戻り、はめたままでは向きが変わらない', () => {
    const { puzzle } = first('boards', 'medium');
    if (puzzle.kind !== 'boards') throw new Error();
    for (let id = 0; id < puzzle.count; id++) {
      const before = puzzle.shapeOf(id);
      expect(turned(turned(turned(turned(before))))).toEqual(before);
      expect(flipped(flipped(before))).toEqual(before);
      puzzle.turn(id);
      expect(puzzle.shapeOf(id)).toEqual(turned(before));
      expect(puzzle.flip(id)).toBe(true);
    }
    puzzle.ease();
    const fixed = Array.from({ length: puzzle.count }, (_, id) => id).find((id) => puzzle.isFixed(id))!;
    expect([puzzle.turn(fixed), puzzle.flip(fixed)]).toEqual([false, false]);
  });

  it('小さな建物の板は裏返せず、どの板も、向きを変えても同じ形にはならない', () => {
    const { puzzle } = first('boards');
    if (puzzle.kind !== 'boards') throw new Error();
    expect(puzzle.flip(0)).toBe(false);
    for (const size of SIZES) {
      const { puzzle: other } = first('boards', size);
      if (other.kind !== 'boards') throw new Error();
      const shapes = Array.from({ length: other.count }, (_, id) => posesOf(other.shapeOf(id), true).map(({ cells }) => JSON.stringify(cells)).sort()[0]);
      expect(new Set(shapes).size).toBe(other.count);
    }
  });
});
