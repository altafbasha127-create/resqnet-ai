// Thermal Image Analysis: relative warm-region detection on thermal images (on-device).
import { icon, toast, locationPicker } from '../ui.js';
import { loadImageFile, rasterize, encodeUnder, syntheticThermal } from '../imageio.js';
import { classifyThermal, analyseThermal } from '../imaging.js';
import { createReport, TYPES, PRIORITIES } from '../reports.js';
import { pageHead } from './common.js';

const KIND_TEXT = {
  grayscale: 'Looks like grayscale thermal output (white-hot/black-hot). Brighter is treated as warmer.',
  'false-color': 'Looks like a false-colour thermal palette (ironbow-style). Brightness is used as a proxy for heat.',
  'rgb-photo': 'This looks like an ordinary colour photograph, NOT thermal data. Bright areas in a normal photo are light, not heat.',
};

export async function render(el, ctx) {
  const state = { src: null, synthetic: false, cls: null, res: null, view: null };

  el.innerHTML = `
    ${pageHead('Thermal Image Analysis', 'Upload an image exported from a thermal camera to highlight unusually warm-looking regions.')}
    <div class="notice warn">${icon('alert', 18)}<div>Results are <b>relative brightness</b> within this image, not temperatures (radiometric data is not read). An anomaly is <b>not</b> proof of a person: sun-heated surfaces, fires, engines, animals and reflections also appear warm. Thermal cameras cannot see through concrete or rubble.</div></div>
    <div class="card">
      <label class="dropzone">Thermal image (JPEG/PNG/WebP)<input type="file" id="file" accept="image/jpeg,image/png,image/webp"></label>
      <div class="row gap wrap between">
        <button class="btn ghost" id="synth">Load synthetic thermal test image</button>
        <div class="row gap wrap">
          <label class="check" style="margin:0">Hot threshold percentile <input type="range" id="pct" min="90" max="99.8" step="0.1" value="98" style="width:130px"> <span id="pct-v" class="small muted">98</span></label>
        </div>
      </div>
      <div id="cls"></div>
    </div>
    <div id="out"></div>`;

  const pct = el.querySelector('#pct');
  pct.addEventListener('input', () => { el.querySelector('#pct-v').textContent = pct.value; });
  pct.addEventListener('change', () => { if (state.src && state.res) run(); });

  const loaded = () => {
    state.view = rasterize(state.src, { maxDim: 640 });
    state.cls = classifyThermal(state.view.imageData);
    const k = state.cls.kind;
    el.querySelector('#cls').innerHTML = `<div class="notice ${k === 'rgb-photo' ? 'danger' : 'ok'}" style="margin-top:1rem">${icon(k === 'rgb-photo' ? 'alert' : 'thermal', 18)}<div>
      <b>Image check: ${k}</b><br>${KIND_TEXT[k]}
      <div class="row gap" style="margin-top:.6rem"><button class="btn small ${k === 'rgb-photo' ? '' : 'primary'}" id="go">${k === 'rgb-photo' ? 'Analyse anyway (results not meaningful)' : 'Analyse'}</button></div></div></div>`;
    el.querySelector('#go').addEventListener('click', run);
    el.querySelector('#out').innerHTML = '';
    if (k !== 'rgb-photo') run();
  };

  el.querySelector('#file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { state.src = await loadImageFile(f); state.synthetic = false; loaded(); }
    catch (err) { toast(err.message, 'error'); e.target.value = ''; }
  });
  el.querySelector('#synth').addEventListener('click', () => { state.src = syntheticThermal(); state.synthetic = true; loaded(); });

  function run() {
    try {
      const t0 = performance.now();
      const res = analyseThermal(state.view.imageData, { percentile: +pct.value });
      res.ms = performance.now() - t0;
      state.res = res;
      show(res);
    } catch (err) { toast(`Thermal analysis failed: ${err.message}`, 'error'); }
  }

  function show(res) {
    const { width: w, height: h } = res;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.drawImage(state.view.canvas, 0, 0);
    g.lineWidth = 2; g.font = 'bold 12px sans-serif';
    res.regions.forEach((r, i) => {
      g.strokeStyle = '#22d3ee';
      g.strokeRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
      g.fillStyle = '#22d3ee';
      g.fillRect(r.x - 3, Math.max(0, r.y - 19), 22, 16);
      g.fillStyle = '#000';
      g.fillText(String(i + 1), r.x + 2, Math.max(12, r.y - 7));
    });
    const out = el.querySelector('#out');
    out.innerHTML = `
      <div class="card">
        <h2>Result</h2>
        <div class="grid cols-3">
          <div class="stat warn"><div class="v">${res.regions.length}</div><div class="l">Warm-looking regions</div></div>
          <div class="stat"><div class="v">${Math.round(res.maxContrast * 100)}%</div><div class="l">Strongest relative contrast</div></div>
          <div class="stat"><div class="v">${res.ms.toFixed(0)} ms</div><div class="l">Processing time (on device)</div></div>
        </div>
        <div class="grid cols-2" style="margin-top:1rem">
          <div class="canvas-box" id="vis"><span class="canvas-label">Detected warm-looking regions</span></div>
          <div class="table-wrap">
            ${res.regions.length ? `<table><thead><tr><th>#</th><th>Position (x, y)</th><th>Size</th><th>Relative intensity</th><th>Contrast</th></tr></thead><tbody>
              ${res.regions.map((r, i) => `<tr><td>${i + 1}</td><td>${Math.round((r.cx / w) * 100)}%, ${Math.round((r.cy / h) * 100)}%</td><td>${((r.area / (w * h)) * 100).toFixed(2)}% of image</td><td>${Math.round(r.relativeIntensity * 100)}%</td><td>${Math.round(r.contrast * 100)}%</td></tr>`).join('')}
            </tbody></table>` : '<p class="muted">No region exceeded the threshold. Try a lower percentile.</p>'}
            <p class="muted small">Method: luminance intensity → threshold at the ${pct.value}th percentile (and at least 25 levels above the median) → opening → connected regions (very large areas ignored).</p>
          </div>
        </div>
      </div>
      <form class="card" id="save">
        <h2>Save thermal analysis</h2>
        ${state.synthetic ? `<div class="notice warn">${icon('alert', 18)}<div>Synthetic test image: saved as <span class="badge b-demo">DEMO</span>.</div></div>` : ''}
        ${state.cls.kind === 'rgb-photo' ? `<div class="notice danger">${icon('alert', 18)}<div>This image did not look like thermal data. The report will record that.</div></div>` : ''}
        <label>Notes<textarea name="description" maxlength="1000" placeholder="Camera model, time, distance, what the regions might be…"></textarea></label>
        <label>Review priority<select name="priority">${PRIORITIES.map((p) => `<option ${p === 'MEDIUM' ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <div id="loc"></div>
        <div class="row end"><button class="btn primary" type="submit">${icon('check', 18)} Save analysis</button></div>
      </form>`;
    out.querySelector('#vis').appendChild(c);
    const loc = locationPicker(out.querySelector('#loc'));
    out.querySelector('#save').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const report = await createReport({
          type: TYPES.THERMAL,
          category: 'Thermal anomaly',
          description: e.target.description.value,
          priority: e.target.priority.value,
          location: loc.get(),
          isDemo: state.synthetic,
          attachments: [encodeUnder(c, 220 * 1024)],
          data: {
            imageKind: state.cls.kind, regionCount: res.regions.length, maxContrast: +res.maxContrast.toFixed(3), percentile: +pct.value,
            regions: res.regions.map((r) => ({ cx: +(r.cx / w).toFixed(3), cy: +(r.cy / h).toFixed(3), areaPct: +((r.area / (w * h)) * 100).toFixed(3), relativeIntensity: +r.relativeIntensity.toFixed(3), contrast: +r.contrast.toFixed(3) })),
            method: 'relative-intensity-v1', processingMs: Math.round(res.ms),
          },
        }, ctx.identity.deviceId, { ttlHours: ctx.settings.ttlH });
        await ctx.db.put('reports', report);
        toast('Thermal analysis saved locally.', 'success');
        ctx.navigate('#/history');
      } catch (err) { toast(err.message, 'error'); }
    });
  }
}
