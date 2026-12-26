// 鉄骨の組み立ての画面。向かい合う継ぎ手の間に、鉄骨を渡したり外したりする。座標の単位は、すべて格子の1目。

import type { Point } from '../core/geo.ts';
import { MOST, type Frames, type Span } from '../core/repair/frames.ts';
import { ARROWS, svg, type PuzzleView } from './view.ts';

/** 盤のまわりの余白 */
const RIM = 0.16;
/** 継ぎ手の大きさ */
const KNOT = 0.3;
/** 2本渡したときの、真ん中からのずれ */
const APART = 0.105;
/** 継ぎ手の間を押したことにする、線からの距離 */
const REACH = 0.42;
/** 渡してある鉄骨は、これだけ近くにあるものとして選ぶ。交わる所を押したときに、いまある鉄骨を外せるようにする。 */
const FAVOR = 0.3;
/** 両端がまだ足りない所は、少しだけ近くにあるものとして選ぶ。縦と横が交わる所で、もう合っている継ぎ手へ渡してしまわないようにする。 */
const LEAN = 0.15;
/** 継ぎ手から、これだけ引いたら、その向きへ渡す */
const PULL = 0.4;
const READINGS = { short: 'まだ足りない', met: '合っている', off: '合わない' } as const;
const WAYS: Readonly<Record<string, string>> = { ArrowUp: '上', ArrowRight: '右', ArrowDown: '下', ArrowLeft: '左' };

