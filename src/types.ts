export interface VideoMeta {
  name: string;
  width: number;
  height: number;
  duration: number;
}

export interface PlaybackState {
  frame: number;
  time: number;
  paused: boolean;
}

export interface PlayerCallbacks {
  onLoad?: (meta: VideoMeta) => void;
  onState?: (state: PlaybackState) => void;
  onError?: (message: string) => void;
}

export interface CapturedFrame {
  id: string;
  blob: Blob;
  url: string;
  timestamp: number;
  frameNumber: number;
  width: number;
  height: number;
  note: string;
}

export interface PaletteSwatch {
  id: string;
  hex: string;
  rgb: [number, number, number];
  hsl: [number, number, number];
  percent: number;
  locked: boolean;
}
