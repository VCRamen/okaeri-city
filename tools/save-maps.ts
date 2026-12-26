// public/maps の地図ファイルを、gitの枝「maps」に置き直す。プログラムの履歴とは切り離し、いつも最新の1回分だけを残すので、作り直しても履歴がふくらまない。
// 使い方: npm run maps:save　そのあと git push --force origin maps
// GitHub では、テストと公開のときに、この枝から public/maps へ入れる（.github/actions/prepare）。

import { execFileSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const maps = join(root, 'public', 'maps');
const index = join(tmpdir(), `okaeri-maps-${process.pid}.index`);
const git = (...words: string[]) =>
  execFileSync('git', ['-c', 'core.autocrlf=false', ...words], { cwd: maps, encoding: 'utf8', env: { ...process.env, GIT_DIR: join(root, '.git'), GIT_WORK_TREE: maps, GIT_INDEX_FILE: index } }).trim();

const count = readdirSync(maps).filter((name) => name.endsWith('.json')).length;
if (count === 0) throw new Error('public/maps に地図ファイルがありません');
try {
  // いまの作業中の変更には触れないように、別の目録で枝を作る
  git('add', '--all', '--force', '.');
  const commit = git('commit-tree', git('write-tree'), '-m', `地図ファイル ${count}件`);
  git('update-ref', 'refs/heads/maps', commit);
  console.log(`枝「maps」に ${count}件を置きました（${commit.slice(0, 10)}）。GitHub へ送るときは git push --force origin maps`);
} finally {
  rmSync(index, { force: true });
}
