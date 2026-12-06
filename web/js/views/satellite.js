// Satellite Change Intelligence: before/after visible-change analysis (classical CV, on-device).
import { icon, toast, locationPicker } from '../ui.js';
import { loadImageFile, rasterize, encodeUnder, syntheticAerial } from '../imageio.js';
import { analyseChange } from '../imaging.js';
import { createReport, TYPES, PRIORITIES } from '../reports.js';
import { escapeHtml as esc } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx) {
  const state = { a: null, b: null, synthetic: false, names: ['', ''], result: null, canvases: null };

  el.innerHTML = `
    ${pageHead('Satellite Change Intelligence', 'Compare a before-disaster and an after-disaster image of the same area. All processing runs on this device.')}
    <div class="notice warn">${icon('alert', 18)}<div>This measures <b>visible image change</b>, not confirmed structural damage. Lighting, season, clouds, shadows, different sensors and misalignment also cause change. No damage-classification model is included, so a human must interpret the results.</div></div>
    <div class="card">
      <div class="grid cols-2">
        <label class="dropzone">Before image<input type="file" id="fa" accept="image/jpeg,image/png,image/webp"></label>
        <label class="dropzone">After image<input type="file" id="fb" accept="image/jpeg,image/png,image/webp"></label>
      </div>
      <div class="row gap wrap between">
        <button class="btn ghost" id="synth">Load synthetic test pair</button>
        <div class="row gap wrap">
          <label class="check" style="margin:0">Sensitivity <input type="range" id="sens" min="10" max="80" value="30" style="width:130px"> <span id="sens-v" class="small muted">30</span></label>
          <button class="btn primary" id="run" disabled>${icon('satellite', 18)} Analyse change</button>
        </div>
      </div>
      <p class="muted small" id="status">Choose both images. They are resized to at most 512 px on the longest side for analysis.</p>
    </div>
    <div id="out"></div>`;

  const status = el.querySelector('#status');
  const runBtn = el.querySelector('#run');
  const updateReady = () => { runBtn.disabled = !(state.a && state.b); };
  const pick = (idx) => async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const bmp = await loadImageFile(f);
      if (idx === 0) state.a = bmp; else state.b = bmp;
      state.names[idx] = f.name.slice(0, 80);
      state.synthetic = false;
      status.textContent = `Loaded ${state.a ? 'before' : ''}${state.a && state.b ? ' and ' : ''}${state.b ? 'after' : ''} image.`;
    } catch (err) { toast(err.message, 'error'); e.target.value = ''; }
    updateReady();
  };
  el.querySelector('#fa').addEventListener('change', pick(0));
  el.querySelector('#fb').addEventListener('change', pick(1));
  el.querySelector('#synth').addEventListener('click', () => {
    state.a = syntheticAerial({ damaged: false });
    state.b = syntheticAerial({ damaged: true, shift: 3 });
    state.synthetic = true;
    state.names = ['synthetic-before', 'synthetic-after'];
    status.textContent = 'Synthetic test pair loaded (generated on this device; any saved result is labelled DEMO).';
    updateReady();
  });
  const sens = el.querySelector('#sens');
  sens.addEventListener('input', () => { el.querySelector('#sens-v').textContent = sens.value; });

  runBtn.addEventListener('click', () => {
    runBtn.disabled = true;
    status.innerHTML = '<span class="spinner"></span> Aligning and comparing…';
    setTimeout(() => {
      try {
        const A = rasterize(state.a, { maxDim: 512 });
        const B = rasterize(state.b, { width: A.canvas.width, height: A.canvas.height });
        const arA = state.a.width / state.a.height, arB = state.b.width / state.b.height;
        const t0 = performance.now();
        const res = analyseChange(A.imageData, B.imageData, { minDiff: +sens.value });
        res.ms = performance.now() - t0;
        res.aspectWarning = Math.abs(arA - arB) / arA > 0.05;
        state.result = res;
        showResult(A, B, res);
        status.textContent = `Analysis finished in ${res.ms.toFixed(0)} ms.`;
      } catch (err) {
        status.textContent = '';
        toast(`Analysis failed: ${err.message}`, 'error');
      } finally { runBtn.disabled = false; }
    }, 30);
  });

  function showResult(A, B, res) {
    const { width: w, height: h } = res;
    // Heat / overlay canvas
    const heat = document.createElement('canvas'); heat.width = w; heat.height = h;
    const hg = heat.getContext('2d');
    hg.drawImage(B.canvas, 0, 0);
    const img = hg.getImageData(0, 0, w, h);
    for (let i = 0; i < res.mask.length; i++) {
      const p = i * 4;
      if (res.mask[i]) { img.data[p] = 255; img.data[p + 1] = Math.round(img.data[p + 1] * 0.3); img.data[p + 2] = Math.round(img.data[p + 2] * 0.3); }
      else { img.data[p] *= 0.55; img.data[p + 1] *= 0.55; img.data[p + 2] *= 0.55; }
    }
    hg.putImageData(img, 0, 0);
    hg.strokeStyle = '#22d3ee'; hg.lineWidth = 2; hg.font = 'bold 11px sans-serif'; hg.fillStyle = '#22d3ee';
    res.regions.slice(0, 15).forEach((r, i) => { hg.strokeRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4); hg.fillText(String(i + 1), r.x, Math.max(10, r.y - 4)); });
    // Difference map
    const diff = document.createElement('canvas'); diff.width = w; diff.height = h;
    const dg = diff.getContext('2d');
    const di = dg.createImageData(w, h);
    for (let i = 0; i < res.diff.length; i++) {
      const v = Math.min(255, res.diff[i] * 2.2), p = i * 4;
      di.data[p] = v; di.data[p + 1] = v * 0.55; di.data[p + 2] = 255 - v; di.data[p + 3] = 255;
    }
    dg.putImageData(di, 0, 0);
    state.canvases = { A: A.canvas, heat };

    const out = el.querySelector('#out');
    out.innerHTML = `
      <div class="card">
        <h2>Result</h2>
        <div class="grid cols-4">
          <div class="stat warn"><div class="v">${res.changedPercent.toFixed(1)}%</div><div class="l">Area with visible change</div></div>
          <div class="stat"><div class="v">${res.regions.length}</div><div class="l">Changed regions</div></div>
          <div class="stat ${res.alignmentQuality === 'good' ? 'ok' : res.alignmentQuality === 'fair' ? 'warn' : 'danger'}"><div class="v">${res.alignmentQuality}</div><div class="l">Alignment quality (r = ${res.correlation.toFixed(2)})</div></div>
          <div class="stat"><div class="v">${res.shift.dx},${res.shift.dy}</div><div class="l">Alignment shift (px)</div></div>
        </div>
        ${res.alignmentQuality === 'poor' ? `<div class="notice danger" style="margin-top:1rem">${icon('alert', 18)}<div>The images correlate poorly, so they may show different areas, angles or sensors. Treat the change map as unreliable.</div></div>` : ''}
        ${res.aspectWarning ? `<div class="notice warn" style="margin-top:1rem">${icon('alert', 18)}<div>The images have different aspect ratios; the after image was stretched to match.</div></div>` : ''}
        <div class="grid cols-2" style="margin-top:1rem">
          <div class="canvas-box" id="cmp-box"><span class="canvas-label">Before ◀ slider ▶ After</span></div>
          <div class="canvas-box" id="heat-box"><span class="canvas-label">Changed pixels (red) + regions</span></div>
          <div class="canvas-box" id="diff-box"><span class="canvas-label">Difference map</span></div>
          <div>
            <label>Comparison slider<input type="range" id="split" min="0" max="100" value="50"></label>
            <h3>Summary</h3>
            <p class="small">${summaryText(res)}</p>
            <p class="muted small">Method: grayscale → translation alignment (±12 px) → brightness normalisation → absolute difference → Otsu threshold (min ${res.threshold.toFixed(0)}) → morphological opening → connected regions. Rotation and scale differences are not corrected.</p>
          </div>
        </div>
      </div>
      <form class="card" id="save">
        <h2>Save as evidence report</h2>
        ${state.synthetic ? `<div class="notice warn">${icon('alert', 18)}<div>Synthetic test images: this record will be saved as <span class="badge b-demo">DEMO</span>.</div></div>` : ''}
        <label>Notes<textarea name="description" maxlength="1000" placeholder="Area name, image dates and sources, what you observe…"></textarea></label>
        <label>Review priority<select name="priority">${PRIORITIES.map((p) => `<option ${p === 'MEDIUM' ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <div id="loc"></div>
        <div class="row end"><button class="btn primary" type="submit">${icon('check', 18)} Save analysis</button></div>
      </form>`;
    const cmp = document.createElement('canvas'); cmp.width = w; cmp.height = h;
    out.querySelector('#cmp-box').appendChild(cmp);
    out.querySelector('#heat-box').appendChild(heat);
    out.querySelector('#diff-box').appendChild(diff);
    const drawCmp = (pct) => {
      const g = cmp.getContext('2d');
      g.drawImage(A.canvas, 0, 0);
      const sx = Math.round((w * pct) / 100);
      if (sx < w) g.drawImage(B.canvas, sx, 0, w - sx, h, sx, 0, w - sx, h);
      g.fillStyle = '#22d3ee'; g.fillRect(sx - 1, 0, 2, h);
    };
    drawCmp(50);
    out.querySelector('#split').addEventListener('input', (e) => drawCmp(+e.target.value));
    const loc = locationPicker(out.querySelector('#loc'));
    out.querySelector('#save').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        const location = loc.get();
        const report = await createReport({
          type: TYPES.SATELLITE,
          category: 'Visible change',
          description: f.description.value,
          priority: f.priority.value,
          location,
          isDemo: state.synthetic,
          attachments: [encodeUnder(state.canvases.A, 200 * 1024), encodeUnder(state.canvases.heat, 220 * 1024)],
          data: {
            changedPercent: +res.changedPercent.toFixed(3), regionCount: res.regions.length, alignmentQuality: res.alignmentQuality,
            correlation: +res.correlation.toFixed(3), shift: res.shift && { dx: res.shift.dx, dy: res.shift.dy }, threshold: res.threshold,
            width: w, height: h, method: 'image-differencing-v1', sources: state.names, processingMs: Math.round(res.ms),
          },
        }, ctx.identity.deviceId, { ttlHours: ctx.settings.ttlH });
        await ctx.db.put('reports', report);
        toast('Satellite analysis saved locally.', 'success');
        ctx.navigate('#/history');
      } catch (err) { toast(err.message, 'error'); }
    });
  }
}

function summaryText(res) {
  const p = res.changedPercent;
  const level = p < 1 ? 'very little' : p < 5 ? 'limited' : p < 15 ? 'moderate' : 'extensive';
  return esc(`${level.charAt(0).toUpperCase() + level.slice(1)} visible change detected (${p.toFixed(1)}% of the overlapping area, ${res.regions.length} distinct region(s)). ` +
    `Alignment quality is ${res.alignmentQuality}. Inspect the highlighted regions to decide whether they reflect real damage, flooding or debris, or only lighting/seasonal differences.`);
}
