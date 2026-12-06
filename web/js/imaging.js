// Image analysis algorithms, written from scratch in plain JavaScript so they run
// fully offline. They work on {data: Uint8ClampedArray RGBA, width, height}
// (the browser's ImageData shape), with no DOM access, so they are unit-testable.
//
// IMPORTANT: these are classical computer-vision measurements, not trained AI
// models. Satellite = "visible image change", thermal = "relative warm-looking
// regions". Neither confirms damage or the presence of people.

/** RGBA -> luminance (0..255) as Float32Array. */
export function toGray(img) {
  const { data, width, height } = img;
  const g = new Float32Array(width * height);
  for (let i = 0, p = 0; p < g.length; i += 4, p++) g[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  return g;
}

export function meanStd(arr, mask) {
  let s = 0, s2 = 0, n = 0;
  for (let i = 0; i < arr.length; i++) {
    if (mask && !mask[i]) continue;
    s += arr[i]; s2 += arr[i] * arr[i]; n++;
  }
  if (n === 0) return { mean: 0, std: 0 };
  const mean = s / n;
  return { mean, std: Math.sqrt(Math.max(0, s2 / n - mean * mean)) };
}

/**
 * Finds the integer translation (dx, dy) of B that best matches A, by minimising
 * the mean absolute difference over a sampled grid. Handles small camera/satellite
 * offsets; it does not handle rotation or scale (documented limitation).
 */
export function alignTranslation(grayA, grayB, w, h, maxShift = 12, step = 2) {
  let best = { dx: 0, dy: 0, mad: Infinity };
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      let sum = 0, n = 0;
      const y0 = Math.max(0, -dy), y1 = Math.min(h, h - dy);
      const x0 = Math.max(0, -dx), x1 = Math.min(w, w - dx);
      for (let y = y0; y < y1; y += step) {
        const rowA = y * w, rowB = (y + dy) * w;
        for (let x = x0; x < x1; x += step) {
          sum += Math.abs(grayA[rowA + x] - grayB[rowB + x + dx]);
          n++;
        }
      }
      if (n > 0) {
        const mad = sum / n;
        // Prefer the smallest shift when two candidates match (almost) equally well.
        const better = mad < best.mad - 1e-6 ||
          (Math.abs(mad - best.mad) <= 1e-6 && Math.abs(dx) + Math.abs(dy) < Math.abs(best.dx) + Math.abs(best.dy));
        if (better) best = { dx, dy, mad };
      }
    }
  }
  return best;
}

/** Normalised cross-correlation (-1..1) between A and shifted B: alignment quality. */
export function correlation(grayA, grayB, w, h, dx = 0, dy = 0) {
  let sa = 0, sb = 0, n = 0;
  const y0 = Math.max(0, -dy), y1 = Math.min(h, h - dy), x0 = Math.max(0, -dx), x1 = Math.min(w, w - dx);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { sa += grayA[y * w + x]; sb += grayB[(y + dy) * w + x + dx]; n++; }
  if (n === 0) return 0;
  const ma = sa / n, mb = sb / n;
  let num = 0, da = 0, db = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const a = grayA[y * w + x] - ma, b = grayB[(y + dy) * w + x + dx] - mb;
    num += a * b; da += a * a; db += b * b;
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

/** Otsu's automatic threshold for values in 0..255. */
export function otsuThreshold(values, mask) {
  const hist = new Array(256).fill(0);
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    if (mask && !mask[i]) continue;
    hist[Math.max(0, Math.min(255, Math.round(values[i])))]++;
    total++;
  }
  if (total === 0) return 128;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, thr = 0;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/** 3x3 erosion then dilation (morphological opening) to remove speckle noise. */
export function openBinary(bin, w, h) {
  const er = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let all = 1;
    for (let j = -1; j <= 1 && all; j++) for (let i = -1; i <= 1; i++) if (!bin[(y + j) * w + x + i]) { all = 0; break; }
    er[y * w + x] = all;
  }
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (!er[y * w + x]) continue;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) out[(y + j) * w + x + i] = 1;
  }
  return out;
}

/** 8-connected components. Returns regions with bounding boxes, area and centroid. */
export function connectedComponents(bin, w, h, minArea = 1, values = null) {
  const labels = new Int32Array(w * h);
  const regions = [];
  const stack = new Int32Array(w * h);
  let next = 1;
  for (let start = 0; start < bin.length; start++) {
    if (!bin[start] || labels[start]) continue;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = next;
    let minX = w, minY = h, maxX = 0, maxY = 0, area = 0, sx = 0, sy = 0, peak = 0;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w, y = (p - x) / w;
      area++; sx += x; sy += y;
      if (values && values[p] > peak) peak = values[p];
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let j = -1; j <= 1; j++) {
        const ny = y + j;
        if (ny < 0 || ny >= h) continue;
        for (let i = -1; i <= 1; i++) {
          const nx = x + i;
          if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (bin[q] && !labels[q]) { labels[q] = next; stack[sp++] = q; }
        }
      }
    }
    if (area >= minArea) {
      regions.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, area, cx: sx / area, cy: sy / area, peak });
    }
    next++;
  }
  return regions.sort((a, b) => b.area - a.area);
}

/**
 * Before/after change analysis.
 * Steps: grayscale -> translation alignment -> brightness normalisation ->
 * absolute difference -> Otsu threshold (with a floor) -> opening -> regions.
 */
