import type {
  SuggestOptions,
  SuggestProgress,
  SuggestReason,
  SuggestResult,
  SuggestSensitivity,
  SuggestedFrame,
} from './types';

const MAX_SCAN_WIDTH = 160;
const SEEK_TIMEOUT_MS = 2000;
const MIN_CUT_FLOOR = 0.22;
const SENSITIVITY_K: Record<SuggestSensitivity, number> = {
  low: 2.2,
  medium: 1.5,
  high: 0.9,
};

let nextSuggestId = 1;

export interface FrameAnalysis {
  luma: Uint8Array;
  hist: Float32Array;
  width: number;
  height: number;
  mean: number;
  stdDev: number;
  sharpness: number;
  qualityScore: number;
  rejected: boolean;
}

export interface SampleRecord {
  timestamp: number;
  frameNumber: number;
  analysis: FrameAnalysis;
  blob: Blob;
}

export interface SelectedCandidate {
  timestamp: number;
  frameNumber: number;
  reason: SuggestReason;
  sharpnessScore: number;
  cutDelta: number;
  blob: Blob;
}

export function revokeSuggestions(items: readonly SuggestedFrame[]): void {
  for (const item of items) {
    URL.revokeObjectURL(item.url);
  }
}

function abortError(): DOMException {
  return new DOMException('Scan aborted.', 'AbortError');
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  event: 'seeked' | 'loadedmetadata',
  signal?: AbortSignal,
  timeoutMs = SEEK_TIMEOUT_MS,
  action?: () => void,
): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.reject(abortError());
  }

  return new Promise<boolean>((resolve, reject) => {
    const listenerCtrl = new AbortController();
    let timer = 0;

    const finish = (ok: boolean) => {
      window.clearTimeout(timer);
      listenerCtrl.abort();
      resolve(ok);
    };

    video.addEventListener(event, () => finish(true), { once: true, signal: listenerCtrl.signal });
    video.addEventListener('error', () => finish(false), { once: true, signal: listenerCtrl.signal });
    signal?.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        listenerCtrl.abort();
        reject(abortError());
      },
      { once: true, signal: listenerCtrl.signal },
    );

    timer = window.setTimeout(() => finish(false), timeoutMs);

    try {
      action?.();
    } catch {
      finish(false);
    }
  });
}

export function waitForSeek(
  video: HTMLVideoElement,
  time: number,
  signal?: AbortSignal,
  timeoutMs = SEEK_TIMEOUT_MS,
): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.reject(abortError());
  }

  const safeDuration =
    Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
  const clamped = Math.max(0, Math.min(time, safeDuration));

  if (!video.seeking && Math.abs(video.currentTime - clamped) <= 0.002 && video.readyState >= 2) {
    return Promise.resolve(true);
  }

  return waitForVideoEvent(video, 'seeked', signal, timeoutMs, () => {
    video.currentTime = clamped;
  });
}

export function buildSampleTimestamps(
  duration: number,
  options: Pick<SuggestOptions, 'range' | 'step' | 'playheadTime'>,
): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];

  const start = options.range === 'playhead' ? Math.max(0, options.playheadTime - 30) : 0;
  const end = options.range === 'playhead' ? Math.min(duration, options.playheadTime + 30) : duration;
  if (end <= start) return [];

  // Step slightly before end so decoders land on a decodable frame.
  const maxTime = Math.max(start, end - 0.05);
  const stepSec =
    options.step === 'auto'
      ? Math.max(0.25, (maxTime - start) / 79)
      : Number(options.step);

  if (!Number.isFinite(stepSec) || stepSec <= 0) return [];

  const timestamps: number[] = [];
  for (let t = start; t <= maxTime + 1e-6; t += stepSec) {
    const clamped = Math.min(t, maxTime);
    if (timestamps.length === 0 || clamped - timestamps[timestamps.length - 1] >= 0.04) {
      timestamps.push(clamped);
    }
  }
  return timestamps;
}

