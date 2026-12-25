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

export type SheetLayout = 'single' | 'grid2x2' | 'strip';
export type SheetBg = '#FFFFFF' | '#1E1E1E' | '#000000';
export type PaletteExportFormat = 'gpl' | 'json' | 'css';

export interface SheetOptions {
  layout: SheetLayout;
  title: string;
  bg: SheetBg;
  width: 1920 | 2560 | 3840;
  showHex: boolean;
  showMeta: boolean;
  showNotes: boolean;
}

export type SuggestRange = 'full' | 'playhead';
export type SuggestStep = 'auto' | '0.5' | '1' | '2';
export type SuggestSensitivity = 'low' | 'medium' | 'high';
export type SuggestReason = 'cut' | 'clean' | 'cut+clean';
export type SuggestFilter = 'all' | 'cut' | 'clean';

export interface SuggestOptions {
  range: SuggestRange;
  step: SuggestStep;
  sensitivity: SuggestSensitivity;
  maxResults: number;
  ignoreDarkBars: boolean;
  fps: number;
  playheadTime: number;
}

export interface SuggestedFrame {
  id: string;
  timestamp: number;
  frameNumber: number;
  reason: SuggestReason;
  sharpnessScore: number;
  cutDelta: number;
  blob: Blob;
  url: string;
}

export interface SuggestProgress {
  done: number;
  total: number;
}

export interface SuggestResult {
  suggestions: SuggestedFrame[];
  cutsCount: number;
  cleanCount: number;
  scannedCount: number;
}
