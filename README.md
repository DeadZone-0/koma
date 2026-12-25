# koma

a lil browser app to grab full res png frames from local videos it runs offline in your browser using vite vanilla typescript and just standard web apis no frameworks or ui lib or anything uploaded

## try now 
### [KOMA](https://koma.ze68.workers.dev) 

## What works right now

you can step throuh a clip by frame or 10 frames first the stepping pauses the video so frame count remains predicable and the tracking works with requestvideo frame callback if available else it uses currenttime as a fallback there are presets for 23.976, 24, 25, 29.97, 30 and 60fps and also custom field

when saving a frame koma draws it on an offscreen canvas with the actual video width x videoheight not the shrunken player box so it cleans the canvas first so that transparent webm clips wont lose there alpah

captured frames are placed in 12 frame tray you can rearrange them write quick notes jump to the timestamp by clicking on thumb nail download any frame as png or clear the tray(2clicks dont wanna accidentally wipe it lol)

palette tab it will extract 3-8 colors using median cut written from scratch also it has the option to ignore near black letterbox pixels you can lock or delete swatches pin hex, hover and click any pixel on the canvas at 1:1 native coordinates, and click a swatch to copy its hex.

The sheet tab renders a live preview that stitches your frames, notes, and palettes into a single contact sheet PNG (`single`, `2x2`, or `strip` at `1920`, `2560`, or `3840` px wide) on white, neutral gray, or black. You can toggle hex labels, timestamps, and notes, and export palettes as `.gpl` (GIMP, Krita, Blender), `.json`, or `.css`.

The frame suggester scans a hidden, muted copy of your video in the background so the main player doesn't flicker. It skips black fades, white flashes, and flat screens, spots sudden cuts using histogram and pixel diffs, and scores edge sharpness to pick one clean still per shot. Scan the whole clip or `±30s` around the playhead, tweak sensitivity, and cancel whenever.

## Keyboard shortcuts

These work in the `cut` view whenever you aren't focused on an input, select, or textarea:

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `←` / `→` or `,` / `.` | Step -1 / +1 frame |
| `Shift` + `←` / `→` | Step -10 / +10 frames |
| `[` / `]` | Jump to previous / next suggestion |
| `C` | Capture current frame to tray |
| `S` | Download current frame as PNG |

## Supported formats

Local `.mp4` (H.264), `.webm`, and `.mov` files work in most browsers. `.mkv` files get rejected up front, and MP4s with no decodable video track (usually HEVC/H.265) show a plain error. If a clip won't load, convert it to H.264 MP4 (`yuv420p`) or WebM first.

## Run it locally

```bash
npm install
npm run dev
```

To build a static bundle in `dist/` (works on Cloudflare Pages, Vercel, or any static host):

```bash
npm run build
npm run preview
```

Theme, default FPS, default swatch count, and sheet background save locally under `localStorage` key `koma:prefs`.

## Icons

The rail icons come from [Tabler Icons](https://tabler.io/icons) ([GitHub](https://github.com/tabler/tabler-icons),:

## Ai usage 
didnt used in writing code used it to review ui and code 

## To add later

[ ] In-app MKV and HEVC conversion so raw anime releases work without running `ffmpeg` first

[ ] Character detection to label who's in a shot

[ ] Twixtor-style slow-mo maker for smooth edits

[ ] Character sheets built with data from an anime API, paired with captured frames and palettes


## License

MIT. See [LICENSE](LICENSE).
