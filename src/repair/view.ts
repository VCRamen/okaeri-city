// パズルの画面に共通する形と、SVG を作る小さな道具。

export interface PuzzleView {
  readonly root: HTMLElement;
  /** パズルの状態に合わせて描き直す。 */
  refresh(): void;
  /** 板を持っているときなど、途中の操作を取り消す。取り消すものがなければ false。 */
  cancel(): boolean;
  /** そのパズルだけで使うキーを受け取る。使わないキーなら false。 */
  press?(key: string): boolean;
}

/** 矢印キーの向き。[右へ, 下へ]。 */
export const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] };

const SVG = 'http://www.w3.org/2000/svg';

export function svg<K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}
