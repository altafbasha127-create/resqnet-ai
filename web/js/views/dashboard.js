import { icon, statusBadge, typeBadge, demoBadge, reportTitle, openReportDetail, canShareFiles, emptyState } from '../ui.js';
import { displayStatus, isExpired } from '../reports.js';
import { escapeHtml as esc, timeAgo, formatTime } from '../util.js';
import { MapView } from '../mapview.js';
import { currentIncidents, markersFrom, incidentHalos } from './common.js';
import { oneTapSOS } from './emergencyFlow.js';

export async function render(el, ctx) {
  const now = Date.now();
  const timeout = ctx.settings.ackTimeoutMin * 60000;
  const [reports, transfers, peers] = await Promise.all([ctx.db.all('reports'), ctx.db.all('transfers'), ctx.db.all('peers')]);
  const st = (r) => displayStatus(r, now, timeout);
  const mine = reports.filter((r) => !r.received && !r.isDemo);
  const received = reports.filter((r) => r.received);
  const outbox = reports.filter((r) => ['QUEUED', 'SENT', 'PENDING', 'FAILED'].includes(st(r)) && !isExpired(r, now));
  const awaiting = reports.filter((r) => ['SENT', 'PENDING'].includes(st(r)));
  const acked = reports.filter((r) => st(r) === 'ACKNOWLEDGED');
  const failed = reports.filter((r) => st(r) === 'FAILED');
  const analyses = reports.filter((r) => r.type !== 'SOS');
  const demoCount = reports.filter((r) => r.isDemo).length;
  const { incidents } = await currentIncidents(ctx, reports);
  const high = incidents.filter((i) => i.score.band === 'HIGH').length;
  const lastExchange = transfers.length ? Math.max(...transfers.map((t) => t.at)) : 0;

  const activity = [];
  for (const r of reports) for (const h of r.history || []) activity.push({ at: h.at, text: `${h.event}${h.detail ? ' · ' + h.detail : ''}`, r });
  activity.sort((a, b) => b.at - a.at);

  const caps = [
    ['Local database (IndexedDB)', true],
    ['Encryption (Web Crypto)', !!(crypto && crypto.subtle)],
    ['Offline cache (service worker)', !!ctx.offlineReady],
    ['Share sheet with files (Bluetooth / Nearby)', canShareFiles()],
    ['Location (GPS, optional)', 'geolocation' in navigator],
  ];

  el.innerHTML = `
    <section class="hero"><div><span class="hero-eyebrow">Offline disaster intelligence</span><h1>When the network goes down, intelligence stays alive.</h1>
      <p>Report, analyse and share emergencies with no internet. Turn on <b>Voice SOS</b> (top bar) and say <b>“Emergency RESQNET”</b> while the app is open.</p></div>
      <button class="btn big-sos" id="hero-sos" style="max-width:260px">${icon('sos', 24)} EMERGENCY SOS</button></section>
    <div class="page-head">
      <div><h2 style="font-size:1.4rem">Command dashboard</h2><p>Live figures from this device's local database. ${demoCount ? `<span class="badge b-demo">DEMO</span> ${demoCount} demo record(s) loaded.` : ''}</p></div>
      <div class="row gap wrap">
        <a class="btn" href="#/safetykit">${icon('shield', 18)} Safety kit</a>
        <a class="btn" href="#/sos">${icon('eye', 18)} SOS camera &amp; report</a>
        <button class="btn big-sos" style="width:auto;padding:0 1.6rem" id="dash-one-tap" title="Sends your location to your emergency contacts">${icon('sos', 22)} EMERGENCY SOS</button>
      </div>
    </div>
    ${!ctx.settings.passphrase ? `<div class="notice warn">${icon('alert', 18)}<div>No team passphrase set. You can create reports, but you must <a href="#/settings">set a passphrase</a> before exchanging them with other devices.</div></div>` : ''}
    <div class="grid cols-4">
      <div class="stat info"><div class="v">${mine.length}</div><div class="l">Reports created here</div></div>
      <div class="stat"><div class="v">${received.length}</div><div class="l">Reports received</div></div>
      <div class="stat warn"><div class="v">${outbox.length}</div><div class="l">Outbox (queued / awaiting ACK / failed)</div></div>
      <div class="stat ${high ? 'danger' : ''}"><div class="v">${incidents.length}</div><div class="l">Candidate incidents${high ? ` · ${high} high review priority` : ''}</div></div>
    </div>
    <div class="grid cols-2" style="margin-top:1rem">
      <div class="card">
        <h2>${icon('map')} Incident map</h2>
        <div class="map-wrap"><canvas class="map-canvas map-mini" id="dash-map" aria-label="Incident map"></canvas></div>
        <div class="row between" style="margin-top:.6rem"><span class="muted small">${markersFrom(reports).length} located report(s)</span><a href="#/map" class="btn small">Open full map</a></div>
      </div>
      <div class="card">
        <h2>${icon('network')} Exchange status</h2>
        <ul class="cap-list">
          <li><span>Acknowledged deliveries</span><b class="${acked.length ? '' : 'muted'}">${acked.length}</b></li>
          <li><span>Awaiting acknowledgement</span><b>${awaiting.length}</b></li>
          <li><span>Failed (kept for retry)</span><b class="${failed.length ? 'danger-text' : ''}">${failed.length}</b></li>
          <li><span>Devices met</span><b>${peers.length}</b></li>
          <li><span>Last exchange</span><b>${lastExchange ? timeAgo(lastExchange) : 'never'}</b></li>
          <li><span>Local analyses (satellite / visual / thermal)</span><b>${analyses.length}</b></li>
        </ul>
        <h3>Device capabilities</h3>
        <ul class="cap-list">${caps.map(([k, ok]) => `<li><span>${k}</span>${ok ? '<span class="badge b-ok">Available</span>' : '<span class="badge b-warn">Unavailable</span>'}</li>`).join('')}</ul>
      </div>
    </div>
    <div class="card">
      <h2>${icon('history')} Recent activity</h2>
      ${activity.length ? `<ul class="list">${activity.slice(0, 8).map((a, i) => `
        <li class="list-item" data-i="${i}"><div><div class="t">${esc(reportTitle(a.r))}</div><div class="meta">${esc(a.text)} · ${formatTime(a.at)}</div></div>
        <div class="badges">${typeBadge(a.r.type)} ${statusBadge(a.r, ctx.settings)} ${demoBadge(a.r)}</div></li>`).join('')}</ul>`
        : emptyState('No activity yet', 'Create an SOS report, run an image analysis, or load demo data from Settings.', '<a class="btn primary" href="#/sos">Create SOS report</a>')}
    </div>`;

  el.querySelector('#hero-sos').addEventListener('click', () => oneTapSOS(ctx));
  el.querySelector('#dash-one-tap').addEventListener('click', () => oneTapSOS(ctx));
  el.querySelectorAll('[data-i]').forEach((li) => li.addEventListener('click', () => openReportDetail(ctx, activity[+li.dataset.i].r, () => ctx.refresh())));

  const map = new MapView(el.querySelector('#dash-map'), { onSelect: (items) => openReportDetail(ctx, items[0].report, () => ctx.refresh()) });
  map.setData({ markers: markersFrom(reports), incidents: incidentHalos(incidents) });
  const base = await ctx.db.get('assets', 'basemap');
  if (base) {
    try { map.setBasemap({ ...base, image: await createImageBitmap(base.blob) }); } catch { /* basemap optional */ }
  }
  map.fit();
  return () => map.destroy();
}
