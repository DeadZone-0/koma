import { VideoPlayer, formatTime } from './player';
import {
  MAX_FRAMES,
  FrameTray,
  buildFrameFilename,
  captureVideoFrame,
  downloadBlob,
  triggerDownload,
} from './capture';
import { createSwatch, extractPalette } from './palette';
import { CanvasEyedropper } from './eyedropper';
import {
  buildPaletteFilename,
  buildSheetFilename,
  exportCanvasPng,
  formatPaletteExport,
  renderSheet,
} from './sheet';
import { revokeSuggestions, scanVideoForSuggestions, waitForSeek } from './suggest';
import type {
  CapturedFrame,
  PaletteExportFormat,
  PaletteSwatch,
  SheetBg,
  SheetLayout,
  SheetOptions,
  SuggestFilter,
  SuggestRange,
  SuggestSensitivity,
  SuggestStep,
  SuggestedFrame,
  VideoMeta,
} from './types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element: #${id}`);
  return el as T;
}

const statusText = byId<HTMLOutputElement>('status-text');
const btnOpenTop = byId<HTMLButtonElement>('btn-open-top');
const fileInput = byId<HTMLInputElement>('file-input');
const statusBar = byId<HTMLElement>('status-bar');
const statusEl = byId<HTMLOutputElement>('status');
const btnDismissStatus = byId<HTMLButtonElement>('btn-dismiss-status');
const toastEl = byId<HTMLOutputElement>('toast');

const dropZone = byId<HTMLElement>('drop-zone');
const btnOpenVideo = byId<HTMLButtonElement>('btn-open-video');

const cutStage = byId<HTMLElement>('cut-stage');
const video = byId<HTMLVideoElement>('video');
const scrubber = byId<HTMLInputElement>('scrubber');
const frameReadout = byId<HTMLElement>('frame-readout');
const timeReadout = byId<HTMLElement>('time-readout');
const metaDuration = byId<HTMLElement>('meta-duration');
const btnBack10 = byId<HTMLButtonElement>('btn-back-10');
const btnBack1 = byId<HTMLButtonElement>('btn-back-1');
const btnPlay = byId<HTMLButtonElement>('btn-play');
const btnFwd1 = byId<HTMLButtonElement>('btn-fwd-1');
const btnFwd10 = byId<HTMLButtonElement>('btn-fwd-10');
const fpsPreset = byId<HTMLSelectElement>('fps-preset');
const fpsCustom = byId<HTMLInputElement>('fps-custom');
const btnInstantDownload = byId<HTMLButtonElement>('btn-instant-download');
const btnCapture = byId<HTMLButtonElement>('btn-capture');

const trayCount = byId<HTMLOutputElement>('tray-count');
const activeNote = byId<HTMLInputElement>('active-note');
const btnClearTray = byId<HTMLButtonElement>('btn-clear-tray');
const frameTray = byId<HTMLUListElement>('frame-tray');

const suggestRange = byId<HTMLSelectElement>('suggest-range');
const suggestStep = byId<HTMLSelectElement>('suggest-step');
const suggestSensitivity = byId<HTMLSelectElement>('suggest-sensitivity');
const suggestMax = byId<HTMLInputElement>('suggest-max');
const btnScanStills = byId<HTMLButtonElement>('btn-scan-stills');
const btnCancelScan = byId<HTMLButtonElement>('btn-cancel-scan');
const suggestProgress = byId<HTMLProgressElement>('suggest-progress');
const suggestStatus = byId<HTMLOutputElement>('suggest-status');
const suggestFilterRow = byId<HTMLElement>('suggest-filter-row');
const suggestList = byId<HTMLUListElement>('suggest-list');

const eyedropperCanvas = byId<HTMLCanvasElement>('eyedropper-canvas');
const eyedropperEmpty = byId<HTMLElement>('eyedropper-empty');
const paletteFrames = byId<HTMLElement>('palette-frames');
const paletteSource = byId<HTMLOutputElement>('palette-source');
const sampleDot = byId<HTMLElement>('sample-dot');
const eyedropperReadout = byId<HTMLOutputElement>('eyedropper-readout');
const swatchCountInput = byId<HTMLInputElement>('swatch-count');
const btnIgnoreDark = byId<HTMLButtonElement>('btn-ignore-dark');
const btnReextract = byId<HTMLButtonElement>('btn-reextract');
const paletteList = byId<HTMLUListElement>('palette-list');
const hexPinInput = byId<HTMLInputElement>('hex-pin-input');
const btnPinHex = byId<HTMLButtonElement>('btn-pin-hex');
const btnExportGpl = byId<HTMLButtonElement>('btn-export-gpl');
const btnExportJson = byId<HTMLButtonElement>('btn-export-json');
const btnExportCss = byId<HTMLButtonElement>('btn-export-css');

