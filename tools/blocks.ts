// 一角の区分けを作るときの計算。地図を1 m四方のマスに分け、道や水際で囲まれたまとまりを見つける。

import { area, bounds, isInside, middle as middleOf, toSegment, type Box, type Coords, type Point } from '../src/core/geo.ts';
import type { CityMap, RoadKind } from '../src/core/map-file.ts';
import { simplify } from './shapes.ts';

/** マスの種類。建物を置ける所、道、水面や地区の外。 */
const LAND = 0;
const ROAD = 1;
const OUTSIDE = 2;

/** これ以下の棟数のまとまりは、隣と合わせる。 */
export const SMALL = 3;
/** 同じ一角の中を通る道は、この幅（m）までなら輪郭の内側に含める。いちばん広い国道の幅に合わせた。 */
const WIDEST_ROAD = 15;
/** 輪郭を、道の縁からこれだけ内側へ寄せる（m） */
const INSET = 0.8;

export interface Barrier {
  a: Point;
  b: Point;
  /** 道の幅の半分（m） */
  half: number;
}

/** 道の幅の半分（m）。地図に描く幅と同じ。 */
const HALF: Record<Exclude<RoadKind, 'path'>, number> = {
  service: 1.75, residential: 2.5, unclassified: 3, tertiary: 4, secondary: 5, primary: 6, trunk: 7,
};

/** 一角の区切りになる道。歩行者用の細い道は入れない。 */
export const barriersOf = (map: Pick<CityMap, 'roads' | 'nodes'>): Barrier[] => map.roads.flatMap(({ kind, isHidden, nodes }) => {
  if (kind === 'path' || isHidden) return [];
  return nodes.slice(1).map((node, i) => ({ a: map.nodes[nodes[i]!]!, b: map.nodes[node]!, half: HALF[kind] })).filter(({ a, b }) => a.x !== b.x || a.y !== b.y);
});

export interface Block {
  /** 建物の番号。渡した一覧の順。 */
  members: number[];
  /** それぞれ [外側の輪, 中の島…] */
  shape: Point[][][];
  /** いちばん奥まった点。名前や数を置く。 */
  middle: Point;
}

interface Grid {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 輪の内側のマスごとに呼ぶ。輪が重なる所は、偶数回目で外に戻る。 */
function eachInside(grid: Grid, rings: readonly Coords[], run: (index: number) => void): void {
  const { left, top, width, height } = grid;
  const box = bounds(rings.flatMap((ring) => Array.from(ring)));
  for (let y = Math.max(0, Math.floor(box.top - top)); y < Math.min(height, box.bottom - top); y++) {
    const at = top + y + 0.5;
    const crossings: number[] = [];
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const [xi, yi, xj, yj] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
        if (yi > at !== yj > at) crossings.push(((xj - xi) * (at - yi)) / (yj - yi) + xi);
      }
    }
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const last = Math.min(width - 1, Math.floor(crossings[k + 1]! - left - 0.5));
      for (let x = Math.max(0, Math.ceil(crossings[k]! - left - 0.5)); x <= last; x++) run(y * width + x);
    }
  }
}

function eachAlong({ left, top, width, height }: Grid, { a, b, half }: Barrier, run: (index: number) => void): void {
  const box: Box = { left: Math.min(a.x, b.x) - half, right: Math.max(a.x, b.x) + half, top: Math.min(a.y, b.y) - half, bottom: Math.max(a.y, b.y) + half };
  for (let y = Math.max(0, Math.floor(box.top - top)); y < Math.min(height, box.bottom - top); y++) {
    for (let x = Math.max(0, Math.floor(box.left - left)); x < Math.min(width, box.right - left); x++) {
      if (toSegment({ x: left + x + 0.5, y: top + y + 0.5 }, a, b).gap <= half) run(y * width + x);
    }
  }
}

