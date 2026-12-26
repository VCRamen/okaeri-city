// 3Dの街を描く細かさ。画素の数に上限を設け、間に合わないときだけ粗くして、余裕が続けば戻す。

/** 画面の1点を描く画素の、1辺の数の上限 */
const FINEST = 2;
/** 1枚の絵の画素の上限。多すぎると、絵を置くメモリーが足りなくなって、急に何十倍も遅くなる。 */
const MOST_PIXELS = 2560 * 1440;

/** 画面の大きさと細かさから、3Dの街を描く細かさを決める。文字とボタンは、これとは別に画面の細かさで描く。 */
export function finestRatio(width: number, height: number, ratio: number): number {
  return Math.min(ratio, FINEST, Math.sqrt(MOST_PIXELS / (width * height)));
}

/** 何コマずつまとめて判断するか。とても遅いときは待たずに、この秒数で判断する。 */
const WINDOW = 45;
const LONGEST = 1;
const FEWEST = 5;
/** これより長くかかったら粗くし、これより短ければ余裕があるとみなす（秒） */
const SLOW = 1 / 42;
const QUICK = 1 / 56;
/** 粗くする刻みと、いちばん粗いとき */
const STEP = 0.82;
const COARSEST = 0.55;

export class Fineness {
  /** 1 で、finestRatio のまま */
  value = 1;
  private frames = 0;
  private sum = 0;
  private longest = 0;
  /** 粗くする前の、1コマの長さと細かさ。粗くしても速くならなければ、元へ戻す。 */
  private before: { average: number; value: number } | null = null;
  /** 判断を休む残りの回数 */
  private rest = 1;
  /** 細かくしてみるまでに、余裕が続くべき回数 */
  private patience = 6;
  private quick = 0;

  /** 1コマの長さ（秒）を渡す。細かさが変わったら true を返す。 */
  feel(seconds: number): boolean {
    this.frames++;
    this.sum += seconds;
    this.longest = Math.max(this.longest, seconds);
    // たまに1コマだけつかえるのは、描く細かさのせいではない。いちばん長い1コマは除いて平均する
    const steady = this.sum - this.longest;
    if (this.frames < WINDOW && (this.frames < FEWEST || steady < LONGEST)) return false;
    const average = steady / (this.frames - 1);
    this.frames = this.sum = this.longest = 0;
    const was = this.value;
    this.judge(average);
    return this.value !== was;
  }

  private judge(average: number): void {
    if (this.rest > 0) {
      this.rest--;
      return;
    }
    const { before } = this;
    this.before = null;
    if (before && average > before.average * 0.93) {
      // 遅いのは描く細かさのせいではない。画質だけ落ちたままにしない
      this.value = before.value;
      this.rest = 60;
    } else if (average > SLOW && this.value > COARSEST) {
      this.before = { average, value: this.value };
      // 倍より長くかかっているときは、2段まとめて粗くする
      this.value = Math.max(COARSEST, this.value * STEP * (average > SLOW * 2 ? STEP : 1));
      this.rest = 1;
      this.quick = 0;
      this.patience = Math.min(96, this.patience * 2);
    } else if (average < QUICK && this.value < 1) {
      if (++this.quick < this.patience) return;
      this.quick = 0;
      this.value = Math.min(1, this.value / STEP);
      this.rest = 1;
    } else this.quick = 0;
  }
}