const sheetForm = byId<HTMLFormElement>('sheet-form');
const sheetFrames = byId<HTMLElement>('sheet-frames');
const sheetEmptyCta = byId<HTMLButtonElement>('sheet-empty-cta');
const sheetPreview = byId<HTMLCanvasElement>('sheet-preview');
const sheetLayoutGroup = byId<HTMLElement>('sheet-layout-group');
const sheetBgGroup = byId<HTMLElement>('sheet-bg-group');
const sheetWidthGroup = byId<HTMLElement>('sheet-width-group');
const sheetTitle = byId<HTMLInputElement>('sheet-title');
const toggleHex = byId<HTMLButtonElement>('toggle-hex');
const toggleMeta = byId<HTMLButtonElement>('toggle-meta');
const toggleNotes = byId<HTMLButtonElement>('toggle-notes');
const btnExportSheet = byId<HTMLButtonElement>('btn-export-sheet');

const themeGroup = byId<HTMLElement>('theme-group');
const settingsFpsGroup = byId<HTMLElement>('settings-fps-group');
const settingsSwatchCount = byId<HTMLInputElement>('settings-swatch-count');

const controls: Array<HTMLButtonElement | HTMLInputElement> = [
  scrubber,
  btnBack10,
  btnBack1,
  btnPlay,
  btnFwd1,
  btnFwd10,
  btnCapture,
  btnInstantDownload,
];

let toastTimer = 0;
let clearConfirmTimer = 0;
let clearArmed = false;
let dragDepth = 0;
let currentView = 'cut';
let scrubbing = false;
let includeHours = false;
let currentMeta: VideoMeta | null = null;
let currentFileName = '';
let currentFrame = 0;
let currentTime = 0;
let renderedFrameId: string | null = null;
let ignoreNearBlack = true;
const palettes = new Map<string, PaletteSwatch[]>();

let suggestions: SuggestedFrame[] = [];
let suggestFilter: SuggestFilter = 'all';
let scanAbort: AbortController | null = null;

let currentTheme: 'dark' | 'light' = 'dark';
let currentFps = 23.976;
let currentLayout: SheetLayout = 'single';
let currentBg: SheetBg = '#1E1E1E';
let currentWidth: 1920 | 2560 | 3840 = 1920;
let showHex = true;
let showMeta = true;
let showNotes = true;

let player: VideoPlayer | null = null;

function fmtFrame(n: number): string {
  return `f.${String(n).padStart(4, '0')}`;
}

function showToast(msg: string): void {
  window.clearTimeout(toastTimer);
  toastEl.value = msg;
  toastEl.hidden = false;
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
  }, 2600);
}

function setError(msg: string): void {
  statusEl.value = msg;
  statusBar.hidden = !msg;
  statusText.classList.toggle('is-err', Boolean(msg));
}

btnDismissStatus.addEventListener('click', () => setError(''));

function resetClearConfirm(): void {
  clearArmed = false;
  window.clearTimeout(clearConfirmTimer);
  btnClearTray.textContent = 'clear all';
  btnClearTray.classList.remove('is-confirm');
}

function renderFrameStrip(
  container: HTMLElement,
  frames: readonly CapturedFrame[],
  selectedId: string | null,
): void {
  if (frames.length === 0) {
    container.replaceChildren();
    return;
  }
  const pills = frames.map((frame) => {
    const active = frame.id === selectedId;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = active ? 'chip frame-pill is-active' : 'chip frame-pill';
    btn.setAttribute('aria-pressed', String(active));
    const thumb = document.createElement('img');
    thumb.src = frame.url;
    thumb.alt = '';
    btn.append(thumb, fmtFrame(frame.frameNumber));
    btn.addEventListener('click', () => tray.select(frame.id));
    return btn;
  });
  container.replaceChildren(...pills);
}

function setSegmentedValue(group: HTMLElement, value: string): void {
  for (const btn of group.querySelectorAll<HTMLButtonElement>('button[data-value]')) {
    const active = btn.dataset.value === value;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
}

function bindSegmented(group: HTMLElement, onSelect: (value: string) => void): void {
  group.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-value]');
    if (!btn || !group.contains(btn) || !btn.dataset.value) return;
    setSegmentedValue(group, btn.dataset.value);
    onSelect(btn.dataset.value);
  });
}

function bindToggle(btn: HTMLButtonElement, onChange: (active: boolean) => void): void {
  btn.addEventListener('click', () => {
    const active = !btn.classList.contains('is-active');
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
    onChange(active);
  });
}

