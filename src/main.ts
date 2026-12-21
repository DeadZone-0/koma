import { VideoPlayer, formatTime } from './player';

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

const controls: Array<HTMLButtonElement | HTMLInputElement> = [
  scrubber,
  btnBack10,
  btnBack1,
  btnPlay,
  btnFwd1,
  btnFwd10,
];

let scrubbing = false;
let includeHours = false;

const initialFps = Number(fpsPreset.value) || 23.976;

const player = new VideoPlayer(video, initialFps, {
  onLoad(meta) {
    statusEl.value = '';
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
  },
  onState(state) {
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
  }
});

window.addEventListener('beforeunload', () => {
  player.destroy();
});