export function analyzeFramePixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  ignoreDarkBars: boolean,
): FrameAnalysis {
  const totalPixels = width * height;
  const luma = new Uint8Array(totalPixels);

  for (let i = 0; i < totalPixels; i++) {
    const off = i * 4;
    luma[i] = Math.round(0.299 * rgba[off] + 0.587 * rgba[off + 1] + 0.114 * rgba[off + 2]);
  }

  let yStart = 0;
  let yEnd = height;

  if (ignoreDarkBars && height > 0 && width > 0) {
    const rowMeans = new Float32Array(height);
    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        rowSum += luma[rowOff + x];
      }
      rowMeans[y] = rowSum / width;
    }

    while (yStart < yEnd && rowMeans[yStart] <= 18) yStart++;
    while (yEnd > yStart && rowMeans[yEnd - 1] <= 18) yEnd--;

    if (yEnd - yStart < Math.max(4, Math.floor(height * 0.25))) {
      yStart = 0;
      yEnd = height;
    }
  }

  const hist = new Float32Array(32);
  let sumLuma = 0;
  let sumSqLuma = 0;
  let sumChroma = 0;
  const activeCount = (yEnd - yStart) * width;

  if (activeCount <= 0) {
    return {
      luma,
      hist,
      width,
      height,
      mean: 0,
      stdDev: 0,
      sharpness: 0,
      qualityScore: 0,
      rejected: true,
    };
  }

  for (let y = yStart; y < yEnd; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      const off = idx * 4;
      const val = luma[idx];
      hist[val >> 3] += 1;
      sumLuma += val;
      sumSqLuma += val * val;
      sumChroma += Math.max(rgba[off], rgba[off + 1], rgba[off + 2]) - Math.min(rgba[off], rgba[off + 1], rgba[off + 2]);
    }
  }

  for (let b = 0; b < 32; b++) {
    hist[b] /= activeCount;
  }

  const mean = sumLuma / activeCount;
  const variance = Math.max(0, sumSqLuma / activeCount - mean * mean);
  const stdDev = Math.sqrt(variance);
  const avgChroma = sumChroma / activeCount;
  const rejected = mean < 18 || mean > 242 || stdDev < 12;

  let sumLap = 0;
  let sumSqLap = 0;
  let lapCount = 0;

  for (let y = yStart + 1; y <= yEnd - 2; y++) {
    const rowOff = y * width;
    for (let x = 1; x <= width - 2; x++) {
      const idx = rowOff + x;
      const lap =
        luma[idx - width] +
        luma[idx + width] +
        luma[idx - 1] +
        luma[idx + 1] -
        4 * luma[idx];
      sumLap += lap;
      sumSqLap += lap * lap;
      lapCount++;
    }
  }

  const lapMean = lapCount > 0 ? sumLap / lapCount : 0;
  const lapVar = lapCount > 0 ? Math.max(0, sumSqLap / lapCount - lapMean * lapMean) : 0;
  const lapStd = Math.sqrt(lapVar);
  const sharpness = Math.round(lapStd * 2);

  const midBonus = 1 - Math.abs(mean - 128) / 128;
  const chromaBonus = avgChroma / 255;
  const qualityScore = lapStd * (0.75 + 0.15 * midBonus + 0.10 * chromaBonus);

  return {
    luma,
    hist,
    width,
    height,
    mean,
    stdDev,
    sharpness,
    qualityScore,
    rejected,
  };
}

export function computeCutDelta(prev: FrameAnalysis, curr: FrameAnalysis): number {
  let histDiff = 0;
  for (let i = 0; i < 32; i++) {
    histDiff += Math.abs(prev.hist[i] - curr.hist[i]);
  }
  const histL1 = histDiff / 2;

  if (
    prev.width === curr.width &&
    prev.height === curr.height &&
    prev.luma.length === curr.luma.length &&
    prev.luma.length > 0
  ) {
    let lumaDiff = 0;
    for (let i = 0; i < prev.luma.length; i++) {
      lumaDiff += Math.abs(prev.luma[i] - curr.luma[i]);
    }
    const mad = lumaDiff / (prev.luma.length * 255);
    return 0.55 * histL1 + 0.45 * mad;
  }

  return histL1;
}

