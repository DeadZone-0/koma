import { formatTime } from './player';
import type {
  CapturedFrame,
  PaletteExportFormat,
  PaletteSwatch,
  SheetBg,
  SheetLayout,
  SheetOptions,
} from './types';

const SWATCH_BORDER = 'rgba(128, 128, 128, 0.45)';

function sanitizeBaseName(videoName: string): string {
  const trimmed = videoName.trim();
  const dot = trimmed.lastIndexOf('.');
  const stem = (dot > 0 ? trimmed.slice(0, dot) : trimmed).trim();
  const cleaned = stem.replace(/[\\/:*?"<>|]+/g, '_');
  return cleaned || 'koma';
}

export function buildSheetFilename(videoName: string, layout: SheetLayout): string {
  return `${sanitizeBaseName(videoName)}_${layout}_sheet.png`;
}

export function buildPaletteFilename(videoName: string, ext: string): string {
  return `${sanitizeBaseName(videoName)}_palette.${ext}`;
}

export function formatPaletteExport(
  swatches: readonly PaletteSwatch[],
  format: PaletteExportFormat,
  name: string,
): { content: string; ext: string; mime: string } {
  if (format === 'gpl') {
    const lines = [
      'GIMP Palette',
      `Name: ${name}`,
      'Columns: 4',
      '#',
      ...swatches.map((s) => {
        const [r, g, b] = s.rgb;
        return `${String(r).padStart(3, ' ')} ${String(g).padStart(3, ' ')} ${String(b).padStart(3, ' ')}\t${s.hex}`;
      }),
    ];
    return {
      content: `${lines.join('\n')}\n`,
      ext: 'gpl',
      mime: 'text/plain;charset=utf-8',
    };
  }

  if (format === 'json') {
    return {
      content: JSON.stringify(
        {
          name,
          swatches: swatches.map(({ hex, rgb, hsl, percent }) => ({ hex, rgb, hsl, percent })),
        },
        null,
        2,
      ),
      ext: 'json',
      mime: 'application/json;charset=utf-8',
    };
  }

  const vars = swatches.map((s, i) => `  --color-${i + 1}: ${s.hex};`).join('\n');
  return {
    content: `:root {\n${vars}\n}\n`,
    ext: 'css',
    mime: 'text/css;charset=utf-8',
  };
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawContained(
  ctx: CanvasRenderingContext2D,
  bitmap: ImageBitmap,
  x: number,
  y: number,
  boxW: number,
  boxH: number,
  slotBg: string,
): void {
  ctx.fillStyle = slotBg;
  ctx.fillRect(x, y, boxW, boxH);

  const scale = Math.min(boxW / bitmap.width, boxH / bitmap.height);
  const drawW = bitmap.width * scale;
  const drawH = bitmap.height * scale;
  const drawX = x + (boxW - drawW) / 2;
  const drawY = y + (boxH - drawH) / 2;
  ctx.drawImage(bitmap, drawX, drawY, drawW, drawH);
}

function getTheme(bg: SheetBg): { fg: string; muted: string; slotBg: string } {
  if (bg === '#FFFFFF') {
    return { fg: '#111111', muted: '#555555', slotBg: '#EFEFEF' };
  }
  return { fg: '#F5F5F5', muted: '#BBBBBB', slotBg: '#121212' };
}

function drawSwatchBar(
  ctx: CanvasRenderingContext2D,
  swatches: readonly PaletteSwatch[],
  x: number,
  y: number,
  width: number,
  chipH: number,
  hexSize: number,
  showHex: boolean,
  fg: string,
): number {
  if (swatches.length === 0) return 0;

  const gap = Math.max(4, Math.round(chipH * 0.2));
  const chipW = (width - gap * (swatches.length - 1)) / swatches.length;
  const strokeWidth = Math.max(1, Math.round(chipH * 0.03));

  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = SWATCH_BORDER;

  for (let i = 0; i < swatches.length; i += 1) {
    const swatch = swatches[i];
    const sx = x + i * (chipW + gap);
    ctx.fillStyle = swatch.hex;
    ctx.fillRect(sx, y, chipW, chipH);
    ctx.strokeRect(sx + strokeWidth / 2, y + strokeWidth / 2, chipW - strokeWidth, chipH - strokeWidth);

    if (showHex) {
      ctx.fillStyle = fg;
      ctx.font = `${hexSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(swatch.hex, sx + chipW / 2, y + chipH + Math.round(hexSize * 0.35));
    }
  }

  return chipH + (showHex ? Math.round(hexSize * 1.5) : 0);
}

function formatMeta(frame: CapturedFrame, includeHours: boolean): string {
  return `Frame ${frame.frameNumber}  |  ${formatTime(frame.timestamp, includeHours)}  |  ${frame.width}x${frame.height}`;
}

export async function renderSheet(
  canvas: HTMLCanvasElement,
  frames: readonly CapturedFrame[],
  selectedFrame: CapturedFrame | null,
  palettes: ReadonlyMap<string, PaletteSwatch[]>,
  options: SheetOptions,
  includeHours: boolean,
  renderWidth: number = options.width,
): Promise<void> {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context.');
  }

  const s = renderWidth / 1920;
  const theme = getTheme(options.bg);

  const activeFrames =
    options.layout === 'single'
      ? selectedFrame
        ? [selectedFrame]
        : frames.slice(0, 1)
      : options.layout === 'grid2x2'
        ? frames.slice(0, 4)
        : frames.slice();

  if (activeFrames.length === 0) {
    const emptyH = Math.round(240 * s);
    canvas.width = renderWidth;
    canvas.height = emptyH;
    ctx.fillStyle = options.bg;
    ctx.fillRect(0, 0, renderWidth, emptyH);
    ctx.fillStyle = theme.muted;
    ctx.font = `${Math.round(24 * s)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No captured frames.', renderWidth / 2, emptyH / 2);
    return;
  }

  let bitmaps: ImageBitmap[] = [];
  try {
    bitmaps = await Promise.all(activeFrames.map((f) => createImageBitmap(f.blob)));

    const pad = Math.round(48 * s);
    const innerW = renderWidth - pad * 2;
    const titleSize = Math.round(32 * s);
    const metaSize = Math.round(18 * s);
    const noteSize = Math.round(20 * s);
    const hexSize = Math.round(16 * s);

    const titleFont = `600 ${titleSize}px system-ui, -apple-system, sans-serif`;
    const noteFont = `${noteSize}px system-ui, -apple-system, sans-serif`;
    const metaFont = `${metaSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;

    const titleLineH = Math.round(titleSize * 1.3);
    const metaLineH = Math.round(metaSize * 1.4);
    const noteLineH = Math.round(noteSize * 1.35);
    const itemGap = Math.round(12 * s);

    ctx.font = titleFont;
    const trimmedTitle = options.title.trim();
    const titleLines = trimmedTitle ? wrapText(ctx, trimmedTitle, innerW) : [];
    const headerH = titleLines.length > 0 ? titleLines.length * titleLineH + Math.round(24 * s) : 0;

    let bodyH = 0;

    interface CellMetrics {
      frame: CapturedFrame;
      bitmap: ImageBitmap;
      metaLines: string[];
      noteLines: string[];
      swatches: PaletteSwatch[];
      height: number;
    }

    let singleMetrics: {
      imgH: number;
      metaText: string;
      noteLines: string[];
      swatches: PaletteSwatch[];
      chipH: number;
      barH: number;
    } | null = null;

    let gridLayout: {
      colW: number;
      colGap: number;
      rowGap: number;
      slotH: number;
      chipH: number;
      rows: Array<{ cells: CellMetrics[]; height: number }>;
    } | null = null;

    let stripLayout: {
      imgW: number;
      gap: number;
      sideW: number;
      chipW: number;
      chipH: number;
      chipGap: number;
      rows: Array<{
        frame: CapturedFrame;
        bitmap: ImageBitmap;
        imgH: number;
        metaLines: string[];
        noteLines: string[];
        swatches: PaletteSwatch[];
        height: number;
      }>;
      rowGap: number;
    } | null = null;

    if (options.layout === 'single') {
      const frame = activeFrames[0];
      const bitmap = bitmaps[0];
      const imgH = Math.round(innerW * (bitmap.height / bitmap.width));
      const metaText = options.showMeta ? formatMeta(frame, includeHours) : '';
      ctx.font = noteFont;
      const noteLines =
        options.showNotes && frame.note.trim() ? wrapText(ctx, frame.note.trim(), innerW) : [];
      const swatches = palettes.get(frame.id) ?? [];
      const chipH = Math.round(56 * s);
      const barH =
        swatches.length > 0 ? chipH + (options.showHex ? Math.round(hexSize * 1.5) : 0) : 0;

      bodyH = imgH;
      if (metaText) bodyH += itemGap + metaLineH;
      if (noteLines.length > 0) bodyH += itemGap + noteLines.length * noteLineH;
      if (barH > 0) bodyH += itemGap + barH;

      singleMetrics = { imgH, metaText, noteLines, swatches, chipH, barH };
    } else if (options.layout === 'grid2x2') {
      const colGap = Math.round(24 * s);
      const rowGap = Math.round(28 * s);
      const colW = Math.floor((innerW - colGap) / 2);
      const firstBmp = bitmaps[0];
      const clampedAspect = Math.min(1.0, Math.max(0.45, firstBmp.height / firstBmp.width));
      const slotH = Math.round(colW * clampedAspect);
      const chipH = Math.round(36 * s);

      const cells: CellMetrics[] = activeFrames.map((frame, i) => {
        const bitmap = bitmaps[i];
        ctx.font = metaFont;
        const metaLines = options.showMeta ? wrapText(ctx, formatMeta(frame, includeHours), colW) : [];
        ctx.font = noteFont;
        const noteLines =
          options.showNotes && frame.note.trim() ? wrapText(ctx, frame.note.trim(), colW) : [];
        const swatches = palettes.get(frame.id) ?? [];
        const barH =
          swatches.length > 0 ? chipH + (options.showHex ? Math.round(hexSize * 1.5) : 0) : 0;

        let h = slotH;
        if (metaLines.length > 0) h += itemGap + metaLines.length * metaLineH;
        if (noteLines.length > 0) h += itemGap + noteLines.length * noteLineH;
        if (barH > 0) h += itemGap + barH;

        return { frame, bitmap, metaLines, noteLines, swatches, height: h };
      });

      const rows: Array<{ cells: CellMetrics[]; height: number }> = [];
      for (let i = 0; i < cells.length; i += 2) {
        const rowCells = cells.slice(i, i + 2);
        const height = Math.max(...rowCells.map((c) => c.height));
        rows.push({ cells: rowCells, height });
        bodyH += height;
        if (i + 2 < cells.length) bodyH += rowGap;
      }

      gridLayout = { colW, colGap, rowGap, slotH, chipH, rows };
    } else {
      const imgW = Math.round(innerW * 0.68);
      const gap = Math.round(24 * s);
      const rowGap = Math.round(24 * s);
      const sideW = innerW - imgW - gap;
      const chipW = Math.round(32 * s);
      const chipH = Math.round(20 * s);
      const chipGap = Math.round(8 * s);

      const rows = activeFrames.map((frame, i) => {
        const bitmap = bitmaps[i];
        const imgH = Math.round(imgW * (bitmap.height / bitmap.width));
        ctx.font = metaFont;
        const metaLines = options.showMeta
          ? wrapText(ctx, formatMeta(frame, includeHours), sideW)
          : [];
        ctx.font = noteFont;
        const noteLines =
          options.showNotes && frame.note.trim() ? wrapText(ctx, frame.note.trim(), sideW) : [];
        const swatches = palettes.get(frame.id) ?? [];

        let sideH = 0;
        if (metaLines.length > 0) {
          sideH += metaLines.length * metaLineH;
        }
        if (noteLines.length > 0) {
          if (sideH > 0) sideH += itemGap;
          sideH += noteLines.length * noteLineH;
        }
        if (swatches.length > 0) {
          if (sideH > 0) sideH += itemGap;
          sideH += swatches.length * chipH + Math.max(0, swatches.length - 1) * chipGap;
        }

        const height = Math.max(imgH, sideH);
        return { frame, bitmap, imgH, metaLines, noteLines, swatches, height };
      });

      for (let i = 0; i < rows.length; i += 1) {
        bodyH += rows[i].height;
        if (i + 1 < rows.length) bodyH += rowGap;
      }

      stripLayout = { imgW, gap, sideW, chipW, chipH, chipGap, rows, rowGap };
    }

    const totalH = pad * 2 + headerH + bodyH;
    canvas.width = renderWidth;
    canvas.height = totalH;

    ctx.fillStyle = options.bg;
    ctx.fillRect(0, 0, renderWidth, totalH);

    let y = pad;

    if (titleLines.length > 0) {
      ctx.fillStyle = theme.fg;
      ctx.font = titleFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (const line of titleLines) {
        ctx.fillText(line, pad, y);
        y += titleLineH;
      }
      y += Math.round(24 * s);
    }

    if (singleMetrics) {
      const { imgH, metaText, noteLines, swatches, chipH } = singleMetrics;
      drawContained(ctx, bitmaps[0], pad, y, innerW, imgH, theme.slotBg);
      y += imgH;

      if (metaText) {
        y += itemGap;
        ctx.fillStyle = theme.muted;
        ctx.font = metaFont;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(metaText, pad, y);
        y += metaLineH;
      }

      if (noteLines.length > 0) {
        y += itemGap;
        ctx.fillStyle = theme.fg;
        ctx.font = noteFont;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (const line of noteLines) {
          ctx.fillText(line, pad, y);
          y += noteLineH;
        }
      }

      if (swatches.length > 0) {
        y += itemGap;
        drawSwatchBar(ctx, swatches, pad, y, innerW, chipH, hexSize, options.showHex, theme.fg);
      }
    } else if (gridLayout) {
      const { colW, colGap, rowGap, slotH, chipH, rows } = gridLayout;
      for (let r = 0; r < rows.length; r += 1) {
        const row = rows[r];
        for (let c = 0; c < row.cells.length; c += 1) {
          const cell = row.cells[c];
          const cx = pad + c * (colW + colGap);
          let cy = y;

          drawContained(ctx, cell.bitmap, cx, cy, colW, slotH, theme.slotBg);
          cy += slotH;

          if (cell.metaLines.length > 0) {
            cy += itemGap;
            ctx.fillStyle = theme.muted;
            ctx.font = metaFont;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            for (const line of cell.metaLines) {
              ctx.fillText(line, cx, cy);
              cy += metaLineH;
            }
          }

          if (cell.noteLines.length > 0) {
            cy += itemGap;
            ctx.fillStyle = theme.fg;
            ctx.font = noteFont;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            for (const line of cell.noteLines) {
              ctx.fillText(line, cx, cy);
              cy += noteLineH;
            }
          }

          if (cell.swatches.length > 0) {
            cy += itemGap;
            drawSwatchBar(ctx, cell.swatches, cx, cy, colW, chipH, hexSize, options.showHex, theme.fg);
          }
        }
        y += row.height + rowGap;
      }
    } else if (stripLayout) {
      const { imgW, gap, chipW, chipH, chipGap, rows, rowGap } = stripLayout;
      const sideX = pad + imgW + gap;
      const strokeWidth = Math.max(1, Math.round(chipH * 0.05));

      for (const row of rows) {
        drawContained(ctx, row.bitmap, pad, y, imgW, row.imgH, theme.slotBg);

        let sy = y;
        if (row.metaLines.length > 0) {
          ctx.fillStyle = theme.muted;
          ctx.font = metaFont;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          for (const line of row.metaLines) {
            ctx.fillText(line, sideX, sy);
            sy += metaLineH;
          }
        }

        if (row.noteLines.length > 0) {
          if (sy > y) sy += itemGap;
          ctx.fillStyle = theme.fg;
          ctx.font = noteFont;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          for (const line of row.noteLines) {
            ctx.fillText(line, sideX, sy);
            sy += noteLineH;
          }
        }

        if (row.swatches.length > 0) {
          if (sy > y) sy += itemGap;
          for (const swatch of row.swatches) {
            ctx.fillStyle = swatch.hex;
            ctx.fillRect(sideX, sy, chipW, chipH);
            ctx.lineWidth = strokeWidth;
            ctx.strokeStyle = SWATCH_BORDER;
            ctx.strokeRect(
              sideX + strokeWidth / 2,
              sy + strokeWidth / 2,
              chipW - strokeWidth,
              chipH - strokeWidth,
            );

            if (options.showHex) {
              ctx.fillStyle = theme.fg;
              ctx.font = `${hexSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
              ctx.textAlign = 'left';
              ctx.textBaseline = 'middle';
              ctx.fillText(swatch.hex, sideX + chipW + Math.round(10 * s), sy + chipH / 2);
            }

            sy += chipH + chipGap;
          }
        }

        y += row.height + rowGap;
      }
    }
  } finally {
    for (const bmp of bitmaps) {
      bmp.close();
    }
  }
}

export function exportCanvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to export sheet PNG.'));
      }
    }, 'image/png');
  });
}
