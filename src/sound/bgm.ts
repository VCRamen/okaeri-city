// BGMを流す。場面が変わると、前の曲を小さくしながら、次の曲へ移る。曲のない場面では、街の曲をそのまま続ける。

import type { Scene, Tracks } from './tracks.ts';

/** 曲を入れ替えるのにかける時間（秒） */
const FADE = 1.6;
/** 街を移ってページを開き直したときに、曲の続きから流せる間（ミリ秒） */
const KEEPS = 30_000;
/** 街と修理の曲は、場面に戻ったときに続きから流す。ほかは、いつも頭から流す。 */
const RESUMES: ReadonlySet<Scene> = new Set<Scene>(['night', 'puzzle']);

/** 曲を鳴らすもの。ブラウザーの Audio のうち、使う所だけ。 */
export type Speaker = Pick<HTMLAudioElement, 'src' | 'volume' | 'loop' | 'currentTime' | 'paused' | 'play' | 'pause' | 'addEventListener'>;

export interface Loudness {
  /** 0〜1 */
  readonly volume: number;
  readonly isMuted: boolean;
}

/** 音量と、街を移る間の曲の続きをしまっておく所 */
export interface SoundStore {
  read(): Loudness | null;
  write(loudness: Loudness): void;
  /** 1度だけ読める */
  takeSpot(): Spot | null;
  leaveSpot(spot: Spot): void;
}

/** 流していた曲と、その位置 */
export interface Spot {
  readonly scene: Scene;
  readonly index: number;
  readonly seconds: number;
  readonly at: number;
}

interface Deck {
  readonly speaker: Speaker;
  /** 流せる曲。読めなかったものは抜く。 */
  urls: readonly string[];
  index: number;
  /** 0〜1。場面の入れ替えで動く。 */
  level: number;
  isStarting: boolean;
}

export class Bgm {
  readonly tracks: Tracks;
  private readonly decks = new Map<Scene, Deck>();
  private readonly store: SoundStore;
  private readonly makeSpeaker: () => Speaker;
  private readonly watchers = new Set<() => void>();
  private loudness: Loudness;
  private scene: Scene = 'night';
  /** 全棟を直した祝いの曲を流しているか */
  private isCheering = false;
  /** 画面を押すまで、ブラウザーが音を止めているか */
  private isBlocked = false;
  private isAsleep = false;

  constructor(tracks: Tracks, store: SoundStore, makeSpeaker: () => Speaker = () => new Audio()) {
    this.tracks = tracks;
    this.store = store;
    this.makeSpeaker = makeSpeaker;
    this.loudness = store.read() ?? { volume: 0.5, isMuted: false };
    const spot = store.takeSpot();
    const deck = spot && Date.now() - spot.at < KEEPS && this.deckOf(spot.scene);
    if (!deck || spot.index >= deck.urls.length) return;
    this.load(deck, spot.index);
    deck.speaker.currentTime = spot.seconds;
  }

  get volume(): number {
    return this.loudness.volume;
  }

  get isMuted(): boolean {
    return this.loudness.isMuted;
  }

  /** 1曲でも入っているか */
  get hasTracks(): boolean {
    return Object.values(this.tracks.of).some((urls) => urls.length > 0);
  }

  /** 音量を決める。消してあっても、動かすと、また鳴る。 */
  setVolume(volume: number): void {
    this.setLoudness({ volume: Math.max(0, Math.min(1, volume)), isMuted: false });
  }

  setMuted(isMuted: boolean): void {
    this.setLoudness({ ...this.loudness, isMuted });
  }

  /** 音量が変わるたびに呼ぶものを加える。 */
  watch(changed: () => void): void {
    this.watchers.add(changed);
  }

  /** 一角の全棟を直した祝いの曲を、1度だけ流す。ほかの場面へ移ると、そこで終わる。 */
  cheer(): void {
    if (this.scene === 'night' && this.deckOf('complete')) this.isCheering = true;
  }

