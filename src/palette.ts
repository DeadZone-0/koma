import type { PaletteSwatch } from './types';

type RgbPixel = [number, number, number];

let nextSwatchId = 1;
let sampleCanvas: HTMLCanvasElement | null = null;
let sampleCtx: CanvasRenderingContext2D | null = null;

function clampByte(n: number): number {
  return Math.min(255, Math.max(0, Math.round(n)));
}

function getSampleContext(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas');
    sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!sampleCtx) {
    throw new Error('Could not acquire 2D context for palette extraction.');
  }
  return { canvas: sampleCanvas, ctx: sampleCtx };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return [0, 0, Math.round(l * 100)];
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h /= 6;

  return [Math.round(h * 360) % 360, Math.round(s * 100), Math.round(l * 100)];
}

export function createSwatch(
  rgb: [number, number, number],
  percent: number,
  locked = false,
): PaletteSwatch {
  const clamped: [number, number, number] = [
    clampByte(rgb[0]),
    clampByte(rgb[1]),
    clampByte(rgb[2]),
  ];
  return {
    id: `swatch-${nextSwatchId++}`,
    hex: rgbToHex(clamped[0], clamped[1], clamped[2]),
    rgb: clamped,
    hsl: rgbToHsl(clamped[0], clamped[1], clamped[2]),
    percent,
    locked,
  };
}

export interface ExtractOptions {
  count: number;
  ignoreNearBlack: boolean;
}

function getBucketRangeInfo(bucket: RgbPixel[]): { channel: 0 | 1 | 2; maxRange: number } {
  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  let minB = 255;
  let maxB = 0;

  for (const [r, g, b] of bucket) {
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    if (g < minG) minG = g;
    if (g > maxG) maxG = g;
    if (b < minB) minB = b;
    if (b > maxB) maxB = b;
  }

  const rRange = maxR - minR;
  const gRange = maxG - minG;
  const bRange = maxB - minB;

  if (rRange >= gRange && rRange >= bRange) {
    return { channel: 0, maxRange: rRange };
  }
  if (gRange >= rRange && gRange >= bRange) {
    return { channel: 1, maxRange: gRange };
  }
  return { channel: 2, maxRange: bRange };
}

export function extractPalette(source: HTMLCanvasElement, options: ExtractOptions): PaletteSwatch[] {
  if (source.width === 0 || source.height === 0) {
    return [];
  }

  const count = Math.min(8, Math.max(1, Math.round(options.count)));
  const scale = Math.min(1, 200 / source.width);
  const dw = Math.max(1, Math.round(source.width * scale));
  const dh = Math.max(1, Math.round(source.height * scale));

  const { canvas, ctx } = getSampleContext();
  canvas.width = dw;
  canvas.height = dh;
  ctx.clearRect(0, 0, dw, dh);
  ctx.drawImage(source, 0, 0, dw, dh);

  const data = ctx.getImageData(0, 0, dw, dh).data;
  const pixels: RgbPixel[] = [];

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (options.ignoreNearBlack && r <= 18 && g <= 18 && b <= 18) continue;

    pixels.push([r, g, b]);
  }

  if (pixels.length === 0) {
    return [];
  }

  const buckets: RgbPixel[][] = [pixels];

  while (buckets.length < count) {
    let bestIdx = -1;
    let bestScore = -1;
    let bestChannel: 0 | 1 | 2 = 0;

    for (let i = 0; i < buckets.length; i++) {
      const bucket = buckets[i];
      if (bucket.length <= 1) continue;
      const { channel, maxRange } = getBucketRangeInfo(bucket);
      if (maxRange === 0) continue;
      const score = maxRange * Math.sqrt(bucket.length);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
        bestChannel = channel;
      }
    }

    if (bestIdx === -1) break;

    const target = buckets.splice(bestIdx, 1)[0];
    target.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = Math.floor(target.length / 2);
    buckets.push(target.slice(0, mid), target.slice(mid));
  }

  const total = pixels.length;
  const swatches = buckets.map((bucket) => {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (const [r, g, b] of bucket) {
      sumR += r;
      sumG += g;
      sumB += b;
    }
    const len = bucket.length;
    const meanRgb: [number, number, number] = [
      clampByte(sumR / len),
      clampByte(sumG / len),
      clampByte(sumB / len),
    ];
    const percent = Math.round((len / total) * 1000) / 10;
    return createSwatch(meanRgb, percent, false);
  });

  swatches.sort((a, b) => b.percent - a.percent);
  return swatches;
}