function makeChip(
  label: string,
  onClick: () => void,
  options: { disabled?: boolean; className?: string; ariaLabel?: string } = {},
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.className = options.className ?? 'chip chip-sm';
  button.disabled = options.disabled ?? false;
  if (options.ariaLabel) button.setAttribute('aria-label', options.ariaLabel);
  button.addEventListener('click', onClick);
  return button;
}

function setView(view: string): void {
  currentView = view;
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-nav]')) {
    if (btn.dataset.nav === view) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  }
  for (const section of document.querySelectorAll<HTMLElement>('[data-view]')) {
    section.hidden = section.dataset.view !== view;
  }
  if ((view === 'palette' || view === 'sheet') && !tray.getSelected()) {
    const first = tray.getFrames()[0];
    if (first) tray.select(first.id);
  }
  if (view === 'sheet') scheduleSheetPreview();
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-nav]')) {
  btn.addEventListener('click', () => {
    if (btn.dataset.nav) setView(btn.dataset.nav);
  });
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-go-cut]')) {
  btn.addEventListener('click', () => setView('cut'));
}

const PREFS_KEY = 'koma:prefs';

interface SavedPrefs {
  theme?: 'dark' | 'light';
  fps?: number;
  swatchCount?: number;
  sheetBg?: SheetBg;
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SavedPrefs) : {};
  } catch {
    return {};
  }
}

function savePrefs(): void {
  try {
    const payload: SavedPrefs = {
      theme: currentTheme,
      fps: currentFps,
      swatchCount: getSwatchCount(),
      sheetBg: currentBg,
    };
    localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota or private browsing errors
  }
}

function syncFpsPreset(val: number): void {
  const match = Array.from(fpsPreset.options).find(
    (opt) => opt.value !== 'custom' && Number(opt.value) === val,
  );
  fpsPreset.value = match ? match.value : 'custom';
  fpsCustom.hidden = fpsPreset.value !== 'custom';
}

function updateLoadedStatus(): void {
  if (!currentMeta) return;
  statusText.value = `${currentMeta.name} · ${currentMeta.width}x${currentMeta.height} · ${currentFps}fps · ${tray.getFrames().length}/${MAX_FRAMES}`;
}

function updatePaletteSource(sel: CapturedFrame | null): void {
  paletteSource.value = sel
    ? `${fmtFrame(sel.frameNumber)} · ${formatTime(sel.timestamp, includeHours)}${sel.note.trim() ? ` — ${sel.note.trim()}` : ''}`
    : 'no frame selected';
}

function applyTheme(theme: 'dark' | 'light', save = true): void {
  currentTheme = theme;
  if (theme === 'light') {
    document.documentElement.dataset.theme = 'light';
  } else {
    delete document.documentElement.dataset.theme;
  }
  setSegmentedValue(themeGroup, theme);
  if (save) savePrefs();
}

function applyFps(val: number, save = true): void {
  if (!Number.isFinite(val) || val < 1 || val > 240) return;
  currentFps = val;
  const str = String(val);
  fpsCustom.value = str;
  syncFpsPreset(val);
  setSegmentedValue(settingsFpsGroup, str);
  player?.setFps(val);
  if (player?.ready) updateLoadedStatus();
  if (save) savePrefs();
}

function getSwatchCount(): number {
  return Math.min(8, Math.max(3, Math.round(Number(swatchCountInput.value) || 5)));
}

function applySwatchCount(val: number, save = true): void {
  const clamped = Math.min(8, Math.max(3, Math.round(val) || 5));
  const str = String(clamped);
  swatchCountInput.value = str;
  settingsSwatchCount.value = str;
  if (save) savePrefs();
  if (renderedFrameId) extractForFrame(renderedFrameId);
}

function extractForFrame(frameId: string): void {
  const existing = palettes.get(frameId) ?? [];
  const locked = existing.filter((s) => s.locked);
  const targetCount = getSwatchCount();
  const needed = targetCount - locked.length;

  let next = locked;
  if (needed > 0) {
    const lockedHexes = new Set(locked.map((s) => s.hex));
    const fresh = extractPalette(eyedropperCanvas, {
      count: targetCount,
      ignoreNearBlack,
    }).filter((s) => !lockedHexes.has(s.hex));
    next = [...locked, ...fresh.slice(0, needed)];
  }

  palettes.set(frameId, next);
  renderPalette(frameId);
}

