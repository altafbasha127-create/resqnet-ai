// Shared UI building blocks: icons, toasts, modals, badges, location picker,
// report detail dialog and the share/download helper.

import { escapeHtml as esc, formatTime, shortId, isValidLatLon } from './util.js';
import { TYPE_LABEL, STATUS, VERIFICATION, displayStatus, canEdit, approximateLocation, withHistory } from './reports.js';

const P = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  sos: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><circle cx="12" cy="16.5" r=".6" fill="currentColor"/>',
  network: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 11l7.6-4M8.2 13l7.6 4"/>',
  incidents: '<path d="M12 3l9 16H3z"/><path d="M12 10v4"/><circle cx="12" cy="16.8" r=".6" fill="currentColor"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  satellite: '<rect x="9" y="9" width="6" height="6" rx="1"/><path d="M3 6l6 3M21 18l-6-3M6 3l3 6M18 21l-3-6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  thermal: '<path d="M10 14V5a2 2 0 114 0v9a4 4 0 11-4 0z"/><path d="M12 9v7"/>',
  map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.3 10.8l7.4-4.4M8.3 13.2l7.4 4.4"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  alert: '<path d="M12 3l9 16H3z"/><path d="M12 10v4"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  wifiOff: '<path d="M2 8.5a15 15 0 0120 0M5 12a10 10 0 0114 0M8.5 15.5a5 5 0 017 0"/><path d="M3 3l18 18"/>',
  wifi: '<path d="M2 8.5a15 15 0 0120 0M5 12a10 10 0 0114 0M8.5 15.5a5 5 0 017 0"/><circle cx="12" cy="19" r="1"/>',
  bluetooth: '<path d="M7 7l10 10-5 4V3l5 4L7 17"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  pin: '<path d="M12 21s7-6.5 7-12a7 7 0 10-14 0c0 5.5 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
};

export function icon(name, size = 20) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}

// ---------- toasts ----------
export function toast(message, kind = 'info', ms = 4200) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.innerHTML = `${icon(kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'shield', 18)}<span>${esc(message)}</span>`;
  host.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
}

