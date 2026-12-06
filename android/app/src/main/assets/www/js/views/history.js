// Incident History: every stored report with filters, detail view and export.
import { icon, toast, statusBadge, verificationBadge, typeBadge, demoBadge, priorityBadge, reportTitle, openReportDetail, downloadText, emptyState, confirmDialog } from '../ui.js';
import { displayStatus, isExpired, STATUS } from '../reports.js';
import { escapeHtml as esc, formatTime } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx) {
  const reports = (await ctx.db.all('reports')).sort((a, b) => b.createdAt - a.createdAt);
  const f = { q: '', type: '', origin: '', status: '', showExpired: true };

  el.innerHTML = `
    ${pageHead('Incident History', 'All reports stored on this device, created here or received from others.',
      `<button class="btn" id="export">${icon('download', 18)} Export all (JSON)</button><button class="btn ghost" id="purge">${icon('trash', 18)} Remove expired</button>`)}
    <div class="card">
      <div class="grid cols-4">
        <label>Search<input id="q" placeholder="Text, category, ID…"></label>
        <label>Type<select id="type"><option value="">All</option><option value="SOS">SOS</option><option value="SATELLITE">Satellite</option><option value="VISUAL">Visual</option><option value="THERMAL">Thermal</option></select></label>
        <label>Origin<select id="origin"><option value="">All</option><option value="mine">Created here</option><option value="received">Received</option><option value="demo">Demo only</option></select></label>
        <label>Status<select id="status"><option value="">All</option>${Object.values(STATUS).map((s) => `<option>${s}</option>`).join('')}</select></label>
      </div>
      <p class="muted small" id="count"></p>
      <ul class="list" id="list"></ul>
    </div>`;

  const list = el.querySelector('#list');
  const draw = () => {
    const now = Date.now();
    const q = f.q.toLowerCase();
    const rows = reports.filter((r) => {
      if (f.type && r.type !== f.type) return false;
      if (f.origin === 'mine' && (r.received || r.isDemo)) return false;
      if (f.origin === 'received' && !r.received) return false;
      if (f.origin === 'demo' && !r.isDemo) return false;
      if (f.status && displayStatus(r, now, ctx.settings.ackTimeoutMin * 60000) !== f.status) return false;
      if (q && !`${r.id} ${r.category} ${r.description} ${reportTitle(r)}`.toLowerCase().includes(q)) return false;
      return true;
    });
    el.querySelector('#count').textContent = `${rows.length} of ${reports.length} report(s)`;
    list.innerHTML = rows.length ? rows.map((r) => `
      <li class="list-item" data-id="${r.id}">
        <div><div class="t">${esc(reportTitle(r))} ${demoBadge(r)} ${isExpired(r, now) ? '<span class="badge b-neutral">EXPIRED</span>' : ''}</div>
        <div class="meta">${formatTime(r.createdAt)} · ${r.received ? `received from ${esc(r.receivedFromAlias || '?')}, hop ${r.hopCount}` : r.isDemo ? 'demo data' : 'created here'} · ${esc(r.id.slice(0, 8))}</div></div>
        <div class="badges">${typeBadge(r.type)} ${priorityBadge(r.priority)} ${statusBadge(r, ctx.settings)} ${verificationBadge(r.verification)}</div>
      </li>`).join('') : `<li>${emptyState('No matching reports', reports.length ? 'Change the filters.' : 'Nothing stored yet.')}</li>`;
  };
  draw();
  const bind = (id, key) => el.querySelector(`#${id}`).addEventListener('input', (e) => { f[key] = e.target.value; draw(); });
  bind('q', 'q'); bind('type', 'type'); bind('origin', 'origin'); bind('status', 'status');
  list.addEventListener('click', (e) => {
    const li = e.target.closest('[data-id]');
    if (!li) return;
    const r = reports.find((x) => x.id === li.dataset.id);
    if (r) openReportDetail(ctx, r, () => ctx.refresh());
  });
  el.querySelector('#export').addEventListener('click', () => {
    if (!reports.length) { toast('Nothing to export yet.', 'info'); return; }
    downloadText(`resqnet-export-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ exportedAt: Date.now(), device: ctx.settings.alias, note: 'Unencrypted export. Handle with care.', reports }, null, 2));
    toast('Export downloaded. It is NOT encrypted, so store it safely.', 'success');
  });
  el.querySelector('#purge').addEventListener('click', async () => {
    const expired = reports.filter((r) => isExpired(r));
    if (!expired.length) { toast('No expired reports.', 'info'); return; }
    if (!(await confirmDialog('Remove expired reports?', `${expired.length} expired report(s) will be permanently deleted from this device. This cannot be undone.`, { confirmText: 'Delete', danger: true }))) return;
    for (const r of expired) await ctx.db.delete('reports', r.id);
    toast(`${expired.length} expired report(s) removed from this device.`, 'success');
    ctx.refresh();
  });
}
