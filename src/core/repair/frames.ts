// 鉄骨の組み立て。継ぎ手の数字どおりに鉄骨を渡し、全部をひとつながりの骨組みにする。
// 継ぎ手は、格子の交点に並べる。運に頼らず、推理だけで最後まで決められる盤だけを出す。

import type { Random } from './random.ts';

export interface FramesPlan {
  /** 格子の1辺の、交点の数 */
  readonly side: number;
  /** 継ぎ手の数 */
  readonly count: number;
  /** 骨組みの中に作る輪の数 */
  readonly loops: number;
  /** 解くのに要る推理の回数の下限。[つながりを見る, 仮に決めて矛盾を探す]。2つ目が 0 なら、仮に決める推理は要らない。 */
  readonly needs: readonly [link: number, suppose: number];
}

/** 向かい合う2つの継ぎ手の間。鉄骨を2本まで渡せる。 */
export interface Span {
  /** 両端の継ぎ手 */
  readonly ends: readonly [number, number];
  readonly isAcross: boolean;
  /** 交わる相手。どちらか片方にしか渡せない。 */
  readonly crosses: readonly number[];
}

/** 継ぎ手の並びと、鉄骨を渡せる所。継ぎ手も渡せる所も、並び順の番号で呼ぶ。 */
export interface Layout {
  /** 継ぎ手のある交点。y * side + x。 */
  readonly joints: readonly number[];
  readonly spans: readonly Span[];
  /** 継ぎ手ごとの、鉄骨を渡せる所 */
  readonly around: readonly (readonly number[])[];
}

/** 推理の深さ。1 は継ぎ手を1つずつ数える、2 は骨組みのつながりを見る、3 は仮に決めて矛盾を探す。 */
export type Level = 1 | 2 | 3;
/** 継ぎ手のようす。short はまだ足りない、met は合った、off はほかを外さないと合わない。 */
export type Reading = 'short' | 'met' | 'off';

export interface Deduced {
  /** 所ごとに、渡すと分かった本数 */
  readonly beams: readonly number[];
  /** 本数の決まった所。決まった順。 */
  readonly settled: readonly number[];
  /** 決まらずに残った所 */
  readonly open: readonly number[];
  /** 推理の深さごとの、要った回数 */
  readonly effort: Readonly<Record<Level, number>>;
}

/** 1か所に渡せる鉄骨の本数 */
export const MOST = 2;
/** 仮に決めた先を、何段先まで追うか。人が頭の中でたどれる長さにとどめる。 */
const CHAIN = 2;
/** 2本にする割合。多すぎると、数えるだけで決まる継ぎ手が増える。 */
const DOUBLE = 0.35;
/** 1つの継ぎ手の並びで、鉄骨を組み替えてみる回数 */
const CHANGES = 60;

/** 継ぎ手の並びから、鉄骨を渡せる所を調べる。間にほかの継ぎ手がなければ渡せる。 */
export function layOut(side: number, joints: readonly number[]): Layout {
  const at = new Map(joints.map((cell, joint) => [cell, joint]));
  const found: { ends: [number, number]; isAcross: boolean; cells: number[] }[] = [];
  joints.forEach((cell, joint) => {
    for (const isAcross of [true, false]) {
      const cells: number[] = [];
      const step = isAcross ? 1 : side;
      const last = isAcross ? cell - (cell % side) + side - 1 : side * side - 1;
      for (let next = cell + step; next <= last; next += step) {
        const other = at.get(next);
        if (other !== undefined) {
          found.push({ ends: [joint, other], isAcross, cells });
          break;
        }
        cells.push(next);
      }
    }
  });
  const spans = found.map(({ ends, isAcross, cells }) => ({
    ends, isAcross,
    crosses: found.flatMap((other, i) => (other.isAcross !== isAcross && other.cells.some((cell) => cells.includes(cell)) ? [i] : [])),
  }));
  return { joints, spans, around: joints.map((_, joint) => spans.flatMap(({ ends }, span) => (ends.includes(joint) ? [span] : []))) };
}

/** 継ぎ手ごとの数字。集まる鉄骨の本数。 */
export const needsOf = ({ around }: Layout, beams: readonly number[]): number[] =>
  around.map((spans) => spans.reduce((sum, span) => sum + beams[span]!, 0));

/** 鉄骨でつながった継ぎ手を、組に分ける。継ぎ手ごとに、組の代表の番号を返す。 */
function groupsOf({ joints, spans }: Layout, isLinked: (span: number) => boolean): number[] {
  const root = joints.map((_, joint) => joint);
  const rootOf = (joint: number): number => {
    while (root[joint] !== joint) joint = root[joint]!;
    return joint;
  };
  spans.forEach(({ ends }, span) => {
    if (isLinked(span)) root[rootOf(ends[0])] = rootOf(ends[1]);
  });
  return joints.map((_, joint) => rootOf(joint));
}

