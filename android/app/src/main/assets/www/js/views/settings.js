// Settings: device, security, store-and-forward, fusion weights, demo mode, privacy, data deletion.
import { icon, toast, confirmDialog } from '../ui.js';
import { DEFAULT_FUSION_SETTINGS, FACTOR_INFO } from '../fusion.js';
import { loadDemo, clearDemo } from '../demo.js';
import { Database } from '../db.js';
import { escapeHtml as esc, formatBytes, clamp, uuid } from '../util.js';
import { CONTACT_TYPES, validateContact, normalizePhone, telHref } from '../emergency.js';
import { LIMITS } from '../reports.js';
import { pageHead } from './common.js';

export async function render(el, ctx, params = {}) {
  const s = ctx.settings;
  const contacts = s.contacts || [];
  const reports = await ctx.db.all('reports');
  const demoCount = reports.filter((r) => r.isDemo).length;
  let est = null;
  try { est = navigator.storage?.estimate ? await navigator.storage.estimate() : null; } catch { est = null; }
  let persisted = false;
  try { persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false; } catch { persisted = false; }

  el.innerHTML = `
    ${pageHead('Settings', 'All settings are stored on this device only.')}
    <div class="grid cols-2">
      <form class="card" id="dev">
        <h2>${icon('shield')} Device &amp; security</h2>
        <label>Device alias<input name="alias" maxlength="40" value="${esc(s.alias)}" required></label>
        <label>Team passphrase (same on every team device, min 6 characters)
          <div class="row gap"><input name="passphrase" type="password" minlength="6" value="${esc(s.passphrase)}" autocomplete="off"><button type="button" class="btn small ghost" id="show">Show</button></div></label>
        <p class="muted small">Bundles are encrypted with AES-256-GCM using a key derived from this passphrase (PBKDF2, 210,000 iterations) and signed with this device's private key, which cannot be exported. Share the passphrase in person, never inside a bundle.</p>
        <dl class="kv"><dt>Key fingerprint</dt><dd class="mono"><b>${esc(ctx.identity.fingerprint)}</b></dd><dt>Device ID</dt><dd class="mono small">${esc(ctx.identity.deviceId)}</dd></dl>
        <div class="row end"><button class="btn primary" type="submit">Save</button></div>
      </form>
      <form class="card" id="fwd">
        <h2>${icon('network')} Store-and-forward</h2>
        <label>Report lifetime (hours, new reports)<input name="ttlH" type="number" min="1" max="720" value="${s.ttlH}"></label>
        <label>Show SENT as PENDING after no ACK for (minutes)<input name="ackTimeoutMin" type="number" min="1" max="10080" value="${s.ackTimeoutMin}"></label>
        <ul class="cap-list small">
          <li><span>Maximum forwarding hops</span><b>${LIMITS.MAX_HOPS}</b></li>
          <li><span>Max attachment size</span><b>256 KB × ${LIMITS.MAX_ATTACHMENTS}</b></li>
          <li><span>Max reports per bundle</span><b>${LIMITS.MAX_REPORTS_PER_BUNDLE}</b></li>
        </ul>
        <div class="row end" style="margin-top:.8rem"><button class="btn primary" type="submit">Save</button></div>
      </form>
    </div>
    <div class="card emergency-card" id="contacts">
      <h2>${icon('sos')} Emergency contacts</h2>
      <p class="muted small">Used by <b>EMERGENCY SOS</b> and photo alerts. Add the numbers of your local hospital, ambulance, fire brigade, rescue service, police or family. Check the correct numbers for your area: RESQNET does not include any by default. Contacts are stored only on this device.</p>
      ${contacts.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Phone</th><th></th></tr></thead><tbody>
        ${contacts.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.type)}</td><td class="mono">${esc(c.phone)}</td>
        <td style="text-align:right"><a class="btn small ghost" href="${esc(telHref(c.phone))}">Call</a> <button class="btn small danger ghost" data-del="${esc(c.id)}" aria-label="Remove ${esc(c.name)}">${icon('trash', 14)}</button></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="notice warn">${icon('alert', 18)}<div>No emergency contacts yet. One-tap SOS cannot alert anyone until you add at least one.</div></div>`}
      <form id="add-contact" class="grid cols-4" style="align-items:end;margin-top:.8rem" novalidate>
        <label>Name<input name="name" maxlength="60" placeholder="e.g. City Hospital" required></label>
        <label>Type<select name="type">${CONTACT_TYPES.map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>
        <label>Phone<input name="phone" type="tel" maxlength="24" placeholder="e.g. +1 555 0100" required></label>
        <label><button class="btn primary" type="submit" style="width:100%">${icon('plus', 18)} Add contact</button></label>
      </form>
      <form id="sender" class="row gap wrap" style="align-items:end" novalidate>
        <label style="flex:1;min-width:220px">Your name in alerts (optional)<input name="senderName" maxlength="60" value="${esc(s.senderName || '')}" placeholder="Left out if empty"></label>
        <label><button class="btn" type="submit">Save name</button></label>
      </form>
    </div>
    <form class="card" id="fusion">
      <h2>${icon('incidents')} Incident fusion rules</h2>
      <div class="grid2">
        <label>Grouping distance (metres)<input name="distanceM" type="number" min="10" max="10000" value="${s.fusion.distanceM}"></label>
        <label>Grouping time window (hours)<input name="windowH" type="number" min="0.5" max="168" step="0.5" value="${s.fusion.windowH}"></label>
      </div>
      <h3>Review-priority weights (0–100, normalised automatically)</h3>
      <div class="grid cols-2">${Object.keys(DEFAULT_FUSION_SETTINGS.weights).map((k) => `
        <label>${esc(FACTOR_INFO[k])}<input name="w_${k}" type="number" min="0" max="100" value="${s.fusion.weights[k]}"></label>`).join('')}</div>
      <div class="row gap end"><button type="button" class="btn ghost" id="reset-w">Reset defaults</button><button class="btn primary" type="submit">Save rules</button></div>
    </form>
    <div class="grid cols-2">
      <div class="card">
        <h2>Demo mode</h2>
        <p class="muted small">Loads realistic sample incidents so judges can explore fusion, maps and history. Every sample shows a <span class="badge b-demo">DEMO</span> badge, is never sent to other devices, and uses illustrative coordinates.</p>
        <p>${demoCount ? `<b>${demoCount}</b> demo record(s) currently loaded.` : 'No demo data loaded.'}</p>
        <div class="row gap wrap"><button class="btn primary" id="demo-load">Load demo data</button><button class="btn ghost" id="demo-clear" ${demoCount ? '' : 'disabled'}>Clear demo data</button></div>
      </div>
      <div class="card">
        <h2>Storage</h2>
        <ul class="cap-list">
          <li><span>Reports stored</span><b>${reports.length}</b></li>
          <li><span>Storage used / available</span><b>${est ? `${formatBytes(est.usage || 0)} / ${formatBytes(est.quota || 0)}` : 'unknown'}</b></li>
          <li><span>Protected from automatic browser cleanup</span><b>${persisted ? 'Yes' : 'No'}</b></li>
        </ul>
        ${persisted ? '' : '<button class="btn small" id="persist" style="margin-top:.6rem">Ask browser to keep data</button>'}
      </div>
    </div>
    <div class="card">
      <h2>Privacy</h2>
      <ul class="small">
        <li>No accounts, servers, analytics or cloud services. Everything stays on this device unless you export or share a bundle.</li>
        <li>Location is off by default and attached per report only when you choose. It is rounded to about 110 m unless you tick "exact".</li>
        <li>Photos are re-encoded before saving, which removes embedded metadata such as GPS tags.</li>
        <li>The device ID is random, not derived from your phone, SIM, accounts or contacts. No contacts, messages or phone numbers are accessed.</li>
        <li>Data stored in the browser is protected by your device lock and browser profile. It is not separately encrypted at rest. Bundles and their contents are encrypted in transit.</li>
      </ul>
    </div>
    <div class="card danger-card">
      <h2>${icon('trash')} Delete all local data</h2>
      <p class="muted small">Permanently erases every report, transfer record, known device, setting and this device's keys from this browser. Copies already shared with other devices are not affected.</p>
      <button class="btn danger" id="wipe">Delete everything on this device</button>
    </div>`;

  el.querySelector('#add-contact').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const field = (n) => f.elements.namedItem(n).value;
    const c = { id: uuid(), name: field('name').trim(), type: field('type'), phone: field('phone').trim() };
    const errors = validateContact(c);
    if (errors.length) { toast(errors[0], 'error'); return; }
    if (contacts.some((x) => normalizePhone(x.phone) === normalizePhone(c.phone))) { toast('That number is already saved.', 'error'); return; }
    if (contacts.length >= 20) { toast('Maximum 20 emergency contacts.', 'error'); return; }
    await ctx.saveSettings({ contacts: [...contacts, c] });
    toast(`${c.name} added to emergency contacts.`, 'success');
    ctx.navigate('#/settings?section=contacts');
  });
  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const c = contacts.find((x) => x.id === b.dataset.del);
    if (!c || !(await confirmDialog('Remove contact?', `${c.name} (${c.phone}) will no longer receive SOS alerts.`, { confirmText: 'Remove', danger: true }))) return;
    await ctx.saveSettings({ contacts: contacts.filter((x) => x.id !== c.id) });
    toast('Contact removed.', 'success');
    ctx.navigate('#/settings?section=contacts');
  }));
  el.querySelector('#sender').addEventListener('submit', async (e) => {
    e.preventDefault();
    await ctx.saveSettings({ senderName: e.target.senderName.value.trim().slice(0, 60) });
    toast('Name for alerts saved.', 'success');
  });
  if (params.section === 'contacts') el.querySelector('#contacts').scrollIntoView({ block: 'start' });

  el.querySelector('#show').addEventListener('click', (e) => {
    const inp = el.querySelector('[name="passphrase"]');
    inp.type = inp.type === 'password' ? 'text' : 'password';
    e.target.textContent = inp.type === 'password' ? 'Show' : 'Hide';
  });
  el.querySelector('#dev').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alias = e.target.alias.value.trim().slice(0, 40);
    const pass = e.target.passphrase.value;
    if (!alias) { toast('Alias cannot be empty.', 'error'); return; }
    if (pass && pass.length < 6) { toast('Passphrase must be at least 6 characters.', 'error'); return; }
    await ctx.saveSettings({ alias, passphrase: pass });
    toast('Device settings saved.', 'success');
  });
  el.querySelector('#fwd').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ttlH = clamp(parseInt(e.target.ttlH.value, 10) || 72, 1, 720);
    const ackTimeoutMin = clamp(parseInt(e.target.ackTimeoutMin.value, 10) || 30, 1, 10080);
    await ctx.saveSettings({ ttlH, ackTimeoutMin });
    toast('Store-and-forward settings saved.', 'success');
    ctx.refresh();
  });
  el.querySelector('#fusion').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const weights = {};
    for (const k of Object.keys(DEFAULT_FUSION_SETTINGS.weights)) weights[k] = clamp(parseFloat(f[`w_${k}`].value) || 0, 0, 100);
    if (Object.values(weights).every((w) => w === 0)) { toast('At least one weight must be above 0.', 'error'); return; }
    await ctx.saveSettings({ fusion: { distanceM: clamp(parseFloat(f.distanceM.value) || 250, 10, 10000), windowH: clamp(parseFloat(f.windowH.value) || 6, 0.5, 168), weights } });
    toast('Fusion rules saved. Scores are recalculated automatically.', 'success');
  });
  el.querySelector('#reset-w').addEventListener('click', async () => {
    await ctx.saveSettings({ fusion: structuredClone(DEFAULT_FUSION_SETTINGS) });
    toast('Fusion rules reset to defaults.', 'success');
    ctx.refresh();
  });
  el.querySelector('#demo-load').addEventListener('click', async () => {
    try {
      if (demoCount) await clearDemo(ctx.db);
      const n = await loadDemo(ctx.db, ctx.settings.ttlH);
      toast(`${n} DEMO records loaded. Open Incident Fusion to explore.`, 'success');
      ctx.refresh();
    } catch (err) { toast(err.message, 'error'); }
  });
  el.querySelector('#demo-clear').addEventListener('click', async () => {
    const n = await clearDemo(ctx.db);
    toast(`${n} demo record(s) removed.`, 'success');
    ctx.refresh();
  });
  el.querySelector('#persist')?.addEventListener('click', async () => {
    try {
      const ok = await navigator.storage.persist();
      toast(ok ? 'The browser will keep RESQNET data.' : 'The browser declined. Installing the app to the home screen usually helps.', ok ? 'success' : 'info');
      ctx.refresh();
    } catch (err) { toast(err.message, 'error'); }
  });
  el.querySelector('#wipe').addEventListener('click', async () => {
    if (!(await confirmDialog('Delete all local data?', `This permanently erases ${reports.length} report(s), all transfer history, known devices, settings and this device's keys. It cannot be undone.`, { confirmText: 'Delete everything', danger: true }))) return;
    try {
      ctx.db.close();
      await Database.deleteDatabase(ctx.db.name);
      if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
      location.hash = '#/dashboard';
      location.reload();
    } catch (err) { toast(err.message, 'error'); }
  });
}
