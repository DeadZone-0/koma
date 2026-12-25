import type { CapturedFrame } from './types';

export const MAX_FRAMES = 12;

const canvas = document.createElement('canvas');

export async function captureVideoFrame(
  video: HTMLVideoElement,
): Promise<{ blob: Blob; width: number; height: number }> {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error('Video frame is not ready.');
  }

  const width = video.videoWidth;
  const height = video.videoHeight;

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context.');
  }

  // Clear first so transparent WebM frames preserve alpha.
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(video, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) {
        resolve(result);
      } else {
        reject(new Error('Failed to encode PNG frame.'));
      }
    }, 'image/png');
  });

  return { blob, width, height };
}

export function buildFrameFilename(videoName: string, frameNumber: number): string {
  const stripped = videoName.trim().replace(/\.[^.]+$/, '').trim();
  const base = stripped.replace(/[\\/:*?"<>|]+/g, '_') || 'frame';
  return `${base}_f${frameNumber}.png`;
}

export function triggerDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  triggerDownload(url, filename);
  // Delay revocation so Firefox/Safari finish initiating the download.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class FrameTray {
  private frames: CapturedFrame[] = [];
  private selectedId: string | null = null;
  private pendingCount = 0;
  private nextId = 1;
  private onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  getFrames(): readonly CapturedFrame[] {
    return this.frames;
  }

  getSelected(): CapturedFrame | null {
    if (this.selectedId === null) return null;
    return this.frames.find((frame) => frame.id === this.selectedId) ?? null;
  }

  isFull(): boolean {
    return this.frames.length + this.pendingCount >= MAX_FRAMES;
  }

  async capture(
    video: HTMLVideoElement,
    timestamp: number,
    frameNumber: number,
  ): Promise<CapturedFrame> {
    if (this.isFull()) {
      throw new Error(`Tray full (${MAX_FRAMES}/${MAX_FRAMES}). Remove a frame or clear the tray.`);
    }

    this.pendingCount++;
    try {
      const { blob, width, height } = await captureVideoFrame(video);
      const url = URL.createObjectURL(blob);
      const entry: CapturedFrame = {
        id: String(this.nextId++),
        blob,
        url,
        timestamp,
        frameNumber,
        width,
        height,
        note: '',
      };
      this.frames.push(entry);
      this.onChange();
      return entry;
    } finally {
      this.pendingCount--;
    }
  }

  remove(id: string): void {
    const index = this.frames.findIndex((frame) => frame.id === id);
    if (index === -1) return;
    const [removed] = this.frames.splice(index, 1);
    URL.revokeObjectURL(removed.url);
    if (this.selectedId === id) {
      this.selectedId = null;
    }
    this.onChange();
  }

  move(id: string, delta: -1 | 1): void {
    const index = this.frames.findIndex((frame) => frame.id === id);
    if (index === -1) return;
    const target = index + delta;
    if (target < 0 || target >= this.frames.length) return;
    [this.frames[index], this.frames[target]] = [this.frames[target], this.frames[index]];
    this.onChange();
  }

  select(id: string): void {
    if (!this.frames.some((frame) => frame.id === id)) return;
    this.selectedId = id;
    this.onChange();
  }

  setNote(id: string, note: string): void {
    const frame = this.frames.find((item) => item.id === id);
    if (frame) {
      frame.note = note;
    }
  }

  clear(): void {
    for (const frame of this.frames) {
      URL.revokeObjectURL(frame.url);
    }
    this.frames = [];
    this.selectedId = null;
    this.onChange();
  }
}