/** 継ぎ手の数字だけから、limit までの深さの推理で、渡す本数を決めていく。 */
export function deduce(layout: Layout, needs: readonly number[], limit: Level): Deduced {
  const { joints, spans, around } = layout;
  const size = spans.length;
  /** 渡す本数の、分かっている下限と上限 */
  const low = new Int8Array(size);
  const high = Int8Array.from(spans, ({ ends }) => Math.min(MOST, needs[ends[0]]!, needs[ends[1]]!));
  const [nextLow, nextHigh, keptLow, keptHigh] = [new Int8Array(size), new Int8Array(size), new Int8Array(size), new Int8Array(size)];
  const settled: number[] = [];
  const isSettled = new Uint8Array(size);
  const effort = { 1: 0, 2: 0, 3: 0 };

  /**
   * 継ぎ手を1つずつ数えて決まる分を、1段だけ進める。何も変わらなければ false、食い違いが出たら null。
   * 1段の中では盤を変えずに全部の継ぎ手を見るので、見る順番で結果は変わらない。
   */
  const count = (): boolean | null => {
    for (let span = 0; span < size; span++) {
      nextLow[span] = low[span]!;
      nextHigh[span] = high[span]!;
    }
    for (let joint = 0; joint < joints.length; joint++) {
      const own = around[joint]!;
      const need = needs[joint]!;
      let [least, most] = [0, 0];
      for (const span of own) {
        least += low[span]!;
        most += high[span]!;
      }
      if (least > need || most < need) return null;
      for (const span of own) {
        const [must, can] = [need - most + high[span]!, need - least + low[span]!];
        if (must > nextLow[span]!) nextLow[span] = must;
        if (can < nextHigh[span]!) nextHigh[span] = can;
      }
    }
    for (let span = 0; span < size; span++) if (nextLow[span]! > 0) for (const other of spans[span]!.crosses) nextHigh[other] = 0;
    let isNew = false;
    for (let span = 0; span < size; span++) {
      if (nextLow[span]! > nextHigh[span]!) return null;
      if (nextLow[span] === low[span] && nextHigh[span] === high[span]) continue;
      isNew = true;
      low[span] = nextLow[span]!;
      high[span] = nextHigh[span]!;
    }
    return isNew;
  };

  const root = new Int16Array(joints.length);
  const rootOf = (joint: number): number => {
    while (root[joint] !== joint) joint = root[joint]!;
    return joint;
  };
  /** 1本でも渡る所をたどって継ぎ手を組に分け、組の数を返す。skip は、渡さないことにする所。 */
  const group = (beams: Int8Array, skip = -1): number => {
    let left = joints.length;
    for (let joint = 0; joint < joints.length; joint++) root[joint] = joint;
    for (let span = 0; span < size; span++) {
      if (beams[span] === 0 || span === skip) continue;
      const [a, b] = [rootOf(spans[span]!.ends[0]), rootOf(spans[span]!.ends[1])];
      if (a === b) continue;
      root[a] = b;
      left--;
    }
    return left;
  };

  /** 骨組み全体のつながりから、1か所だけ決める。 */
  const link = (): boolean => {
    // そこに渡さないと、骨組みが2つに分かれてしまう所
    for (let span = 0; span < size; span++) {
      if (low[span] !== 0 || high[span] === 0 || group(high, span) === 1) continue;
      low[span] = 1;
      return true;
    }
    // そこに渡しきると、ほかを残したまま閉じてしまう所
    if (group(low) === 1) return false;
    const [members, left] = [new Int16Array(joints.length), new Int16Array(joints.length)];
    for (let joint = 0; joint < joints.length; joint++) {
      const own = rootOf(joint);
      members[own]!++;
      left[own]! += needs[joint]!;
      for (const span of around[joint]!) left[own]! -= low[span]!;
    }
    for (let span = 0; span < size; span++) {
      const room = high[span]! - low[span]!;
      if (room === 0) continue;
      const [a, b] = [rootOf(spans[span]!.ends[0]), rootOf(spans[span]!.ends[1])];
      const isAll = members[a]! + (a === b ? 0 : members[b]!) === joints.length;
      if (isAll || left[a]! + (a === b ? 0 : left[b]!) !== 2 * room) continue;
      high[span]!--;
      return true;
    }
    return false;
  };

  /** 1か所を仮に決めて先を追い、食い違ったら、その逆に決める。 */
  const suppose = (): boolean => {
    for (let span = 0; span < size; span++) {
      if (low[span] === high[span]) continue;
      for (const isMost of [true, false]) {
        keptLow.set(low);
        keptHigh.set(high);
        if (isMost) low[span] = high[span]!;
        else high[span] = low[span]!;
        let isNew: boolean | null = true;
        for (let round = 0; round <= CHAIN && isNew; round++) isNew = count();
        const isWrong = isNew === null || group(high) > 1;
        low.set(keptLow);
        high.set(keptHigh);
        if (!isWrong) continue;
        if (isMost) high[span]!--;
        else low[span]!++;
        return true;
      }
    }
    return false;
  };

  for (;;) {
    const level: Level | null = count() ? 1 : limit >= 2 && settled.length < size && link() ? 2 : limit >= 3 && settled.length < size && suppose() ? 3 : null;
    if (level === null) break;
    effort[level]++;
    for (let span = 0; span < size; span++) {
      if (isSettled[span] || low[span] !== high[span]) continue;
      isSettled[span] = 1;
      settled.push(span);
    }
  }
  return { beams: [...low], settled, open: spans.flatMap((_, span) => (isSettled[span] ? [] : [span])), effort };
}

