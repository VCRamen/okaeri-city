// 街を足す場所の下調べ。駅の場所、市区町村、まわりの建物の数を答える。
// 国や地方のファイル（data/pbf/）があればそれを使い、なければ Overpass に尋ねる。

import type { Survey } from './country.ts';
import { askUntil } from './overpass.ts';
import type { Tags } from './pbf.ts';
import type { Bounds, LatLon } from './plan.ts';

export interface Station {
  readonly lat: number;
  readonly lon: number;
  readonly tags: Tags;
}

/** 都道府県や市区町村 */
export interface District {
  readonly id: number;
  readonly tags: Tags;
}

export interface Surveyor {
  stations(name: string): Promise<readonly Station[]>;
  /** その点を含む行政の区域と、範囲ごとの建物の数 */
  look(at: LatLon, boxes: readonly Bounds[]): Promise<{ readonly areas: readonly District[]; readonly counts: readonly number[] }>;
}

const SCALE = 1e7;
/** 建物を数えたマスの細かさ（度） */
const CELL = 0.001;

/** 国や地方のファイルの下調べから答える。 */
export function surveyorOf(survey: Survey): Surveyor {
  /** 境界の線を、もとの位置に戻したもの */
  const lines = survey.borders.map((steps) => {
    const line = Float64Array.from(steps);
    for (let i = 2; i < line.length; i++) line[i] = line[i]! + line[i - 2]!;
    return line;
  });
  const rows = new Map(survey.buildings);

  /** 点から東へ進み、境界を奇数回またげば中にいる。線のつながる順は問わない。 */
  function holds(own: readonly number[], lat: number, lon: number): boolean {
    let isInside = false;
    for (const index of own) {
      const line = lines[index]!;
      for (let i = 2; i < line.length; i += 2) {
        const [a, b] = [line[i - 2]!, line[i]!];
        if (a > lat === b > lat) continue;
        if (line[i - 1]! + ((lat - a) / (b - a)) * (line[i + 1]! - line[i - 1]!) > lon) isInside = !isInside;
      }
    }
    return isInside;
  }

  function countIn({ south, west, north, east }: Bounds): number {
    let count = 0;
    // マスの真ん中が範囲に入っていれば数える
    for (let row = Math.round(south / CELL); row < Math.round(north / CELL); row++) {
      const cells = rows.get(row) ?? [];
      for (let i = 0; i < cells.length; i += 2) if (cells[i]! >= Math.round(west / CELL) && cells[i]! < Math.round(east / CELL)) count += cells[i + 1]!;
    }
    return count;
  }

  return {
    stations: (name) => Promise.resolve(survey.stations.filter(({ tags }) => tags.name === name || tags.name === `${name}駅`)),
    look: ([lat, lon], boxes) => Promise.resolve({
      areas: survey.areas.filter(({ lines: own }) => holds(own, lat * SCALE, lon * SCALE)),
      counts: boxes.map(countIn),
    }),
  };
}

const quoted = (text: string) => JSON.stringify(text);
type Answer = { type: string; id: number; lat: number; lon: number; tags: Tags }[];

/** Overpass に尋ねる。ファイルのない国の街を足すときに使う。 */
export const OVERPASS: Surveyor = {
  async stations(name) {
    const { elements } = await askUntil(`(node[railway=station][name=${quoted(name)}];node[railway=station][name=${quoted(`${name}駅`)}];);out;`);
    return elements as unknown as Answer;
  },
  async look([lat, lon], boxes) {
    const counts = boxes.map(({ south, west, north, east }) => `way[building](${south},${west},${north},${east});out count;`).join('');
    const { elements } = await askUntil(`${counts}is_in(${lat},${lon})->.a;rel(pivot.a)[boundary=administrative][admin_level~"^(4|6|7|8)$"];out tags;`);
    const found = elements as unknown as Answer;
    return { areas: found.filter(({ type }) => type === 'relation'), counts: found.filter(({ type }) => type === 'count').map(({ tags }) => Number(tags.total)) };
  },
};
