// 緯度と経度の四角い範囲と、線がそこにかかるかの調べ方。値は、どれも1000万倍した整数。

/** 南、西、北、東。1000万倍した整数。 */
export type Frame = readonly [south: number, west: number, north: number, east: number];

export const isIn = ([south, west, north, east]: Frame, lat: number, lon: number, room = 0) => lat >= south - room && lat <= north + room && lon >= west - room && lon <= east + room;

/** 線を囲む四角 */
export function around(line: Int32Array): Frame {
  let [south, north, west, east] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < line.length; i += 2) {
    const [lat, lon] = [line[i]!, line[i + 1]!];
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lon < west) west = lon;
    if (lon > east) east = lon;
  }
  return [south, west, north, east];
}

/** 線が範囲にかかるか。点が1つも中になくても、横切っていれば数える。いくつもの範囲と比べるときは、box に線を囲む四角を渡すと速い。 */
export function touches(line: Int32Array, frame: Frame, box = around(line)): boolean {
  const [south, west, north, east] = frame;
  if (box[0] > north || box[2] < south || box[1] > east || box[3] < west) return false;
  for (let i = 0; i < line.length; i += 2) if (isIn(frame, line[i]!, line[i + 1]!)) return true;
  for (let i = 2; i < line.length; i += 2) {
    const [lat, lon] = [line[i - 2]!, line[i - 1]!];
    const [up, across] = [line[i]! - lat, line[i + 1]! - lon];
    let [from, to] = [0, 1];
    for (const [step, gap] of [[-up, lat - south], [up, north - lat], [-across, lon - west], [across, east - lon]] as const) {
      if (step === 0) {
        if (gap < 0) to = -1;
      } else if (step < 0) from = Math.max(from, gap / step);
      else to = Math.min(to, gap / step);
    }
    if (from <= to) return true;
  }
  return false;
}
