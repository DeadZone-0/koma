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
import type { CapturedFrame, PaletteSwatch } from './types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element: #${id}`);
  return el as T;
}

const dropZone = byId<HTMLElement>('drop-zone');
const fileInput = byId<HTMLInputElement>('file-input');
const metaName = byId<HTMLOutputElement>('meta-name');
const metaResolution = byId<HTMLOutputElement>('meta-resolution');
const metaDuration = byId<HTMLOutputElement>('meta-duration');
const statusEl = byId<HTMLOutputElement>('status');
const video = byId<HTMLVideoElement>('video');
const scrubber = byId<HTMLInputElement>('scrubber');
const frameReadout = byId<HTMLOutputElement>('frame-readout');
const timeReadout = byId<HTMLOutputElement>('time-readout');
const btnBack10 = byId<HTMLButtonElement>('btn-back-10');
const btnBack1 = byId<HTMLButtonElement>('btn-back-1');
const btnPlay = byId<HTMLButtonElement>('btn-play');
const btnFwd1 = byId<HTMLButtonElement>('btn-fwd-1');
const btnFwd10 = byId<HTMLButtonElement>('btn-fwd-10');
const fpsPreset = byId<HTMLSelectElement>('fps-preset');
const fpsCustom = byId<HTMLInputElement>('fps-custom');
const btnCapture = byId<HTMLButtonElement>('btn-capture');
const btnInstantDownload = byId<HTMLButtonElement>('btn-instant-download');
const btnClearTray = byId<HTMLButtonElement>('btn-clear-tray');
const trayCount = byId<HTMLOutputElement>('tray-count');
const paletteSource = byId<HTMLOutputElement>('palette-source');
const frameTray = byId<HTMLUListElement>('frame-tray');
const swatchCountInput = byId<HTMLInputElement>('swatch-count');
const ignoreLetterbox = byId<HTMLInputElement>('ignore-letterbox');
const btnReextract = byId<HTMLButtonElement>('btn-reextract');
const paletteStatus = byId<HTMLOutputElement>('palette-status');
const paletteList = byId<HTMLUListElement>('palette-list');
const eyedropperReadout = byId<HTMLOutputElement>('eyedropper-readout');
const eyedropperCanvas = byId<HTMLCanvasElement>('eyedropper-canvas');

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

let scrubbing = false;
let includeHours = false;
let currentFileName = '';
let currentFrame = 0;
let currentTime = 0;
const palettes = new Map<string, PaletteSwatch[]>();
let renderedFrameId: string | null = null;

function makeButton(label: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.disabled = disabled;
  button.addEventListener('click', onClick);
  return button;
}

function getSwatchCount(): number {
  const raw = Math.round(Number(swatchCountInput.value) || 5);
  const clamped = Math.min(8, Math.max(3, raw));
  if (String(clamped) !== swatchCountInput.value) {
    swatchCountInput.value = String(clamped);
  }
  return clamped;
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
      ignoreNearBlack: ignoreLetterbox.checked,
    }).filter((s) => !lockedHexes.has(s.hex));
    next = [...locked, ...fresh.slice(0, needed)];
  }

  palettes.set(frameId, next);
  renderPalette(frameId);
}

function renderPalette(frameId: string | null): void {
  if (!frameId) {
    paletteList.replaceChildren();
    return;
  }

  const swatches = palettes.get(frameId) ?? [];
  const items = swatches.map((swatch) => {
    const li = document.createElement('li');
    li.className = 'palette-item';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    const chip = document.createElement('span');
    chip.className = 'swatch-chip';
    chip.style.backgroundColor = swatch.hex;
    copyBtn.append(chip, ` ${swatch.hex}`);
    copyBtn.addEventListener('click', () => {
      void navigator.clipboard.writeText(swatch.hex).then(
        () => {
          paletteStatus.value = `Copied ${swatch.hex}`;
        },
        () => {
          paletteStatus.value = 'Clipboard copy failed.';
        },
      );
    });

    const [r, g, b] = swatch.rgb;
    const [h, s, l] = swatch.hsl;
    const meta = document.createElement('div');
    meta.textContent = `rgb(${r}, ${g}, ${b}) | hsl(${h}, ${s}%, ${l}%) | ${swatch.percent.toFixed(1)}%`;

    const actions = document.createElement('div');
    actions.className = 'row';

    const lockBtn = makeButton(swatch.locked ? 'Unlock' : 'Lock', () => {
      swatch.locked = !swatch.locked;
      renderPalette(frameId);
    });
    lockBtn.setAttribute('aria-pressed', String(swatch.locked));

    const deleteBtn = makeButton('Delete', () => {
      const list = palettes.get(frameId) ?? [];
      palettes.set(
        frameId,
        list.filter((item) => item.id !== swatch.id),
      );
      renderPalette(frameId);
    });

    actions.append(lockBtn, deleteBtn);
    li.append(copyBtn, meta, actions);
    return li;
  });

  paletteList.replaceChildren(...items);
}