/** それぞれのマスから、印のあるマスまでの距離（m）と、いちばん近い印の場所。 */
function spread(marked: (index: number) => boolean, width: number, height: number): { gap: Float32Array; nearest: Int32Array } {
  const FAR = 1e12;
  const squared = new Float64Array(width * height);
  const nearest = new Int32Array(width * height).fill(-1);
  // 縦に距離を測ってから、横に放物線の下側をたどる
  for (let x = 0; x < width; x++) {
    let last = -1;
    for (let y = 0; y < height; y++) {
      const i = y * width + x;
      if (marked(i)) last = y;
      nearest[i] = last;
    }
    last = -1;
    for (let y = height - 1; y >= 0; y--) {
      const i = y * width + x;
      if (marked(i)) last = y;
      if (last >= 0 && (nearest[i]! < 0 || last - y < y - nearest[i]!)) nearest[i] = last;
      squared[i] = nearest[i]! < 0 ? FAR : (nearest[i]! - y) ** 2;
      nearest[i] = nearest[i]! < 0 ? -1 : nearest[i]! * width + x;
    }
  }
  const gap = new Float32Array(width * height);
  const from = new Int32Array(width * height);
  const centers = new Int32Array(width);
  const starts = new Float64Array(width + 1);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    for (let x = 0; x < width; x++) {
      const cost = squared[row + x]!;
      let start = -Infinity;
      while (count > 0) {
        const other = centers[count - 1]!;
        start = (cost + x * x - squared[row + other]! - other * other) / (2 * (x - other));
        if (start > starts[count - 1]!) break;
        count--;
        start = -Infinity;
      }
      centers[count] = x;
      starts[count++] = start;
    }
    for (let x = 0, k = 0; x < width; x++) {
      while (k + 1 < count && starts[k + 1]! < x) k++;
      const center = centers[k]!;
      gap[row + x] = Math.sqrt((x - center) ** 2 + squared[row + center]!);
      from[row + x] = nearest[row + center]!;
    }
  }
  return { gap, nearest: from };
}

/** 道や水際で区切られた所を、つながったまとまりごとに塗り分ける。区切りのマスは -1。 */
function regionsOf(cells: Uint8Array, width: number): { region: Int32Array; count: number } {
  const region = new Int32Array(cells.length).fill(-1);
  let count = 0;
  for (let first = 0; first < cells.length; first++) {
    if (cells[first] !== LAND || region[first]! >= 0) continue;
    const queue = [first];
    region[first] = count;
    for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
      const x = i % width;
      for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next < 0 || next >= cells.length || cells[next] !== LAND || region[next]! >= 0) continue;
        region[next] = count;
        queue.push(next);
      }
    }
    count++;
  }
  return { region, count };
}

/** 4つのマスの中心を結ぶ四角の辺。始点のずれと、縦の辺なら 1。上、左、下、右。 */
const SIDES = { t: [0, 0, 0], l: [0, 0, 1], b: [0, 1, 0], r: [1, 0, 1] } as const;
type Side = keyof typeof SIDES;
/** 四角の角の内外から、輪郭が入る辺と出る辺を決める。番号は、内側にある角の、左上 8、右上 4、右下 2、左下 1 の和。 */
const CROSSINGS: readonly (readonly [Side, Side])[][] = [
  [], [['l', 'b']], [['b', 'r']], [['l', 'r']], [['r', 't']], [['r', 't'], ['l', 'b']], [['b', 't']], [['l', 't']],
  [['t', 'l']], [['t', 'b']], [['t', 'l'], ['b', 'r']], [['t', 'r']], [['r', 'l']], [['r', 'b']], [['b', 'l']], [],
];

/** 値が level を超える所の輪郭。外側の輪は時計回り、中の島は反時計回りになる。 */
function contours(value: Float32Array, { left, top, width, height }: Grid, level: number): Point[][] {
  const next = new Map<number, number>();
  const spots = new Map<number, Point>();
  const cross = (x: number, y: number, side: Side): number => {
    const [dx, dy, isDown] = SIDES[side];
    const [cx, cy] = [x + dx, y + dy];
    const key = 2 * (cy * width + cx) + isDown;
    if (!spots.has(key)) {
      const [from, to] = [value[cy * width + cx]!, value[(cy + isDown) * width + cx + 1 - isDown]!];
      const ratio = (level - from) / (to - from);
      spots.set(key, { x: left + cx + 0.5 + (isDown ? 0 : ratio), y: top + cy + 0.5 + (isDown ? ratio : 0) });
    }
    return key;
  };
  for (let y = 0; y + 1 < height; y++) {
    for (let x = 0; x + 1 < width; x++) {
      const i = y * width + x;
      const inside = (index: number, bit: number) => (value[index]! > level ? bit : 0);
      const corners = inside(i, 8) + inside(i + 1, 4) + inside(i + width + 1, 2) + inside(i + width, 1);
      for (const [from, to] of CROSSINGS[corners]!) next.set(cross(x, y, from), cross(x, y, to));
    }
  }
  const rings: Point[][] = [];
  for (const first of next.keys()) {
    if (!next.has(first)) continue;
    const ring: Point[] = [];
    for (let key: number | undefined = first; key !== undefined && next.has(key); ) {
      ring.push(spots.get(key)!);
      const to: number = next.get(key)!;
      next.delete(key);
      key = to;
    }
    rings.push(ring);
  }
  return rings;
}

