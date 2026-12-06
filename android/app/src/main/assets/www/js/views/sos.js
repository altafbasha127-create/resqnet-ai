// SOS Centre: create / edit SOS reports, list own and received reports.
import { icon, toast, locationPicker, statusBadge, verificationBadge, priorityBadge, demoBadge, openReportDetail, emptyState, reportTitle, typeBadge } from '../ui.js';
import { createReport, applyEdit, canEdit, SOS_CATEGORIES, PRIORITIES, LIMITS, TYPES, STATUS } from '../reports.js';
import { fileToAttachment, encodeUnder } from '../imageio.js';
import { tracker, bluetoothStatus } from '../emergency.js';
import { oneTapSOS, photoAlert } from './emergencyFlow.js';
import { escapeHtml as esc, formatTime, formatBytes, dataUrlBytes } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx, params) {
  const editing = params.edit ? await ctx.db.get('reports', params.edit) : null;
  if (params.edit && (!editing || !canEdit(editing))) toast('That report can no longer be edited (it was already shared).', 'error');
  const edit = editing && canEdit(editing) ? editing : null;
  const linkTo = params.link ? await ctx.db.get('reports', params.link) : null;
  const all = await ctx.db.all('reports');
  const mine = all.filter((r) => r.type === TYPES.SOS && !r.received).sort((a, b) => b.createdAt - a.createdAt);
  const received = all.filter((r) => r.type === TYPES.SOS && r.received).sort((a, b) => b.receivedAt - a.receivedAt);
  let attachments = edit ? [...edit.attachments] : [];

  el.innerHTML = `
    ${pageHead(edit ? 'Edit SOS report' : 'SOS Centre', 'Reports are saved on this device instantly, with no network needed. Share them later from the Network screen.')}
    <div class="notice danger">${icon('alert', 18)}<div><b>If you can reach official emergency services, contact them first.</b> Do not enter dangerous areas to collect information.</div></div>
    ${edit ? '' : `
    <div class="card emergency-card">
      <div class="grid cols-2">
        <div>
          <button class="btn big-sos one-tap" id="one-tap" aria-label="Emergency SOS: send my location to emergency contacts">${icon('sos', 26)} EMERGENCY SOS</button>
          <p class="small" style="margin-top:.6rem">One tap sends your <b>location</b> to ${(ctx.settings.contacts || []).length ? `your <b>${ctx.settings.contacts.length} emergency contact(s)</b>` : '<b>your emergency contacts</b>'}. You don't need to type anything.</p>
          ${(ctx.settings.contacts || []).length ? '' : `<div class="notice warn">${icon('alert', 18)}<div>No emergency contacts yet. <a href="#/settings?section=contacts">Add hospitals, ambulance, fire brigade or family</a>.</div></div>`}
          <ul class="cap-list" id="sensors">
            <li><span>${icon('pin', 16)} Location</span><span id="st-loc" class="badge b-neutral">Starting…</span></li>
            <li><span>${icon('eye', 16)} Camera</span><span id="st-cam" class="badge b-neutral">Starting…</span></li>
            <li><span>${icon('bluetooth', 16)} Bluetooth</span><span id="st-bt" class="badge b-neutral">Checking…</span></li>
          </ul>
          <p class="muted small" id="bt-help"></p>
        </div>
        <div>
          <div class="canvas-box camera-box">
            <video id="cam" playsinline muted autoplay></video>
            <span class="canvas-label">SOS camera</span>
            <div class="cam-off muted small" id="cam-off">Starting camera…</div>
          </div>
          <div class="row gap wrap" style="margin-top:.6rem">
            <button class="btn danger" id="snap" disabled>${icon('eye', 18)} Take photo &amp; alert</button>
            <label class="btn ghost" style="margin:0">Use gallery / system camera<input type="file" id="snap-file" accept="image/jpeg,image/png,image/webp" capture="environment" class="hidden"></label>
          </div>
        </div>
      </div>
    </div>`}
    ${linkTo ? `<div class="notice info">${icon('layers', 18)}<div>Adding evidence linked to <b>${esc(reportTitle(linkTo))}</b> (${esc(linkTo.id.slice(0, 8))}). The original report is not changed; this new report references it.</div></div>` : ''}
    <div class="grid cols-2">
      <form class="card" id="sos-form" novalidate>
        <h2>${icon('sos')} ${edit ? 'Edit report' : 'New SOS report'}</h2>
        <label>Incident category *
          <select name="category" required>
            <option value="">Select…</option>
            ${SOS_CATEGORIES.map((c) => `<option ${(edit?.category || (linkTo?.type === 'SOS' ? linkTo.category : '')) === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select></label>
        <label>Short description <span class="muted small">(<span id="desc-count">0</span>/${LIMITS.MAX_DESC})</span>
          <textarea name="description" maxlength="${LIMITS.MAX_DESC}" placeholder="What is happening? How many people visibly need help? Any hazards?">${esc(edit?.description || '')}</textarea></label>
        <div class="grid2">
          <label>Priority
            <select name="priority">${PRIORITIES.map((p) => `<option ${(edit?.priority || 'HIGH') === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
          <label>Your name (optional)
            <input name="reporterName" maxlength="${LIMITS.MAX_NAME}" value="${esc(edit?.reporterName || '')}" autocomplete="off"></label>
        </div>
        <div id="loc"></div>
        <label>Photo evidence (optional, up to ${LIMITS.MAX_ATTACHMENTS}, compressed to ≤256 KB, location metadata removed)
          <input type="file" id="photo" accept="image/jpeg,image/png,image/webp" capture="environment"></label>
        <div class="thumbs" id="thumbs"></div>
        <label class="check"><input type="checkbox" name="review"> Flag for human verification</label>
        <div class="field-error" id="form-error" role="alert"></div>
        <div class="row gap wrap end">
          ${edit ? '<a class="btn ghost" href="#/sos">Cancel</a>' : ''}
          <button type="submit" class="btn" data-mode="draft">Save draft</button>
          <button type="submit" class="btn danger" data-mode="queue">${icon('check', 18)} Save &amp; queue for sharing</button>
        </div>
      </form>
      <div>
        <div class="card">
          <h2>My SOS reports</h2>
          ${mine.length ? `<ul class="list">${mine.map((r) => `
            <li class="list-item" data-id="${r.id}"><div><div class="t">${esc(r.category)} ${demoBadge(r)}</div>
            <div class="meta">${formatTime(r.createdAt)}${r.location ? ' · located' : ''}${r.incidentId ? ' · linked evidence' : ''}</div></div>
            <div class="badges">${priorityBadge(r.priority)} ${statusBadge(r, ctx.settings)}</div></li>`).join('')}</ul>`
            : emptyState('No reports yet', 'Reports you create appear here with their delivery status.')}
        </div>
        <div class="card">
          <h2>Received from other devices</h2>
          ${received.length ? `<ul class="list">${received.map((r) => `
            <li class="list-item" data-id="${r.id}"><div><div class="t">${esc(r.category)}</div>
            <div class="meta">from ${esc(r.receivedFromAlias || 'device')} · hop ${r.hopCount} · ${formatTime(r.createdAt)}</div></div>
            <div class="badges">${typeBadge(r.type)} ${verificationBadge(r.verification)}</div></li>`).join('')}</ul>`
            : emptyState('Nothing received yet', 'Import a bundle on the Network screen to receive reports.')}
        </div>
      </div>
    </div>`;

  const form = el.querySelector('#sos-form');
  const desc = form.description;
  const count = el.querySelector('#desc-count');
  const updCount = () => { count.textContent = desc.value.length; };
  desc.addEventListener('input', updCount);
  updCount();
  const loc = locationPicker(el.querySelector('#loc'), edit?.location || linkTo?.location || null);
  if (edit?.verification === 'NEEDS_REVIEW') form.review.checked = true;

  const thumbs = el.querySelector('#thumbs');
  const drawThumbs = () => {
    thumbs.innerHTML = attachments.map((a, i) => `<div style="position:relative"><img src="${a}" alt="attachment ${i + 1}"><button type="button" class="btn small danger" style="position:absolute;top:4px;right:4px" data-rm="${i}" aria-label="Remove photo">${icon('x', 14)}</button><div class="muted small">${formatBytes(dataUrlBytes(a))}</div></div>`).join('');
    thumbs.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { attachments.splice(+b.dataset.rm, 1); drawThumbs(); }));
  };
  drawThumbs();
  el.querySelector('#photo').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (attachments.length >= LIMITS.MAX_ATTACHMENTS) { toast(`Maximum ${LIMITS.MAX_ATTACHMENTS} photos per report`, 'error'); return; }
    try { attachments.push(await fileToAttachment(file)); drawThumbs(); } catch (err) { toast(err.message, 'error'); }
  });

  let mode = 'queue';
  form.querySelectorAll('button[type="submit"]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = el.querySelector('#form-error');
    errBox.textContent = '';
    try {
      const location = loc.get();
      const fields = {
        type: TYPES.SOS,
        category: form.category.value,
        description: desc.value,
        priority: form.priority.value,
        reporterName: form.reporterName.value,
        location,
        attachments,
        verification: form.review.checked ? 'NEEDS_REVIEW' : 'UNVERIFIED',
      };
      if (!fields.category) throw new Error('Choose an incident category.');
      let saved;
      if (edit) {
        saved = await applyEdit(edit, { ...fields, reporterName: fields.reporterName.trim() || null, description: fields.description.trim(), status: mode === 'queue' ? STATUS.QUEUED : edit.status });
      } else {
        saved = await createReport({ ...fields, queue: mode === 'queue', incidentId: linkTo ? (linkTo.incidentId || linkTo.id) : null }, ctx.identity.deviceId, { ttlHours: ctx.settings.ttlH });
      }
      await ctx.db.put('reports', saved);
      toast(mode === 'queue' ? 'SOS saved and queued. Share it from the Network screen.' : 'SOS draft saved on this device.', 'success');
      ctx.navigate('#/sos');
    } catch (err) {
      errBox.textContent = err.message;
      toast(err.message, 'error');
    }
  });

  el.querySelectorAll('[data-id]').forEach((li) => li.addEventListener('click', async () => {
    const r = await ctx.db.get('reports', li.dataset.id);
    if (r) openReportDetail(ctx, r, () => ctx.refresh());
  }));

  if (edit) return undefined;
  return startEmergencySensors(el, ctx, loc, () => edit || form.dataset.locTouched === '1');
}

