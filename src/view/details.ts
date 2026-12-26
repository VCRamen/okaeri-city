// 足元まで近づいたときだけ見える、舗装の割れ目、草木、空のベンチ。元データにはないので、道と緑地の形から置く。

import { Container } from 'pixi.js';
import { benchesIn } from '../core/benches.ts';
import { distance, isInside, scatter, type Coords, type Point } from '../core/geo.ts';
import type { CityMap, RoadKind } from '../core/map-file.ts';
import { makeLines, type Line } from './layers.ts';

export interface Details {
  /** 道の下に描く木 */
  trees: Container;
  /** 道の上に描く、割れ目、草、ベンチ */
  ground: Container;
  update(scale: number): void;
}

/** 見え始める縮尺と、はっきり見える縮尺（1 m あたりのピクセル数） */
const APPEARS = [3.5, 7] as const;

/** 道の種類ごとの、舗装の幅の半分（m） */
const HALF_WIDTH: Record<RoadKind, number> = {
  path: 1, service: 1.7, residential: 2.5, unclassified: 3, tertiary: 4, secondary: 5, primary: 6, trunk: 7,
};
const CRACK = 0x16202b;
const GRASS = [0x3b5a45, 0x4b6d50, 0x56704a] as const;
const LEAVES = [0x1c3429, 0x21392b, 0x274231] as const;
const WOOD = 0x8d7c68;
const WOOD_BACK = 0x5e5348;

/** 道の線分ごとに、ほぼ every メートルおきの点を渡す。 */
function alongRoads(map: CityMap, every: number, use: (at: Point, along: Point, half: number, seed: number) => void): void {
  let seed = 0;
  let rest = 0;
  for (const { kind, nodes, isHidden, isBridge } of map.roads) {
    if (isHidden || isBridge) continue;
    for (let i = 1; i < nodes.length; i++) {
      const a = map.nodes[nodes[i - 1]!]!;
      const b = map.nodes[nodes[i]!]!;
      const length = distance(a, b);
      for (; rest < length; rest += every * (0.5 + scatter(seed++))) {
        const t = rest / length;
        use({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, { x: (b.x - a.x) / length, y: (b.y - a.y) / length }, HALF_WIDTH[kind], seed);
      }
      rest -= length;
    }
  }
}

function cracks(map: CityMap): Line[] {
  const lines: Line[] = [];
  alongRoads(map, 24, ({ x, y }, along, half, seed) => {
    const points = [];
    // 道の端から、少しずつ曲がりながら内側へ入る
    const side = scatter(seed + 0.1) < 0.5 ? -1 : 1;
    let [forward, across] = [0, side * half];
    for (let k = 0; k < 4; k++) {
      points.push(x + along.x * forward - along.y * across, y + along.y * forward + along.x * across);
      forward += (scatter(seed * 5 + k) - 0.4) * 1.6;
      across -= side * half * (0.15 + 0.4 * scatter(seed * 7 + k));
    }
    lines.push({ points, color: CRACK, width: 0.07, minWidth: 0.9 });
  });
  return lines;
}

function grass(map: CityMap): Line[] {
  const lines: Line[] = [];
  alongRoads(map, 9, ({ x, y }, along, half, seed) => {
    const across = (scatter(seed + 0.3) < 0.5 ? -1 : 1) * (half + scatter(seed + 0.4) * 0.5);
    const [rootX, rootY] = [x - along.y * across, y + along.x * across];
    const color = GRASS[seed % GRASS.length]!;
    for (let k = 0; k < 3; k++) {
      const angle = -Math.PI / 2 + (k - 1) * 0.6 + (scatter(seed + k * 0.17) - 0.5) * 0.5;
      const size = 0.3 + 0.35 * scatter(seed * 3 + k);
      lines.push({ points: [rootX, rootY, rootX + Math.cos(angle) * size, rootY + Math.sin(angle) * size], color, width: 0.09, minWidth: 0.9 });
    }
  });
  return lines;
}

/** 緑地の中に散らした木。長さのない線は、丸く描かれる。 */
function trees(map: CityMap): Line[] {
  const spots: { x: number; y: number; radius: number; color: number }[] = [];
  map.green.forEach(([ring], which) => {
    const [left, top, right, bottom] = boundsOf(ring!);
    const size = 11;
    let seed = which * 1000;
    for (let y = top; y < bottom; y += size) {
      for (let x = left; x < right; x += size) {
        const at = { x: x + scatter(++seed) * size, y: y + scatter(seed + 0.5) * size };
        if (scatter(seed + 0.7) < 0.3 || !isInside(at, ring!)) continue;
        spots.push({ ...at, radius: 1.5 + 2 * scatter(seed + 0.2), color: LEAVES[seed % LEAVES.length]! });
      }
    }
  });
  const disc = (x: number, y: number, radius: number, color: number): Line => ({ points: [x, y, x, y], color, width: radius * 2, minWidth: 0 });
  return spots.flatMap(({ x, y, radius, color }) => [
    disc(x + 0.4, y + 0.5, radius, 0x0f1a18),
    disc(x, y, radius, color),
    disc(x - radius * 0.25, y - radius * 0.3, radius * 0.5, 0x2f4d3a),
  ]);
}

function boundsOf(ring: Coords): [number, number, number, number] {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    left = Math.min(left, ring[i]!);
    right = Math.max(right, ring[i]!);
    top = Math.min(top, ring[i + 1]!);
    bottom = Math.max(bottom, ring[i + 1]!);
  }
  return [left, top, right, bottom];
}

/** 空のベンチ。座る板と、背もたれを、上から見た形で描く。 */
function benches(map: CityMap): Line[] {
  return benchesIn(map).flatMap(({ x, y, face }) => {
    const plank = (back: number, half: number, width: number, color: number): Line => ({
      points: [x - face.x * back + face.y * half, y - face.y * back - face.x * half, x - face.x * back - face.y * half, y - face.y * back + face.x * half],
      color, width, minWidth: 0, square: true,
    });
    return [plank(0, 0.85, 0.42, WOOD), plank(0.32, 0.85, 0.12, WOOD_BACK)];
  });
}

export function makeDetails(map: CityMap): Details {
  const treeLayer = new Container();
  const groundLayer = new Container();
  treeLayer.addChild(makeLines(trees(map)).mesh);
  groundLayer.addChild(makeLines(cracks(map)).mesh, makeLines(grass(map)).mesh, makeLines(benches(map)).mesh);
  return {
    trees: treeLayer,
    ground: groundLayer,
    update(scale) {
      const seen = Math.min(1, Math.max(0, (scale - APPEARS[0]) / (APPEARS[1] - APPEARS[0])));
      for (const layer of [treeLayer, groundLayer]) {
        layer.alpha = seen;
        layer.visible = seen > 0;
      }
    },
  };
}
