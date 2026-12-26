// 修理の画面に出す言葉と、建物の絵。試す画面（repair.html）と、街の修理画面で同じものを使う。

import { bounds } from '../core/geo.ts';
import type { RepairBuilding } from '../core/repair/buildings.ts';
import type { Kind, Puzzle, Size } from '../core/repair/job.ts';

export const KIND_NAMES: Readonly<Record<Kind, string>> = { wiring: '配線つなぎ', leaks: '漏電探し', links: '配線の引き回し', panels: '配線のはめ込み', rubble: 'がれきの撤去', units: '基板の配電工事', boards: '屋根の板張り', frames: '鉄骨の組み立て', rails: '線路の敷き直し' };
/** 鉄骨の組み立ての、大きさごとの呼び方と、難しさ */
export const FRAME_NAMES: Readonly<Record<Size, string>> = { small: '小', medium: '中', large: '大' };
export const FRAME_NOTES: Readonly<Record<Size, string>> = {
  small: '小は3×3の格子',
  medium: '中は4×4',
  large: '大は5×5',
};
/** 難易度。建物や橋の大きさで決まる。 */
const STARS: Readonly<Record<Size, number>> = { small: 1, medium: 2, large: 3 };
/** 題に並べる、難易度の★（HTML）。名前の途中で折り返さないように、ひとまとまりにする。 */
export const starsOf = (size: Size): string => {
  const count = STARS[size];
  return ` <span class="stars" role="img" aria-label="難易度は3段階の${count}" title="難易度">${'★'.repeat(count)}<i>${'☆'.repeat(3 - count)}</i></span>`;
};
export const SIZE_NAMES: Readonly<Record<Size, string>> = { small: '小さな建物', medium: '中くらいの建物', large: '大きな建物' };

/** パズルごとの、目的、操作、部品で楽にしたときに起きること */
export const HOW: Readonly<Record<Kind, { goal: string; keys: string; eased: string }>> = {
  wiring: {
    goal: 'マスを回して線をつなぎ、すべての電灯に電気を届けます。',
    keys: 'クリックで右へ、右クリックで左へ回ります。',
    eased: 'マスが3つ、正しい向きで固定されます。',
  },
  leaks: {
    goal: '数字は、まわり8マスにある傷の数です。すべて合うように、傷へ印を付けます。',
    keys: 'はじめから付いている印は、必ず傷です。そのまわりの数字から見ていきます。当てずっぽうは要りません。推理だけで、最後まで決まります。',
    eased: '傷が1か所分かり、まちがいは消えます。',
  },
  links: {
    goal: '同じ印どうしを線でつなぎます。線は、ほかの線と交われません。',
    keys: '印からドラッグで引きます。道筋は自由で、マスは余ってかまいません。',
    eased: '1組が正しくつながり、固定されます。',
  },
  panels: {
    goal: '電源と電灯だけが残っています。パネルをはめて回し、すべての電灯に電気を届けます。',
    keys: 'つなぎ方は自由で、パネルは余ってかまいません。右のパネルを選んでマスをクリックするか、ドラッグで運びます。',
    eased: '光っている線の続きに、パネルが2枚はまります。',
  },
  rubble: {
    goal: '入口をふさぐ部材を、矢印の向きへ1本ずつ抜きます。先にある部材に引っかかると抜けません。',
    keys: 'クリックで抜きます。',
    eased: '好きな部材を1本、引っかかっていても取り除けます。',
  },
  units: {
    goal: '形の違う基板を、向きを変えながら、配電盤に隙間なく組み付けます。',
    keys: 'ドラッグで運びます。はめた基板はクリックで外れます。',
    eased: '基板が1枚、正しい向きで正しい場所にはまります。',
  },
  boards: {
    goal: '形の違う板を、向きを変えながら、穴に隙間なくはめます。',
    keys: 'ドラッグで運びます。はめた板はクリックで外れます。',
    eased: '板が1枚、正しい向きで正しい場所にはまります。',
  },
  frames: {
    goal: '継ぎ手の数字は、そこに集まる鉄骨の本数です。数字どおりに渡して、全部をひとつながりにします。',
    keys: '鉄骨は、2つの継ぎ手の間に2本まで渡せて、交われません。当てずっぽうは要りません。',
    eased: '1か所が正しい本数で固定され、多すぎる鉄骨は外れます。',
  },
  rails: {
    goal: '松江から乃木まで、線路を1本につなぎます。数字は、その列や段で線路の通るマスの数です。',
    keys: 'となりのマスへドラッグすると敷けます。余った線路は残せません。当てずっぽうは要りません。推理だけで、最後まで決まります。',
    eased: '1マスが正しく敷かれて固定され、まちがいは消えます。',
  },
};

