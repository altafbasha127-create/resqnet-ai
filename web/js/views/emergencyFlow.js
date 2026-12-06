// Emergency alert flows: one-tap SOS and photo alert to emergency contacts.
import { icon, toast, openModal } from '../ui.js';
import { tracker, buildAlertMessage, smsHref, telHref, mapLink } from '../emergency.js';
import { createReport, applyEdit, canEdit, TYPES } from '../reports.js';
import { b64ToBytes } from '../crypto.js';
import { escapeHtml as esc } from '../util.js';

export const SITUATIONS = ['Fire', 'Flood', 'Building collapse', 'Medical emergency', 'Person reported trapped', 'Landslide', 'Road blocked', 'Other'];

const exactLoc = (l) => (l ? { lat: +l.lat.toFixed(6), lon: +l.lon.toFixed(6), accuracyM: l.accuracyM ?? null, precision: 'exact' } : null);

function contactsBlock(ctx, body) {
  const contacts = ctx.settings.contacts || [];
  if (!contacts.length) {
    return `<div class="notice danger">${icon('alert', 18)}<div><b>No emergency contacts saved.</b> Add hospitals, ambulance, fire brigade or family in
      <a href="#/settings" data-close>Settings → Emergency contacts</a> so alerts can be sent in one tap.</div></div>`;
  }
  return `
    <a class="btn danger" style="width:100%;min-height:56px;font-size:1.05rem" href="${esc(smsHref(contacts.map((c) => c.phone), body))}" data-sms>${icon('share', 20)} Send SMS to ${contacts.length} emergency contact(s)</a>
    <p class="muted small" style="margin:.4rem 0 .8rem">Opens your SMS app with every contact and the message filled in. Press <b>Send</b> there. SMS works without internet, but needs mobile signal.</p>
    <div class="row gap wrap">${contacts.map((c) => `<a class="btn small" href="${esc(telHref(c.phone))}">📞 Call ${esc(c.name)} <span class="muted">(${esc(c.type)})</span></a>`).join('')}</div>`;
}

function dataUrlToFile(dataUrl, name) {
  const [head, b64] = dataUrl.split(',');
  const type = /data:([^;]+)/.exec(head)?.[1] || 'image/jpeg';
  return new File([b64ToBytes(b64)], name, { type });
}

/**
 * ONE-TAP SOS: shares the current location with all emergency contacts without asking
 * the user for any information. Also saves a CRITICAL SOS report for Bluetooth/bundle exchange.
 */
export async function oneTapSOS(ctx) {
  const contacts = ctx.settings.contacts || [];
  const quick = tracker.fresh(120000);
  // If we already have a recent GPS fix, open the SMS app immediately (inside the tap gesture).
  if (quick && contacts.length) {
    const body = buildAlertMessage({ situation: 'Emergency (one-tap SOS)', location: quick, senderName: ctx.settings.senderName });
    window.location.href = smsHref(contacts.map((c) => c.phone), body);
  }
  const m = openModal(`<div id="ots"><h2>${icon('sos')} Emergency SOS</h2><p><span class="spinner"></span> Getting your location…</p></div>`);
  const loc = quick || (await tracker.getOnce(8000));
  const body = buildAlertMessage({ situation: 'Emergency (one-tap SOS)', location: loc, senderName: ctx.settings.senderName });

  let saved = null;
  try {
    saved = await createReport({
      type: TYPES.SOS, category: 'Emergency (one-tap)', priority: 'CRITICAL', queue: true,
      description: 'One-tap emergency SOS. No details entered by the user.', location: exactLoc(loc),
    }, ctx.identity.deviceId, { ttlHours: ctx.settings.ttlH });
    await ctx.db.put('reports', saved);
  } catch (e) { toast(`Could not save the SOS locally: ${e.message}`, 'error'); }

  const host = m.el.querySelector('#ots');
  if (!host) return;
  host.innerHTML = `
    <h2>${icon('sos')} Emergency SOS ready</h2>
    ${loc ? `<div class="notice ok">${icon('pin', 18)}<div>Location: <b>${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)}</b> (±${loc.accuracyM} m). Your <b>exact</b> location is included in the alert.</div></div>`
      : `<div class="notice warn">${icon('alert', 18)}<div>No GPS location available (permission denied or no signal). The alert is still sent, asking contacts to call you. Turn on Location for better results.</div></div>`}
    ${contactsBlock(ctx, body)}
    <h3>Message</h3>
    <pre class="small" style="white-space:pre-wrap;background:#0c1524;padding:.7rem;border-radius:8px;border:1px solid var(--line)">${esc(body)}</pre>
    <div class="row gap wrap end">
      <button class="btn" data-share>${icon('share', 18)} Share via other app</button>
      ${loc ? `<a class="btn ghost" href="${esc(mapLink(loc))}" target="_blank" rel="noopener">Open map</a>` : ''}
    </div>
    <p class="muted small">${saved ? 'A CRITICAL SOS report was also saved and queued, so it can be passed to nearby RESQNET devices from the Network screen.' : ''}</p>`;
  // Try to open the SMS app automatically (some browsers block this after a delay; the button above always works).
  if (!quick && contacts.length) {
    try { window.location.href = smsHref(contacts.map((c) => c.phone), body); } catch { /* button fallback */ }
  }
  host.querySelector('[data-close]')?.addEventListener('click', () => m.close());
  host.querySelector('[data-share]').addEventListener('click', async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'SOS EMERGENCY', text: body });
      else { await navigator.clipboard.writeText(body); toast('Message copied. Paste it into any app.', 'success'); }
    } catch (e) { if (e.name !== 'AbortError') toast(e.message, 'error'); }
  });
  ctx.onEmergencySaved?.();
}

