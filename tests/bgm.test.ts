import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bgm, type Loudness, type SoundStore, type Speaker, type Spot } from '../src/sound/bgm.ts';
import { sortTracks, type Scene } from '../src/sound/tracks.ts';

/** 音を出さない、試し用のスピーカー */
class FakeSpeaker {
  src = '';
  volume = 1;
  loop = false;
  currentTime = 0;
  paused = true;
  plays = 0;
  static refuses = false;
  private readonly heard = new Map<string, () => void>();
  addEventListener(type: string, listener: () => void) {
    this.heard.set(type, listener);
  }
  async play() {
    this.plays++;
    if (FakeSpeaker.refuses) throw Object.assign(new Error('押すまで鳴らせない'), { name: 'NotAllowedError' });
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
  end() {
    this.paused = true;
    this.heard.get('ended')!();
  }
  fail() {
    this.heard.get('error')!();
  }
}

const ALL = { night: ['night.mp3'], puzzle: ['puzzle.mp3'], train: ['train.mp3'], complete: ['complete.mp3'] };

function setUp(files: Partial<Record<Scene, string[]>> = ALL, kept: { loudness?: Loudness; spot?: Spot } = {}) {
  const speakers: FakeSpeaker[] = [];
  const written: Loudness[] = [];
  const spots: Spot[] = [];
  const store: SoundStore = { read: () => kept.loudness ?? null, write: (one) => written.push(one), takeSpot: () => kept.spot ?? null, leaveSpot: (one) => spots.push(one) };
  const bgm = new Bgm({ of: { night: [], puzzle: [], train: [], complete: [], ...files }, strays: [] }, store, () => {
    const speaker = new FakeSpeaker();
    speakers.push(speaker);
    return speaker as unknown as Speaker;
  });
  const run = async (scene: Scene, seconds = 3) => {
    for (let passed = 0; passed < seconds; passed += 0.1) {
      bgm.update(0.1, scene);
      await Promise.resolve().then(() => {}).then(() => {}).then(() => {});
    }
  };
  /** 鳴っている曲 */
  const heard = () => speakers.filter(({ paused, volume }) => !paused && volume > 0).map(({ src }) => src);
  return { bgm, run, heard, written, spots, speakers, at: (src: string) => speakers.find((one) => one.src === src)! };
}

afterEach(() => {
  FakeSpeaker.refuses = false;
  vi.restoreAllMocks();
});

describe('曲の振り分け', () => {
  it('名前と番号で、場面ごとに順に並べる', () => {
    const { of, strays } = sortTracks({ '/bgm/night-10.mp3': 'c', '/bgm/night-2.mp3': 'b', '/bgm/Night.MP3': 'a', '/bgm/train.ogg': 't', '/bgm/夜の街.mp3': 'x', '/bgm/nightmare.mp3': 'y' });
    expect(of).toEqual({ night: ['a', 'b', 'c'], puzzle: [], train: ['t'], complete: [] });
    expect(strays).toEqual(['夜の街.mp3', 'nightmare.mp3']);
  });
});

describe('場面の切り替え', () => {
  it('場面が変わると、次の曲へ移り、前の曲は止まる', async () => {
    const { run, heard } = setUp();
    await run('night');
    expect(heard()).toEqual(['night.mp3']);
    await run('puzzle', 0.5);
    expect(heard()).toEqual(['night.mp3', 'puzzle.mp3']);
    await run('puzzle');
    expect(heard()).toEqual(['puzzle.mp3']);
  });

  it('街の曲は続きから、列車の曲は頭から流す', async () => {
    const { run, at } = setUp();
    await run('night');
    at('night.mp3').currentTime = 42;
    await run('train');
    at('train.mp3').currentTime = 20;
    await run('night');
    expect(at('night.mp3').currentTime).toBe(42);
    expect(at('train.mp3').currentTime).toBe(0);
  });

  it('曲のない場面では、街の曲を切らずに続ける', async () => {
    const { run, heard, speakers } = setUp({ night: ['night.mp3'] });
    await run('night');
    await run('puzzle');
    await run('train');
    expect(heard()).toEqual(['night.mp3']);
    expect(speakers).toHaveLength(1);
    expect(speakers[0]!.plays).toBe(1);
  });

  it('曲が1つもなければ、何も鳴らさない', async () => {
    const { bgm, run, speakers } = setUp({});
    bgm.cheer();
    await run('night');
    expect(bgm.hasTracks).toBe(false);
    expect(speakers).toHaveLength(0);
  });

  it('祝いの曲は1度だけ流れて、街の曲へ戻る。修理を始めると、そこで終わる', async () => {
    const { bgm, run, heard, at } = setUp();
    await run('night');
    bgm.cheer();
    await run('night');
    expect(heard()).toEqual(['complete.mp3']);
    expect(at('complete.mp3').loop).toBe(false);
    at('complete.mp3').end();
    await run('night');
    expect(heard()).toEqual(['night.mp3']);
    bgm.cheer();
    await run('night');
    await run('puzzle');
    await run('night');
    expect(heard()).toEqual(['night.mp3']);
  });

  it('1曲ならくり返し、2曲あれば順に流す', async () => {
    const one = setUp();
    await one.run('night');
    expect(one.at('night.mp3').loop).toBe(true);
    const two = setUp({ night: ['a.mp3', 'b.mp3'] });
    await two.run('night');
    const [speaker] = two.speakers;
    expect(speaker!.loop).toBe(false);
    speaker!.end();
    await two.run('night');
    expect(two.heard()).toEqual(['b.mp3']);
    speaker!.end();
    await two.run('night');
    expect(two.heard()).toEqual(['a.mp3']);
  });

  it('読めない曲は抜いて、残りの曲を流す', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { run, heard, at } = setUp({ night: ['night.mp3'], puzzle: ['broken.mp3'] });
    await run('night');
    await run('puzzle', 0.3);
    at('broken.mp3').fail();
    await run('puzzle');
    expect(heard()).toEqual(['night.mp3']);
  });
});

