// 復興印。実際の地区の輪郭を朱色でかたどり、中を通る堀と線路を細い抜き線で残す。

import { bounds, scatter, type Box, type Coords } from '../core/geo.ts';
import type { CityMap, District } from '../core/map-file.ts';

const INK = '#e2492f';
/** 抜き線の幅（m）と、小さく押したときの最小の幅（ピクセル）。細い堀も線として残るようにする。 */
const CUT = { water: 9, rail: 7 };
const MIN_CUT = { water: 1.3, rail: 0.8 };
/** 高精細な画面でもぼやけないように、2倍の細かさで描く。 */
const DENSITY = 2;

/** 一つの地区の印を、真ん中に置く。size は、画面に出す大きさ（ピクセル）。 */
export function drawStamp(map: CityMap, district: District, size: number): HTMLCanvasElement {
  const { left, top, right, bottom } = bounds(district.ring);
  const half = Math.max(right - left, bottom - top) / 2 / 0.94;
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  return pressOn(map, district, { left: x - half, top: y - half, right: x + half, bottom: y + half }, size / (2 * half));
}

/** すべての地区の印を、実際の位置関係のまま一枚に並べる。size は、画面に出す大きさ（ピクセル）。 */
export function drawStamps(map: CityMap, size: number): HTMLCanvasElement {
  const { left, top, right, bottom } = bounds(map.districts.flatMap(({ ring }) => Array.from(ring)));
  const half = Math.max(right - left, bottom - top) / 2 / 0.96;
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  const area = { left: x - half, top: y - half, right: x + half, bottom: y + half };
  const sheet = document.createElement('canvas');
  sheet.width = sheet.height = size * DENSITY;
  const context = sheet.getContext('2d', { willReadFrequently: true })!;
  for (const district of map.districts) context.drawImage(pressOn(map, district, area, size / (2 * half)), 0, 0);
  return sheet;
}

/** 見開きに並べる印。どの地区も同じ範囲（m）を描くので、重ねると両岸の形が合う。scale は、1 m を画面の何ピクセルで描くか。 */
export function pressOn(map: CityMap, district: District, area: Box, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((area.right - area.left) * scale * DENSITY);
  canvas.height = Math.round((area.bottom - area.top) * scale * DENSITY);
  // 描いたあと画像として取り出すので、GPU に置かずに描く。取り出しを待って画面が止まるのを防ぐ
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.scale(scale * DENSITY, scale * DENSITY);
  context.translate(-area.left, -area.top);
  context.lineJoin = 'round';

  const trace = (lines: readonly Coords[], isClosed: boolean) => {
    context.beginPath();
    for (const line of lines) {
      context.moveTo(line[0]!, line[1]!);
      for (let i = 2; i < line.length; i += 2) context.lineTo(line[i]!, line[i + 1]!);
      if (isClosed) context.closePath();
    }
  };
  context.fillStyle = context.strokeStyle = INK;
  trace([district.ring], true);
  context.fill();
  context.lineWidth = 14;
  context.stroke();

  context.globalCompositeOperation = 'destination-out';
  context.lineWidth = Math.max(CUT.water, MIN_CUT.water / scale);
  for (const shape of map.water) {
    trace(shape, true);
    context.fill('evenodd');
    context.stroke();
  }
  context.lineWidth = Math.max(CUT.rail, MIN_CUT.rail / scale);
  trace(map.rails, false);
  context.stroke();

  // 朱肉のかすれ
  const { left, top, right, bottom } = bounds(district.ring);
  const size = Math.max(right - left, bottom - top);
  for (let i = 0; i < 900; i++) {
    context.globalAlpha = 0.15 + 0.5 * scatter(i + 0.3);
    context.beginPath();
    context.arc(left + scatter(i) * size, top + scatter(i + 0.6) * size, size * 0.0048 * (0.3 + scatter(i + 0.9)), 0, 2 * Math.PI);
    context.fill();
  }
  return canvas;
}