function renderPalette(frameId: string | null): void {
  if (!frameId) {
    paletteList.replaceChildren();
    scheduleSheetPreview();
    return;
  }

  const swatches = palettes.get(frameId) ?? [];
  const items = swatches.map((swatch) => {
    const li = document.createElement('li');
    li.className = 'swatch-row';

    const hex = swatch.hex.toLowerCase();
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'swatch-btn';
    const block = document.createElement('span');
    block.className = 'swatch-block';
    block.style.backgroundColor = hex;
    const [r, g, b] = swatch.rgb;
    const [h, s, l] = swatch.hsl;
    copyBtn.title = `rgb(${r}, ${g}, ${b}) · hsl(${h}, ${s}%, ${l}%)`;
    copyBtn.append(block, hex);
    copyBtn.addEventListener('click', () => {
      void navigator.clipboard.writeText(hex).then(
        () => showToast(`copied ${hex}`),
        () => showToast('clipboard copy failed'),
      );
    });

    const meta = document.createElement('span');
    meta.className = 'swatch-meta tabular';
    meta.textContent = swatch.percent === 0 ? 'pinned' : `${swatch.percent.toFixed(1)}%`;

    const actions = document.createElement('div');
    actions.className = 'swatch-actions';

    const lockBtn = makeChip(
      swatch.locked ? 'unlock' : 'lock',
      () => {
        swatch.locked = !swatch.locked;
        renderPalette(frameId);
      },
      { className: swatch.locked ? 'chip chip-sm is-active' : 'chip chip-sm' },
    );
    lockBtn.setAttribute('aria-pressed', String(swatch.locked));

    const deleteBtn = makeChip(
      '×',
      () => {
        const list = palettes.get(frameId) ?? [];
        palettes.set(
          frameId,
          list.filter((item) => item.id !== swatch.id),
        );
        renderPalette(frameId);
      },
      { className: 'chip chip-sm chip-danger', ariaLabel: 'delete swatch' },
    );

    actions.append(lockBtn, deleteBtn);
    li.append(copyBtn, meta, actions);
    return li;
  });

  paletteList.replaceChildren(...items);
  scheduleSheetPreview();
}

const eyedropper = new CanvasEyedropper(eyedropperCanvas, {
  onHover(pixel) {
    if (!pixel) {
      sampleDot.style.backgroundColor = 'transparent';
      eyedropperReadout.value = renderedFrameId ? 'click frame to pin swatch' : 'no frame selected';
      return;
    }
    const hex = pixel.hex.toLowerCase();
    sampleDot.style.backgroundColor = hex;
    eyedropperReadout.value = `(${pixel.x}, ${pixel.y}) ${hex}`;
  },
  onPick(pixel) {
    if (!renderedFrameId) return;
    const list = palettes.get(renderedFrameId) ?? [];
    list.push(createSwatch(pixel.rgb, 0, true));
    palettes.set(renderedFrameId, list);
    showToast(`pinned ${pixel.hex.toLowerCase()}`);
    renderPalette(renderedFrameId);
  },
});

async function syncEyedropper(sel: CapturedFrame | null): Promise<void> {
  const ok = await eyedropper.setFrame(sel);
  eyedropperCanvas.hidden = !sel;
  eyedropperEmpty.hidden = Boolean(sel);
  sampleDot.style.backgroundColor = 'transparent';
  if (!sel) {
    renderPalette(null);
    eyedropperReadout.value = 'click frame to pin swatch';
    return;
  }
  if (!ok || sel.id !== renderedFrameId) return;
  if (!palettes.has(sel.id)) {
    extractForFrame(sel.id);
  } else {
    renderPalette(sel.id);
  }
  eyedropperReadout.value = 'click frame to pin swatch';
}

const tray = new FrameTray(renderTray);

