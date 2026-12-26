// 配線のはめ込みで、いまの盤面の続きを探す。遊ぶ人がつないだ線を残したまま、すべての電灯へ届く、枚数の少ないつなぎ方を1つ見つける。

import { SIDES, beside, rotate, type Wires } from './circuit.ts';

export interface RouteBoard {
  readonly side: number;
  readonly source: number;
  readonly lamps: readonly number[];
  /** マスごとの、いまの線。0 は空き。 */
  readonly wires: readonly Wires[];
  /** 向きごとに分けた、使えるパネル。同じ形のものは、同じ残り枚数を分け合う。 */
  readonly stock: ReadonlyMap<Wires, number>;
}

/** 探すのをあきらめるまでに、試す回数 */
const PATIENCE = 40_000;

/** 足すパネルの場所と線。見つからなければ null。 */
export function findRoute({ side, source, lamps, wires: start, stock: held }: RouteBoard): Map<number, Wires> | null {
  const wires = [...start];
  const stock = new Map(held);
  const poses = [...held.keys()].flatMap((form) => [...new Set([0, 1, 2, 3].map((turns) => rotate(form, turns)))].map((pose) => ({ form, pose })));
  const near = wires.map((_, cell) => SIDES.map((to) => ({ to, back: rotate(to, 2), next: beside(side, cell, to) })));
  const added = new Map<number, Wires>();
  /** 電源と、前からあるパネルの端は、使わずに残してもよい。使わないと決めた端を「マス×16＋向き」で持つ。 */
  const isOptional = (cell: number) => !added.has(cell) && !lamps.includes(cell);
  let tries = 0;

  const fits = (cell: number, pose: Wires) =>
    near[cell]!.every(({ to, back, next }) => {
      if (pose & to) return next !== null && (wires[next] === 0 || Boolean(wires[next]! & back));
      return next === null || !(wires[next]! & back) || isOptional(next);
    });

  const search = (left: number, shut: ReadonlySet<number>): boolean => {
    if (++tries > PATIENCE) return false;
    const live = new Set([source]);
    let open: { cell: number; to: Wires; back: Wires; next: number } | null = null;
    for (const cell of live) {
      for (const { to, back, next } of near[cell]!) {
        if (!(wires[cell]! & to) || next === null || shut.has(cell * 16 + to)) continue;
        if (wires[next]! & back) live.add(next);
        else if (wires[next] === 0) open ??= { cell, to, back, next };
      }
    }
    if (!open) return lamps.every((lamp) => live.has(lamp));
    if (left > 0) {
      for (const { form, pose } of poses) {
        if (!(pose & open.back) || stock.get(form)! < 1 || !fits(open.next, pose)) continue;
        wires[open.next] = pose;
        added.set(open.next, pose);
        stock.set(form, stock.get(form)! - 1);
        if (search(left - 1, shut)) return true;
        stock.set(form, stock.get(form)! + 1);
        added.delete(open.next);
        wires[open.next] = 0;
      }
    }
    return isOptional(open.cell) && search(left, new Set([...shut, open.cell * 16 + open.to]));
  };

  const room = wires.filter((own) => own === 0).length;
  for (let left = 0; left <= room && tries <= PATIENCE; left++) if (search(left, new Set())) return added;
  return null;
}