export function framesView(puzzle: Frames, changed: () => void): PuzzleView {
  const { side, joints, spans, needs } = puzzle;
  const root = document.createElement('div');
  root.className = 'frames';
  root.style.setProperty('--side', String(side));
  const spots = joints.map((cell): Point => ({ x: (cell % side) + 0.5, y: Math.floor(cell / side) + 0.5 }));

  /** 両端の継ぎ手を結ぶ線。aside だけ、横へずらす。 */
  const lineOf = ({ ends, isAcross }: Span, aside = 0) => {
    const [a, b] = [spots[ends[0]]!, spots[ends[1]]!];
    return isAcross ? `M${a.x} ${a.y + aside}H${b.x}` : `M${a.x + aside} ${a.y}V${b.y}`;
  };

  const stage = svg('svg', {
    viewBox: `${-RIM} ${-RIM} ${side + 2 * RIM} ${side + 2 * RIM}`, tabindex: 0, role: 'application',
    'aria-description': '矢印キーで継ぎ手を選び、Shift キーと矢印キーで、その向きに鉄骨を渡します。',
  });
  stage.append(svg('rect', { class: 'plate', x: -RIM + 0.03, y: -RIM + 0.03, width: side + 2 * RIM - 0.06, height: side + 2 * RIM - 0.06, rx: 0.3 }));
  for (let cell = 0; cell < side * side; cell++) stage.append(svg('circle', { class: 'dot', cx: (cell % side) + 0.5, cy: Math.floor(cell / side) + 0.5, r: 0.035 }));
  const bars = spans.map((span) => {
    const group = svg('g', { class: 'span' });
    const [one, two] = [lineOf(span), lineOf(span, -APART) + lineOf(span, APART)];
    group.append(
      svg('path', { class: 'way', d: one }),
      ...([['one', one], ['two', two]] as const).flatMap(([name, d]) => [svg('path', { class: `steel ${name}`, d }), svg('path', { class: `web ${name}`, d })]),
    );
    stage.append(group);
    return group;
  });
  const knots = spots.map(({ x, y }, joint) => {
    const group = svg('g', { class: 'knot', transform: `translate(${x} ${y})` });
    const number = svg('text', { y: 0.015 });
    number.textContent = String(needs[joint]);
    const [far, near] = [KNOT, KNOT * 0.45];
    const spark = svg('circle', { class: 'spark', r: KNOT * 1.35 });
    spark.style.setProperty('--n', String(joint));
    group.append(
      svg('path', { class: 'dial', d: `M${-near} ${-far}H${near}L${far} ${-near}V${near}L${near} ${far}H${-near}L${-far} ${near}V${-near}Z` }),
      svg('circle', { class: 'ring', r: KNOT * 0.76 }),
      number, spark,
    );
    stage.append(group);
    return group;
  });
  const cursorRing = svg('circle', { class: 'cursor', r: KNOT + 0.09 });
  stage.append(cursorRing);
  root.append(stage);

  /** キーボードで選んでいる継ぎ手 */
  let cursor = 0;
  /** ドラッグを始めた継ぎ手 */
  let pulled: number | null = null;
  /** 指していて、押すか放すと渡る所 */
  let aimed: number | null = null;

  /** 継ぎ手から、step の向きに向かい合う継ぎ手までの間。なければ null。 */
  const spanToward = (joint: number, [dx, dy]: readonly [number, number]): number | null =>
    puzzle.around(joint).find((span) => {
      const { ends, isAcross } = spans[span]!;
      return isAcross === (dx !== 0) && ends[dx + dy > 0 ? 0 : 1] === joint;
    }) ?? null;

  const jointAt = ({ x, y }: Point): number | null => {
    const joint = spots.findIndex((spot) => Math.hypot(spot.x - x, spot.y - y) <= KNOT + 0.03);
    return joint < 0 ? null : joint;
  };
  /** 点にいちばん近い、継ぎ手の間 */
  const spanAt = ({ x, y }: Point): number | null => {
    let nearest: number | null = null;
    let shortest = REACH;
    spans.forEach(({ ends, isAcross }, span) => {
      const [a, b] = [spots[ends[0]]!, spots[ends[1]]!];
      const isBeside = isAcross ? x > a.x && x < b.x : y > a.y && y < b.y;
      const gap = Math.abs(isAcross ? y - a.y : x - a.x);
      if (!isBeside || gap > REACH) return;
      const isWanted = ends.every((joint) => puzzle.reading(joint) === 'short');
      const felt = gap - (puzzle.beamsAt(span) > 0 ? FAVOR : isWanted ? LEAN : 0);
      if (felt < shortest) [nearest, shortest] = [span, felt];
    });
    return nearest;
  };

  /** 渡せる所を、線で見せる。交わる鉄骨があって渡せなければ、その鉄骨も目立たせる。 */
  const showWays = (shown: readonly number[]) => {
    const blockers = new Set(shown.map((span) => puzzle.blockerOf(span)));
    bars.forEach((group, span) => {
      const isShown = shown.includes(span) && !puzzle.isSolved && !puzzle.isFixed(span);
      group.classList.toggle('is-aimed', isShown);
      group.classList.toggle('is-blocked', isShown && puzzle.blockerOf(span) !== null);
      group.classList.toggle('is-blocking', shown.length === 1 && !puzzle.isSolved && blockers.has(span));
    });
  };

  const labelOf = (joint: number) => {
    const beams = Object.entries(ARROWS).flatMap(([key, step]) => {
      const span = spanToward(joint, step);
      return span === null ? [] : [`${WAYS[key]}へ${puzzle.beamsAt(span)}本`];
    });
    const cell = joints[joint]!;
    return `骨組み　${Math.floor(cell / side) + 1}段目の${(cell % side) + 1}　継ぎ手　${needs[joint]}（${puzzle.closed.has(joint) ? 'ほかとつながっていない' : READINGS[puzzle.reading(joint)]}）　${beams.join('、')}`;
  };

  const refresh = () => {
    const { closed } = puzzle;
    bars.forEach((group, span) => {
      const beams = puzzle.beamsAt(span);
      group.classList.toggle('is-one', beams === 1);
      group.classList.toggle('is-two', beams === 2);
      group.classList.toggle('is-fixed', puzzle.isFixed(span));
      group.classList.toggle('is-closed', beams > 0 && closed.has(spans[span]!.ends[0]));
    });
    knots.forEach((group, joint) => {
      const reading = puzzle.reading(joint);
      group.classList.toggle('is-met', reading === 'met');
      group.classList.toggle('is-off', reading === 'off');
      group.classList.toggle('is-closed', closed.has(joint));
    });
    cursorRing.setAttribute('transform', `translate(${spots[cursor]!.x} ${spots[cursor]!.y})`);
    stage.setAttribute('aria-label', labelOf(cursor));
  };

  const pointOf = (event: MouseEvent): Point => new DOMPoint(event.clientX, event.clientY).matrixTransform(stage.getScreenCTM()!.inverse());
  const put = (span: number, beams: number) => {
    if (puzzle.put(span, beams)) changed();
  };
  /** 0本、1本、2本、0本の順に替える。 */
  const press = (span: number) => put(span, (puzzle.beamsAt(span) + 1) % (MOST + 1));

  /** 指している所に合わせて、押すと渡る所を見せる。 */
  const aim = (point: Point) => {
    if (pulled !== null) {
      const [dx, dy] = [point.x - spots[pulled]!.x, point.y - spots[pulled]!.y];
      const step = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] as const : [0, Math.sign(dy)] as const;
      aimed = Math.hypot(dx, dy) < PULL ? null : spanToward(pulled, step);
      return showWays(aimed === null ? puzzle.around(pulled) : [aimed]);
    }
    const joint = jointAt(point);
    aimed = joint === null ? spanAt(point) : null;
    showWays(joint === null ? (aimed === null ? [] : [aimed]) : puzzle.around(joint));
  };

  stage.addEventListener('pointerdown', (event) => {
    if (puzzle.isSolved) return;
    const point = pointOf(event);
    const joint = jointAt(point);
    if (joint !== null) {
      cursor = joint;
      if (event.button === 0) {
        pulled = joint;
        stage.setPointerCapture(event.pointerId);
      }
      refresh();
    } else {
      const span = spanAt(point);
      if (span !== null && event.button === 0) press(span);
      if (span !== null && event.button === 2) put(span, Math.max(0, puzzle.beamsAt(span) - 1));
    }
    aim(point);
  });
  stage.addEventListener('pointermove', (event) => aim(pointOf(event)));
  stage.addEventListener('pointerup', (event) => {
    if (pulled === null) return;
    const span = aimed;
    pulled = null;
    if (span !== null) put(span, Math.min(MOST, puzzle.beamsAt(span) + 1));
    aim(pointOf(event));
  });
  const drop = () => {
    pulled = aimed = null;
    showWays([]);
  };
  stage.addEventListener('pointercancel', drop);
  stage.addEventListener('pointerleave', () => pulled === null && drop());
  stage.addEventListener('contextmenu', (event) => event.preventDefault());

  stage.addEventListener('keydown', (event) => {
    const step = ARROWS[event.key];
    if (puzzle.isSolved || !step) return;
    event.preventDefault();
    const span = spanToward(cursor, step);
    if (event.shiftKey) {
      if (span !== null) press(span);
    } else if (span !== null) cursor = spans[span]!.ends.find((joint) => joint !== cursor)!;
    showWays(event.shiftKey && span !== null ? [span] : []);
    refresh();
  });

  refresh();
  return {
    root, refresh,
    cancel() {
      const wasPulling = pulled !== null;
      drop();
      return wasPulling;
    },
  };
}