function renderTray(): void {
  const frames = tray.getFrames();
  const activeIds = new Set(frames.map((f) => f.id));
  for (const id of palettes.keys()) {
    if (!activeIds.has(id)) palettes.delete(id);
  }

  trayCount.value = String(frames.length);
  btnClearTray.disabled = frames.length === 0;
  if (frames.length === 0) resetClearConfirm();
  btnCapture.disabled = !(player?.ready ?? false) || tray.isFull();
  sheetEmptyCta.hidden = frames.length > 0;
  updateLoadedStatus();

  const sel = tray.getSelected();
  renderFrameStrip(paletteFrames, frames, sel?.id ?? null);
  renderFrameStrip(sheetFrames, frames, sel?.id ?? null);
  activeNote.disabled = !sel;
  activeNote.value = sel ? sel.note : '';
  activeNote.placeholder = sel ? `note for ${fmtFrame(sel.frameNumber)}...` : 'select a frame for note...';
  updatePaletteSource(sel);
  hexPinInput.disabled = !sel;
  btnPinHex.disabled = !sel;

  if ((sel?.id ?? null) !== renderedFrameId) {
    renderedFrameId = sel?.id ?? null;
    btnReextract.disabled = !sel;
    void syncEyedropper(sel);
  }

  const items = frames.map((frame, i) => {
    const li = document.createElement('li');
    const isSelected = sel?.id === frame.id;
    li.className = isSelected ? 'tray-card is-active' : 'tray-card';

    const label = fmtFrame(frame.frameNumber);
    const thumbBtn = document.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'tray-thumb-btn';
    thumbBtn.setAttribute('aria-label', `select and seek to ${label}`);
    thumbBtn.setAttribute('aria-pressed', String(isSelected));
    thumbBtn.addEventListener('click', () => {
      tray.select(frame.id);
      if (player?.ready) player.seek(frame.timestamp);
    });

    const img = document.createElement('img');
    img.className = 'tray-thumb';
    img.src = frame.url;
    img.alt = label;
    thumbBtn.append(img);

    const foot = document.createElement('div');
    foot.className = 'tray-foot';

    const meta = document.createElement('span');
    meta.className = 'tray-meta tabular';
    meta.textContent = label;

    const actions = document.createElement('div');
    actions.className = 'tray-actions';
    actions.append(
      makeChip('<', () => tray.move(frame.id, -1), { disabled: i === 0, ariaLabel: 'move left' }),
      makeChip('>', () => tray.move(frame.id, 1), { disabled: i === frames.length - 1, ariaLabel: 'move right' }),
      makeChip(
        'png',
        () => triggerDownload(frame.url, buildFrameFilename(currentFileName, frame.frameNumber)),
        { ariaLabel: 'download png' },
      ),
      makeChip('×', () => tray.remove(frame.id), {
        className: 'chip chip-sm chip-danger',
        ariaLabel: 'remove frame',
      }),
    );

    foot.append(meta, actions);
    li.append(thumbBtn, foot);
    return li;
  });

  frameTray.replaceChildren(...items);
  scheduleSheetPreview();
}

const prefs = loadPrefs();
if (prefs.theme === 'light' || prefs.theme === 'dark') applyTheme(prefs.theme, false);
if (typeof prefs.fps === 'number') applyFps(prefs.fps, false);
if (typeof prefs.swatchCount === 'number') applySwatchCount(prefs.swatchCount, false);
if (prefs.sheetBg === '#FFFFFF' || prefs.sheetBg === '#1E1E1E' || prefs.sheetBg === '#000000') {
  currentBg = prefs.sheetBg;
  setSegmentedValue(sheetBgGroup, currentBg);
}

player = new VideoPlayer(video, currentFps, {
  onLoad(meta) {
    currentMeta = meta;
    currentFileName = meta.name;
    includeHours = meta.duration >= 3600;
    dropZone.hidden = true;
    cutStage.hidden = false;
    btnOpenTop.hidden = false;
    clearSuggestions();
    setError('');
    updateLoadedStatus();
    metaDuration.textContent = formatTime(meta.duration, true);

    scrubber.min = '0';
    scrubber.max = String(meta.duration);
    scrubber.value = '0';
    for (const el of controls) el.disabled = false;
    btnCapture.disabled = tray.isFull();
    btnScanStills.disabled = false;
  },
  onState(state) {
    currentFrame = state.frame;
    currentTime = state.time;
    if (!scrubbing) scrubber.value = String(state.time);
    frameReadout.textContent = fmtFrame(state.frame);
    timeReadout.textContent = formatTime(state.time, includeHours);
    btnPlay.textContent = state.paused ? 'play' : 'pause';
  },
  onError(message) {
    setError(message);
    if (!player?.ready) {
      for (const el of controls) el.disabled = true;
      btnScanStills.disabled = true;
    }
  },
});

btnOpenVideo.addEventListener('click', () => fileInput.click());
btnOpenTop.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) {
    player?.load(file);
    fileInput.value = '';
  }
});

window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  document.body.classList.add('is-dragover');
});

window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) document.body.classList.remove('is-dragover');
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('is-dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) player?.load(file);
});

scrubber.addEventListener('pointerdown', () => {
  scrubbing = true;
});
window.addEventListener('pointerup', () => {
  scrubbing = false;
});
window.addEventListener('pointercancel', () => {
  scrubbing = false;
});
scrubber.addEventListener('input', () => player?.seek(Number(scrubber.value)));

btnBack10.addEventListener('click', () => player?.step(-10));
btnBack1.addEventListener('click', () => player?.step(-1));
btnPlay.addEventListener('click', () => player?.togglePlay());
btnFwd1.addEventListener('click', () => player?.step(1));
btnFwd10.addEventListener('click', () => player?.step(10));