const flat = (ring: readonly Point[]): number[] => ring.flatMap(({ x, y }) => [x, y]);
const signedArea = (ring: readonly Point[]) => ring.reduce((sum, a, i) => sum + a.x * ring[(i + 1) % ring.length]!.y - ring[(i + 1) % ring.length]!.x * a.y, 0) / 2;

/** 輪の頂点を減らす。離れた2点で分けてから、それぞれを線として扱う。 */
function simplifyRing(ring: Point[], tolerance: number): Point[] {
  const far = ring.reduce((best, p, i) => (Math.hypot(p.x - ring[0]!.x, p.y - ring[0]!.y) > Math.hypot(ring[best]!.x - ring[0]!.x, ring[best]!.y - ring[0]!.y) ? i : best), 0);
  const halves = [ring.slice(0, far + 1), [...ring.slice(far), ring[0]!]];
  return halves.flatMap((half) => simplify(half, tolerance).slice(0, -1));
}

/** 壁と壁の間の、いちばん狭い所（m）。重なる形は考えない。 */
function wallGap(p: Coords, q: Coords): number {
  let gap = Infinity;
  for (const [ring, other] of [[p, q], [q, p]] as const) {
    for (let i = 0; i < ring.length; i += 2) {
      for (let k = 0, l = other.length - 2; k < other.length; l = k, k += 2) {
        gap = Math.min(gap, toSegment({ x: ring[i]!, y: ring[i + 1]! }, { x: other[l]!, y: other[l + 1]! }, { x: other[k]!, y: other[k + 1]! }).gap);
      }
    }
  }
  return gap;
}

/** 地区を道や水際で区切ったまとまりと、建物ごとの、床のいちばん多くが入っているまとまり。道や水面の上だけにある建物では -1。 */
function settle(border: Coords, water: readonly (readonly Coords[])[], roads: readonly Barrier[], buildings: readonly Coords[]) {
  const box = bounds(border);
  const MARGIN = WIDEST_ROAD + 2;
  const [left, top] = [Math.floor(box.left) - MARGIN, Math.floor(box.top) - MARGIN];
  const grid: Grid = { left, top, width: Math.ceil(box.right) + MARGIN - left, height: Math.ceil(box.bottom) + MARGIN - top };
  const { width, height } = grid;

  const cells = new Uint8Array(width * height).fill(OUTSIDE);
  eachInside(grid, [border], (i) => (cells[i] = LAND));
  for (const shape of water) eachInside(grid, shape, (i) => (cells[i] = OUTSIDE));
  for (const road of roads) eachAlong(grid, road, (i) => (cells[i] = cells[i] === LAND ? ROAD : cells[i]!));
  const { region, count } = regionsOf(cells, width);
  const regionOf = buildings.map((ring) => {
    const floor = new Map<number, number>();
    eachInside(grid, [ring], (i) => region[i]! >= 0 && floor.set(region[i]!, (floor.get(region[i]!) ?? 0) + 1));
    return [...floor].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
  });
  return { grid, cells, region, count, regionOf };
}

/** 道や水面の上だけにあって、どの一角にも入れられない建物の番号 */
export const homeless = (...parts: Parameters<typeof settle>): number[] => settle(...parts).regionOf.flatMap((region, index) => (region < 0 ? [index] : []));

