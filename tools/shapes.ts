// 地図ファイルを作るときの図形の加工。輪は、始点を最後に繰り返さない頂点の列として扱う。

import { distance, isInside, type Box, type Point } from '../src/core/geo.ts';

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/** 端の合う線をつないで輪にする。湖のように、岸が何本もの線に分かれているものに使う。 */
export function joinRings(lines: Point[][]): Point[][] {
  const rest = lines.filter((line) => line.length > 1).map((line) => [...line]);
  const rings: Point[][] = [];
  while (rest.length > 0) {
    let ring = rest.pop()!;
    while (!same(ring[0]!, ring.at(-1)!)) {
      const end = ring.at(-1)!;
      const next = rest.findIndex((line) => same(line[0]!, end) || same(line.at(-1)!, end));
      if (next < 0) throw new Error('輪が閉じません');
      const [line] = rest.splice(next, 1);
      if (!same(line![0]!, end)) line!.reverse();
      ring = ring.concat(line!.slice(1));
    }
    rings.push(ring.slice(0, -1));
  }
  return rings;
}

/**
 * 水際をたどる関数を作る。from と to にいちばん近い頂点の間を、短いほうの向きで結ぶ。
 * 湖と川のように水面どうしが接する辺は、水際に数えない。
 */
export function makeShore(water: Point[][][]): (from: Point, to: Point) => Point[] {
  const key = ({ x, y }: Point) => `${x.toFixed(2)},${y.toFixed(2)}`;
  const spots = new Map<string, Point>();
  const next = new Map<string, Set<string>>();
  for (const ring of water.flat()) {
    ring.forEach((b, i) => {
      const a = ring.at(i - 1)!;
      const [ka, kb] = [key(a), key(b)];
      if (ka === kb) return;
      spots.set(ka, a).set(kb, b);
      for (const [from, to] of [[ka, kb], [kb, ka]] as const) {
        if (!next.has(from)) next.set(from, new Set());
        // 2度目に現れた辺は、水面どうしの境目なので消す
        if (!next.get(from)!.delete(to)) next.get(from)!.add(to);
      }
    });
  }
  const ends = [...spots].filter(([k]) => next.get(k)!.size > 0);
  const nearest = (point: Point) => ends.reduce((best, spot) => (distance(spot[1], point) < distance(best[1], point) ? spot : best))[0];

  return (from, to) => {
    const [start, goal] = [nearest(from), nearest(to)];
    const cost = new Map([[start, 0]]);
    const came = new Map<string, string>();
    const open = new Set([start]);
    while (open.size > 0) {
      const here = [...open].reduce((best, k) => (cost.get(k)! < cost.get(best)! ? k : best));
      if (here === goal) break;
      open.delete(here);
      for (const k of next.get(here)!) {
        const total = cost.get(here)! + distance(spots.get(here)!, spots.get(k)!);
        if (total >= (cost.get(k) ?? Infinity)) continue;
        cost.set(k, total);
        came.set(k, here);
        open.add(k);
      }
    }
    if (!cost.has(goal)) throw new Error(`水際がつながっていません（${start} → ${goal}）`);
    const line = [spots.get(goal)!];
    for (let k = goal; k !== start; ) {
      k = came.get(k)!;
      line.push(spots.get(k)!);
    }
    return line.reverse();
  };
}

/** 形をほとんど変えずに頂点を減らす。tolerance は、元の線から外れてよい距離（m）。 */
export function simplify(line: Point[], tolerance: number): Point[] {
  if (line.length < 3) return line;
  const [a, b] = [line[0]!, line.at(-1)!];
  const length = distance(a, b);
  const gap = (p: Point) => (length > 0 ? Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / length : distance(a, p));
  let farthest = 1;
  for (let i = 2; i < line.length - 1; i++) if (gap(line[i]!) > gap(line[farthest]!)) farthest = i;
  if (gap(line[farthest]!) <= tolerance) return [a, b];
  return [...simplify(line.slice(0, farthest + 1), tolerance).slice(0, -1), ...simplify(line.slice(farthest), tolerance)];
}

/** 四角の4辺。正なら内側。 */
const sides = (box: Box): ((p: Point) => number)[] => [
  (p) => p.x - box.left,
  (p) => box.right - p.x,
  (p) => p.y - box.top,
  (p) => box.bottom - p.y,
];

const cross = (a: Point, b: Point, da: number, db: number): Point => {
  const t = da / (da - db);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
};

/** 輪を四角で切り抜く。外に出た部分は四角の辺に沿わせる。 */
export function clipRing(ring: Point[], box: Box): Point[] {
  let result = ring;
  for (const side of sides(box)) {
    const input = result;
    result = [];
    input.forEach((point, i) => {
      const last = input.at(i - 1)!;
      const d = side(point);
      const dLast = side(last);
      if (d >= 0 !== dLast >= 0) result.push(cross(last, point, dLast, d));
      if (d >= 0) result.push(point);
    });
  }
  return result;
}

/** 線を四角で切り抜く。外を通ると、何本かに分かれる。 */
export function clipLine(line: Point[], box: Box): Point[][] {
  let result = [line];
  for (const side of sides(box)) {
    result = result.flatMap((input) => {
      const pieces: Point[][] = [];
      let piece: Point[] = [];
      input.forEach((point, i) => {
        const last = input[i - 1];
        const d = side(point);
        const dLast = last ? side(last) : d;
        if (last && d >= 0 !== dLast >= 0) {
          piece.push(cross(last, point, dLast, d));
          if (d < 0) {
            pieces.push(piece);
            piece = [];
          }
        }
        if (d >= 0) piece.push(point);
      });
      if (piece.length > 0) pieces.push(piece);
      return pieces.filter((p) => p.length > 1);
    });
  }
  return result;
}

