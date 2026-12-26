// 配線の形と、電気の通り道。「回す」配線つなぎと「はめる」配線のはめ込みで、同じものを使う。

import type { Random } from './random.ts';

/** 線の出る向き。1 上、2 右、4 下、8 左を足したもの。0 は、線のない空きマス。 */
export type Wires = number;

export const SIDES = [1, 2, 4, 8] as const;
/** 時計回りに 90 度ずつ回す。 */
export const rotate = (wires: Wires, turns: number): Wires => {
  const by = ((turns % 4) + 4) % 4;
  return ((wires << by) | (wires >> (4 - by))) & 15;
};
const opposite = (side: Wires): Wires => rotate(side, 2);
export const countWires = (wires: Wires) => SIDES.filter((side) => wires & side).length;

/** 1辺が size マスの配線盤で、side の向きに隣り合うマス */
export function beside(size: number, cell: number, side: Wires): number | null {
  const x = (cell % size) + (side === 2 ? 1 : side === 8 ? -1 : 0);
  const y = Math.floor(cell / size) + (side === 4 ? 1 : side === 1 ? -1 : 0);
  return x >= 0 && y >= 0 && x < size && y < size ? y * size + x : null;
}

/** 線の端が互いに向き合ってつながっている、電源からたどれるマス。近い順。 */
export function reachable(size: number, source: number, wiresAt: (cell: number) => Wires): Set<number> {
  const live = new Set([source]);
  for (const cell of live) {
    for (const side of SIDES) {
      const next = beside(size, cell, side);
      if (next !== null && wiresAt(cell) & side && wiresAt(next) & opposite(side)) live.add(next);
    }
  }
  return live;
}

/** 輪にならないように、すべてのマスをつなぐ。十字に分かれるマスは回す意味がないので作らない。 */
export function layWires(size: number, source: number, random: Random): Wires[] {
  const total = size * size;
  for (;;) {
    const wires: Wires[] = new Array(total).fill(0);
    const open = [source];
    let joined = 1;
    while (open.length > 0) {
      // 先へ延ばすのと枝を出すのを半々にして、長い線と短い線を混ぜる
      const at = random.next() < 0.5 ? open.length - 1 : random.below(open.length);
      const cell = open[at]!;
      const free = SIDES.filter((side) => {
        const next = beside(size, cell, side);
        return next !== null && wires[next] === 0 && next !== source;
      });
      if (free.length === 0 || countWires(wires[cell]!) >= 3) {
        open.splice(at, 1);
        continue;
      }
      const side = random.pick(free);
      const next = beside(size, cell, side)!;
      wires[cell]! |= side;
      wires[next]! |= opposite(side);
      open.push(next);
      joined++;
    }
    if (joined === total) return wires;
  }
}
