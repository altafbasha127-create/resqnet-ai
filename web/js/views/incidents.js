// Incident Fusion: explainable grouping of related evidence + review-priority indicator.
import { icon, toast, typeBadge, verificationBadge, demoBadge, reportTitle, openReportDetail, emptyState } from '../ui.js';
import { FACTOR_INFO } from '../fusion.js';
import { escapeHtml as esc, formatTime, formatDistance, shortId } from '../util.js';
import { withHistory } from '../reports.js';
import { currentIncidents, pageHead } from './common.js';

const FACTOR_LABEL = {
  sosPriority: 'SOS priority', visualEvidence: 'Visual evidence', thermalEvidence: 'Thermal anomaly',
  satelliteChange: 'Satellite change', sourceDiversity: 'Source diversity', independentOrigins: 'Independent devices',
  freshness: 'Freshness', humanVerified: 'Human verified',
};

export async function render(el, ctx) {
  const reports = await ctx.db.all('reports');
  const { incidents, unlocated } = await currentIncidents(ctx, reports);
  const f = ctx.settings.fusion;
  const multi = incidents.filter((i) => i.members.length > 1).length;

  el.innerHTML = `
    ${pageHead('Incident Fusion', `Groups evidence within <b>${f.distanceM} m</b> and <b>${f.windowH} h</b> of each other, and explains why each group is flagged. Adjust the rules in <a href="#/settings">Settings</a>.`)}
    <div class="notice warn">${icon('alert', 18)}<div><b>Experimental review-priority indicator.</b> It helps humans decide what to look at first. It is <b>not</b> a probability of casualties or survival, it never counts people, and it never dispatches anyone. Reports, detections and anomalies are never added up as a survivor count.</div></div>
    <div class="grid cols-3">
      <div class="stat info"><div class="v">${incidents.length}</div><div class="l">Candidate incidents (active, not expired)</div></div>
      <div class="stat"><div class="v">${multi}</div><div class="l">Groups with corroborating reports</div></div>
      <div class="stat ${unlocated.length ? 'warn' : ''}"><div class="v">${unlocated.length}</div><div class="l">Reports without location (not grouped)</div></div>
    </div>
    <div id="inc-list" style="margin-top:1rem">
      ${incidents.length ? incidents.map((inc, idx) => card(inc, idx, ctx)).join('') : emptyState('No located evidence yet', 'Create SOS reports or analyses with a location, receive bundles from other devices, or load demo data in Settings.')}
    </div>
    ${unlocated.length ? `<div class="card"><h2>Reports without location</h2><p class="muted small">These can't be grouped automatically. Open a report to review it.</p>
      <ul class="list">${unlocated.map((r) => `<li class="list-item" data-open="${r.id}"><div><div class="t">${esc(reportTitle(r))} ${demoBadge(r)}</div><div class="meta">${formatTime(r.createdAt)}</div></div><div class="badges">${typeBadge(r.type)}</div></li>`).join('')}</ul></div>` : ''}`;

  const byId = new Map(reports.map((r) => [r.id, r]));
  el.querySelectorAll('[data-open]').forEach((n) => n.addEventListener('click', () => { const r = byId.get(n.dataset.open); if (r) openReportDetail(ctx, r, () => ctx.refresh()); }));
  el.querySelectorAll('[data-review]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const inc = incidents[+b.dataset.idx];
    const state = b.dataset.review;
    try {
      if (state === 'CLEAR') await ctx.db.delete('reviews', inc.key);
      else await ctx.db.put('reviews', { id: inc.key, state, at: Date.now(), incidentId: inc.incidentId });
      toast(state === 'CONFIRMED' ? 'Grouping confirmed by reviewer' : state === 'REJECTED' ? 'Grouping rejected: reports are shown separately' : 'Review decision cleared', 'success');
      ctx.refresh();
    } catch (err) { toast(err.message, 'error'); }
  }));
  el.querySelectorAll('[data-detach]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const r = byId.get(b.dataset.detach);
    if (!r) return;
    const detached = !r.detached;
    await ctx.db.put('reports', withHistory({ ...r, detached }, detached ? 'SPLIT FROM GROUP' : 'REJOINED GROUPING'));
    toast(detached ? 'Report split into its own incident' : 'Report returned to automatic grouping', 'success');
    ctx.refresh();
  }));
}