async function handleCapture(): Promise<void> {
  try {
    await tray.capture(video, currentTime, currentFrame);
    setError('');
    showToast(`captured ${fmtFrame(currentFrame)}`);
  } catch (err) {
    setError(err instanceof Error ? err.message : 'frame capture failed.');
  }
}

async function handleInstantDownload(): Promise<void> {
  try {
    const { blob } = await captureVideoFrame(video);
    const filename = buildFrameFilename(currentFileName, currentFrame);
    downloadBlob(blob, filename);
    setError('');
    showToast(`saved ${filename}`);
  } catch (err) {
    setError(err instanceof Error ? err.message : 'instant download failed.');
  }
}

btnCapture.addEventListener('click', () => void handleCapture());
btnInstantDownload.addEventListener('click', () => void handleInstantDownload());

activeNote.addEventListener('input', () => {
  const sel = tray.getSelected();
  if (!sel) return;
  tray.setNote(sel.id, activeNote.value);
  updatePaletteSource(sel);
  scheduleSheetPreview();
});

btnClearTray.addEventListener('click', () => {
  if (!clearArmed) {
    clearArmed = true;
    btnClearTray.textContent = 'confirm clear?';
    btnClearTray.classList.add('is-confirm');
    window.clearTimeout(clearConfirmTimer);
    clearConfirmTimer = window.setTimeout(resetClearConfirm, 3000);
    return;
  }
  resetClearConfirm();
  tray.clear();
  setError('');
  showToast('cleared all frames');
});

fpsPreset.addEventListener('change', () => {
  if (fpsPreset.value === 'custom') {
    fpsCustom.hidden = false;
    fpsCustom.focus();
    return;
  }
  applyFps(Number(fpsPreset.value));
});

fpsCustom.addEventListener('input', () => applyFps(Number(fpsCustom.value)));
fpsCustom.addEventListener('change', () => {
  const val = Number(fpsCustom.value);
  if (!Number.isFinite(val) || val < 1 || val > 240) {
    fpsCustom.value = String(currentFps);
  }
});
bindSegmented(settingsFpsGroup, (val) => applyFps(Number(val)));

function pinManualHex(): void {
  if (!renderedFrameId) return;
  const raw = hexPinInput.value.trim().replace(/^#/, '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    setError('enter a valid hex color like #4e5c6e.');
    return;
  }
  const list = palettes.get(renderedFrameId) ?? [];
  const swatch = createSwatch(
    [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)],
    0,
    true,
  );
  list.push(swatch);
  palettes.set(renderedFrameId, list);
  hexPinInput.value = '';
  setError('');
  showToast(`pinned ${swatch.hex.toLowerCase()}`);
  renderPalette(renderedFrameId);
}

btnPinHex.addEventListener('click', pinManualHex);
hexPinInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    pinManualHex();
  }
});

bindSegmented(themeGroup, (val) => {
  if (val === 'dark' || val === 'light') applyTheme(val);
});

swatchCountInput.addEventListener('change', () => applySwatchCount(Number(swatchCountInput.value)));
settingsSwatchCount.addEventListener('change', () => applySwatchCount(Number(settingsSwatchCount.value)));

bindToggle(btnIgnoreDark, (active) => {
  ignoreNearBlack = active;
  if (renderedFrameId) extractForFrame(renderedFrameId);
});

btnReextract.addEventListener('click', () => {
  if (renderedFrameId) extractForFrame(renderedFrameId);
});

function exportPalette(format: PaletteExportFormat): void {
  try {
    const swatches = renderedFrameId ? (palettes.get(renderedFrameId) ?? []) : [];
    if (swatches.length === 0) return;
    const { content, ext, mime } = formatPaletteExport(
      swatches,
      format,
      currentFileName || 'koma',
    );
    const filename = buildPaletteFilename(currentFileName, ext);
    downloadBlob(new Blob([content], { type: mime }), filename);
    showToast(`exported ${filename}`);
  } catch (err) {
    setError(err instanceof Error ? err.message : 'palette export failed.');
  }
}

btnExportGpl.addEventListener('click', () => exportPalette('gpl'));
btnExportJson.addEventListener('click', () => exportPalette('json'));
btnExportCss.addEventListener('click', () => exportPalette('css'));

bindSegmented(sheetLayoutGroup, (val) => {
  currentLayout = val as SheetLayout;
  scheduleSheetPreview();
});

bindSegmented(sheetBgGroup, (val) => {
  currentBg = val as SheetBg;
  savePrefs();
  scheduleSheetPreview();
});

bindSegmented(sheetWidthGroup, (val) => {
  const n = Number(val);
  currentWidth = n === 2560 || n === 3840 ? n : 1920;
  scheduleSheetPreview();
});

