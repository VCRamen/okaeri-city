// 決めた時刻に、順に行うこと。時刻はゲームを開いてからの秒数。

export class Timeline {
  private cues: { at: number; run: () => void }[] = [];

  add(at: number, run: () => void): void {
    this.cues.push({ at, run });
    this.cues.sort((a, b) => a.at - b.at);
  }

  update(time: number): void {
    while (this.cues.length > 0 && this.cues[0]!.at <= time) this.cues.shift()!.run();
  }

  /** 残りをすべて、いま行う。 */
  finish(): void {
    this.update(Infinity);
  }
}
