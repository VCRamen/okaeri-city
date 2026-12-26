// 足した街の一覧と、その地図ファイルがそろっていることを確かめる。遊べるかどうかは tests/added/ で、街を分け合って調べる。

import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOWNS } from '../src/content/towns.ts';
import { list, read } from './helpers/added.ts';
import { PARTS } from './helpers/added-play.ts';

describe('街の一覧', () => {
  it('名札は重ならず、同じ市区町村の街は1つだけ', () => {
    const all = [...TOWNS, ...list.towns];
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
    const codes = list.towns.map(({ city }) => city.code);
    expect(new Set([...codes, ...TOWNS.map(({ city }) => city.code)]).size).toBe(codes.length + 1);
  });

  it('地図ファイルには、出典と利用条件が書いてある', () => {
    for (const name of ['towns.json', ...list.towns.flatMap(({ id }) => ['', '-buildings', '-blocks', '-solids', '-town'].map((part) => `${id}${part}.json`))]) {
      expect(read(name), name).toMatchObject({ license: expect.stringContaining('ODbL'), attribution: '© OpenStreetMap contributors', source: 'https://www.openstreetmap.org/copyright' });
    }
  });

  it('全部の街を、どれかの組で調べる', () => {
    const files = readdirSync(new URL('./added/', import.meta.url)).filter((name) => /^part-\d+\.test\.ts$/.test(name));
    expect(files).toHaveLength(PARTS);
  });
});
