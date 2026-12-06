// Device Exchange: offline store-and-forward between RESQNET devices via encrypted bundle files.
import { icon, toast, statusBadge, typeBadge, demoBadge, reportTitle, shareOrDownload, canShareFiles, emptyState, openModal } from '../ui.js';
import { buildReportBundle, importBundleText, ineligibleReason, defaultSelection } from '../exchange.js';
import { escapeHtml as esc, formatTime, timeAgo, shortId, formatBytes } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx, params) {
  const [reports, peers, transfers] = await Promise.all([ctx.db.all('reports'), ctx.db.all('peers'), ctx.db.all('transfers')]);
  peers.sort((a, b) => b.lastSeen - a.lastSeen);
  transfers.sort((a, b) => b.at - a.at);
  const peerId = params.peer && peers.some((p) => p.deviceId === params.peer) ? params.peer : '';
  const now = Date.now();
  const candidates = reports.filter((r) => !r.isDemo).sort((a, b) => b.createdAt - a.createdAt);
  const preselected = new Set(defaultSelection(candidates, peerId || null, now).map((r) => r.id));
  const shareFiles = canShareFiles();
  const hasPass = !!ctx.settings.passphrase;

  el.innerHTML = `
    ${pageHead('Device Exchange', 'Move reports between RESQNET devices with no internet, using encrypted bundle files.')}
    <div class="notice info">${icon('bluetooth', 18)}<div>
      <b>How this works offline:</b> web browsers cannot open direct Bluetooth links between two phones, so RESQNET packs reports into an <b>encrypted, signed bundle file</b>.
      Send it with your phone's share menu (<b>Bluetooth file transfer, Nearby/Quick Share, AirDrop</b>), USB or an SD card. The receiving device imports it and returns an <b>ACK file</b>.
      Reports only show <b>ACKNOWLEDGED</b> after that ACK is imported here.
      ${shareFiles ? '<br><span class="badge b-ok">This browser can share files directly</span>' : '<br><span class="badge b-warn">This browser cannot share files directly: bundles will be downloaded, then send them with your file manager</span>'}
    </div></div>
    ${!hasPass ? `<div class="notice warn">${icon('alert', 18)}<div>Set a <b>team passphrase</b> in <a href="#/settings">Settings</a> first. Every device in your team must use the same passphrase to read bundles.</div></div>` : ''}
    <div class="grid cols-2">
      <div class="card">
        <h2>${icon('share')} 1 · Send reports</h2>
        <label>Recipient
          <select id="peer">
            <option value="">New / unknown device</option>
            ${peers.map((p) => `<option value="${esc(p.deviceId)}" ${p.deviceId === peerId ? 'selected' : ''}>${esc(p.alias)} · ${esc(p.fingerprint)}${p.verified ? ' ✓' : ''}</option>`).join('')}
          </select></label>
        <p class="muted small">Choosing a known device skips reports it already has, so nothing is sent back and forth endlessly.</p>
        <div class="row between"><b>Reports</b><span class="row gap"><button class="btn small ghost" id="sel-all">Select eligible</button><button class="btn small ghost" id="sel-none">Clear</button></span></div>
        <ul class="list" id="rep-list" style="margin-top:.5rem;max-height:420px;overflow:auto">
          ${candidates.length ? candidates.map((r) => {
            const why = ineligibleReason(r, peerId || null, now);
            return `<li class="list-item ${why ? 'disabled' : ''}">
              <label class="check" style="margin:0;flex:1;cursor:${why ? 'default' : 'pointer'}">
                <input type="checkbox" value="${r.id}" ${why ? 'disabled' : ''} ${!why && preselected.has(r.id) ? 'checked' : ''}>
                <span><span class="t">${esc(reportTitle(r))}</span><br><span class="meta">${r.received ? `received from ${esc(r.receivedFromAlias || '?')} · hop ${r.hopCount}` : 'created here'} · ${formatTime(r.createdAt)}${why ? ` · <b>${esc(why)}</b>` : ''}</span></span>
              </label>
              <div class="badges">${typeBadge(r.type)} ${statusBadge(r, ctx.settings)}</div></li>`;
          }).join('') : `<li>${emptyState('No reports to send', 'Create an SOS report or analysis first. Demo data is never exchanged.')}</li>`}
        </ul>
        <div class="row gap wrap end" style="margin-top:.8rem">
          <button class="btn" id="dl" ${hasPass ? '' : 'disabled'}>${icon('download', 18)} Download bundle</button>
          <button class="btn primary" id="share" ${hasPass ? '' : 'disabled'}>${icon('share', 18)} ${shareFiles ? 'Share bundle' : 'Create bundle'}</button>
        </div>
      </div>
      <div class="card">
        <h2>${icon('upload')} 2 · Receive a bundle or ACK</h2>
        <p class="muted small">Import a <code>resqnet-reports-…json</code> file to receive reports, or a <code>resqnet-ack-…json</code> file to confirm delivery of reports you sent.</p>
        <label class="dropzone">Choose a bundle file
          <input type="file" id="import" accept=".json,application/json" ${hasPass ? '' : 'disabled'}></label>
        <div id="import-result"></div>
        <h3>This device</h3>
        <dl class="kv">
          <dt>Alias</dt><dd>${esc(ctx.settings.alias)}</dd>
          <dt>Key fingerprint</dt><dd class="mono"><b>${esc(ctx.identity.fingerprint)}</b></dd>
          <dt>Device ID</dt><dd class="mono">${esc(shortId(ctx.identity.deviceId))}…</dd>
        </dl>
        <p class="muted small">Read the fingerprint aloud to the other person. When it matches what their app shows for you, mark the device as verified below. This is how you authenticate devices without a server.</p>
      </div>
    </div>
    <div class="card">
      <h2>${icon('network')} Known devices</h2>
      ${peers.length ? `<div class="table-wrap"><table><thead><tr><th>Alias</th><th>Fingerprint</th><th>Last exchange</th><th>Received from</th><th>Verified</th></tr></thead><tbody>
        ${peers.map((p) => `<tr><td>${esc(p.alias)}</td><td class="mono">${esc(p.fingerprint)}</td><td>${timeAgo(p.lastSeen)}</td><td>${p.reportsReceived} report(s), ${p.acksReceived} ACK(s)</td>
        <td><label class="check" style="margin:0"><input type="checkbox" data-verify="${esc(p.deviceId)}" ${p.verified ? 'checked' : ''}> Fingerprint compared</label></td></tr>`).join('')}
      </tbody></table></div>` : emptyState('No devices yet', 'Devices appear here after you import a bundle or ACK from them.')}
    </div>
    <div class="card">
      <h2>${icon('history')} Transfer history</h2>
      ${transfers.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Direction</th><th>Type</th><th>Device</th><th>Reports</th><th>State</th><th>Notes</th></tr></thead><tbody>
        ${transfers.slice(0, 100).map((t) => `<tr><td>${formatTime(t.at)}</td><td>${t.direction === 'OUT' ? 'Sent' : 'Received'}</td><td>${t.kind}</td><td>${esc(t.peerAlias || 'unknown until ACK')}</td><td>${t.count}</td>
        <td><span class="badge ${t.state === 'ACKNOWLEDGED' || t.state === 'RECEIVED' ? 'b-ok' : t.state === 'FAILED' ? 'b-danger' : 'b-warn'}">${t.state.replace('_', ' ')}</span></td><td class="small">${esc(t.note || '')}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState('No transfers yet', 'Exports and imports are logged here.')}
    </div>`;

  const ctxEx = () => ({ db: ctx.db, identity: ctx.identity, alias: ctx.settings.alias, passphrase: ctx.settings.passphrase });

  el.querySelector('#peer').addEventListener('change', (e) => ctx.navigate(e.target.value ? `#/network?peer=${encodeURIComponent(e.target.value)}` : '#/network'));
  const boxes = () => [...el.querySelectorAll('#rep-list input[type="checkbox"]:not(:disabled)')];
  el.querySelector('#sel-all').addEventListener('click', () => boxes().forEach((b) => { b.checked = true; }));
  el.querySelector('#sel-none').addEventListener('click', () => boxes().forEach((b) => { b.checked = false; }));

  const send = async (preferDownload) => {
    const ids = boxes().filter((b) => b.checked).map((b) => b.value);
    if (!ids.length) { toast('Select at least one report to send.', 'error'); return; }
    const btns = [el.querySelector('#dl'), el.querySelector('#share')];
    btns.forEach((b) => { b.disabled = true; });
    let built;
    try {
      built = await buildReportBundle(ctxEx(), { peerId: el.querySelector('#peer').value || null, reportIds: ids });
      const text = JSON.stringify(built.bundle);
      const outcome = await shareOrDownload(built.filename, text, { preferDownload });
      if (outcome === 'cancelled') { toast('Sharing cancelled. Nothing was marked as sent.', 'info'); return; }
      await built.commit();
      toast(`${built.included.length} report(s) ${outcome === 'shared' ? 'shared' : 'saved as ' + built.filename} (${formatBytes(text.length)}). Status: SENT, waiting for ACK.${built.skipped.length ? ` ${built.skipped.length} skipped.` : ''}`, 'success', 7000);
      ctx.refresh();
    } catch (err) {
      if (built) await built.fail(err).catch(() => {});
      toast(err.message || String(err), 'error');
      ctx.refresh();
    } finally {
      btns.forEach((b) => { if (b.isConnected) b.disabled = false; });
    }
  };
  el.querySelector('#dl').addEventListener('click', () => send(true));
  el.querySelector('#share').addEventListener('click', () => send(false));

  el.querySelector('#import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const out = el.querySelector('#import-result');
    out.innerHTML = '<p class="muted"><span class="spinner"></span> Verifying signature and decrypting…</p>';
    try {
      const text = await file.text();
      const res = await importBundleText(ctxEx(), text);
      if (res.kind === 'REPORTS') {
        const ackText = JSON.stringify(res.ackBundle);
        const html = `<h2>${icon('check')} Bundle received</h2>
          <p>From <b>${esc(res.peer.alias)}</b> · fingerprint <span class="mono">${esc(res.peer.fingerprint)}</span>${res.peer.verified ? ' <span class="badge b-ok">verified</span>' : ' <span class="badge b-warn">not yet verified</span>'}</p>
          <ul class="cap-list"><li><span>New reports saved</span><b>${res.accepted}</b></li><li><span>Duplicates ignored</span><b>${res.duplicates}</b></li><li><span>Rejected</span><b>${res.rejected.length}</b></li></ul>
          ${res.rejected.length ? `<p class="small danger-text">${res.rejected.map((r) => `${esc(shortId(r.id))}: ${esc(r.reason)}`).join('<br>')}</p>` : ''}
          <div class="notice warn">${icon('alert', 18)}<div><b>Send the acknowledgement back</b> so the sender knows delivery succeeded. Without it their reports stay SENT/PENDING.</div></div>
          <div class="row gap wrap end"><button class="btn" data-ack="dl">${icon('download', 18)} Download ACK</button><button class="btn primary" data-ack="share">${icon('share', 18)} Share ACK</button></div>`;
        out.innerHTML = '';
        const m = openModal(html, { onClose: () => ctx.refresh() });
        const sendAck = async (pref) => {
          try {
            const o = await shareOrDownload(res.ackFilename, ackText, { preferDownload: pref, title: 'RESQNET acknowledgement' });
            if (o !== 'cancelled') toast('Acknowledgement ready. Deliver it to the sender.', 'success');
          } catch (err) { toast(err.message, 'error'); }
        };
        m.el.querySelector('[data-ack="dl"]').onclick = () => sendAck(true);
        m.el.querySelector('[data-ack="share"]').onclick = () => sendAck(false);
      } else {
        toast(`Acknowledgement from ${res.peer.alias}: ${res.acknowledged} report(s) ACKNOWLEDGED${res.failed ? `, ${res.failed} not accepted` : ''}.`, res.failed ? 'error' : 'success', 7000);
        ctx.refresh();
      }
    } catch (err) {
      out.innerHTML = `<div class="notice danger">${icon('alert', 18)}<div>${esc(err.message)}</div></div>`;
      toast(err.message, 'error');
    }
  });

  el.querySelectorAll('[data-verify]').forEach((cb) => cb.addEventListener('change', async () => {
    const p = await ctx.db.get('peers', cb.dataset.verify);
    if (!p) return;
    await ctx.db.put('peers', { ...p, verified: cb.checked });
    toast(cb.checked ? `${p.alias} marked as verified` : `${p.alias} verification removed`, 'success');
  }));
}