const eyedropper = new CanvasEyedropper(eyedropperCanvas, {
  onHover(pixel) {
    if (!pixel) {
      eyedropperReadout.value = renderedFrameId
        ? 'Hover frame to sample pixel.'
        : 'No frame selected.';
      return;
    }
    eyedropperReadout.value = `(${pixel.x}, ${pixel.y}) ${pixel.hex} rgb(${pixel.rgb[0]}, ${pixel.rgb[1]}, ${pixel.rgb[2]})`;
  },
  onPick(pixel) {
    if (!renderedFrameId) return;
    const list = palettes.get(renderedFrameId) ?? [];
    list.push(createSwatch(pixel.rgb, 0, true));
    palettes.set(renderedFrameId, list);
    paletteStatus.value = `Added ${pixel.hex}`;
    renderPalette(renderedFrameId);
  },
});

async function syncEyedropper(sel: CapturedFrame | null): Promise<void> {
  const ok = await eyedropper.setFrame(sel);
  if (!sel) {
    renderPalette(null);
    paletteStatus.value = '';
    eyedropperReadout.value = 'No frame selected.';
    return;
  }
  if (!ok || sel.id !== renderedFrameId) return;
  if (!palettes.has(sel.id)) {
    extractForFrame(sel.id);
  } else {
    renderPalette(sel.id);
  }
  eyedropperReadout.value = 'Hover frame to sample pixel.';
}

const tray = new FrameTray(renderTray);

function renderTray(): void {
  const frames = tray.getFrames();
  const activeIds = new Set(frames.map((f) => f.id));
  for (const id of palettes.keys()) {
    if (!activeIds.has(id)) {
      palettes.delete(id);
    }
  }

  trayCount.value = String(frames.length);
  btnClearTray.disabled = frames.length === 0;
  btnCapture.disabled = !player.ready || tray.isFull();

  const sel = tray.getSelected();
  paletteSource.value = sel
    ? `Palette frame: Frame ${sel.frameNumber} (${formatTime(sel.timestamp, includeHours)})`
    : 'Palette frame: None';

  if ((sel?.id ?? null) !== renderedFrameId) {
    renderedFrameId = sel?.id ?? null;
    btnReextract.disabled = !sel;
    void syncEyedropper(sel);
  }

  const items = frames.map((frame, i) => {
    const li = document.createElement('li');
    li.className = 'tray-item';

    const img = document.createElement('img');
    img.className = 'tray-thumb';
    img.src = frame.url;
    img.alt = `Frame ${frame.frameNumber}`;

    const info = document.createElement('div');
    info.textContent = `Frame ${frame.frameNumber} | ${formatTime(frame.timestamp, includeHours)} (${frame.width}x${frame.height})`;

    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.value = frame.note;
    noteInput.placeholder = 'Note';
    noteInput.setAttribute('aria-label', `Note for frame ${frame.frameNumber}`);
    noteInput.addEventListener('input', () => {
      tray.setNote(frame.id, noteInput.value);
    });

    const actions = document.createElement('div');
    actions.className = 'row';

    const isSelected = sel?.id === frame.id;
    const selectBtn = makeButton(
      isSelected ? 'Selected for Palette' : 'Select for Palette',
      () => tray.select(frame.id),
    );
    selectBtn.setAttribute('aria-pressed', String(isSelected));

    actions.append(
      makeButton('Download PNG', () => {
        triggerDownload(frame.url, buildFrameFilename(currentFileName, frame.frameNumber));
      }),
      makeButton('Move Left', () => tray.move(frame.id, -1), i === 0),
      makeButton('Move Right', () => tray.move(frame.id, 1), i === frames.length - 1),
      selectBtn,
      makeButton('Remove', () => tray.remove(frame.id)),
    );

    li.append(img, info, noteInput, actions);
    return li;
  });

  frameTray.replaceChildren(...items);
}

