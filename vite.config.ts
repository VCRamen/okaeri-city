import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

/** 地図ファイル全部の中身から決まる版の名前。1つでも変われば変わる。 */
function mapsVersion(): string {
  const folder = new URL('./public/maps/', import.meta.url);
  if (!existsSync(folder)) return '';
  const hash = createHash('sha256');
  for (const name of readdirSync(folder).filter((one) => one.endsWith('.json')).sort()) hash.update(name).update(readFileSync(new URL(name, folder)));
  return hash.digest('hex').slice(0, 10);
}

export default defineConfig(({ command, mode }) => ({
  // どのフォルダーに置いても動くように、ファイルの場所を相対で書く
  base: './',
  define: command === 'build' && mode !== 'test' ? { 'import.meta.env.VITE_MAPS_VERSION': JSON.stringify(process.env.VITE_MAPS_VERSION ?? mapsVersion()) } : {},
  // index.html は街、repair.html は修理のパズルを試す画面。使っている部品のライセンスは licenses.txt にまとめて添える
  build: { target: 'es2022', license: { fileName: 'licenses.txt' }, rollupOptions: { input: ['index.html', 'repair.html'] } },
  // 何千問も解くテストを並べて走らせるので、混み合っても止まらないようにする。GitHub の機械は遅いので、もっと待つ
  test: { testTimeout: process.env.CI ? 180_000 : 30_000 },
}));