/**
 * 地区の中を一角に分ける。
 * border は地区の境、water は水面、roads は区切りになる道、buildings は地区の中の建物の形。
 */
export function divide(border: Coords, water: readonly (readonly Coords[])[], roads: readonly Barrier[], buildings: readonly Coords[]): Block[] {
  const { grid, cells, region, count, regionOf } = settle(border, water, roads, buildings);
  const { width, height } = grid;
  const members: number[][] = Array.from({ length: count }, () => []);
  regionOf.forEach((home, index) => {
    if (home < 0) throw new Error(`道や水面の上だけにある建物があります（${index}番）`);
    members[home]!.push(index);
  });

  const owner = mergeSmall(members, contacts(grid, region, roads), buildings);

  // 道のマスは、近いほうの一角に寄せて考える。建物が道へはみ出した所は、建物の一角のものとする
  const blockOf = Int32Array.from(region, (r) => (r >= 0 && members[owner[r]!]!.length > 0 ? owner[r]! : -1));
  buildings.forEach((ring, index) => eachInside(grid, [ring], (i) => (blockOf[i] = owner[regionOf[index]!]!)));
  const { nearest } = spread((i) => region[i]! >= 0 || blockOf[i]! >= 0, width, height);

  const blocks = new Map<number, number[]>();
  regionOf.forEach((r, index) => blocks.set(owner[r]!, [...(blocks.get(owner[r]!) ?? []), index]));
  return [...blocks].map(([id, inBlock]) => {
    const isMine = (i: number) => blockOf[i] === id;
    const mayFill = (i: number) => cells[i] === ROAD && blockOf[nearest[i]!] === id;
    return { members: inBlock, ...outlineOf(grid, isMine, mayFill, inBlock.map((index) => buildings[index]!), buildings) };
  });
}

/** 道をはさんで向かい合うまとまりの組と、向かい合う長さ（m） */
function contacts(grid: Grid, region: Int32Array, roads: readonly Barrier[]): Map<string, number> {
  const { left, top, width, height } = grid;
  const at = (x: number, y: number) => {
    const [cx, cy] = [Math.floor(x - left), Math.floor(y - top)];
    return cx < 0 || cy < 0 || cx >= width || cy >= height ? -1 : region[cy * width + cx]!;
  };
  const lengths = new Map<string, number>();
  for (const { a, b, half } of roads) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const [ex, ey] = [(b.x - a.x) / length, (b.y - a.y) / length];
    for (let along = 0.5; along < length; along++) {
      const beside = (side: number) => {
        for (let far = half + 0.8; far <= half + 6; far += 0.7) {
          const found = at(a.x + ex * along - ey * far * side, a.y + ey * along + ex * far * side);
          if (found >= 0) return found;
        }
        return -1;
      };
      const [p, q] = [beside(1), beside(-1)];
      if (p < 0 || q < 0 || p === q) continue;
      const key = `${Math.min(p, q)},${Math.max(p, q)}`;
      lengths.set(key, (lengths.get(key) ?? 0) + 1);
    }
  }
  return lengths;
}

/**
 * 小さなまとまりを隣と合わせ、まとまりごとに、合わせた先の番号を返す。
 * 道をはさんで長く向かい合う相手のうち、棟数の少ないほうを選ぶ。合わせた一角が大きくなりすぎないようにするため。
 */