const initialFps = Number(fpsPreset.value) || 23.976;

const player = new VideoPlayer(video, initialFps, {
  onLoad(meta) {
    statusEl.value = '';
    currentFileName = meta.name;
    metaName.value = meta.name;
    metaResolution.value = `${meta.width}x${meta.height}`;
    metaDuration.value = formatTime(meta.duration, true);
    includeHours = meta.duration >= 3600;

    scrubber.min = '0';
    scrubber.max = String(meta.duration);
    scrubber.value = '0';
    for (const el of controls) {
      el.disabled = false;
    }
    btnCapture.disabled = tray.isFull();
  },
  onState(state) {
    currentFrame = state.frame;
    currentTime = state.time;
    if (!scrubbing) {
      scrubber.value = String(state.time);
    }
    frameReadout.value = `Frame ${state.frame}`;
    timeReadout.value = formatTime(state.time, includeHours);
    btnPlay.textContent = state.paused ? 'Play' : 'Pause';
  },
  onError(message) {
    statusEl.value = message;
    if (!player.ready) {
      for (const el of controls) {
        el.disabled = true;
      }
    }
  },
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) {
    player.load(file);
    fileInput.value = '';
  }
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'copy';
  }
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    player.load(file);
  }
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
});

window.addEventListener('drop', (e) => {
  e.preventDefault();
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

scrubber.addEventListener('input', () => {
  player.seek(Number(scrubber.value));
});

btnBack10.addEventListener('click', () => player.step(-10));
btnBack1.addEventListener('click', () => player.step(-1));
btnPlay.addEventListener('click', () => player.togglePlay());
btnFwd1.addEventListener('click', () => player.step(1));
btnFwd10.addEventListener('click', () => player.step(10));

async function handleCapture(): Promise<void> {
  try {
    await tray.capture(video, currentTime, currentFrame);
    statusEl.value = '';
  } catch (err) {
    statusEl.value = err instanceof Error ? err.message : 'Frame capture failed.';
  }
}

async function handleInstantDownload(): Promise<void> {
  try {
    const { blob } = await captureVideoFrame(video);
    downloadBlob(blob, buildFrameFilename(currentFileName, currentFrame));
    statusEl.value = '';
  } catch (err) {
    statusEl.value = err instanceof Error ? err.message : 'Instant download failed.';
  }
}

btnCapture.addEventListener('click', () => {
  void handleCapture();
});

btnInstantDownload.addEventListener('click', () => {
  void handleInstantDownload();
});

btnClearTray.addEventListener('click', () => {
  tray.clear();
  if (statusEl.value.startsWith(`Tray full (${MAX_FRAMES}/${MAX_FRAMES})`)) {
    statusEl.value = '';
  }
});

btnReextract.addEventListener('click', () => {
  if (!renderedFrameId) return;
  extractForFrame(renderedFrameId);
  paletteStatus.value = '';
});

swatchCountInput.addEventListener('change', () => {
  if (!renderedFrameId) return;
  extractForFrame(renderedFrameId);
});

ignoreLetterbox.addEventListener('change', () => {
  if (!renderedFrameId) return;
  extractForFrame(renderedFrameId);
});

fpsPreset.addEventListener('change', () => {
  if (fpsPreset.value === 'custom') {
    fpsCustom.focus();
    return;
  }
  const val = Number(fpsPreset.value);
  if (Number.isFinite(val) && val > 0) {
    fpsCustom.value = fpsPreset.value;
    player.setFps(val);
  }
});

fpsCustom.addEventListener('input', () => {
  const val = Number(fpsCustom.value);
  if (!Number.isFinite(val) || val <= 0) return;

  const matchingOption = Array.from(fpsPreset.options).find(
    (opt) => opt.value !== 'custom' && Number(opt.value) === val,
  );
  fpsPreset.value = matchingOption ? matchingOption.value : 'custom';
  player.setFps(val);
});

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
  if (!player.ready) return;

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
  }
});

window.addEventListener('beforeunload', () => {
  eyedropper.destroy();
  tray.clear();
  player.destroy();
});