// ---------- modal ----------
export function openModal(html, { wide = false, onClose } = {}) {
  const host = document.getElementById('modal-root');
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">
    <button class="icon-btn modal-close" aria-label="Close">${icon('x')}</button>
    <div class="modal-body">${html}</div></div>`;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('.modal-close').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  host.appendChild(wrap);
  return { el: wrap.querySelector('.modal-body'), close };
}

export function confirmDialog(title, message, { confirmText = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(`<h2>${esc(title)}</h2><p class="muted">${esc(message)}</p>
      <div class="row end gap"><button class="btn ghost" data-act="no">Cancel</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-act="yes">${esc(confirmText)}</button></div>`,
    { onClose: () => { if (!done) resolve(false); } });
    m.el.querySelector('[data-act="no"]').onclick = () => { done = true; m.close(); resolve(false); };
    m.el.querySelector('[data-act="yes"]').onclick = () => { done = true; m.close(); resolve(true); };
  });
}

// ---------- badges ----------
const STATUS_CLASS = {
  CREATED: 'b-neutral', QUEUED: 'b-info', SENT: 'b-info', ACKNOWLEDGED: 'b-ok',
  PENDING: 'b-warn', FAILED: 'b-danger', RECEIVED: 'b-violet',
};
export function statusBadge(r, settings) {
  const s = displayStatus(r, Date.now(), (settings?.ackTimeoutMin ?? 30) * 60000);
  return `<span class="badge ${STATUS_CLASS[s] || 'b-neutral'}" title="Delivery status">${s}</span>`;
}
export function verificationBadge(v) {
  const cls = { UNVERIFIED: 'b-neutral', NEEDS_REVIEW: 'b-warn', VERIFIED: 'b-ok', REJECTED: 'b-danger' }[v] || 'b-neutral';
  return `<span class="badge ${cls}" title="Human verification">${(v || 'UNVERIFIED').replace('_', ' ')}</span>`;
}
export function typeBadge(t) {
  const cls = { SOS: 'b-danger', SATELLITE: 'b-info', VISUAL: 'b-violet', THERMAL: 'b-warn' }[t] || 'b-neutral';
  return `<span class="badge ${cls}">${esc(TYPE_LABEL[t] || t)}</span>`;
}
export const demoBadge = (r) => (r.isDemo ? '<span class="badge b-demo">DEMO</span>' : '');
export const priorityBadge = (p) => `<span class="badge ${p === 'CRITICAL' ? 'b-danger' : p === 'HIGH' ? 'b-warn' : 'b-neutral'}">${esc(p)}</span>`;
export const TYPE_COLOR = { SOS: '#ef4444', SATELLITE: '#38bdf8', VISUAL: '#a78bfa', THERMAL: '#f59e0b' };

export function reportTitle(r) {
  if (r.type === 'SOS') return r.category || 'SOS';
  if (r.type === 'SATELLITE') return `Visible change ${(r.data?.changedPercent ?? 0).toFixed(1)}%`;
  if (r.type === 'VISUAL') return `${r.data?.personBoxes ?? 0} visible person annotation(s)`;
  if (r.type === 'THERMAL') return `${r.data?.regionCount ?? 0} warm-looking region(s)`;
  return r.type;
}

// ---------- location picker ----------
/** Renders a consent-based location section into `host`. Call .get() to read (validated) or null. */
export function locationPicker(host, initial = null) {
  host.innerHTML = `
    <label class="check"><input type="checkbox" data-k="on" ${initial ? 'checked' : ''}> Attach a location (optional, your choice)</label>
    <div class="loc-body ${initial ? '' : 'hidden'}">
      <div class="row gap wrap">
        <button type="button" class="btn small" data-k="gps">${icon('pin', 16)} Use device location</button>
        <span class="muted small" data-k="msg"></span>
      </div>
      <div class="grid2">
        <label>Latitude<input type="number" step="any" data-k="lat" value="${initial ? initial.lat : ''}" placeholder="e.g. 33.700"></label>
        <label>Longitude<input type="number" step="any" data-k="lon" value="${initial ? initial.lon : ''}" placeholder="e.g. 73.050"></label>
      </div>
      <label class="check"><input type="checkbox" data-k="exact" ${initial?.precision === 'exact' ? 'checked' : ''}> Share exact position (default: rounded to about 110 m)</label>
    </div>`;
  const q = (k) => host.querySelector(`[data-k="${k}"]`);
  let accuracy = initial?.accuracyM ?? null;
  q('on').addEventListener('change', () => host.querySelector('.loc-body').classList.toggle('hidden', !q('on').checked));
  q('gps').addEventListener('click', () => {
    if (!('geolocation' in navigator)) { q('msg').textContent = 'Location is not available in this browser. Enter coordinates manually.'; return; }
    q('msg').textContent = 'Getting location (works offline with GPS)…';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        q('lat').value = pos.coords.latitude.toFixed(6);
        q('lon').value = pos.coords.longitude.toFixed(6);
        accuracy = Math.round(pos.coords.accuracy);
        q('msg').textContent = `Location found (±${accuracy} m).`;
      },
      (err) => { q('msg').textContent = err.code === 1 ? 'Permission denied. You can enter coordinates manually.' : 'Could not get a location fix. Enter coordinates manually.'; },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
    );
  });
  return {
    /** Fills in a live GPS fix (used when SOS turns location on automatically). */
    set(fix, { exact = true } = {}) {
      q('on').checked = true;
      host.querySelector('.loc-body').classList.remove('hidden');
      q('lat').value = fix.lat.toFixed(6);
      q('lon').value = fix.lon.toFixed(6);
      q('exact').checked = exact;
      accuracy = fix.accuracyM ?? null;
      q('msg').textContent = `Live location (±${accuracy} m), turned on automatically for SOS. Untick above to remove.`;
    },
    get() {
      if (!q('on').checked) return null;
      const lat = parseFloat(q('lat').value), lon = parseFloat(q('lon').value);
      if (!isValidLatLon(lat, lon)) throw new Error('Location is invalid: latitude must be -90..90 and longitude -180..180.');
      if (q('exact').checked) return { lat, lon, accuracyM: accuracy, precision: 'exact' };
      return approximateLocation(lat, lon, accuracy);
    },
  };
}

// ---------- share / download ----------
/**
 * Hands a file to the OS share sheet (Bluetooth / Nearby Share / AirDrop...) when the
 * browser supports sharing files, otherwise downloads it.
 * Returns 'shared' | 'downloaded' | 'cancelled'. Throws on real errors.
 */
export async function shareOrDownload(filename, text, { preferDownload = false, title = 'RESQNET bundle' } = {}) {
  const file = new File([text], filename, { type: 'application/json' });
  if (!preferDownload && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      throw e;
    }
  }
  downloadText(filename, text);
  return 'downloaded';
}

export function downloadText(filename, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function canShareFiles() {
  try {
    return !!(navigator.canShare && navigator.canShare({ files: [new File(['{}'], 't.json', { type: 'application/json' })] }));
  } catch { return false; }
}

// ---------- report detail ----------
function dataRows(r) {
  const d = r.data || {};
  const rows = [];
  if (r.type === 'SATELLITE') {
    rows.push(['Visible change area', `${(d.changedPercent ?? 0).toFixed(2)}%`], ['Changed regions', d.regionCount], ['Alignment', `${d.alignmentQuality} (shift ${d.shift?.dx}, ${d.shift?.dy} px, correlation ${(d.correlation ?? 0).toFixed(2)})`], ['Method', 'Classical image differencing, not a damage classifier']);
  } else if (r.type === 'VISUAL') {
    rows.push(['Visible person annotations', d.personBoxes], ['Other annotations', (d.boxes || []).length - (d.personBoxes || 0)], ['Method', 'Manual human annotation (no AI detector in web build)']);
  } else if (r.type === 'THERMAL') {
    rows.push(['Image classification', d.imageKind], ['Warm-looking regions', d.regionCount], ['Strongest relative contrast', `${Math.round((d.maxContrast ?? 0) * 100)}%`], ['Note', 'Relative brightness only, not temperature']);
  }
  return rows;
}

export function openReportDetail(ctx, r, onChange) {
  const loc = r.location ? `${r.location.lat.toFixed(5)}, ${r.location.lon.toFixed(5)} (${r.location.precision === 'exact' ? 'exact' : 'approx.'}${r.location.accuracyM ? ` ±${Math.round(r.location.accuracyM)} m` : ''})` : 'Not shared';
  const html = `
    <div class="row gap wrap">${typeBadge(r.type)} ${statusBadge(r, ctx.settings)} ${verificationBadge(r.verification)} ${priorityBadge(r.priority)} ${demoBadge(r)}</div>
    <h2>${esc(reportTitle(r))}</h2>
    ${r.description ? `<p>${esc(r.description)}</p>` : ''}
    <dl class="kv">
      <dt>Report ID</dt><dd class="mono">${esc(r.id)}</dd>
      <dt>Incident link</dt><dd class="mono">${esc(r.incidentId || '—')}</dd>
      <dt>Created</dt><dd>${formatTime(r.createdAt)}</dd>
      <dt>Expires</dt><dd>${formatTime(r.expiresAt)}</dd>
      <dt>Origin device</dt><dd class="mono">${esc(shortId(r.originDeviceId))}${r.originDeviceId === ctx.identity.deviceId ? ' (this device)' : ''}</dd>
      ${r.received ? `<dt>Received from</dt><dd>${esc(r.receivedFromAlias || shortId(r.receivedFrom))} · hop ${r.hopCount}</dd>` : ''}
      <dt>Location</dt><dd>${esc(loc)}</dd>
      ${r.reporterName ? `<dt>Reporter</dt><dd>${esc(r.reporterName)}</dd>` : ''}
      <dt>Payload hash</dt><dd class="mono small">${esc(r.payloadHash)}</dd>
      ${dataRows(r).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
      ${r.lastError ? `<dt>Last error</dt><dd class="danger-text">${esc(r.lastError)}</dd>` : ''}
    </dl>
    ${r.attachments?.length ? `<div class="thumbs">${r.attachments.map((a) => `<img src="${a}" alt="attachment">`).join('')}</div>` : ''}
    <h3>Human verification</h3>
    <div class="row gap wrap">
      <button class="btn small" data-v="VERIFIED">${icon('check', 16)} Verified</button>
      <button class="btn small" data-v="NEEDS_REVIEW">Needs review</button>
      <button class="btn small" data-v="REJECTED">Reject</button>
      <button class="btn small ghost" data-v="UNVERIFIED">Reset</button>
    </div>
    <h3>Timeline</h3>
    <ol class="timeline">${(r.history || []).map((h) => `<li><span class="muted small">${formatTime(h.at)}</span> <b>${esc(h.event)}</b> ${h.detail ? esc(h.detail) : ''}</li>`).join('')}</ol>
    <div class="row gap wrap end">
      ${r.status === STATUS.CREATED && !r.received ? '<button class="btn primary" data-a="queue">Queue for sharing</button>' : ''}
      ${canEdit(r) && r.type === 'SOS' ? '<button class="btn" data-a="edit">Edit</button>' : ''}
      <button class="btn" data-a="evidence">${icon('plus', 16)} Add evidence</button>
      <button class="btn ghost" data-a="export">${icon('download', 16)} Export JSON</button>
      <button class="btn danger ghost" data-a="delete">${icon('trash', 16)} Delete</button>
    </div>`;
  const m = openModal(html, { wide: true });
  const save = async (next, msg) => {
    try {
      await ctx.db.put('reports', next);
      toast(msg, 'success');
      m.close();
      onChange?.();
    } catch (e) { toast(`Could not save: ${e.message}`, 'error'); }
  };
  m.el.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.v;
    save(withHistory({ ...r, verification: v }, `VERIFICATION: ${v}`), `Marked ${v.replace('_', ' ').toLowerCase()}`);
  }));
  const act = (a, fn) => { const b = m.el.querySelector(`[data-a="${a}"]`); if (b) b.addEventListener('click', fn); };
  act('queue', () => save(withHistory({ ...r, status: STATUS.QUEUED }, 'QUEUED'), 'Queued for the next exchange'));
  act('edit', () => { m.close(); ctx.navigate(`#/sos?edit=${r.id}`); });
  act('evidence', () => { m.close(); ctx.navigate(`#/sos?link=${r.id}`); });
  act('export', () => downloadText(`resqnet-report-${shortId(r.id)}.json`, JSON.stringify(r, null, 2)));
  act('delete', async () => {
    if (!(await confirmDialog('Delete report?', 'This permanently removes the report from this device only. Copies already shared with other devices are not affected. This cannot be undone.', { confirmText: 'Delete', danger: true }))) return;
    try { await ctx.db.delete('reports', r.id); toast('Report deleted', 'success'); m.close(); onChange?.(); } catch (e) { toast(e.message, 'error'); }
  });
}

export function emptyState(title, text, actionHtml = '') {
  return `<div class="empty"><h3>${esc(title)}</h3><p class="muted">${esc(text)}</p>${actionHtml}</div>`;
}

export { VERIFICATION };