/** 格子に継ぎ手をばらまき、交わらない骨組みを1つ組む。うまく組めなければ null。 */
function scaffold({ side, count, loops }: FramesPlan, random: Random): { layout: Layout; beams: number[] } | null {
  const joints = random.shuffle(Array.from({ length: side * side }, (_, cell) => cell)).slice(0, count).sort((a, b) => a - b);
  const [columns, rows] = [new Set(joints.map((cell) => cell % side)), new Set(joints.map((cell) => Math.floor(cell / side)))];
  // 縁の1列が丸ごと空くと、小さな盤に見えてしまう
  if (![columns, rows].every((lines) => lines.has(0) && lines.has(side - 1))) return null;
  const layout = layOut(side, joints);
  const beams = layout.spans.map(() => 0);
  const order = random.shuffle([...beams.keys()]);
  const isFree = (span: number) => beams[span] === 0 && layout.spans[span]!.crosses.every((other) => beams[other] === 0);
  const lay = (span: number) => (beams[span] = random.next() < DOUBLE ? 2 : 1);
  // 先に、輪のない骨組みで全部をつなぎ、残った所へ輪を足す
  const group = joints.map((_, joint) => joint);
  for (const span of order) {
    const [a, b] = layout.spans[span]!.ends.map((joint) => group[joint]!) as [number, number];
    if (a === b || !isFree(span)) continue;
    lay(span);
    group.forEach((own, joint) => own === a && (group[joint] = b));
  }
  if (new Set(group).size > 1) return null;
  const spare = order.filter(isFree);
  for (let i = 0; i < loops; i++) {
    const span = spare.find(isFree);
    if (span === undefined) return null;
    lay(span);
  }
  return { layout, beams };
}

export class Frames {
  readonly kind = 'frames';
  readonly side: number;
  readonly joints: readonly number[];
  readonly spans: readonly Span[];
  readonly needs: readonly number[];
  private readonly layout: Layout;
  private readonly answer: readonly number[];
  /** 推理で決まる順に並べた、鉄骨を渡せる所 */
  private readonly order: readonly number[];
  private readonly beams: number[];
  private readonly fixed = new Set<number>();

  constructor(plan: FramesPlan, random: Random) {
    const [linked, supposed] = plan.needs;
    const solve = (layout: Layout, beams: readonly number[]) => deduce(layout, needsOf(layout, beams), supposed > 0 ? 3 : 2);
    const depthOf = ({ effort }: Deduced) => Math.min(effort[2], linked) + 2 * Math.min(effort[3], supposed);
    const isReady = (found: Deduced) => found.open.length === 0 && depthOf(found) === linked + 2 * supposed;
    for (;;) {
      const first = scaffold(plan, random);
      if (!first) continue;
      const { layout } = first;
      let { beams } = first;
      let found = solve(layout, beams);
      for (let i = 0; i < CHANGES && !isReady(found); i++) {
        // 決まらない所が残るうちはそこを、決まるようになったら好きな所を組み替えて、深い推理の要る盤へ寄せていく
        const span = random.pick(found.open.length > 0 ? found.open : [...beams.keys()]);
        const next = [...beams];
        next[span] = random.pick([0, 1, 2].filter((count) => count !== beams[span]));
        if (next[span]! > 0) for (const other of layout.spans[span]!.crosses) next[other] = 0;
        if (new Set(groupsOf(layout, (other) => next[other]! > 0)).size > 1) continue;
        const other = solve(layout, next);
        const less = found.open.length - other.open.length;
        if (less > 0 || (less === 0 && (other.open.length > 0 || depthOf(other) >= depthOf(found)))) [beams, found] = [next, other];
      }
      if (!isReady(found)) continue;
      this.side = plan.side;
      this.layout = layout;
      this.joints = layout.joints;
      this.spans = layout.spans;
      this.needs = needsOf(layout, beams);
      this.answer = beams;
      this.order = found.settled;
      this.beams = beams.map(() => 0);
      return;
    }
  }