bindToggle(toggleHex, (active) => {
  showHex = active;
  scheduleSheetPreview();
});
bindToggle(toggleMeta, (active) => {
  showMeta = active;
  scheduleSheetPreview();
});
bindToggle(toggleNotes, (active) => {
  showNotes = active;
  scheduleSheetPreview();
});

sheetForm.addEventListener('submit', (e) => e.preventDefault());
sheetTitle.addEventListener('input', () => scheduleSheetPreview());

let sheetRafId = 0;
let sheetToken = 0;

function getSheetOptions(): SheetOptions {
  return {
    layout: currentLayout,
    title: sheetTitle.value,
    bg: currentBg,
    width: currentWidth,
    showHex,
    showMeta,
    showNotes,
  };
}

function updateExportButtons(): void {
  btnExportSheet.disabled = tray.getFrames().length === 0;
  const hasSwatches = (renderedFrameId ? (palettes.get(renderedFrameId) ?? []) : []).length > 0;
  btnExportGpl.disabled = !hasSwatches;
  btnExportJson.disabled = !hasSwatches;
  btnExportCss.disabled = !hasSwatches;
}

function scheduleSheetPreview(): void {
  updateExportButtons();
  if (sheetRafId !== 0) cancelAnimationFrame(sheetRafId);
  const token = ++sheetToken;
  sheetRafId = requestAnimationFrame(() => {
    sheetRafId = 0;
    const options = getSheetOptions();
    const previewWidth = Math.min(1280, options.width);
    const offscreen = document.createElement('canvas');
    void renderSheet(
      offscreen,
      tray.getFrames(),
      tray.getSelected(),
      palettes,
      options,
      includeHours,
      previewWidth,
    )
      .then(() => {
        if (token !== sheetToken) return;
        sheetPreview.width = offscreen.width;
        sheetPreview.height = offscreen.height;
        const ctx = sheetPreview.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, sheetPreview.width, sheetPreview.height);
        ctx.drawImage(offscreen, 0, 0);
      })
      .catch((err) => {
        if (token !== sheetToken) return;
        setError(err instanceof Error ? err.message : 'preview render failed.');
      });
  });
}