function mergeSmall(members: readonly number[][], beside: ReadonlyMap<string, number>, buildings: readonly Coords[]): number[] {
  const owner = members.map((_, i) => i);
  const inBlock = (id: number) => members.flatMap((list, i) => (owner[i] === id ? list : []));
  const pairs = [...beside].map(([key, length]) => [...key.split(',').map(Number), length] as [number, number, number]);
  for (;;) {
    const sizes = new Map([...new Set(owner)].map((id) => [id, inBlock(id).length]));
    const small = [...sizes].filter(([, size]) => size > 0 && size <= SMALL).sort((a, b) => a[1] - b[1] || a[0] - b[0])[0]?.[0];
    if (small === undefined) return owner;
    const lengths = new Map<number, number>();
    for (const [p, q, length] of pairs) {
      const [a, b] = [owner[p]!, owner[q]!];
      if (a === b || (a !== small && b !== small)) continue;
      const other = a === small ? b : a;
      if (sizes.get(other)! > 0) lengths.set(other, (lengths.get(other) ?? 0) + length);
    }
    const longest = Math.max(...lengths.values());
    let into = [...lengths].filter(([, length]) => length >= longest * 0.3).sort((a, b) => sizes.get(a[0])! - sizes.get(b[0])! || b[1] - a[1])[0]?.[0];
    if (into === undefined) {
      // 道で向かい合う相手がいなければ、建物どうしがいちばん近い所と合わせる
      const mine = inBlock(small);
      let gap = Infinity;
      members.forEach((list, i) => {
        if (owner[i] === small) return;
        const between = Math.min(...list.flatMap((k) => mine.map((m) => wallGap(buildings[k]!, buildings[m]!))));
        if (between < gap) [gap, into] = [between, owner[i]!];
      });
    }
    owner.forEach((id, i) => id === small && (owner[i] = into!));
  }
}

/** 一角の輪郭。合わせたまとまりの間の道は内側に含め、ほかの一角との間の道は含めない。 */
function outlineOf(grid: Grid, isMine: (i: number) => boolean, mayFill: (i: number) => boolean, own: readonly Coords[], all: readonly Coords[]): Pick<Block, 'shape' | 'middle'> {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < grid.width * grid.height; i++) {
    if (!isMine(i)) continue;
    const [x, y] = [i % grid.width, Math.floor(i / grid.width)];
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  const margin = WIDEST_ROAD + 1;
  const local: Grid = { left: grid.left + x0 - margin, top: grid.top + y0 - margin, width: x1 - x0 + 1 + 2 * margin, height: y1 - y0 + 1 + 2 * margin };
  const { width, height } = local;
  const inGrid = (i: number) => (y0 - margin + Math.floor(i / width)) * grid.width + x0 - margin + (i % width);

  const mine = Uint8Array.from({ length: width * height }, (_, i) => (isMine(inGrid(i)) ? 1 : 0));
  // 道の幅だけ膨らませてから、同じだけ縮める。両側が同じ一角の道だけが埋まる
  const radius = WIDEST_ROAD / 2;
  const { gap: toMine } = spread((i) => mine[i] === 1, width, height);
  const { gap: toOuter } = spread((i) => toMine[i]! > radius, width, height);
  const filled = mine.map((value, i) => (value === 1 || (toOuter[i]! > radius && mayFill(inGrid(i))) ? 1 : 0));

  // 境目からの距離をならしてから輪郭を取り、マスの段を消す
  const { gap: inward } = spread((i) => filled[i] === 0, width, height);
  const { gap: outward } = spread((i) => filled[i] === 1, width, height);
  let depth = inward.map((value, i) => value - outward[i]!);
  for (let pass = 0; pass < 2; pass++) {
    depth = depth.map((value, i) => {
      const [x, y] = [i % width, Math.floor(i / width)];
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return value;
      let sum = 0;
      for (const k of [-width - 1, -width, -width + 1, -1, 0, 1, width - 1, width, width + 1]) sum += depth[i + k]!;
      return sum / 9;
    });
  }

  const rings = contours(depth, local, INSET);
  const holds = (ring: Point[], building: Coords) => isInside(middleOf(building), flat(ring));
  const outer = rings.filter((ring) => signedArea(ring) > 0 && own.some((building) => holds(ring, building)));
  // 中の島は、ほかの一角の建物があるときだけ残す
  const islands = rings.filter((ring) => signedArea(ring) < 0 && all.some((building) => !own.includes(building) && holds(ring, building)));
  const shape = outer.map((ring) => [ring, ...islands.filter((island) => isInside(island[0]!, flat(ring)))].map((r) => simplifyRing(r, 0.6)));

  const largest = flat([...outer].sort((a, b) => area(flat(b)) - area(flat(a)))[0]!);
  let deepest = -1;
  let middle = { x: 0, y: 0 };
  inward.forEach((value, i) => {
    const point = { x: local.left + (i % width) + 0.5, y: local.top + Math.floor(i / width) + 0.5 };
    if (value <= deepest || !isInside(point, largest)) return;
    deepest = value;
    middle = point;
  });
  return { shape, middle };
}