/**
 * PHOTO ALERT: after a photo is taken, send it with location and situation to emergency contacts.
 * The situation is chosen with one tap: RESQNET has no offline AI model that can reliably describe a photo,
 * so it does not guess.
 */
export function photoAlert(ctx, photoDataUrl, initialLoc = null) {
  let situation = 'Emergency (not specified)';
  let loc = initialLoc || tracker.fresh(120000);
  let report = null;
  const m = openModal(`
    <h2>${icon('sos')} Send photo alert</h2>
    <div class="thumbs"><img src="${photoDataUrl}" alt="captured photo" style="max-height:220px"></div>
    <h3>What is happening? <span class="muted small">(tap one)</span></h3>
    <div class="row gap wrap" id="sit">${SITUATIONS.map((s) => `<button type="button" class="btn small" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>
    <p class="muted small">RESQNET can't identify the situation from the photo automatically (no offline AI model), so you choose what you see. Contacts see the photo themselves.</p>
    <label>Extra details (optional)<input id="note" maxlength="200" placeholder="e.g. 2 people injured, smoke on 2nd floor"></label>
    <div id="locline"></div>
    <div id="send"></div>
    <div class="row gap wrap end" style="margin-top:.8rem">
      <button class="btn primary" id="share-photo">${icon('share', 18)} Share photo + location</button>
    </div>
    <p class="muted small">Photos can't be attached to an SMS link, so use <b>Share photo</b> to send it by WhatsApp/MMS/email or Bluetooth. The SMS alert carries the location and situation.</p>`, { wide: true });

  const body = () => buildAlertMessage({ situation, location: loc, note: m.el.querySelector('#note').value, senderName: ctx.settings.senderName, withPhoto: true });
  const draw = () => {
    m.el.querySelector('#locline').innerHTML = loc
      ? `<div class="notice ok">${icon('pin', 18)}<div>Location attached: <b>${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)}</b> (±${loc.accuracyM} m)</div></div>`
      : `<div class="notice warn">${icon('alert', 18)}<div><span class="spinner"></span> Waiting for GPS… The alert can be sent without it.</div></div>`;
    m.el.querySelector('#send').innerHTML = contactsBlock(ctx, body());
    m.el.querySelector('[data-close]')?.addEventListener('click', () => m.close());
    m.el.querySelector('[data-sms]')?.addEventListener('click', () => { save(); });
  };

  const save = async () => {
    try {
      const fields = {
        type: TYPES.SOS, category: SITUATIONS.includes(situation) ? situation : 'Other', priority: 'CRITICAL',
        description: [`Photo alert sent to emergency contacts.`, m.el.querySelector('#note').value.trim()].filter(Boolean).join(' '),
        location: exactLoc(loc), attachments: [photoDataUrl],
      };
      if (report && canEdit(report)) report = await applyEdit(report, fields);
      else if (!report) report = await createReport({ ...fields, queue: true }, ctx.identity.deviceId, { ttlHours: ctx.settings.ttlH });
      await ctx.db.put('reports', report);
      ctx.onEmergencySaved?.();
    } catch (e) { toast(`Could not save the report: ${e.message}`, 'error'); }
  };

  m.el.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => {
    situation = b.dataset.s;
    m.el.querySelectorAll('[data-s]').forEach((x) => x.classList.toggle('primary', x === b));
    draw();
  }));
  m.el.querySelector('#note').addEventListener('input', () => {
    const a = m.el.querySelector('[data-sms]');
    if (a) a.href = smsHref((ctx.settings.contacts || []).map((c) => c.phone), body());
  });
  m.el.querySelector('#share-photo').addEventListener('click', async () => {
    await save();
    const file = dataUrlToFile(photoDataUrl, `sos-photo-${Date.now()}.jpg`);
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'SOS EMERGENCY', text: body() });
      } else {
        const a = document.createElement('a');
        a.href = photoDataUrl; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
        try { await navigator.clipboard.writeText(body()); } catch { /* clipboard optional */ }
        toast('This browser cannot share photos directly: the photo was saved and the message copied. Send both with your messaging app.', 'info', 8000);
      }
    } catch (e) { if (e.name !== 'AbortError') toast(e.message, 'error'); }
  });

  draw();
  if (!loc) {
    tracker.getOnce(10000).then((l) => { if (l && m.el.isConnected) { loc = l; draw(); } });
  }
  return m;
}