function card(inc, idx, ctx) {
  const s = inc.score;
  const color = s.band === 'HIGH' ? 'var(--red)' : s.band === 'MEDIUM' ? 'var(--amber)' : 'var(--cyan)';
  const types = [...new Set(inc.members.map((m) => m.type))];
  const title = inc.members.find((m) => m.type === 'SOS')?.category || reportTitle(inc.members[0]);
  return `<div class="card inc-card ${s.band}">
    <div class="row between wrap gap">
      <div class="score">
        <div class="score-ring" style="--p:${s.total};--c:${color}"><span>${s.total}</span></div>
        <div><div class="muted small mono">${esc(inc.incidentId)}</div><h2 style="margin:0">${esc(title)}</h2>
          <div class="muted small">${s.band} review priority · ${inc.members.length} report(s) · ${types.length} evidence type(s) · centre ${inc.centroid.lat.toFixed(4)}, ${inc.centroid.lon.toFixed(4)}</div></div>
      </div>
      <div class="row gap wrap">
        ${inc.review ? `<span class="badge ${inc.review === 'CONFIRMED' ? 'b-ok' : 'b-danger'}">Reviewer: ${inc.review}</span>` : ''}
        ${inc.members.some((m) => m.isDemo) ? '<span class="badge b-demo">DEMO</span>' : ''}
        ${inc.members.length > 1 ? `
          <button class="btn small" data-review="CONFIRMED" data-idx="${idx}">${icon('check', 16)} Confirm grouping</button>
          <button class="btn small ghost" data-review="REJECTED" data-idx="${idx}">Reject grouping</button>
          ${inc.review ? `<button class="btn small ghost" data-review="CLEAR" data-idx="${idx}">Clear</button>` : ''}` : ''}
      </div>
    </div>
    <h3>Why it is flagged</h3>
    <ul class="small">${inc.reasons.map((r) => `<li>${esc(r)}</li>`).join('') || '<li>No strong signals.</li>'}</ul>
    ${inc.conflicts.length ? `<div class="notice danger">${icon('alert', 18)}<div><b>Conflicting evidence</b><br>${inc.conflicts.map(esc).join('<br>')}</div></div>` : ''}
    ${inc.uncertainty.length ? `<div class="notice warn">${icon('alert', 18)}<div><b>Uncertainty</b><br>${inc.uncertainty.map(esc).join('<br>')}</div></div>` : ''}
    ${inc.duplicates.length ? `<div class="notice info">${icon('layers', 18)}<div><b>Possible duplicates</b> (original IDs kept)<br>${inc.duplicates.map((d) => `${esc(shortId(d.a))} ↔ ${esc(shortId(d.b))}: ${esc(d.reason)}`).join('<br>')}</div></div>` : ''}
    <details><summary>Score breakdown (configurable weights)</summary>
      <table class="breakdown"><tbody>${s.breakdown.map((b) => `<tr><td><b>${FACTOR_LABEL[b.factor]}</b><br><span class="muted small">${esc(FACTOR_INFO[b.factor])}</span></td>
        <td style="width:30%"><div class="bar"><i style="width:${Math.round(b.value * 100)}%"></i></div><span class="small muted">signal ${Math.round(b.value * 100)}% × weight ${b.weight}</span></td>
        <td style="text-align:right"><b>+${b.contribution.toFixed(1)}</b></td></tr>`).join('')}</tbody></table>
    </details>
    <details ${inc.members.length <= 4 ? 'open' : ''}><summary>Evidence (${inc.members.length})</summary>
      <ul class="list">${inc.members.map((m) => `<li class="list-item" data-open="${m.id}">
        <div><div class="t">${esc(reportTitle(m))} ${demoBadge(m)}</div>
        <div class="meta">${formatTime(m.createdAt)} · ${m.received ? `from ${esc(m.receivedFromAlias || '?')}` : 'this device'} · ID ${esc(shortId(m.id))}</div></div>
        <div class="badges">${typeBadge(m.type)} ${verificationBadge(m.verification)}
          ${inc.members.length > 1 || m.detached ? `<button class="btn small ghost" data-detach="${m.id}">${m.detached ? 'Rejoin' : 'Split out'}</button>` : ''}</div></li>`).join('')}</ul>
      ${inc.links.length ? `<p class="muted small">Links: ${inc.links.slice(0, 12).map((l) => `${esc(shortId(l.a))}–${esc(shortId(l.b))} ${formatDistance(l.distanceM)}, ${(l.timeGapMs / 60000).toFixed(0)} min apart`).join(' · ')}</p>` : ''}
    </details>
  </div>`;
}
