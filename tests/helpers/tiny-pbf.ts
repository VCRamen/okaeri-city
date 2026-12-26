// テスト用に、小さな .osm.pbf を組み立てる。書き方は https://wiki.openstreetmap.org/wiki/PBF_Format のとおり。

import { deflateSync } from 'node:zlib';

type Tags = Record<string, string>;
export interface TinyNode { id: number; lat: number; lon: number; tags?: Tags }
export interface TinyWay { id: number; refs: number[]; tags?: Tags }
export interface TinyRelation { id: number; members: { type: 'node' | 'way' | 'relation'; ref: number; role: string }[]; tags?: Tags }

function varint(value: number): number[] {
  const bytes: number[] = [];
  let rest = BigInt(value);
  do {
    const low = Number(rest & 127n);
    rest >>= 7n;
    bytes.push(rest > 0n ? low | 128 : low);
  } while (rest > 0n);
  return bytes;
}
const signed = (value: number) => varint(value < 0 ? -value * 2 - 1 : value * 2);
const number = (field: number, value: number) => [...varint(field * 8), ...varint(value)];
const bytes = (field: number, part: readonly number[]) => [...varint(field * 8 + 2), ...varint(part.length), ...part];
const string = (field: number, text: string) => bytes(field, [...Buffer.from(text)]);
const steps = (values: readonly number[]) => values.flatMap((value, i) => signed(value - (values[i - 1] ?? 0)));
const fixed = (value: number) => Math.round(value * 1e7);

export function tinyPbf({ nodes, ways, relations, seconds }: { nodes: TinyNode[]; ways: TinyWay[]; relations: TinyRelation[]; seconds: number }): Buffer {
  const blob = (type: string, block: number[]) => {
    const body = [...number(2, block.length), ...bytes(3, [...deflateSync(Buffer.from(block))])];
    const head = [...string(1, type), ...number(3, body.length)];
    const size = Buffer.alloc(4);
    size.writeUInt32BE(head.length);
    return [...size, ...head, ...body];
  };
  /** 種類ごとに1つの塊にする。言葉の表は、塊ごとに持つ。 */
  const block = (make: (word: (text: string) => number) => number[]) => {
    const words = [''];
    const group = make((text) => (words.includes(text) ? words.indexOf(text) : words.push(text) - 1));
    return blob('OSMData', [...bytes(1, words.flatMap((text) => string(1, text))), ...bytes(2, group)]);
  };
  const pairs = (word: (text: string) => number, tags: Tags = {}) => [...bytes(2, Object.keys(tags).flatMap((key) => varint(word(key)))), ...bytes(3, Object.values(tags).flatMap((value) => varint(word(value))))];
  return Buffer.from([
    ...blob('OSMHeader', [...string(4, 'OsmSchema-V0.6'), ...string(4, 'DenseNodes'), ...number(32, seconds)]),
    ...block((word) => bytes(2, [
      ...bytes(1, steps(nodes.map(({ id }) => id))),
      ...bytes(8, steps(nodes.map(({ lat }) => fixed(lat)))),
      ...bytes(9, steps(nodes.map(({ lon }) => fixed(lon)))),
      ...bytes(10, nodes.flatMap(({ tags = {} }) => [...Object.entries(tags).flatMap(([key, value]) => [...varint(word(key)), ...varint(word(value))]), 0])),
    ])),
    ...block((word) => ways.flatMap(({ id, refs, tags }) => bytes(3, [...number(1, id), ...pairs(word, tags), ...bytes(8, steps(refs))]))),
    ...block((word) => relations.flatMap(({ id, members, tags }) => bytes(4, [
      ...number(1, id), ...pairs(word, tags), ...bytes(8, members.flatMap(({ role }) => varint(word(role)))), ...bytes(9, steps(members.map(({ ref }) => ref))),
      ...bytes(10, members.flatMap(({ type }) => varint(['node', 'way', 'relation'].indexOf(type)))),
    ]))),
  ]);
}
