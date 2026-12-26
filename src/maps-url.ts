// 地図ファイルの置き場所。ふつうはゲームと同じ所の maps。よそへ移すときは、作るときに VITE_MAPS_URL で指す。

const elsewhere = import.meta.env.VITE_MAPS_URL as string | undefined;
export const mapsRoot: string = elsewhere ? elsewhere.replace(/\/*$/, '/') : `${import.meta.env.BASE_URL}maps/`;

/** 地図の版。ブラウザーに残った古い地図と、新しい地図が混ざらないように、アドレスの末尾に付ける。開発中は空。 */
const version = import.meta.env.VITE_MAPS_VERSION as string | undefined;

export const mapUrl = (name: string): string => `${mapsRoot}${name}${version ? `?v=${version}` : ''}`;
