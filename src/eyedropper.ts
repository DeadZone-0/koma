import { rgbToHex } from './palette';
import type { CapturedFrame } from './types';

export interface SampledPixel {
  x: number;
  y: number;
  rgb: [number, number, number];
  hex: string;
}

export interface EyedropperCallbacks {
  onHover: (pixel: SampledPixel | null) => void;
  onPick: (pixel: SampledPixel) => void;
}

export class CanvasEyedropper {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: EyedropperCallbacks;
  private hasImage = false;
  private loadToken = 0;

  private readonly handlePointerMove = (e: PointerEvent): void => {
    this.callbacks.onHover(this.sampleEvent(e));
  };

  private readonly handlePointerLeave = (): void => {
    this.callbacks.onHover(null);
  };

  private readonly handleClick = (e: MouseEvent): void => {
    const pixel = this.sampleEvent(e);
    if (pixel) {
      this.callbacks.onPick(pixel);
    }
  };

  constructor(canvas: HTMLCanvasElement, callbacks: EyedropperCallbacks) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not acquire 2D context for eyedropper canvas.');
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.callbacks = callbacks;

    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.addEventListener('click', this.handleClick);
  }

  async setFrame(frame: CapturedFrame | null): Promise<boolean> {
    const token = ++this.loadToken;

    if (!frame) {
      this.hasImage = false;
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.callbacks.onHover(null);
      return false;
    }

    const bitmap = await createImageBitmap(frame.blob);
    if (token !== this.loadToken) {
      bitmap.close();
      return false;
    }

    this.canvas.width = frame.width;
    this.canvas.height = frame.height;
    this.ctx.clearRect(0, 0, frame.width, frame.height);
    this.ctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    this.hasImage = true;
    return true;
  }

  private sampleEvent(e: PointerEvent | MouseEvent): SampledPixel | null {
    if (!this.hasImage || this.canvas.width === 0 || this.canvas.height === 0) {
      return null;
    }

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return null;
    }

    const x = Math.min(
      this.canvas.width - 1,
      Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * this.canvas.width)),
    );
    const y = Math.min(
      this.canvas.height - 1,
      Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * this.canvas.height)),
    );

    const d = this.ctx.getImageData(x, y, 1, 1).data;
    return {
      x,
      y,
      rgb: [d[0], d[1], d[2]],
      hex: rgbToHex(d[0], d[1], d[2]),
    };
  }

  destroy(): void {
    this.loadToken++;
    this.hasImage = false;
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('click', this.handleClick);
  }
}