  /** いま渡してある鉄骨の本数 */
  beamsAt(span: number): number {
    return this.beams[span]!;
  }

  isFixed(span: number): boolean {
    return this.fixed.has(span);
  }

  /** 継ぎ手から鉄骨を渡せる所 */
  around(joint: number): readonly number[] {
    return this.layout.around[joint]!;
  }

  /** 交わっていて、渡すのを邪魔している鉄骨。なければ null。 */
  blockerOf(span: number): number | null {
    return this.spans[span]!.crosses.find((other) => this.beams[other]! > 0) ?? null;
  }

  /** 本数の合った継ぎ手の数 */
  get met(): number {
    return this.joints.filter((_, joint) => this.leftAt(joint) === 0).length;
  }

  get isSolved(): boolean {
    return this.met === this.joints.length && new Set(this.groups()).size === 1;
  }

  /** 数字は全部合っているのに、ほかとつながらずに閉じてしまった継ぎ手 */
  get closed(): ReadonlySet<number> {
    const groups = this.groups();
    if (new Set(groups).size === 1) return new Set();
    const unmet = new Set(groups.filter((_, joint) => this.leftAt(joint) !== 0));
    return new Set(this.joints.flatMap((_, joint) => (unmet.has(groups[joint]!) ? [] : [joint])));
  }

  reading(joint: number): Reading {
    const left = this.leftAt(joint);
    if (left === 0) return 'met';
    // まだ渡せる本数。向こうの継ぎ手に空きがなければ、渡せない
    const room = this.around(joint).reduce((sum, span) => {
      const [a, b] = this.spans[span]!.ends;
      if (this.fixed.has(span) || this.blockerOf(span) !== null) return sum;
      return sum + Math.min(MOST - this.beams[span]!, Math.max(0, this.leftAt(a === joint ? b : a)));
    }, 0);
    return left > 0 && room >= left ? 'short' : 'off';
  }

  /** 鉄骨を beams 本にする。交わる鉄骨があれば渡せない。 */
  put(span: number, beams: number): boolean {
    if (this.isSolved || this.fixed.has(span) || beams === this.beams[span] || (beams > 0 && this.blockerOf(span) !== null)) return false;
    this.beams[span] = beams;
    return true;
  }

  /** 多すぎる鉄骨を外し、次に決まる所を1つ、正しい本数にして固定する。 */
  ease(): number | null {
    this.answer.forEach((right, span) => (this.beams[span] = Math.min(right, this.beams[span]!)));
    if (this.isSolved) return null;
    const span = this.order.find((next) => this.beams[next] !== this.answer[next])!;
    this.beams[span] = this.answer[span]!;
    this.fixed.add(span);
    return span;
  }

  finish(): void {
    this.answer.forEach((right, span) => (this.beams[span] = right));
  }

  /** 解きかけの盤面。渡せる所ごとの本数。固定した所には 3 を足す。 */
  save(): number[] {
    return this.beams.map((beams, span) => beams + (this.fixed.has(span) ? 3 : 0));
  }

  /** 保存した盤面に戻す。この問題のものでなければ、何も変えずに false を返す。 */
  restore(saved: readonly number[]): boolean {
    const isOwn = saved.length === this.beams.length && saved.every((value, span) =>
      [0, 1, 2, 4, 5].includes(value) && (value < 3 || value - 3 === this.answer[span])
      && (value === 0 || this.spans[span]!.crosses.every((other) => saved[other] === 0)));
    if (!isOwn) return false;
    this.fixed.clear();
    saved.forEach((value, span) => {
      this.beams[span] = value % 3;
      if (value >= 3) this.fixed.add(span);
    });
    return true;
  }

  /** 数字まで、あと何本か。多すぎれば負になる。 */
  private leftAt(joint: number): number {
    return this.around(joint).reduce((left, span) => left - this.beams[span]!, this.needs[joint]!);
  }

  private groups(): number[] {
    return groupsOf(this.layout, (span) => this.beams[span]! > 0);
  }
}
