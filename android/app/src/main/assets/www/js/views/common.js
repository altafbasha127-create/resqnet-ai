// Helpers shared by several screens.
import { analyse } from '../fusion.js';
import { isExpired } from '../reports.js';
import { TYPE_COLOR, reportTitle } from '../ui.js';

export async function loadReviews(db) {
  const rows = await db.all('reviews');
  return Object.fromEntries(rows.map((r) => [r.id, r.state]));
}

/** Runs the fusion engine over all non-expired reports. */
export async function currentIncidents(ctx, reports) {
  const now = Date.now();
  const all = reports || (await ctx.db.all('reports'));
  const live = all.filter((r) => !isExpired(r, now));
  return analyse(live, ctx.settings.fusion, await loadReviews(ctx.db), now);
}

export function markersFrom(reports) {
  return reports.filter((r) => r.location).map((r) => ({
    id: r.id, lat: r.location.lat, lon: r.location.lon, type: r.type, color: TYPE_COLOR[r.type],
    accuracyM: r.location.accuracyM, isDemo: r.isDemo, label: reportTitle(r), report: r,
  }));
}

export function incidentHalos(incidents) {
  return incidents.filter((i) => i.members.length > 1).map((i) => ({ lat: i.centroid.lat, lon: i.centroid.lon, count: i.members.length, band: i.score.band }));
}

export function pageHead(title, sub, actions = '') {
  return `<div class="page-head"><div><h1>${title}</h1><p>${sub}</p></div><div class="row gap wrap">${actions}</div></div>`;
}
