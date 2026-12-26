// 札のボタンの頭に付ける印。同じ種類の操作には、どの札でも同じ印を使う。

const draw = (paths: string) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

/** 仲間のロボット1体 */
const MATE = draw('<path d="M12 3.500v3.500M5 10.500a3.500 3.500 0 0 1 3.500-3.500h7a3.500 3.500 0 0 1 3.500 3.500v5a3.500 3.500 0 0 1-3.500 3.500h-7a3.500 3.500 0 0 1-3.500-3.500zM2.500 11.500v3M21.500 11.500v3M9.300 12v1.500M14.700 12v1.500"/>');
/** 仲間のロボット2体 */
const MATES = draw('<path d="M8.500 9.500V7.500M2.500 12a2.500 2.500 0 0 1 2.500-2.500h7a2.500 2.500 0 0 1 2.500 2.500v5a2.500 2.500 0 0 1-2.500 2.500H5a2.500 2.500 0 0 1-2.500-2.500zM6.500 13.700v1.300M10.500 13.700v1.300M9.500 6V5.500A2 2 0 0 1 11.500 3.500h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-1.500M14.500 7.500v.5M18 7.500v.5"/>');
/** 手で直すスパナ */
const WRENCH = draw('<path d="M20.500 7.200a5 5 0 0 1-6.700 5.700l-6.900 6.900a1.900 1.900 0 0 1-2.700-2.700l6.900-6.900a5 5 0 0 1 5.700-6.700l-3 3 .4 2.900 2.900.4z"/>');
/** 部品ですぐ直す稲妻 */
const BOLT = draw('<path d="M13 2.500 5 13.500h6L10 21.500l9-12h-6.500z"/>');
/** 道の灯 */
const LAMP = draw('<path d="M8 21.500V7a3.500 3.500 0 0 1 3.500-3.500H15M5.500 21.500h5M12.500 7.500 14 3.500h4l1.500 4zM14 11l-1 2M18 11l1 2M16 11.500v2.500"/>');
/** 電波を出す起動基地 */
const BASE = draw('<path d="M12 10.500v11M8.500 21.500h7M8.800 11.200a4.500 4.500 0 1 1 6.400 0M6 14a8.500 8.500 0 1 1 12 0"/><circle cx="12" cy="8" r="1"/>');
/** 作業所 */
const FACTORY = draw('<path d="M3 20.500V10.500l5.500 3.500v-3.500l5.500 3.500V4h4.500l1 16.500zM7.500 17h2M13 17h2"/>');
const BACK = draw('<path d="M9.500 5 4 10.500 9.500 16M4 10.500h10.500a5 5 0 0 1 0 10H12"/>');
const BOX = draw('<path d="M3.500 8 12 3.500 20.500 8v8.500L12 21l-8.500-4.500zM3.500 8l8.500 4.500L20.500 8M12 12.500V21"/>');
const PIN = draw('<path d="M12 21.500c4.500-5 6.500-8.300 6.500-11.500a6.500 6.500 0 0 0-13 0c0 3.200 2 6.500 6.500 11.500z"/><circle cx="12" cy="10" r="2.300"/>');
const CASTLE = draw('<path d="M12 2.500v2M6 9.500 12 4.500l6 5zM7.500 9.500V13h9V9.500M3.500 17l4-4h9l4 4zM5.500 17v4.500h13V17M12 21.500V19"/>');
const BOOK = draw('<path d="M12 6.500C10 5 7 4.500 3.500 4.500V18c3.500 0 6.500.5 8.500 2 2-1.500 5-2 8.500-2V4.500C17 4.500 14 5 12 6.500zM12 6.500V20"/>');
const TRAIN = draw('<path d="M6 5.500A2 2 0 0 1 8 3.500h8a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM6 11h12M9 14h.01M15 14h.01M8.500 17l-2 4M15.500 17l2 4"/>');
const BUS = draw('<path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11.500H4zM4 12h16M7.500 14.800h.01M16.500 14.800h.01M6.500 17.500V20M17.500 17.500V20"/>');
/** 鉄骨の骨組み */
const FRAME = draw('<path d="M3 6h18M3 18h18M4 18 8 6l4 12 4-12 4 12"/>');

/** ボタンの data-do ごとの印 */
const ICONS: Readonly<Record<string, string>> = {
  ask: MATE, askSteel: MATE, askRaise: MATE, askStretch: MATE, askTrack: MATE,
  plan: MATES, askAll: MATES, askSteels: MATES,
  byHand: WRENCH, raise: WRENCH, stretch: WRENCH, layTrack: WRENCH,
  atOnce: BOLT,
  'make-small': FRAME, 'make-medium': FRAME, 'make-large': FRAME,
  toLamp: LAMP, toBase: BASE, toTrial: CASTLE, toBeside: PIN, toAround: PIN,
  host: FACTORY, toWorkshop: FACTORY, unhost: BOX,
  travel: TRAIN, depart: TRAIN, ride: BUS,
  diary: BOOK, unplan: BACK,
};

export function iconOf(action: string): string {
  const icon = ICONS[action];
  if (!icon) throw new Error(`印のないボタン: ${action}`);
  return icon;
}
