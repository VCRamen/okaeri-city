// OpenStreetMap をまとめて配っているファイル（.osm.pbf）を読む。形式の説明: https://wiki.openstreetmap.org/wiki/PBF_Format
// 何も入れずに動くよう、Node に入っている機能だけで読む。塊ごとに独立しているので、並べて読める。

import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

/** ファイルの中の、1つの塊の場所 */
export interface Blob {
  readonly offset: number;
  readonly size: number;
}

/** 緯度と経度は、1000万倍した整数で持つ。元データの細かさと同じ。 */
export const SCALE = 1e7;

/** 前から順に読む。番号は32ビットに収まらないので、大きい桁は掛け算でつなぐ。 */
class Reader {
  at: number;
  readonly end: number;
  readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array, at = 0, end = bytes.length) {
    this.bytes = bytes;
    this.at = at;
    this.end = end;
  }

  varint(): number {
    const { bytes } = this;
    let byte = bytes[this.at++]!;
    if (byte < 128) return byte;
    let value = byte & 127;
    let scale = 128;
    do {
      byte = bytes[this.at++]!;
      value += (byte & 127) * scale;
      scale *= 128;
    } while (byte >= 128);
    return value;
  }

  /** 正負を交互に並べた数 */
  signed(): number {
    const value = this.varint();
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
  }

  /** 長さの付いた中身。読み進めるのは、返した側だけ。 */
  part(): Reader {
    const size = this.varint();
    const start = this.at;
    this.at += size;
    return new Reader(this.bytes, start, this.at);
  }

  /** 次の項目の番号。終わりなら 0。kind は、続く値の書き方。 */
  field(): number {
    if (this.at >= this.end) return 0;
    const key = this.varint();
    this.kind = key & 7;
    return key >>> 3;
  }

  kind = 0;

  skip(): void {
    if (this.kind === 0) this.varint();
    else if (this.kind === 2) this.part();
    else if (this.kind === 1) this.at += 8;
    else if (this.kind === 5) this.at += 4;
    else throw new Error(`読めない形の項目があります（${this.kind}）`);
  }

  numbers(isSigned = false): number[] {
    const part = this.part();
    const list: number[] = [];
    while (part.at < part.end) list.push(isSigned ? part.signed() : part.varint());
    return list;
  }

  view(): Uint8Array {
    return this.bytes.subarray(this.at, this.end);
  }
}

const text = new TextDecoder();

/** ファイルの中の塊の場所を、頭の部分だけをたどって調べる。中身はまだ読まない。 */
export function openPbf(path: string): { readonly timestamp: string; readonly blobs: readonly Blob[] } {
  const file = openSync(path, 'r');
  try {
    const { size } = fstatSync(file);
    const blobs: Blob[] = [];
    let timestamp = '';
    const head = Buffer.alloc(64 * 1024);
    for (let at = 0; at < size; ) {
      readSync(file, head, 0, 4, at);
      const length = head.readUInt32BE(0);
      if (length > head.length) throw new Error('OpenStreetMap のファイルとして読めません');
      readSync(file, head, 0, length, at + 4);
      const reader = new Reader(head, 0, length);
      let type = '';
      let body = 0;
      for (let field = reader.field(); field; field = reader.field()) {
        if (field === 1) type = text.decode(reader.part().view());
        else if (field === 3) body = reader.varint();
        else reader.skip();
      }
      const blob = { offset: at + 4 + length, size: body };
      if (blob.offset + body > size) throw new Error('ファイルが途中で切れています。もう一度ダウンロードしてください');
      if (type === 'OSMHeader') timestamp = headerTime(unpackBlob(file, blob));
      else if (type === 'OSMData') blobs.push(blob);
      at = blob.offset + body;
    }
    return { timestamp, blobs };
  } finally {
    closeSync(file);
  }
}

/** 何日のデータか。書いてなければ空。 */
function headerTime(bytes: Uint8Array): string {
  const reader = new Reader(bytes);
  for (let field = reader.field(); field; field = reader.field()) {
    if (field === 32) return new Date(reader.varint() * 1000).toISOString().replace('.000', '');
    // 知らない書き方のファイルは、間違って読むより止める
    if (field === 4) {
      const need = text.decode(reader.part().view());
      if (!['OsmSchema-V0.6', 'DenseNodes'].includes(need)) throw new Error(`このファイルの書き方（${need}）には対応していません`);
    } else reader.skip();
  }
  return '';
}

/** 塊を1つ取り出して、圧縮をほどく。 */
export function unpackBlob(file: number, { offset, size }: Blob): Uint8Array {
  const bytes = Buffer.allocUnsafe(size);
  for (let done = 0; done < size; ) done += readSync(file, bytes, done, size - done, offset + done);
  const reader = new Reader(bytes);
  for (let field = reader.field(); field; field = reader.field()) {
    if (field === 1) return reader.part().view();
    if (field === 3) return inflateSync(reader.part().view(), { maxOutputLength: 64 * 1024 * 1024 });
    reader.skip();
  }
  throw new Error('対応していない圧縮です');
}

export type Tags = Record<string, string>;
export interface Member {
  readonly type: 'node' | 'way' | 'relation';
  readonly ref: number;
  readonly role: string;
}

export interface Taker {
  /** 点の並び。番号の小さい順に入っている。lat と lon は整数。 */
  nodes?(ids: Float64Array, lats: Int32Array, lons: Int32Array): void;
  /** 要る印の付いた点。full は、付いている印の全部。 */
  node?(id: number, lat: number, lon: number, tags: Tags, full: () => Tags): void;
  /** 線。refs と full は、呼んだときだけ読む。 */
  way?(id: number, tags: Tags, refs: () => number[], full: () => Tags): void;
  relation?(id: number, tags: Tags, members: () => Member[], full: () => Tags): void;
  /** 線のある塊だと知らせる。way を渡さないときも呼ぶ。 */
  hasWays?(): void;
}