/** 操作の説明。はじめから付いている印のない漏電探しでは、どこから推理するかを伝える。 */
export function keysOf(puzzle: Puzzle): string {
  const isBlind = puzzle.kind === 'leaks' && !Array.from({ length: puzzle.side ** 2 }, (_, cell) => puzzle.isFixed(cell)).some(Boolean);
  return isBlind ? '手がかりになる印はありません。数字どうしを比べて、確かな所から決めていきます。推理だけで、最後まで決まります。' : HOW[puzzle.kind].keys;
}

/** 画面の上に出しておく、向きを変える操作の説明 */
export function movesOf(puzzle: Puzzle): string {
  const row = (name: string, how: string, more: string) => `<div><dt>${name}</dt><dd>${how}<span>${more}</span></dd></div>`;
  if (puzzle.kind === 'leaks') return `<dl class="moves">${row('傷', 'クリック', 'もう一度押すと消えます')}${row('傷なし', '右クリック', 'なぞるとまとめて、合った計器を押すと残り全部')}</dl>`;
  if (puzzle.kind === 'links') return `<dl class="moves">${row('引く', 'ドラッグ', '線の途中からも引き直せます')}${row('消す', '右クリック', '線にぶつけても、そこで切れます')}</dl>`;
  if (puzzle.kind === 'panels') return `<dl class="moves">${row('回す', 'クリック', 'はめる前は ホイールか R')}${row('外す', '右クリック', '盤の外へ運んでも同じ')}</dl>`;
  if (puzzle.kind === 'frames') return `<dl class="moves">${row('渡す', '継ぎ手の間をクリック', '続けて押すと2本、もう一度で外れます')}${row('外す', '右クリック', '1本ずつ外れます')}</dl>`;
  if (puzzle.kind === 'rails') return `<dl class="moves">${row('敷く', 'ドラッグ', 'なぞり直すと外れます')}${row('通る印', 'クリック', '')}${row('通らない印', '右クリック', '合った数字を押すと残り全部')}</dl>`;
  if (puzzle.kind !== 'boards' && puzzle.kind !== 'units') return '';
  const flip = puzzle.canFlip ? row('裏返す', '右クリック', '運んでいる間も同じ、または F') : row('裏返す', '', puzzle.kind === 'units' ? '基板は裏返せません' : 'この大きさでは使いません');
  return `<dl class="moves">${row('回す', 'クリック', '運んでいる間は ホイールか R')}${flip}</dl>`;
}

/** どこまで直ったか */
export function countOf(puzzle: Puzzle): string {
  if (puzzle.kind === 'wiring' || puzzle.kind === 'panels') return `電灯 ${puzzle.lamps.lit}/${puzzle.lamps.total}`;
  if (puzzle.kind === 'leaks') return `見つけた傷 ${puzzle.found}/${puzzle.total}か所`;
  if (puzzle.kind === 'links') return `つながった ${puzzle.joined}/${puzzle.pairs.length}組`;
  if (puzzle.kind === 'rubble') return `残り ${puzzle.remaining}本${puzzle.snags > 0 ? `　引っかけ ${puzzle.snags}回` : ''}`;
  // 数字が全部合っても、ひとつながりでなければ直らない。気づけるように、数より先に伝える
  if (puzzle.kind === 'frames') return puzzle.closed.size > 0 ? '離れた骨組みがあります' : `合った継ぎ手 ${puzzle.met}/${puzzle.joints.length}`;
  if (puzzle.kind === 'rails') return `敷いた線路 ${puzzle.tracks.laid}/${puzzle.tracks.total}マス`;
  return `ふさいだ ${puzzle.covered}/${puzzle.hole.size}マス`;
}

export const nameOf = ({ town, use, name }: RepairBuilding) => name ?? `${town}の${use}`;

/** 広さ */
export const areaOf = ({ area }: RepairBuilding) => `${Math.round(area).toLocaleString('ja-JP')} ㎡`;

/** 真上から見た、建物か橋の形 */
export function shapeOf({ ring }: Pick<RepairBuilding, 'ring'>): string {
  const box = bounds(ring);
  const size = Math.max(box.right - box.left, box.bottom - box.top);
  const points = Array.from({ length: ring.length / 2 }, (_, i) =>
    `${(((ring[2 * i]! - (box.left + box.right) / 2) / size) * 84 + 50).toFixed(1)},${(((ring[2 * i + 1]! - (box.top + box.bottom) / 2) / size) * 84 + 50).toFixed(1)}`);
  return `<svg class="shape" viewBox="0 0 100 100" aria-hidden="true"><polygon points="${points.join(' ')}"/></svg>`;
}