btnExportSheet.addEventListener('click', () => {
  void (async () => {
    try {
      const options = getSheetOptions();
      const canvas = document.createElement('canvas');
      await renderSheet(
        canvas,
        tray.getFrames(),
        tray.getSelected(),
        palettes,
        options,
        includeHours,
      );
      const blob = await exportCanvasPng(canvas);
      const filename = buildSheetFilename(currentFileName, options.layout);
      downloadBlob(blob, filename);
      showToast(`exported ${filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'sheet export failed.');
    }
  })();
});

function clearSuggestions(): void {
  scanAbort?.abort();
  scanAbort = null;
  revokeSuggestions(suggestions);
  suggestions = [];
  suggestFilter = 'all';
  setSegmentedValue(suggestFilterRow, 'all');
  suggestList.replaceChildren();
  suggestFilterRow.hidden = true;
  suggestProgress.hidden = true;
  suggestProgress.value = 0;
  suggestStatus.value = '';
  btnCancelScan.hidden = true;
  btnCancelScan.disabled = true;
  btnScanStills.disabled = !(player?.ready ?? false);
}

function renderSuggestions(): void {
  const filtered = suggestions.filter((item) => {
    if (suggestFilter === 'cut') return item.reason === 'cut' || item.reason === 'cut+clean';
    if (suggestFilter === 'clean') return item.reason === 'clean' || item.reason === 'cut+clean';
    return true;
  });

  const cards = filtered.map((item) => {
    const li = document.createElement('li');
    li.className = 'tray-card suggest-card';

    const img = document.createElement('img');
    img.className = 'tray-thumb';
    img.src = item.url;
    img.alt = fmtFrame(item.frameNumber);

    const scores = document.createElement('div');
    scores.className = 'suggest-scores';

    const timeLine = document.createElement('div');
    timeLine.textContent = `${fmtFrame(item.frameNumber)} · ${formatTime(item.timestamp, includeHours)}`;

    const reasonLabel = item.reason === 'cut+clean' ? 'cut + clean' : item.reason;
    const metricLine = document.createElement('div');
    metricLine.textContent = `${reasonLabel} · sharp: ${item.sharpnessScore} · delta: ${item.cutDelta.toFixed(2)}`;

    scores.append(timeLine, metricLine);

    const actions = document.createElement('div');
    actions.className = 'tray-actions';

    const jumpBtn = makeChip('jump', () => {
      video.pause();
      player?.seek(item.timestamp);
    });

    const addBtn = makeChip('add to tray', () => {
      void (async () => {
        if (tray.isFull()) {
          setError(`tray is full (${MAX_FRAMES} frames max).`);
          return;
        }
        try {
          video.pause();
          const ok = await waitForSeek(video, item.timestamp);
          if (!ok) {
            setError('could not seek to suggested frame.');
            return;
          }
          player?.seek(item.timestamp);
          await tray.capture(video, item.timestamp, item.frameNumber);
          setError('');
          showToast(`captured ${fmtFrame(item.frameNumber)}`);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'frame capture failed.');
        }
      })();
    });

    actions.append(jumpBtn, addBtn);
    li.append(img, scores, actions);
    return li;
  });

  suggestList.replaceChildren(...cards);
}

async function startScan(): Promise<void> {
  const sourceUrl = video.currentSrc || video.src;
  if (!sourceUrl || !player?.ready) return;

  clearSuggestions();

  const maxResults = Math.min(24, Math.max(4, Math.round(Number(suggestMax.value) || 12)));
  suggestMax.value = String(maxResults);

  const controller = new AbortController();
  scanAbort = controller;

  btnScanStills.disabled = true;
  btnCancelScan.hidden = false;
  btnCancelScan.disabled = false;
  suggestProgress.hidden = false;
  suggestProgress.max = 100;
  suggestProgress.value = 0;
  suggestStatus.value = 'scanning...';

  try {
    const res = await scanVideoForSuggestions(
      sourceUrl,
      {
        range: suggestRange.value as SuggestRange,
        step: suggestStep.value as SuggestStep,
        sensitivity: suggestSensitivity.value as SuggestSensitivity,
        maxResults,
        ignoreDarkBars: ignoreNearBlack,
        fps: currentFps,
        playheadTime: currentTime,
      },
      (p) => {
        if (scanAbort !== controller) return;
        suggestProgress.max = p.total;
        suggestProgress.value = p.done;
        suggestStatus.value = `scanning ${p.done} / ${p.total} frames...`;
      },
      controller.signal,
    );

    if (scanAbort !== controller) return;
    suggestions = res.suggestions;
    suggestFilterRow.hidden = suggestions.length === 0;
    suggestStatus.value = `found ${res.suggestions.length} suggestions (${res.cutsCount} cuts, ${res.cleanCount} clean stills)`;
    renderSuggestions();
  } catch (err) {
    if (scanAbort !== controller) return;
    if (err instanceof DOMException && err.name === 'AbortError') {
      suggestStatus.value = 'scan cancelled.';
    } else {
      const msg = err instanceof Error ? err.message : 'scan failed.';
      suggestStatus.value = msg;
      setError(msg);
    }
  } finally {
    if (scanAbort === controller) {
      scanAbort = null;
      btnCancelScan.hidden = true;
      btnCancelScan.disabled = true;
      suggestProgress.hidden = true;
      btnScanStills.disabled = !(player?.ready ?? false);
    }
  }
}

btnScanStills.addEventListener('click', () => void startScan());
btnCancelScan.addEventListener('click', () => scanAbort?.abort());
bindSegmented(suggestFilterRow, (val) => {
  suggestFilter = val as SuggestFilter;
  renderSuggestions();
});

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const active = document.activeElement;
  if (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement
  ) {
    return;
  }
  if (currentView !== 'cut' || !player?.ready) return;

  if (e.code === 'Space') {
    e.preventDefault();
    player.togglePlay();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    player.step(e.shiftKey ? -10 : -1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    player.step(e.shiftKey ? 10 : 1);
  } else if (e.key === ',') {
    e.preventDefault();
    player.step(-1);
  } else if (e.key === '.') {
    e.preventDefault();
    player.step(1);
  } else if (e.key.toLowerCase() === 'c') {
    e.preventDefault();
    void handleCapture();
  } else if (e.key.toLowerCase() === 's') {
    e.preventDefault();
    void handleInstantDownload();
  } else if (e.key === '[') {
    const prev = [...suggestions].reverse().find((item) => item.timestamp < currentTime - 0.05);
    if (prev) {
      e.preventDefault();
      video.pause();
      player.seek(prev.timestamp);
    }
  } else if (e.key === ']') {
    const next = suggestions.find((item) => item.timestamp > currentTime + 0.05);
    if (next) {
      e.preventDefault();
      video.pause();
      player.seek(next.timestamp);
    }
  }
});

scheduleSheetPreview();

window.addEventListener('beforeunload', () => {
  window.clearTimeout(toastTimer);
  window.clearTimeout(clearConfirmTimer);
  if (sheetRafId !== 0) cancelAnimationFrame(sheetRafId);
  clearSuggestions();
  eyedropper.destroy();
  tray.clear();
  player?.destroy();
});