const REASON_PRIORITY: Record<SuggestReason, number> = {
  'cut+clean': 3,
  cut: 2,
  clean: 1,
};

export function selectSuggestions(
  samples: readonly SampleRecord[],
  options: Pick<SuggestOptions, 'sensitivity' | 'maxResults'>,
  duration: number,
): SelectedCandidate[] {
  const valid = samples.filter((s) => !s.analysis.rejected);
  if (valid.length === 0) return [];

  const deltas = new Array<number>(valid.length).fill(0);
  for (let i = 1; i < valid.length; i++) {
    deltas[i] = computeCutDelta(valid[i - 1].analysis, valid[i].analysis);
  }

  let meanDelta = 0;
  let stdDevDelta = 0;
  if (deltas.length > 1) {
    const count = deltas.length - 1;
    let sum = 0;
    let sumSq = 0;
    for (let i = 1; i < deltas.length; i++) {
      sum += deltas[i];
      sumSq += deltas[i] * deltas[i];
    }
    meanDelta = sum / count;
    stdDevDelta = Math.sqrt(Math.max(0, sumSq / count - meanDelta * meanDelta));
  }

  // Cap adaptive threshold so dense short montages still detect hard cuts.
  const threshold = Math.min(
    0.55,
    Math.max(MIN_CUT_FLOOR, meanDelta + SENSITIVITY_K[options.sensitivity] * stdDevDelta),
  );

  const cutIndices: number[] = [];
  for (let i = 1; i < valid.length; i++) {
    if (deltas[i] >= threshold) {
      cutIndices.push(i);
    }
  }

  const sortedQuality = valid.map((s) => s.analysis.qualityScore).sort((a, b) => a - b);
  const mid = Math.floor(sortedQuality.length / 2);
  const medianQuality =
    sortedQuality.length % 2 === 0
      ? (sortedQuality[mid - 1] + sortedQuality[mid]) / 2
      : sortedQuality[mid];

  const segmentBounds: Array<[number, number]> = [];
  let prevStart = 0;
  for (const idx of cutIndices) {
    segmentBounds.push([prevStart, idx]);
    prevStart = idx;
  }
  segmentBounds.push([prevStart, valid.length]);

  interface PoolCandidate {
    sample: SampleRecord;
    reason: SuggestReason;
    cutDelta: number;
  }

  const pool: PoolCandidate[] = [];

  for (const [segStart, segEnd] of segmentBounds) {
    const segLen = segEnd - segStart;
    if (segLen <= 0) continue;

    if (segStart > 0 && deltas[segStart] >= threshold) {
      const first = valid[segStart];
      let picked = first;
      if (segLen >= 2) {
        let bestAfter = valid[segStart + 1];
        for (let i = segStart + 2; i < segEnd; i++) {
          if (valid[i].analysis.qualityScore > bestAfter.analysis.qualityScore) {
            bestAfter = valid[i];
          }
        }
        // Prefer postcut clean frame unless the immediate cut frame is markedly sharper.
        if (bestAfter.analysis.qualityScore >= 0.65 * first.analysis.qualityScore) {
          picked = bestAfter;
        }
      }
      const reason: SuggestReason =
        picked.analysis.qualityScore >= medianQuality ? 'cut+clean' : 'cut';
      pool.push({ sample: picked, reason, cutDelta: deltas[segStart] });
    } else {
      const segStartTs = valid[segStart].timestamp;
      const segEndTs = valid[segEnd - 1].timestamp;
      const windowSpan = Math.max(2, duration / Math.max(1, options.maxResults));
      const targetWindows = Math.min(
        options.maxResults,
        Math.max(1, Math.ceil((segEndTs - segStartTs) / windowSpan)),
      );
      const numWindows = Math.min(segLen, targetWindows);

      for (let w = 0; w < numWindows; w++) {
        const wStart = segStart + Math.floor((w * segLen) / numWindows);
        const wEnd = segStart + Math.floor(((w + 1) * segLen) / numWindows);
        let bestIdx = wStart;
        for (let i = wStart + 1; i < wEnd; i++) {
          if (valid[i].analysis.qualityScore > valid[bestIdx].analysis.qualityScore) {
            bestIdx = i;
          }
        }
        pool.push({
          sample: valid[bestIdx],
          reason: 'clean',
          cutDelta: deltas[bestIdx],
        });
      }
    }
  }

  const minGap = duration < 10 ? 0.5 : 2.0;
  pool.sort((a, b) => {
    const pDiff = REASON_PRIORITY[b.reason] - REASON_PRIORITY[a.reason];
    if (pDiff !== 0) return pDiff;
    return b.sample.analysis.qualityScore - a.sample.analysis.qualityScore;
  });

  const kept: PoolCandidate[] = [];
  for (const candidate of pool) {
    if (kept.length >= options.maxResults) break;
    const tooClose = kept.some(
      (existing) => Math.abs(existing.sample.timestamp - candidate.sample.timestamp) < minGap,
    );
    if (!tooClose) {
      kept.push(candidate);
    }
  }

  kept.sort((a, b) => a.sample.timestamp - b.sample.timestamp);

  return kept.map((c) => ({
    timestamp: c.sample.timestamp,
    frameNumber: c.sample.frameNumber,
    reason: c.reason,
    sharpnessScore: c.sample.analysis.sharpness,
    cutDelta: c.cutDelta,
    blob: c.sample.blob,
  }));
}