export function analyseChange(imgA, imgB, opts = {}) {
  const { width: w, height: h } = imgA;
  if (imgB.width !== w || imgB.height !== h) throw new Error('Images must be resized to the same dimensions first.');
  const minDiff = opts.minDiff ?? 30;
  const ga = toGray(imgA), gb = toGray(imgB);
  const shift = alignTranslation(ga, gb, w, h, opts.maxShift ?? 12);
  const corr = correlation(ga, gb, w, h, shift.dx, shift.dy);

  // Valid overlap mask after shifting.
  const mask = new Uint8Array(w * h);
  const bAligned = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x + shift.dx, sy = y + shift.dy;
    if (sx >= 0 && sx < w && sy >= 0 && sy < h) { mask[y * w + x] = 1; bAligned[y * w + x] = gb[sy * w + sx]; }
  }
  // Match B's brightness/contrast to A to reduce lighting differences.
  const sa = meanStd(ga, mask), sb = meanStd(bAligned, mask);
  const gain = sb.std > 1e-6 ? sa.std / sb.std : 1;
  const diff = new Float32Array(w * h);
  for (let i = 0; i < diff.length; i++) {
    if (!mask[i]) continue;
    const nb = (bAligned[i] - sb.mean) * gain + sa.mean;
    diff[i] = Math.min(255, Math.abs(ga[i] - nb));
  }
  const otsu = otsuThreshold(diff, mask);
  const threshold = Math.max(otsu, minDiff);
  let bin = new Uint8Array(w * h);
  for (let i = 0; i < diff.length; i++) bin[i] = mask[i] && diff[i] >= threshold ? 1 : 0;
  bin = openBinary(bin, w, h);
  let changed = 0, valid = 0;
  for (let i = 0; i < bin.length; i++) { if (mask[i]) valid++; if (bin[i]) changed++; }
  const minArea = Math.max(4, Math.round(w * h * 0.0005));
  const regions = connectedComponents(bin, w, h, minArea).slice(0, 50);
  const alignmentQuality = corr >= 0.8 ? 'good' : corr >= 0.5 ? 'fair' : 'poor';
  return {
    width: w, height: h, shift, correlation: corr, alignmentQuality, threshold,
    changedPercent: valid ? (changed / valid) * 100 : 0,
    regions, diff, mask: bin,
  };
}

// ---------------- Thermal ----------------

function rgbToHsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hue = 0;
  if (d > 0) {
    if (mx === r) hue = ((g - b) / d) % 6;
    else if (mx === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { h: hue, s: mx === 0 ? 0 : d / mx, v: mx / 255 };
}

/**
 * Heuristic check of whether an image LOOKS like thermal imagery.
 * - 'grayscale': near-zero colour (typical white-hot / black-hot thermal output)
 * - 'false-color': saturated palette dominated by black/purple/red/orange/yellow/white (ironbow-like)
 * - 'rgb-photo': looks like an ordinary colour photograph
 * A file cannot be proven to be thermal from pixels alone, so this is advisory.
 */
export function classifyThermal(img) {
  const { data } = img;
  const n = data.length / 4;
  const step = Math.max(1, Math.floor(n / 40000));
  let chroma = 0, count = 0, sat = 0, coolHue = 0, saturatedCount = 0;
  for (let p = 0; p < n; p += step) {
    const i = p * 4, r = data[i], g = data[i + 1], b = data[i + 2];
    chroma += (Math.abs(r - g) + Math.abs(g - b) + Math.abs(r - b)) / 3;
    const hsv = rgbToHsv(r, g, b);
    sat += hsv.s;
    if (hsv.s > 0.35 && hsv.v > 0.2) {
      saturatedCount++;
      if (hsv.h > 75 && hsv.h < 230) coolHue++; // greens, cyans, blues
    }
    count++;
  }
  const meanChroma = chroma / count;
  const meanSat = sat / count;
  const coolShare = saturatedCount ? coolHue / saturatedCount : 0;
  let kind;
  if (meanChroma < 6) kind = 'grayscale';
  else if (meanSat > 0.45 && coolShare < 0.2) kind = 'false-color';
  else kind = 'rgb-photo';
  return { kind, meanChroma, meanSat, coolShare };
}

/** Intensity map for thermal analysis. For ironbow-style palettes luminance increases with heat. */
export function thermalIntensity(img) {
  return toGray(img);
}

export function percentile(values, p) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < values.length; i++) hist[Math.max(0, Math.min(255, Math.round(values[i])))]++;
  const target = (p / 100) * values.length;
  let acc = 0;
  for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= target) return t; }
  return 255;
}

/**
 * Finds regions that are unusually bright (warm-looking) relative to the rest of the image.
 * Returns relative values only: these are NOT temperatures.
 */
export function analyseThermal(img, opts = {}) {
  const { width: w, height: h } = img;
  const pct = opts.percentile ?? 98;
  const I = thermalIntensity(img);
  const median = percentile(I, 50);
  const lo = percentile(I, 1), hi = percentile(I, 99.9);
  const range = Math.max(1, hi - lo);
  const thr = Math.max(percentile(I, pct), median + (opts.minDelta ?? 25));
  const bin = new Uint8Array(w * h);
  for (let i = 0; i < I.length; i++) bin[i] = I[i] >= thr ? 1 : 0;
  const clean = openBinary(bin, w, h);
  const minArea = Math.max(4, Math.round(w * h * 0.0002));
  const maxArea = Math.round(w * h * 0.25);
  const regions = connectedComponents(clean, w, h, minArea, I)
    .filter((r) => r.area <= maxArea)
    .slice(0, 25)
    .map((r) => ({ ...r, relativeIntensity: Math.min(1, Math.max(0, (r.peak - lo) / range)), contrast: Math.min(1, Math.max(0, (r.peak - median) / range)) }));
  const maxContrast = regions.length ? Math.max(...regions.map((r) => r.contrast)) : 0;
  return { width: w, height: h, threshold: thr, median, regions, maxContrast, intensity: I };
}
