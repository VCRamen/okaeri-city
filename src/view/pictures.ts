// 地図と操作画面で使う絵。真上から見た地図でも見分けられるように、どれも正面から描く。

import type { FacilityId } from '../content/matsue.ts';
import type { FacilityState } from '../core/progress.ts';

const svg = (width: number, height: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`;

interface CastleColors {
  stone: string;
  stoneTop: string;
  wall: string;
  gable: string;
  roof: string;
  ridge: string;
  window: string;
}

/** 松江城の天守 */
const castle = ({ stone, stoneTop, wall, gable, roof, ridge, window }: CastleColors) => svg(64, 60, `
  <path fill="${stone}" d="M9 59 14 46H50L55 59Z"/>
  <path fill="${stoneTop}" d="M14 46H50L50.8 48H13.2Z"/>
  <path fill="${wall}" d="M15 37H49V46H15Z"/>
  <path fill="${roof}" d="M7 38.5Q13 36.5 15 32H49Q51 36.5 57 38.5V40H7Z"/>
  <path fill="${wall}" d="M18 26H46V32H18Z"/>
  <path fill="${roof}" d="M12 28Q16.5 26 18.5 21.5H45.5Q47.5 26 52 28V29.5H12Z"/>
  <path fill="${ridge}" d="M19 29.5 32 17.5 45 29.5H41L32 21.3 23 29.5Z"/>
  <path fill="${gable}" d="M23.8 29.5 32 22 40.2 29.5Z"/>
  <path fill="${wall}" d="M23.5 11.5H40.5V18H23.5Z"/>
  <path fill="${roof}" d="M18 13.5Q22.5 11.5 24.5 7H39.5Q41.5 11.5 46 13.5V15H18Z"/>
  <path fill="${ridge}" d="M24 5.5H40V7.5H24Z"/>
  <path fill="${ridge}" d="M23 2.5Q25.5 3 25.5 6H23.5Z"/>
  <path fill="${ridge}" d="M41 2.5Q38.5 3 38.5 6H40.5Z"/>
  <rect fill="${window}" x="19" y="40.8" width="3" height="3"/>
  <rect fill="${window}" x="25.5" y="40.8" width="3" height="3"/>
  <rect fill="${window}" x="35.5" y="40.8" width="3" height="3"/>
  <rect fill="${window}" x="42" y="40.8" width="3" height="3"/>
  <rect fill="${window}" x="26.5" y="15.4" width="3" height="2"/>
  <rect fill="${window}" x="34.5" y="15.4" width="3" height="2"/>`);

/** まだ明かりが届いていない姿 */
export const CASTLE = castle({
  stone: '#3a4d61', stoneTop: '#5f7a94', wall: '#1d2937', gable: '#26364a', roof: '#8fa9c2', ridge: '#c3d5e6', window: '#5d748b',
});
/** 明かりがともった姿 */
export const CASTLE_LIT = castle({
  stone: '#a5835a', stoneTop: '#d9b482', wall: '#4a3220', gable: '#6b4a2c', roof: '#f1d6a8', ridge: '#fff4dc', window: '#ffd56e',
});

interface LanternColors {
  base: string;
  post: string;
  tray: string;
  box: string;
  fire: string;
  roof: string;
  jewel: string;
}

/** 青柳楼の大灯籠 */
const lantern = ({ base, post, tray, box, fire, roof, jewel }: LanternColors) => svg(34, 50, `
  <path fill="${base}" d="M6 49V46H28V49Z"/>
  <path fill="${base}" d="M8.5 46 10 42.5H24L25.5 46Z"/>
  <path fill="${post}" d="M13.5 29H20.5L21.5 42.5H12.5Z"/>
  <path fill="${tray}" d="M8 25H26L23 29.5H11Z"/>
  <path fill="${box}" d="M11 15.5H23V25H11Z"/>
  <path fill="${fire}" d="M14 17.5H20V23.2H14Z"/>
  <path fill="${roof}" d="M4 15.8Q11 13.5 14 7.5H20Q23 13.5 30 15.8L28.5 17H5.5Z"/>
  <path fill="${jewel}" d="M17 1Q20.5 4.5 19.3 7.5H14.7Q13.5 4.5 17 1Z"/>`);

export const LANTERN = lantern({
  base: '#4a6078', post: '#6d879f', tray: '#8fa9c2', box: '#5f7a94', fire: '#17222e', roof: '#a9c0d6', jewel: '#c3d5e6',
});
export const LANTERN_LIT = lantern({
  base: '#8a6a45', post: '#c79b66', tray: '#f1d6a8', box: '#8a5a2c', fire: '#fff6cf', roof: '#f1d6a8', jewel: '#fff4dc',
});

interface StationColors {
  post: string;
  board: string;
  frame: string;
  name: string;
}

/** 駅名標 */
const stationSign = ({ post, board, frame, name }: StationColors) => svg(44, 34, `
  <path fill="${post}" d="M8 20H11V33H8Z"/>
  <path fill="${post}" d="M33 20H36V33H33Z"/>
  <rect fill="${board}" stroke="${frame}" stroke-width="1.6" x="2" y="2" width="40" height="20" rx="2.5"/>
  <path fill="${frame}" d="M4 14.5H40V17.5H4Z"/>
  <rect fill="${name}" stroke="${board}" stroke-width="1.4" x="20" y="14" width="4" height="4"/>
  <path fill="${name}" d="M13 6.5H31V9H13Z"/>`);

export const STATION_SIGN = stationSign({ post: '#5f7a94', board: '#1d2937', frame: '#a9c0d6', name: '#e6eef6' });
export const STATION_SIGN_LIT = stationSign({ post: '#b08a5c', board: '#fff3d6', frame: '#e79a4b', name: '#4a3220' });

/** 資材の箱 */
export const CRATE = svg(34, 30, `
  <path fill="#0c131b" d="M1.6 12.4 7 3.4H27L32.4 12.4V15.8L30.8 17V27.4Q30.8 29.4 28.8 29.4H5.2Q3.2 29.4 3.2 27.4V17L1.6 15.8Z"/>
  <path fill="#b4c6d7" d="M4 11.6 8 5.2H26L30 11.6Z"/>
  <rect fill="#8199b0" x="5" y="15" width="24" height="12.6" rx="1.2"/>
  <path fill="#5f7a94" d="M5 20.2H29V21.8H5Z"/>
  <rect fill="#e2ebf3" x="3.4" y="11.6" width="27.2" height="4" rx="1.2"/>
  <path fill="#e79a4b" d="M14.6 5.2H19.4L20.4 11.6V27.6H13.6V11.6Z"/>
  <rect fill="#fff0d2" x="14.8" y="13" width="4.4" height="5" rx="1.1"/>`);

/** 街の記録を留めた点検札。灯りはまたたかせるので、別に描く。 */
export const INSPECTION_TAG = svg(18, 34, `
  <rect fill="#5f7a94" x="7.9" y="8" width="2.2" height="25"/>
  <rect fill="#2b3a4a" x="4.6" y="1.4" width="8.8" height="9.2" rx="2.6"/>
  <rect fill="#dfe8f0" x="2" y="14" width="14" height="10.4" rx="1.6"/>
  <path fill="none" stroke="#6d879f" stroke-width="1.3" d="M4.6 17.4H13.4M4.6 20.8H10.6"/>`);

/** 主人公機。目は向きに合わせて動かすので、別に描く。 */
export const ROBOT_BODY = svg(40, 44, `
  <rect fill="#2b3a4a" x="4" y="35" width="32" height="7.4" rx="3.7"/>
  <circle fill="#6d879f" cx="11" cy="38.7" r="2"/>
  <circle fill="#6d879f" cx="20" cy="38.7" r="2"/>
  <circle fill="#6d879f" cx="29" cy="38.7" r="2"/>
  <rect fill="#cfdbe6" x="8" y="22" width="24" height="14" rx="4"/>
  <rect fill="#e79a4b" x="8" y="30" width="24" height="3"/>
  <rect fill="#e9f0f6" x="5" y="8" width="30" height="17" rx="7"/>
  <rect fill="#16212d" x="8.5" y="11.5" width="23" height="10" rx="5"/>
  <rect fill="#cfdbe6" x="19.1" y="3.5" width="1.8" height="5"/>
  <circle fill="#ffc981" cx="20" cy="2.8" r="2.3"/>`);

/** 復興した地区を巡回する、小さな保守ロボット */
export const HELPER_BODY = svg(22, 20, `
  <rect fill="#2b3a4a" x="2" y="14" width="18" height="5.4" rx="2.7"/>
  <rect fill="#e79a4b" x="9.9" y="1" width="2.2" height="4"/>
  <rect fill="#dfe8f0" x="3" y="4" width="16" height="11.4" rx="4.6"/>
  <rect fill="#16212d" x="5.2" y="6.4" width="11.6" height="6.4" rx="3.2"/>
  <circle fill="#ffc981" cx="8.6" cy="9.6" r="1.6"/>
  <circle fill="#ffc981" cx="13.4" cy="9.6" r="1.6"/>`);

/** 施設の状態。未接続は輪郭、要修理は工具、稼働中は明かりのついた窓。 */
export const STATE_ICONS: Record<FacilityState, string> = {
  dark: svg(18, 18, '<circle fill="none" stroke="#8fa5bb" stroke-width="1.5" cx="9" cy="9" r="6"/>'),
  powered: svg(18, 18, `
    <circle fill="#3d2a13" stroke="#ffb866" stroke-width="1.3" cx="9" cy="9" r="8"/>
    <path fill="#ffd9a6" d="M13.6 5.9A3.1 3.1 0 0 1 9.6 9.7L6.2 13.1A1.2 1.2 0 0 1 4.9 11.8L8.3 8.4A3.1 3.1 0 0 1 12.1 4.4L10.5 6 10.8 7.2 12 7.5Z"/>`),
  running: svg(18, 18, `
    <rect fill="#ffc86f" stroke="#fff1d2" stroke-width="1.3" x="2.6" y="1.8" width="12.8" height="14.4" rx="1.6"/>
    <path fill="none" stroke="#a0621d" stroke-width="1.5" d="M9 2.6V15.4M3.4 9H14.6"/>`),
};

/** 復興設備の印。24×24 の線画。 */
export const FACILITY_GLYPHS: Record<FacilityId, string> = {
  base: 'M12 3.5V11.5M7.6 6.6A7.6 7.6 0 1 0 16.4 6.6',
  depot: 'M4 8 12 4 20 8V16.5L12 20.5 4 16.5ZM4 8 12 12 20 8M12 12V20.5',
  park: 'M12 21V14M12 16.5C8 16.5 5.8 13.6 5.8 10.4 5.8 6.6 8.4 3.5 12 3.5S18.2 6.6 18.2 10.4C18.2 13.6 16 16.5 12 16.5ZM12 13 14.8 10.2',
  substation: 'M13.2 3 6.4 13.4H11.6L10.4 21 17.6 10.4H12.2Z',
  workshop: 'M12 6.8A5.2 5.2 0 1 0 12 17.2 5.2 5.2 0 1 0 12 6.8M12 10.6A1.4 1.4 0 1 0 12 13.4 1.4 1.4 0 1 0 12 10.6M12 6.8V3.6M12 17.2V20.4M6.8 12H3.6M17.2 12H20.4M8.3 8.3 6.1 6.1M15.7 15.7 17.9 17.9M15.7 8.3 17.9 6.1M8.3 15.7 6.1 17.9',
  station: 'M12 3.5A8.5 8.5 0 1 0 12 20.5 8.5 8.5 0 1 0 12 3.5M12 7.5V12.2L15.3 14.2',
};

/** バス停の印。24×24 の線画。 */
const BUS_GLYPH = 'M6 4.5H18A1.8 1.8 0 0 1 19.8 6.300V16.500A1.200 1.200 0 0 1 18.600 17.700H5.400A1.200 1.200 0 0 1 4.200 16.500V6.300A1.800 1.800 0 0 1 6 4.500M4.200 12H19.800M7 17.700V20M17 17.700V20M7.800 14.900H8M16 14.900H16.200';

export const busGlyph = (color: string): string =>
  svg(24, 24, `<path fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="${BUS_GLYPH}"/>`);

/** 大仕事の印。星 */
export const trialGlyph = (color: string): string =>
  svg(24, 24, `<path fill="${color}" d="M12 2.800 14.800 8.700 21.200 9.500 16.500 14 17.700 20.400 12 17.300 6.300 20.400 7.500 14 2.800 9.500 9.200 8.700Z"/>`);

/** 道の灯の印。道ばたの灯籠 */
export const lampGlyph = (color: string): string =>
  svg(24, 24, `<path fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M7 7H17L14.500 3.500H9.500ZM8.500 7V12H15.500V7M12 12V20.500M8.500 20.500H15.500"/>`);

/** 保守車両の印。前から見た姿。 */
const TRAIN_GLYPH = 'M7 4.500H17A2 2 0 0 1 19 6.500V15.500A2 2 0 0 1 17 17.500H7A2 2 0 0 1 5 15.500V6.500A2 2 0 0 1 7 4.500M5 11.500H19M9 17.500 7 20.500M15 17.500 17 20.500M8.400 14.500H8.700M15.300 14.500H15.600';

export function facilityGlyph(id: FacilityId | 'train', color: string): string {
  return svg(24, 24, `<path fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="${id === 'train' ? TRAIN_GLYPH : FACILITY_GLYPHS[id]}"/>`);
}