const MEMBERS = ['node', 'way', 'relation'] as const;

/** 圧縮をほどいた塊を読み、中身を taker に渡す。tags は keys にある印だけを読む。要る印のない線も、空の tags で渡す。 */
export function readBlock(bytes: Uint8Array, keys: ReadonlySet<string>, taker: Taker): void {
  const reader = new Reader(bytes);
  const words: Uint8Array[] = [];
  const groups: Reader[] = [];
  let [granularity, latOffset, lonOffset] = [100, 0, 0];
  for (let field = reader.field(); field; field = reader.field()) {
    if (field === 1) {
      const table = reader.part();
      while (table.field()) words.push(table.part().view());
    } else if (field === 2) groups.push(reader.part());
    else if (field === 17) granularity = reader.varint();
    else if (field === 19) latOffset = reader.varint();
    else if (field === 20) lonOffset = reader.varint();
    else reader.skip();
  }
  if (granularity !== 100 || latOffset !== 0 || lonOffset !== 0) throw new Error('位置の細かさが、ふつうと違うファイルです');
  const decoded: string[] = [];
  const word = (index: number) => (decoded[index] ??= text.decode(words[index]));
  // 要る印かどうかは、塊ごとに1度だけ調べる
  const wanted = new Int8Array(words.length);
  const isWanted = (index: number) => (wanted[index] ||= keys.has(word(index)) ? 1 : -1) === 1;

  const tagsFrom = (names: Reader | null, values: Reader | null, isFull = false): Tags => {
    const tags: Tags = {};
    if (!names || !values) return tags;
    const [left, right] = [new Reader(bytes, names.at, names.end), new Reader(bytes, values.at, values.end)];
    while (left.at < left.end) {
      const [name, value] = [left.varint(), right.varint()];
      if (isFull || isWanted(name)) tags[word(name)] = word(value);
    }
    return tags;
  };

  for (const group of groups) {
    for (let field = group.field(); field; field = group.field()) {
      if (field === 2 && (taker.nodes || taker.node)) readDense(group.part());
      else if (field === 3) {
        const part = group.part();
        if (!taker.way) {
          // 線を読まないなら、残りも線なので、このまとまりはここまで
          taker.hasWays?.();
          break;
        }
        let [id, names, values, refs]: [number, Reader | null, Reader | null, Reader | null] = [0, null, null, null];
        for (let inner = part.field(); inner; inner = part.field()) {
          if (inner === 1) id = part.varint();
          else if (inner === 2) names = part.part();
          else if (inner === 3) values = part.part();
          else if (inner === 8) refs = part.part();
          else part.skip();
        }
        taker.way(id, tagsFrom(names, values), () => {
          const list: number[] = [];
          if (!refs) return list;
          const own = new Reader(bytes, refs.at, refs.end);
          for (let ref = 0; own.at < own.end; ) list.push((ref += own.signed()));
          return list;
        }, () => tagsFrom(names, values, true));
      } else if (field === 4 && taker.relation) {
        const part = group.part();
        let [id, names, values]: [number, Reader | null, Reader | null] = [0, null, null];
        let [roles, refs, types]: number[][] = [[], [], []];
        for (let inner = part.field(); inner; inner = part.field()) {
          if (inner === 1) id = part.varint();
          else if (inner === 2) names = part.part();
          else if (inner === 3) values = part.part();
          else if (inner === 8) roles = part.numbers();
          else if (inner === 9) refs = part.numbers(true);
          else if (inner === 10) types = part.numbers();
          else part.skip();
        }
        taker.relation(id, tagsFrom(names, values), () => {
          let ref = 0;
          return refs!.map((step, i) => ({ type: MEMBERS[types![i]!]!, ref: (ref += step), role: word(roles![i]!) }));
        }, () => tagsFrom(names, values, true));
      } else if (field === 1) throw new Error('点の並べ方が、ふつうと違うファイルです');
      else group.skip();
    }
  }

  function readDense(part: Reader): void {
    let [ids, lats, lons, pairs]: (Reader | null)[] = [null, null, null, null];
    for (let inner = part.field(); inner; inner = part.field()) {
      if (inner === 1) ids = part.part();
      else if (inner === 8) lats = part.part();
      else if (inner === 9) lons = part.part();
      else if (inner === 10) pairs = part.part();
      else part.skip();
    }
    if (!ids || !lats || !lons) return;
    const [idList, latList, lonList]: number[][] = [[], [], []];
    let [id, lat, lon] = [0, 0, 0];
    while (ids.at < ids.end) {
      idList!.push((id += ids.signed()));
      latList!.push((lat += lats.signed()));
      lonList!.push((lon += lons.signed()));
    }
    taker.nodes?.(Float64Array.from(idList!), Int32Array.from(latList!), Int32Array.from(lonList!));
    if (!taker.node || !pairs) return;
    for (let i = 0; pairs.at < pairs.end; i++) {
      let tags: Tags | null = null;
      const start = pairs.at;
      for (let name = pairs.varint(); name; name = pairs.varint()) {
        const value = pairs.varint();
        if (isWanted(name)) (tags ??= {})[word(name)] = word(value);
      }
      if (!tags) continue;
      const end = pairs.at;
      taker.node(idList![i]!, latList![i]!, lonList![i]!, tags, () => {
        const [own, all]: [Reader, Tags] = [new Reader(bytes, start, end), {}];
        for (let name = own.varint(); name; name = own.varint()) all[word(name)] = word(own.varint());
        return all;
      });
    }
  }
}