async function waitForMetadata(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  if (video.readyState >= 1) return;
  const ok = await waitForVideoEvent(video, 'loadedmetadata', signal, 5000);
  if (!ok) {
    throw new Error('Frame suggestions require a seekable video file.');
  }
}

export async function scanVideoForSuggestions(
  sourceUrl: string,
  options: SuggestOptions,
  onProgress: (p: SuggestProgress) => void,
  signal: AbortSignal,
): Promise<SuggestResult> {
  if (!sourceUrl) {
    throw new Error('Frame suggestions require a loaded video file.');
  }

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = sourceUrl;

  try {
    await waitForMetadata(video, signal);

    if (
      !Number.isFinite(video.duration) ||
      video.duration <= 0 ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      throw new Error('Frame suggestions require a seekable video file.');
    }

    const timestamps = buildSampleTimestamps(video.duration, options);
    if (timestamps.length === 0) {
      throw new Error('Frame suggestions require a seekable video file.');
    }

    const targetWidth = Math.max(1, Math.min(MAX_SCAN_WIDTH, video.videoWidth));
    const targetHeight = Math.max(
      1,
      Math.round((video.videoHeight / video.videoWidth) * targetWidth),
    );

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable.');
    }

    const samples: SampleRecord[] = [];

    for (let i = 0; i < timestamps.length; i++) {
      if (signal.aborted) {
        throw abortError();
      }
      const ts = timestamps[i];
      const ok = await waitForSeek(video, ts, signal, SEEK_TIMEOUT_MS);
      onProgress({ done: i + 1, total: timestamps.length });
      if (!ok) continue;

      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
      const analysis = analyzeFramePixels(
        imageData.data,
        targetWidth,
        targetHeight,
        options.ignoreDarkBars,
      );
      if (analysis.rejected) continue;

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.8),
      );
      if (!blob) continue;

      samples.push({
        timestamp: ts,
        frameNumber: Math.max(0, Math.floor(ts * options.fps + 1e-3)),
        analysis,
        blob,
      });
    }

    const winners = selectSuggestions(samples, options, video.duration);
    const suggestions: SuggestedFrame[] = winners.map((w) => ({
      id: String(nextSuggestId++),
      timestamp: w.timestamp,
      frameNumber: w.frameNumber,
      reason: w.reason,
      sharpnessScore: w.sharpnessScore,
      cutDelta: w.cutDelta,
      blob: w.blob,
      url: URL.createObjectURL(w.blob),
    }));

    let cutsCount = 0;
    let cleanCount = 0;
    for (const s of suggestions) {
      if (s.reason === 'cut' || s.reason === 'cut+clean') cutsCount++;
      else cleanCount++;
    }

    return {
      suggestions,
      cutsCount,
      cleanCount,
      scannedCount: timestamps.length,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}