  /** 毎コマ呼ぶ。scene は、いまの場面。 */
  update(seconds: number, scene: Scene): void {
    if (scene !== this.scene) this.isCheering = false;
    this.scene = scene;
    const own = this.isSilent ? null : this.playing;
    for (const [name, deck] of this.decks) {
      const goal = name === own ? 1 : 0;
      deck.level = goal > deck.level ? Math.min(1, deck.level + seconds / FADE) : Math.max(0, deck.level - seconds / FADE);
      this.sound(deck);
      if (deck.level === 0 && goal === 0) this.rest(name, deck);
    }
    const deck = own && this.deckOf(own);
    if (deck) this.start(deck);
  }

  /** 画面を押したとき。ブラウザーは、1度押すまで音を出させない。 */
  touch(): void {
    this.isBlocked = false;
  }

  /** ほかのタブを見ている間は止める。 */
  sleep(isAsleep: boolean): void {
    this.isAsleep = isAsleep;
    if (isAsleep) for (const { speaker } of this.decks.values()) speaker.pause();
  }

  /** ページを開き直す前に、いまの曲の続きを残す。 */
  leave(): void {
    const scene = this.playing;
    const deck = scene && this.decks.get(scene);
    if (scene && deck && !this.isSilent) this.store.leaveSpot({ scene, index: deck.index, seconds: deck.speaker.currentTime, at: Date.now() });
  }

  private get isSilent(): boolean {
    return this.loudness.isMuted || this.loudness.volume === 0;
  }

  /** いま流す曲の場面。曲がなければ null。 */
  private get playing(): Scene | null {
    const wanted = this.isCheering ? 'complete' : this.scene;
    if (this.deckOf(wanted)) return wanted;
    return this.deckOf('night') ? 'night' : null;
  }

  private setLoudness(loudness: Loudness): void {
    this.loudness = loudness;
    this.store.write(loudness);
    for (const deck of this.decks.values()) this.sound(deck);
    for (const changed of this.watchers) changed();
  }

  /** 小さい側を細かく選べるように、耳に合わせて2乗にする。 */
  private sound(deck: Deck): void {
    deck.speaker.volume = this.loudness.isMuted ? 0 : deck.level * this.loudness.volume ** 2;
  }

  /** その場面の曲。初めて使うときに用意する。流せる曲がなければ null。 */
  private deckOf(scene: Scene): Deck | null {
    const known = this.decks.get(scene);
    if (known) return known.urls.length > 0 ? known : null;
    const urls = this.tracks.of[scene];
    if (urls.length === 0) return null;
    const deck: Deck = { speaker: this.makeSpeaker(), urls, index: 0, level: 0, isStarting: false };
    this.decks.set(scene, deck);
    deck.speaker.addEventListener('ended', () => {
      if (scene === 'complete') this.isCheering = false;
      this.load(deck, (deck.index + 1) % deck.urls.length);
    });
    deck.speaker.addEventListener('error', () => this.drop(scene, deck));
    this.load(deck, 0);
    return deck;
  }

  private load(deck: Deck, index: number): void {
    deck.index = index;
    deck.speaker.loop = deck.urls.length === 1 && deck !== this.decks.get('complete');
    deck.speaker.src = deck.urls[index]!;
  }

  /** 読めなかった曲を抜いて、残りの曲へ進む。 */
  private drop(scene: Scene, deck: Deck): void {
    console.warn(`BGMを読み込めませんでした: ${deck.urls[deck.index]}`);
    deck.urls = deck.urls.filter((_, i) => i !== deck.index);
    if (deck.urls.length > 0) this.load(deck, deck.index % deck.urls.length);
    else if (scene === 'complete') this.isCheering = false;
  }

  private start(deck: Deck): void {
    if (!deck.speaker.paused || deck.isStarting || this.isBlocked || this.isAsleep) return;
    deck.isStarting = true;
    deck.speaker.play().catch((error: unknown) => {
      // 読めない曲は error で抜く。鳴らし始める前に止めたときは、次のコマでやり直す
      if ((error as Error).name === 'NotAllowedError') this.isBlocked = true;
    }).finally(() => (deck.isStarting = false));
  }

  /** 聞こえなくなった曲を止める。祝いの曲は、次に流すときに、次の曲にする。 */
  private rest(scene: Scene, deck: Deck): void {
    if (deck.speaker.paused) return;
    deck.speaker.pause();
    if (scene === 'complete') this.load(deck, (deck.index + 1) % deck.urls.length);
    else if (!RESUMES.has(scene)) deck.speaker.currentTime = 0;
  }
}
