// bgm フォルダーに置いた曲を、名前で場面に振り分ける。night.mp3 のほか、night-2.mp3 のように番号を付けると、同じ場面の曲を順に流す。

/** 曲を流す場面。night は街、puzzle は修理の画面、train は列車、complete は一角の全棟を直したとき。 */
export const SCENES = ['night', 'puzzle', 'train', 'complete'] as const;
export type Scene = (typeof SCENES)[number];

export interface Tracks {
  /** 場面ごとの曲のアドレス。番号の順 */
  readonly of: Readonly<Record<Scene, readonly string[]>>;
  /** どの場面の曲か分からない名前のファイル */
  readonly strays: readonly string[];
}

/** files は、ファイルの場所と、読み込むアドレスの組。 */
export function sortTracks(files: Readonly<Record<string, string>>): Tracks {
  const found: Record<Scene, { url: string; order: number }[]> = { night: [], puzzle: [], train: [], complete: [] };
  const strays: string[] = [];
  for (const [path, url] of Object.entries(files)) {
    const file = path.split('/').at(-1)!;
    const [, name, order] = /^([a-z]+)[-_ ]?(\d*)\.\w+$/i.exec(file) ?? [];
    const scene = SCENES.find((one) => one === name?.toLowerCase());
    if (scene) found[scene].push({ url, order: Number(order || 1) });
    else strays.push(file);
  }
  const inOrder = (scene: Scene) => found[scene].sort((a, b) => a.order - b.order).map(({ url }) => url);
  return { of: { night: inOrder('night'), puzzle: inOrder('puzzle'), train: inOrder('train'), complete: inOrder('complete') }, strays };
}

/** bgm フォルダーの曲。増やしたら、開発中はすぐに、配布用は作り直すと入る。 */
export const readTracks = (): Tracks =>
  sortTracks(import.meta.glob<string>('/bgm/*.{mp3,MP3,m4a,M4A,ogg,OGG,wav,WAV}', { query: '?url', import: 'default', eager: true }));
