// 配線の引き回しの、大の問題1,000問が、すべて解けるか。長いので2つに分けた2つ目。作り分けと部品も確かめる。

import { checkSolvable, checkVariety } from './helpers/repair.ts';

checkSolvable('links', ['large'], [1, 2]);
checkVariety('links', ['large']);
