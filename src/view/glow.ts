// 中心から外へ薄くなる、丸い光の絵。

import { Texture } from 'pixi.js';

let texture: Texture | null = null;

export function glowTexture(): Texture {
  if (texture) return texture;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  const light = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  light.addColorStop(0, 'rgb(255 206 140 / 0.5)');
  light.addColorStop(0.35, 'rgb(255 190 118 / 0.18)');
  light.addColorStop(1, 'rgb(255 180 100 / 0)');
  context.fillStyle = light;
  context.fillRect(0, 0, size, size);
  texture = Texture.from(canvas);
  return texture;
}
