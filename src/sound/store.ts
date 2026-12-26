// 音量を、街の続きとは別にしまう。「最初から」を選んでも、音量は変わらない。

import type { Loudness, SoundStore, Spot } from './bgm.ts';
import { SCENES } from './tracks.ts';

const KEY = 'okaeri.sound';
const SPOT = 'okaeri.bgm';

function readFrom(storage: () => Storage, key: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(storage().getItem(key) ?? 'null');
    return typeof value === 'object' ? (value as Record<string, unknown> | null) : null;
  } catch {
    return null;
  }
}

function writeTo(storage: () => Storage, key: string, value: unknown): void {
  try {
    storage().setItem(key, JSON.stringify(value));
  } catch {
    // しまえなくても、開いている間はそのまま使える
  }
}

const isPart = (value: unknown, most = Infinity): value is number => typeof value === 'number' && value >= 0 && value <= most;

export const soundStore: SoundStore = {
  read(): Loudness | null {
    const kept = readFrom(() => localStorage, KEY);
    return kept && isPart(kept.volume, 1) ? { volume: kept.volume, isMuted: kept.isMuted === true } : null;
  },
  write: (loudness) => writeTo(() => localStorage, KEY, loudness),
  takeSpot(): Spot | null {
    const kept = readFrom(() => sessionStorage, SPOT);
    if (!kept) return null;
    writeTo(() => sessionStorage, SPOT, null);
    const { scene, index, seconds, at } = kept;
    const own = SCENES.find((one) => one === scene);
    return own && isPart(index) && isPart(seconds) && isPart(at) ? { scene: own, index, seconds, at } : null;
  },
  leaveSpot: (spot) => writeTo(() => sessionStorage, SPOT, spot),
};