/** Turns on location + camera automatically and shows Bluetooth status. Returns a cleanup function. */
function startEmergencySensors(el, ctx, loc, locLocked) {
  const setBadge = (id, text, cls) => { const b = el.querySelector(id); if (b) { b.textContent = text; b.className = `badge ${cls}`; } };
  let stream = null;
  let stopped = false;
  ctx.onEmergencySaved = () => toast('SOS report saved locally and queued for device exchange.', 'success');

  // --- Location (auto) ---
  const form = el.querySelector('#sos-form');
  form.querySelector('[data-k="on"]')?.addEventListener('change', () => { form.dataset.locTouched = '1'; });
  let prefilled = false;
  const onFix = (fix, err) => {
    if (fix) {
      setBadge('#st-loc', `ON · ±${fix.accuracyM} m`, 'b-ok');
      if (!prefilled && !locLocked()) { loc.set(fix); prefilled = true; }
    } else if (err === 'denied') setBadge('#st-loc', 'Permission denied', 'b-danger');
    else if (err) setBadge('#st-loc', 'Searching for GPS…', 'b-warn');
  };
  const unsub = tracker.onChange(onFix);
  if (!tracker.supported) setBadge('#st-loc', 'Not supported', 'b-danger');
  else { setBadge('#st-loc', 'Searching for GPS…', 'b-warn'); tracker.start(); if (tracker.last) onFix(tracker.last, null); }

  // --- Camera (auto) ---
  const video = el.querySelector('#cam');
  const camOff = el.querySelector('#cam-off');
  const snap = el.querySelector('#snap');
  (async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setBadge('#st-cam', 'Not supported', 'b-danger');
      camOff.textContent = 'Live camera not supported here. Use "gallery / system camera".';
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      video.srcObject = s;
      await video.play().catch(() => {});
      camOff.classList.add('hidden');
      snap.disabled = false;
      setBadge('#st-cam', 'ON', 'b-ok');
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      setBadge('#st-cam', denied ? 'Permission denied' : 'No camera found', 'b-danger');
      camOff.textContent = denied ? 'Camera permission denied. Allow it in browser settings, or use "gallery / system camera".' : 'No camera available. Use "gallery / system camera".';
    }
  })();

  // --- Bluetooth (status only: browsers cannot switch it on) ---
  bluetoothStatus().then((st) => {
    if (stopped) return;
    const help = el.querySelector('#bt-help');
    if (st === 'on') { setBadge('#st-bt', 'Available', 'b-ok'); help.textContent = 'Bluetooth is available for sending report bundles to nearby RESQNET devices (Network screen).'; }
    else if (st === 'off') { setBadge('#st-bt', 'OFF: turn it on', 'b-danger'); help.textContent = 'Swipe down and turn on Bluetooth in quick settings. A web app cannot switch it on for you.'; }
    else { setBadge('#st-bt', 'Turn on manually', 'b-warn'); help.textContent = 'This browser can\'t read the Bluetooth state or switch it on. Turn it on in quick settings to share bundles with nearby devices.'; }
  });

  // --- Actions ---
  el.querySelector('#one-tap').addEventListener('click', () => oneTapSOS(ctx));
  snap.addEventListener('click', () => {
    if (!stream || !video.videoWidth) { toast('Camera is not ready yet.', 'error'); return; }
    const c = document.createElement('canvas');
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    c.width = Math.round(video.videoWidth * scale);
    c.height = Math.round(video.videoHeight * scale);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    try { photoAlert(ctx, encodeUnder(c), tracker.fresh()); } catch (e) { toast(e.message, 'error'); }
  });
  el.querySelector('#snap-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { photoAlert(ctx, await fileToAttachment(f), tracker.fresh()); } catch (err) { toast(err.message, 'error'); }
  });

  return () => {
    stopped = true;
    unsub();
    tracker.stop();
    if (stream) stream.getTracks().forEach((t) => t.stop());
    ctx.onEmergencySaved = null;
  };
}
