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