describe('音量', () => {
  it('変えた音量を残し、次に開いたときに使う', async () => {
    const { bgm, run, at, written } = setUp();
    await run('night');
    bgm.setVolume(0.8);
    expect(at('night.mp3').volume).toBeCloseTo(0.64);
    expect(written.at(-1)).toEqual({ volume: 0.8, isMuted: false });
    expect(setUp(ALL, { loudness: { volume: 0.8, isMuted: true } }).bgm).toMatchObject({ volume: 0.8, isMuted: true });
  });

  it('消すとすぐ聞こえなくなり、つまみを動かすと、また鳴る', async () => {
    const { bgm, run, heard } = setUp();
    await run('night');
    bgm.setMuted(true);
    expect(heard()).toEqual([]);
    await run('night');
    bgm.setVolume(0.3);
    await run('night');
    expect(heard()).toEqual(['night.mp3']);
  });
});

describe('ブラウザーの決まり', () => {
  it('押すまで鳴らせないときは、押されたあとに鳴らし直す', async () => {
    FakeSpeaker.refuses = true;
    const { bgm, run, heard, at } = setUp();
    await run('night');
    expect(at('night.mp3').plays).toBe(1);
    FakeSpeaker.refuses = false;
    bgm.touch();
    await run('night');
    expect(heard()).toEqual(['night.mp3']);
  });

  it('ほかのタブを見ている間は止まる', async () => {
    const { bgm, run, heard } = setUp();
    await run('night');
    bgm.sleep(true);
    await run('night');
    expect(heard()).toEqual([]);
    bgm.sleep(false);
    await run('night');
    expect(heard()).toEqual(['night.mp3']);
  });

  it('街を移ると、曲の続きから流れる', async () => {
    const { bgm, run, at, spots } = setUp();
    await run('train');
    at('train.mp3').currentTime = 12;
    bgm.leave();
    const next = setUp(ALL, { spot: spots[0]! });
    await next.run('train');
    expect(next.at('train.mp3').currentTime).toBe(12);
    expect(setUp(ALL, { spot: { ...spots[0]!, at: Date.now() - 60_000 } }).speakers).toHaveLength(0);
  });
});
