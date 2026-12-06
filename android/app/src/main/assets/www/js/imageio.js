// Safe image loading / encoding helpers (DOM side).
// - Validates the real file type from its magic bytes (not the file name).
// - Enforces size limits and decodes with createImageBitmap (corrupt files fail cleanly).
// - Re-encodes attachments as JPEG, which strips EXIF metadata such as GPS tags.

import { LIMITS } from './reports.js';
import { dataUrlBytes } from './util.js';

export const MAX_INPUT_BYTES = 20 * 1024 * 1024;

async function sniffType(file) {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png';
  if (head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
      head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return 'image/webp';
  return null;
}

/** Validates and decodes an image File. Returns an ImageBitmap. */
export async function loadImageFile(file) {
  if (!file) throw new Error('No file selected.');
  if (file.size === 0) throw new Error('The file is empty.');
  if (file.size > MAX_INPUT_BYTES) throw new Error(`Image is too large (max ${MAX_INPUT_BYTES / 1024 / 1024} MB).`);
  const type = await sniffType(file);
  if (!type) throw new Error('Unsupported image format. Use JPEG, PNG or WebP.');
  try {
    return await createImageBitmap(file);
  } catch {
    throw new Error('The image could not be decoded. It may be corrupted.');
  }
}

/** Draws a bitmap/canvas scaled to fit maxDim (or to an exact w/h). Returns {canvas, ctx, imageData}. */
export function rasterize(source, { maxDim = 512, width, height } = {}) {
  const sw = source.width, sh = source.height;
  let w = width, h = height;
  if (!w || !h) {
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    w = Math.max(1, Math.round(sw * scale));
    h = Math.max(1, Math.round(sh * scale));
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  return { canvas, ctx, imageData: ctx.getImageData(0, 0, w, h) };
}

/** Encodes a canvas as a JPEG data URL no larger than maxBytes (shrinks quality, then size). */
export function encodeUnder(canvas, maxBytes = LIMITS.MAX_ATTACHMENT_BYTES) {
  let src = canvas;
  for (let attempt = 0; attempt < 6; attempt++) {
    for (const q of [0.85, 0.7, 0.55, 0.4]) {
      const url = src.toDataURL('image/jpeg', q);
      if (dataUrlBytes(url) <= maxBytes) return url;
    }
    const next = document.createElement('canvas');
    next.width = Math.max(1, Math.round(src.width * 0.75));
    next.height = Math.max(1, Math.round(src.height * 0.75));
    next.getContext('2d').drawImage(src, 0, 0, next.width, next.height);
    src = next;
  }
  throw new Error('Could not compress the image under the attachment size limit.');
}

/** Loads a file and returns an attachment-ready JPEG data URL (max 1280 px, <= 256 KB, EXIF stripped). */
export async function fileToAttachment(file) {
  const bmp = await loadImageFile(file);
  const { canvas } = rasterize(bmp, { maxDim: 1280 });
  bmp.close?.();
  return encodeUnder(canvas);
}

/** Decodes a data URL into an HTMLImageElement. */
export function dataUrlToImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not display image.'));
    img.src = url;
  });
}

// ---------- Synthetic test images (clearly labelled, for trying the modules offline) ----------

function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Draws a synthetic "town" aerial view. damaged=true removes/darkens some buildings and adds debris. */
export function syntheticAerial({ damaged = false, w = 480, h = 360, shift = 0 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const rnd = seeded(42);
  g.fillStyle = damaged ? '#6f7d5c' : '#6b8a55';
  g.fillRect(0, 0, w, h);
  g.save();
  g.translate(shift, shift);
  g.fillStyle = '#8c8c8c';
  g.fillRect(0, h * 0.45, w, 26);
  g.fillRect(w * 0.48, 0, 22, h);
  const buildings = [];
  for (let i = 0; i < 26; i++) buildings.push({ x: rnd() * (w - 60) + 10, y: rnd() * (h - 60) + 10, bw: 24 + rnd() * 30, bh: 20 + rnd() * 26, tone: 150 + Math.floor(rnd() * 80) });
  buildings.forEach((b, i) => {
    const destroyed = damaged && i % 5 === 0;
    if (destroyed) {
      g.fillStyle = '#4a3f35';
      g.fillRect(b.x - 6, b.y - 4, b.bw + 12, b.bh + 8);
      g.fillStyle = '#9b8b78';
      for (let k = 0; k < 14; k++) g.fillRect(b.x + rnd() * b.bw, b.y + rnd() * b.bh, 3 + rnd() * 5, 3 + rnd() * 5);
    } else {
      g.fillStyle = `rgb(${b.tone},${b.tone - 20},${b.tone - 40})`;
      g.fillRect(b.x, b.y, b.bw, b.bh);
    }
  });
  if (damaged) { // flood water patch
    g.fillStyle = 'rgba(60,90,130,0.85)';
    g.beginPath(); g.ellipse(w * 0.2, h * 0.8, 70, 34, 0.2, 0, Math.PI * 2); g.fill();
  }
  g.restore();
  g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(0, 0, 150, 18);
  g.fillStyle = '#fff'; g.font = 'bold 11px sans-serif';
  g.fillText(damaged ? 'SYNTHETIC TEST: AFTER' : 'SYNTHETIC TEST: BEFORE', 6, 13);
  return c;
}

/** Synthetic white-hot grayscale "thermal" frame with a few warm blobs. */
export function syntheticThermal({ w = 480, h = 360 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const rnd = seeded(7);
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#3a3a3a'); grad.addColorStop(1, '#262626');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 400; i++) { const v = 30 + Math.floor(rnd() * 30); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(rnd() * w, rnd() * h, 6, 6); }
  const blobs = [[0.25, 0.4, 18], [0.7, 0.3, 12], [0.6, 0.75, 22]];
  for (const [bx, by, r] of blobs) {
    const rg = g.createRadialGradient(bx * w, by * h, 1, bx * w, by * h, r);
    rg.addColorStop(0, '#f2f2f2'); rg.addColorStop(0.6, '#c8c8c8'); rg.addColorStop(1, 'rgba(60,60,60,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(bx * w, by * h, r, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(0, h - 18, 170, 18);
  // Caption kept dim so it is not itself picked up as a warm region.
  g.fillStyle = '#6e6e6e'; g.font = 'bold 11px sans-serif'; g.fillText('SYNTHETIC TEST: THERMAL', 6, h - 5);
  return c;
}
