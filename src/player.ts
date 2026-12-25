import type { PlayerCallbacks } from './types';

export function formatTime(seconds: number, includeHours: boolean): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);

  if (includeHours) {
    const min = totalMin % 60;
    const hr = Math.floor(totalMin / 60);
    return `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  }

  return `${String(totalMin).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export class VideoPlayer {
  private readonly video: HTMLVideoElement;
  private readonly callbacks: PlayerCallbacks;
  private readonly hasFrameCallback: boolean;
  private objectUrl: string | null = null;
  private fileName = '';
  private fps: number;
  public ready = false;
  private lastTime = 0;
  private frameCbId: number | null = null;

  constructor(video: HTMLVideoElement, fps: number, callbacks: PlayerCallbacks = {}) {
    this.video = video;
    this.fps = fps;
    this.callbacks = callbacks;
    this.hasFrameCallback = typeof video.requestVideoFrameCallback === 'function';

    this.video.addEventListener('loadedmetadata', this.onLoadedMetadata);
    this.video.addEventListener('error', this.onVideoError);
    this.video.addEventListener('play', this.onPlaybackEvent);
    this.video.addEventListener('pause', this.onPlaybackEvent);
    this.video.addEventListener('ended', this.onPlaybackEvent);
    this.video.addEventListener('seeked', this.onSeekOrTime);

    if (!this.hasFrameCallback) {
      this.video.addEventListener('timeupdate', this.onSeekOrTime);
    }
  }

  load(file: File): void {
    const isMkv = file.type === 'video/x-matroska' || /\.mkv$/i.test(file.name);
    if (isMkv) {
      this.callbacks.onError?.(
        'Matroska (.mkv) containers are typically unsupported in browsers. Convert to MP4 (H.264) or WebM.',
      );
      return;
    }

    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);
    if (!isVideo) {
      this.callbacks.onError?.('Unsupported file type. Select an MP4 (H.264), WebM, or MOV file.');
      return;
    }

    this.cancelFrameCallback();
    if (this.objectUrl !== null) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }

    this.ready = false;
    this.lastTime = 0;
    this.fileName = file.name;
    const url = URL.createObjectURL(file);
    this.objectUrl = url;
    this.video.src = url;
    this.video.load();
  }

  setFps(fps: number): void {
    if (!Number.isFinite(fps) || fps <= 0) return;
    this.fps = fps;
    if (this.ready) {
      this.emitState(this.lastTime);
    }
  }

  togglePlay(): void {
    if (!this.ready) return;
    if (this.video.paused || this.video.ended) {
      this.video.play().catch(() => {});
    } else {
      this.video.pause();
    }
  }

  step(delta: number): void {
    if (!this.ready) return;
    if (!this.video.paused) {
      this.video.pause();
    }

    const duration = this.safeDuration();
    const currentFrame = this.frameFromTime(this.lastTime);
    const targetFrame = Math.max(0, Math.min(this.maxFrame(), currentFrame + delta));
    // Nudge slightly inside the frame boundary so decoders do not snap to the previous frame.
    const targetTime =
      targetFrame === 0 ? 0 : Math.min(duration, targetFrame / this.fps + 0.01 / this.fps);

    this.video.currentTime = targetTime;
    this.lastTime = targetTime;
    this.emitState(targetTime);
  }

  seek(time: number): void {
    if (!this.ready) return;
    const duration = this.safeDuration();
    const clamped = Math.max(0, Math.min(duration, Number.isFinite(time) ? time : 0));
    this.video.currentTime = clamped;
    this.lastTime = clamped;
    this.emitState(clamped);
  }

  destroy(): void {
    this.cancelFrameCallback();
    this.video.removeEventListener('loadedmetadata', this.onLoadedMetadata);
    this.video.removeEventListener('error', this.onVideoError);
    this.video.removeEventListener('play', this.onPlaybackEvent);
    this.video.removeEventListener('pause', this.onPlaybackEvent);
    this.video.removeEventListener('ended', this.onPlaybackEvent);
    this.video.removeEventListener('seeked', this.onSeekOrTime);

    if (!this.hasFrameCallback) {
      this.video.removeEventListener('timeupdate', this.onSeekOrTime);
    }

    if (this.objectUrl !== null) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }

    this.fileName = '';
    this.ready = false;
    this.video.removeAttribute('src');
  }

  private safeDuration(): number {
    const d = this.video.duration;
    return Number.isFinite(d) && d > 0 ? d : 0;
  }

  private frameFromTime(time: number): number {
    return Math.max(0, Math.floor(time * this.fps + 1e-3));
  }

  private maxFrame(): number {
    return Math.max(0, Math.floor(this.safeDuration() * this.fps + 1e-3));
  }

  private emitState(time: number): void {
    const clamped = Math.max(0, Number.isFinite(time) ? time : 0);
    this.callbacks.onState?.({
      frame: this.frameFromTime(clamped),
      time: clamped,
      paused: this.video.paused || this.video.ended,
    });
  }

  private startFrameCallback(): void {
    if (!this.hasFrameCallback) return;
    this.cancelFrameCallback();
    this.frameCbId = this.video.requestVideoFrameCallback(this.onVideoFrame);
  }

  private cancelFrameCallback(): void {
    if (this.frameCbId !== null && typeof this.video.cancelVideoFrameCallback === 'function') {
      this.video.cancelVideoFrameCallback(this.frameCbId);
    }
    this.frameCbId = null;
  }

  private readonly onVideoFrame = (_now: DOMHighResTimeStamp, metadata: VideoFrameCallbackMetadata): void => {
    this.lastTime = metadata.mediaTime;
    this.emitState(this.lastTime);
    if (this.ready) {
      this.frameCbId = this.video.requestVideoFrameCallback(this.onVideoFrame);
    }
  };

  private readonly onLoadedMetadata = (): void => {
    if (this.video.videoWidth === 0 || this.video.videoHeight === 0) {
      this.ready = false;
      this.cancelFrameCallback();
      this.callbacks.onError?.(
        'No decodable video track found (often HEVC/H.265 or an unsupported codec). Convert to MP4 (H.264) or WebM.',
      );
      return;
    }

    this.ready = true;
    this.lastTime = 0;
    const duration = this.safeDuration();
    this.callbacks.onLoad?.({
      name: this.fileName,
      width: this.video.videoWidth,
      height: this.video.videoHeight,
      duration,
    });
    this.startFrameCallback();
    this.emitState(0);
  };

  private readonly onVideoError = (): void => {
    this.ready = false;
    this.cancelFrameCallback();

    const code = this.video.error?.code;
    let message: string;
    switch (code) {
      case MediaError.MEDIA_ERR_ABORTED:
        message = 'Video load was aborted.';
        break;
      case MediaError.MEDIA_ERR_NETWORK:
        message = 'Error reading video data from the selected file.';
        break;
      case MediaError.MEDIA_ERR_DECODE:
        message =
          'Browser could not decode this video stream (often HEVC/H.265, AV1, or an unsupported codec). Re-encode to MP4 (H.264) or WebM.';
        break;
      case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
        if (/\.(mp4|mov|m4v)$/i.test(this.fileName)) {
          message =
            'Unsupported container or codec (common with HEVC/H.265, ProRes, or 10-bit files). Re-encode to MP4 (H.264, 8-bit yuv420p) or WebM.';
        } else {
          message = 'Source format or codec is not supported by this browser. Try MP4 (H.264) or WebM.';
        }
        break;
      default:
        message = 'Failed to decode video file. Try MP4 (H.264) or WebM.';
        break;
    }

    this.callbacks.onError?.(message);
  };

  private readonly onPlaybackEvent = (): void => {
    if (!this.ready) return;
    this.emitState(this.lastTime);
  };

  private readonly onSeekOrTime = (): void => {
    if (!this.ready) return;
    this.lastTime = this.video.currentTime;
    this.emitState(this.lastTime);
  };
}