/**
 * 海岸線から、box の中の海の形 [外側の輪, 島…] を作る。海岸線は、進む向きの右側が海と決められている。
 * 海岸線が box を横切る所では、box の縁を時計回りにたどって、次の海岸線につなぐ。
 */
export function makeSea(coast: Point[][], box: Box): Point[][][] {
  const lines = joinLines(coast);
  const isRing = (line: Point[]) => line.length > 3 && same(line[0]!, line.at(-1)!);
  const isWhole = (line: Point[]) => line.every((p) => p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom);
  const loops = lines.filter((line) => isRing(line) && isWhole(line)).map((line) => line.slice(0, -1));
  const [width, height] = [box.right - box.left, box.bottom - box.top];
  const round = 2 * (width + height);
  /** 縁の上の点の、北西の角から時計回りに測った長さ。縁の上になければ null。 */
  const along = ({ x, y }: Point): number | null => {
    const on = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    if (on(y, box.top)) return x - box.left;
    if (on(x, box.right)) return width + y - box.top;
    if (on(y, box.bottom)) return width + height + box.right - x;
    return on(x, box.left) ? 2 * width + height + box.bottom - y : null;
  };
  const corners = [[0, box.left, box.top], [width, box.right, box.top], [width + height, box.right, box.bottom], [2 * width + height, box.left, box.bottom]]
    .map(([at, x, y]) => ({ at: at!, point: { x: x!, y: y! } }));

  const open = lines.filter((line) => !isRing(line) || !isWhole(line)).flatMap((line) => {
    const parts = clipLine(line, box);
    // 輪の始まりが box の中にあると、1本が2本に切れるので、つなぎ直す
    if (isRing(line) && parts.length > 1 && same(parts[0]![0]!, parts.at(-1)!.at(-1)!)) parts[0] = [...parts.pop()!, ...parts[0]!.slice(1)];
    return parts;
  }).flatMap((line) => {
    const [from, to] = [along(line[0]!), along(line.at(-1)!)];
    // データの途中で切れた海岸線は、海の側を決められないので使わない
    return from === null || to === null || distance(line[0]!, line.at(-1)!) < 0.01 && line.length < 4 ? [] : [{ line, from, to }];
  });

  const shapes: Point[][][] = [];
  const rest = new Set(open);
  for (const first of open) {
    if (!rest.has(first)) continue;
    const ring: Point[] = [];
    for (let one = first; rest.delete(one); ) {
      ring.push(...one.line);
      const ahead = (at: number) => (at - one.to + round) % round;
      const next = open.reduce((best, other) => (ahead(other.from) < ahead(best.from) ? other : best));
      ring.push(...corners.filter(({ at }) => ahead(at) > 0 && ahead(at) < ahead(next.from)).sort((a, b) => ahead(a.at) - ahead(b.at)).map(({ point }) => point));
      one = next;
    }
    shapes.push([ring.filter((p, i) => distance(p, ring.at(i - 1)!) > 0.01)]);
  }
  const flat = (ring: Point[]) => ring.flatMap(({ x, y }) => [x, y]);
  /** 南へ y が増える座標で、時計回りなら正 */
  const turn = (ring: Point[]) => ring.reduce((sum, a, i) => sum + a.x * ring[(i + 1) % ring.length]!.y - ring[(i + 1) % ring.length]!.x * a.y, 0);
  const islands = loops.filter((loop) => turn(loop) < 0);
  shapes.push(...loops.filter((loop) => turn(loop) > 0).map((loop) => [loop]));
  // 海岸線が島の輪だけなら、まわりは全部が海
  if (shapes.length === 0 && islands.length > 0) shapes.push([corners.map(({ point }) => point)]);
  for (const island of islands) shapes.find(([outer]) => isInside(island[0]!, flat(outer!)))?.push(island);
  return shapes;
}

/** 向きをそのままにして、終わりと始まりの合う線をつなぐ。 */
function joinLines(lines: Point[][]): Point[][] {
  const rest = lines.filter((line) => line.length > 1).map((line) => [...line]);
  for (let i = 0; i < rest.length; ) {
    const line = rest[i]!;
    const next = same(line[0]!, line.at(-1)!) ? -1 : rest.findIndex((other, k) => k !== i && same(other[0]!, line.at(-1)!));
    if (next < 0) {
      i++;
      continue;
    }
    line.push(...rest[next]!.slice(1));
    rest.splice(next, 1);
    if (next < i) i--;
  }
  return rest;
}

/** 四角を、縁から縁まで通る線で2つに分ける。線の両端は、四角の縁の上にあること。 */
export function splitBox(box: Box, line: readonly Point[]): [Point[], Point[]] {
  const [width, height] = [box.right - box.left, box.bottom - box.top];
  const round = 2 * (width + height);
  const along = ({ x, y }: Point) => (Math.abs(y - box.top) < 1e-6 ? x - box.left : Math.abs(x - box.right) < 1e-6 ? width + y - box.top : Math.abs(y - box.bottom) < 1e-6 ? width + height + box.right - x : 2 * width + height + box.bottom - y);
  const corners = [{ x: box.left, y: box.top }, { x: box.right, y: box.top }, { x: box.right, y: box.bottom }, { x: box.left, y: box.bottom }];
  const side = (path: readonly Point[]) => {
    const [from, to] = [along(path.at(-1)!), along(path[0]!)];
    const ahead = (at: number) => (at - from + round) % round;
    return [...path, ...corners.filter((corner) => ahead(along(corner)) > 0 && ahead(along(corner)) < ahead(to)).sort((a, b) => ahead(along(a)) - ahead(along(b)))];
  };
  return [side(line), side([...line].reverse())];
}
