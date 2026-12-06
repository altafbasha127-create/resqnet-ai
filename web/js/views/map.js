// Offline Map: stored report locations, clusters, incident halos, optional imported basemap.
import { icon, toast, openReportDetail, typeBadge, demoBadge, reportTitle, openModal, TYPE_COLOR } from '../ui.js';
import { MapView } from '../mapview.js';
import { loadImageFile } from '../imageio.js';
import { isValidLatLon, escapeHtml as esc, formatTime } from '../util.js';
import { currentIncidents, markersFrom, incidentHalos, pageHead } from './common.js';

export async function render(el, ctx) {
  const reports = await ctx.db.all('reports');
  const { incidents } = await currentIncidents(ctx, reports);
  let base = await ctx.db.get('assets', 'basemap');
  const filters = { SOS: true, SATELLITE: true, VISUAL: true, THERMAL: true };

  el.innerHTML = `
    ${pageHead('Offline Map', 'Only real stored coordinates are plotted. No map server is ever contacted.',
      `<button class="btn" id="import-base">${icon('layers', 18)} ${base ? 'Replace' : 'Import'} offline basemap</button>${base ? `<button class="btn ghost" id="rm-base">${icon('trash', 18)} Remove basemap</button>` : ''}`)}
    <div class="map-wrap">
      <canvas class="map-canvas" id="map" aria-label="Incident map. Drag to pan, scroll or pinch to zoom."></canvas>
      <div class="map-banner">${base ? '' : `<div class="notice warn">${icon('alert', 16)}<div>No offline map installed. Showing a latitude/longitude grid. Import a georeferenced map image to see streets.</div></div>`}</div>
      <div class="map-controls">
        <button class="btn" id="zin" aria-label="Zoom in">${icon('plus', 18)}</button>
        <button class="btn" id="zout" aria-label="Zoom out"><svg class="ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 12h14"/></svg></button>
        <button class="btn" id="fit" aria-label="Fit all markers">${icon('pin', 18)}</button>
      </div>
    </div>
    <div class="legend">
      ${Object.keys(filters).map((t) => `<label class="check" style="margin:0"><input type="checkbox" data-f="${t}" checked><i style="background:${TYPE_COLOR[t]}"></i>${t === 'SOS' ? 'SOS' : t.charAt(0) + t.slice(1).toLowerCase()}</label>`).join('')}
      <span><i style="background:transparent;border:2px solid #f59e0b"></i>DEMO record</span>
      <span><i style="background:transparent;border:2px dashed #ef4444"></i>Incident group (colour = review priority)</span>
      <span><i style="background:rgba(148,163,184,.3)"></i>Location accuracy</span>
    </div>
    <div class="card" style="margin-top:1rem" id="sel"><p class="muted">Tap a marker to see its reports. Tap a numbered cluster to zoom in.</p></div>`;

  const map = new MapView(el.querySelector('#map'), {
    onSelect: (items) => {
      const box = el.querySelector('#sel');
      box.innerHTML = `<h2>${items.length} report(s) here</h2><ul class="list">${items.map((m, i) => `<li class="list-item" data-i="${i}"><div><div class="t">${esc(reportTitle(m.report))} ${demoBadge(m.report)}</div><div class="meta">${formatTime(m.report.createdAt)} · ${m.lat.toFixed(4)}, ${m.lon.toFixed(4)}${m.accuracyM ? ` ±${Math.round(m.accuracyM)} m` : ''}</div></div><div class="badges">${typeBadge(m.type)}</div></li>`).join('')}</ul>`;
      box.querySelectorAll('[data-i]').forEach((li) => li.addEventListener('click', () => openReportDetail(ctx, items[+li.dataset.i].report, () => ctx.refresh())));
      if (items.length === 1) openReportDetail(ctx, items[0].report, () => ctx.refresh());
    },
  });
  const apply = () => map.setData({ markers: markersFrom(reports).filter((m) => filters[m.type]), incidents: incidentHalos(incidents) });
  apply();
  if (base) {
    try { map.setBasemap({ ...base, image: await createImageBitmap(base.blob) }); }
    catch { toast('The stored basemap image could not be loaded. Re-import it.', 'error'); }
  }
  map.fit();

  el.querySelectorAll('[data-f]').forEach((cb) => cb.addEventListener('change', () => { filters[cb.dataset.f] = cb.checked; apply(); }));
  el.querySelector('#zin').addEventListener('click', () => map.zoomBy(1));
  el.querySelector('#zout').addEventListener('click', () => map.zoomBy(-1));
  el.querySelector('#fit').addEventListener('click', () => map.fit());
  el.querySelector('#rm-base')?.addEventListener('click', async () => {
    await ctx.db.delete('assets', 'basemap');
    toast('Basemap removed', 'success');
    ctx.refresh();
  });
  el.querySelector('#import-base').addEventListener('click', () => {
    const m = openModal(`<h2>Import offline basemap</h2>
      <p class="muted small">Prepare this <b>before</b> a disaster while you still have internet: export a map image of your area (from any mapping tool you are licensed to use) and note the coordinates of its edges. The image is stored only on this device.</p>
      <label>Map image (JPEG/PNG/WebP)<input type="file" id="bm-file" accept="image/jpeg,image/png,image/webp"></label>
      <div class="grid2">
        <label>North edge latitude<input type="number" step="any" id="bm-n" value="${base?.north ?? ''}"></label>
        <label>South edge latitude<input type="number" step="any" id="bm-s" value="${base?.south ?? ''}"></label>
        <label>West edge longitude<input type="number" step="any" id="bm-w" value="${base?.west ?? ''}"></label>
        <label>East edge longitude<input type="number" step="any" id="bm-e" value="${base?.east ?? ''}"></label>
      </div>
      <div class="field-error" id="bm-err"></div>
      <div class="row end gap"><button class="btn primary" id="bm-save">Save basemap</button></div>`);
    m.el.querySelector('#bm-save').addEventListener('click', async () => {
      const err = m.el.querySelector('#bm-err');
      try {
        const n = parseFloat(m.el.querySelector('#bm-n').value), s = parseFloat(m.el.querySelector('#bm-s').value);
        const w = parseFloat(m.el.querySelector('#bm-w').value), e = parseFloat(m.el.querySelector('#bm-e').value);
        if (!isValidLatLon(n, w) || !isValidLatLon(s, e)) throw new Error('Enter valid edge coordinates.');
        if (n <= s) throw new Error('North latitude must be greater than south latitude.');
        if (e <= w) throw new Error('East longitude must be greater than west longitude.');
        const file = m.el.querySelector('#bm-file').files[0];
        let blob = base?.blob;
        if (file) { const bmp = await loadImageFile(file); bmp.close?.(); blob = file; }
        if (!blob) throw new Error('Choose a map image.');
        await ctx.db.put('assets', { id: 'basemap', blob, north: n, south: s, west: w, east: e, importedAt: Date.now() });
        toast('Offline basemap saved', 'success');
        m.close();
        ctx.refresh();
      } catch (e2) { err.textContent = e2.message; }
    });
  });
  return () => map.destroy();
}
