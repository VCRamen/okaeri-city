// 3Dの街のテストで共通に使う、松江の建物の高さと、城山の起伏。

import { readFileSync } from 'node:fs';
import { openSolids, type SolidsFile } from '../../src/core/solids.ts';

export const solidsFile = JSON.parse(readFileSync(new URL('../../public/maps/matsue-solids.json', import.meta.url), 'utf8')) as SolidsFile;
export const { solids, ground } = openSolids(solidsFile);
