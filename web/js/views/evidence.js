// Survivor Visual Evidence: photo capture + human annotation of visible people/objects.
//
// The web build ships NO object-detection model (none can be bundled without a
// third-party runtime and model download). Instead of faking detections, the
// screen states that clearly and lets a human draw boxes around what they see.
import { icon, toast, locationPicker } from '../ui.js';
import { loadImageFile, rasterize, encodeUnder } from '../imageio.js';
import { createReport, TYPES, PRIORITIES } from '../reports.js';
import { escapeHtml as esc } from '../util.js';
import { pageHead } from './common.js';

const LABELS = ['person', 'vehicle', 'blocked access', 'hazard', 'other'];
const COLORS = { person: '#ef4444', vehicle: '#38bdf8', 'blocked access': '#f59e0b', hazard: '#f97316', other: '#a78bfa' };

export async function render(el, ctx) {
  let base = null; // canvas with the original (resized) photo
  let boxes = [];
  let label = 'person';

  el.innerHTML = `
    ${pageHead('Survivor Visual Evidence', 'Capture or upload a photo and mark what is visibly present. The result becomes an evidence report.')}
    <div class="notice info">${icon('eye', 18)}<div><b>AI detector status: NOT INSTALLED in the web build.</b> RESQNET does not invent detections. Boxes here are drawn by a person, and the report is labelled <i>manual annotation</i>.
      A photo can show people who are <b>visible</b>; it cannot confirm that anyone is trapped, injured or alive.</div></div>
    <div class="card">
      <label class="dropzone">Take or choose a photo<input type="file" id="photo" accept="image/jpeg,image/png,image/webp" capture="environment"></label>
      <div id="editor" class="hidden">
        <div class="row gap wrap" style="margin:.8rem 0">
          <span class="muted small">Label for new boxes:</span>
          ${LABELS.map((l) => `<button type="button" class="btn small ${l === 'person' ? 'primary' : ''}" data-label="${l}"><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${COLORS[l]}"></i> ${l}</button>`).join('')}
          <span style="flex:1"></span>
          <button type="button" class="btn small ghost" id="undo">Undo</button>
          <button type="button" class="btn small ghost" id="clear">Clear</button>
        </div>
        <div class="canvas-box"><canvas id="anno" style="touch-action:none;cursor:crosshair"></canvas><span class="canvas-label">Drag to draw a box</span></div>
        <p class="small" id="counts"></p>
      </div>
    </div>
    <form class="card hidden" id="save">
      <h2>Create evidence report</h2>
      <label>Notes<textarea name="description" maxlength="1000" placeholder="Where was this taken? What do you see? Any hazards?"></textarea></label>
      <label>Review priority<select name="priority">${PRIORITIES.map((p) => `<option ${p === 'HIGH' ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <div id="loc"></div>
      <div class="row end"><button class="btn primary" type="submit">${icon('check', 18)} Save evidence</button></div>
    </form>`;

  const canvas = el.querySelector('#anno');
  const g = canvas.getContext('2d');
  let drag = null;

  const draw = (preview) => {
    if (!base) return;
    g.drawImage(base, 0, 0);
    const lw = Math.max(2, Math.round(canvas.width / 300));
    g.lineWidth = lw;
    g.font = `bold ${Math.max(12, Math.round(canvas.width / 55))}px sans-serif`;
    for (const b of [...boxes, ...(preview ? [preview] : [])]) {
      g.strokeStyle = COLORS[b.label];
      g.strokeRect(b.x, b.y, b.w, b.h);
      const tag = `${b.label} (manual)`;
      const tw = g.measureText(tag).width + 8;
      g.fillStyle = COLORS[b.label];
      g.fillRect(b.x, Math.max(0, b.y - 18), tw, 18);
      g.fillStyle = '#000';
      g.fillText(tag, b.x + 4, Math.max(13, b.y - 5));
    }
    const persons = boxes.filter((b) => b.label === 'person').length;
    el.querySelector('#counts').innerHTML = `<b>${persons}</b> visible person annotation(s) · ${boxes.length - persons} other annotation(s). <span class="muted">Counts are of boxes drawn, not a confirmed number of people.</span>`;
  };

  const toCanvas = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
  };
  canvas.addEventListener('pointerdown', (e) => { if (!base) return; canvas.setPointerCapture(e.pointerId); drag = toCanvas(e); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = toCanvas(e);
    draw({ x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y), label });
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const p = toCanvas(e);
    const b = { x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y), label };
    drag = null;
    if (b.w > 6 && b.h > 6) boxes.push(b);
    draw();
  });
  canvas.addEventListener('pointercancel', () => { drag = null; draw(); });

  el.querySelectorAll('[data-label]').forEach((b) => b.addEventListener('click', () => {
    label = b.dataset.label;
    el.querySelectorAll('[data-label]').forEach((x) => x.classList.toggle('primary', x === b));
  }));
  el.querySelector('#undo').addEventListener('click', () => { boxes.pop(); draw(); });
  el.querySelector('#clear').addEventListener('click', () => { boxes = []; draw(); });

  el.querySelector('#photo').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const bmp = await loadImageFile(f);
      base = rasterize(bmp, { maxDim: 1024 }).canvas;
      bmp.close?.();
      canvas.width = base.width; canvas.height = base.height;
      boxes = [];
      el.querySelector('#editor').classList.remove('hidden');
      el.querySelector('#save').classList.remove('hidden');
      draw();
    } catch (err) { toast(err.message, 'error'); e.target.value = ''; }
  });

  const loc = locationPicker(el.querySelector('#loc'));
  el.querySelector('#save').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!base) { toast('Choose a photo first.', 'error'); return; }
    try {
      draw();
      const location = loc.get();
      const persons = boxes.filter((b) => b.label === 'person').length;
      const report = await createReport({
        type: TYPES.VISUAL,
        category: 'Visual evidence',
        description: e.target.description.value,
        priority: e.target.priority.value,
        location,
        attachments: [encodeUnder(base, 120 * 1024), encodeUnder(canvas, 130 * 1024)],
        data: {
          method: 'manual-annotation', detector: 'none',
          personBoxes: persons,
          boxes: boxes.map((b) => ({ label: b.label, x: +(b.x / canvas.width).toFixed(4), y: +(b.y / canvas.height).toFixed(4), w: +(b.w / canvas.width).toFixed(4), h: +(b.h / canvas.height).toFixed(4) })),
        },
      }, ctx.identity.deviceId, { ttlHours: ctx.settings.ttlH });
      await ctx.db.put('reports', report);
      toast(`Evidence saved (${esc(String(persons))} visible person annotation(s)).`, 'success');
      ctx.navigate('#/history');
    } catch (err) { toast(err.message, 'error'); }
  });
}
