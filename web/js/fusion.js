// Incident Fusion Engine: a transparent rules engine (no black box).
//
// 1. Groups reports that are close in space AND time (union-find over pairs).
// 2. Flags possible duplicates, conflicting evidence and uncertainty.
// 3. Computes an EXPERIMENTAL REVIEW-PRIORITY indicator (0-100) from weighted,
//    explained factors. It is NOT a probability of casualties or survival, it
//    never counts people, and it never dispatches anyone. Humans review it.

import { haversineM, textSimilarity, sha256Hex } from './util.js';
import { TYPES, VERIFICATION } from './reports.js';

export const DEFAULT_FUSION_SETTINGS = {
  distanceM: 250, // reports closer than this may belong together
  windowH: 6, // ... and created within this many hours of each other
  weights: {
    sosPriority: 30,
    visualEvidence: 15,
    thermalEvidence: 10,
    satelliteChange: 10,
    sourceDiversity: 10,
    independentOrigins: 10,
    freshness: 10,
    humanVerified: 5,
  },
};

export const FACTOR_INFO = {
  sosPriority: 'Highest priority stated in an SOS report in this group',
  visualEvidence: 'At least one image with human-annotated visible people',
  thermalEvidence: 'Strongest relative warm-region contrast in a thermal analysis',
  satelliteChange: 'Largest visible-change area in a satellite comparison (20%+ = full)',
  sourceDiversity: 'How many different evidence types agree (SOS, visual, thermal, satellite)',
  independentOrigins: 'How many different devices contributed (3+ = full)',
  freshness: 'How recent the newest evidence is (halves about every 17 hours)',
  humanVerified: 'Share of reports a human marked VERIFIED',
};

const PRIORITY_VALUE = { LOW: 0.25, MEDIUM: 0.5, HIGH: 0.75, CRITICAL: 1 };

class UnionFind {
  constructor(n) { this.p = Array.from({ length: n }, (_, i) => i); }
  find(i) { while (this.p[i] !== i) { this.p[i] = this.p[this.p[i]]; i = this.p[i]; } return i; }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p[rb] = ra; }
}

/** Sorted member IDs joined: identifies a grouping for human review decisions. */
export function groupKey(ids) {
  return [...ids].sort().join('|');
}

/**
 * Groups reports into candidate incidents.
 * reviews: map groupKey -> 'CONFIRMED' | 'REJECTED'. A rejected grouping is split back into singles.
 */
export function groupReports(reports, settings = DEFAULT_FUSION_SETTINGS, reviews = {}) {
  const windowMs = settings.windowH * 3600 * 1000;
  const usable = reports.filter((r) => r.location && r.verification !== VERIFICATION.REJECTED && !r.detached);
  const unlocated = reports.filter((r) => !r.location && r.verification !== VERIFICATION.REJECTED);
  const uf = new UnionFind(usable.length);
  const links = [];
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const a = usable[i], b = usable[j];
      const d = haversineM(a.location.lat, a.location.lon, b.location.lat, b.location.lon);
      const dt = Math.abs(a.createdAt - b.createdAt);
      if (d <= settings.distanceM && dt <= windowMs) {
        uf.union(i, j);
        links.push({ a: a.id, b: b.id, distanceM: d, timeGapMs: dt });
      }
    }
  }
  const buckets = new Map();
  usable.forEach((r, i) => {
    const root = uf.find(i);
    if (!buckets.has(root)) buckets.set(root, []);
    buckets.get(root).push(r);
  });
  // Detached reports become their own single-report groups.
  for (const r of reports.filter((x) => x.location && x.detached && x.verification !== VERIFICATION.REJECTED)) {
    buckets.set(`d-${r.id}`, [r]);
  }

  const groups = [];
  for (const members of buckets.values()) {
    const key = groupKey(members.map((m) => m.id));
    if (members.length > 1 && reviews[key] === 'REJECTED') {
      for (const m of members) groups.push({ key: groupKey([m.id]), members: [m], links: [], review: null, splitFromRejected: true });
      continue;
    }
    const ids = new Set(members.map((m) => m.id));
    groups.push({
      key,
      members: members.sort((x, y) => x.createdAt - y.createdAt),
      links: links.filter((l) => ids.has(l.a) && ids.has(l.b)),
      review: reviews[key] || null,
    });
  }
  return { groups, unlocated };
}

/** Pairs inside a group that look like the same report sent twice. */
export function findDuplicates(members) {
  const out = [];
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      const a = members[i], b = members[j];
      if (a.payloadHash && a.payloadHash === b.payloadHash) { out.push({ a: a.id, b: b.id, reason: 'identical content' }); continue; }
      if (a.type === b.type && a.originDeviceId === b.originDeviceId && Math.abs(a.createdAt - b.createdAt) < 15 * 60 * 1000 &&
          textSimilarity(a.description, b.description) >= 0.7) {
        out.push({ a: a.id, b: b.id, reason: 'same device, same type, similar text within 15 minutes' });
      }
    }
  }
  return out;
}

/** Evidence that disagrees, so a reviewer looks closer. */
export function findConflicts(members) {
  const out = [];
  const sos = members.filter((m) => m.type === TYPES.SOS);
  const sat = members.filter((m) => m.type === TYPES.SATELLITE && m.data);
  const structural = sos.filter((m) => ['Building collapse', 'Landslide', 'Flood'].includes(m.category));
  if (structural.length && sat.length && sat.every((s) => (s.data.changedPercent ?? 0) < 1)) {
    out.push('An SOS report describes structural/terrain impact, but satellite comparison shows under 1% visible change.');
  }
  const visual = members.filter((m) => m.type === TYPES.VISUAL && m.data);
  if (visual.length && visual.every((v) => (v.data.personBoxes ?? 0) === 0) && sos.some((s) => s.category === 'Person reported trapped')) {
    out.push('An SOS report says a person is trapped, but the attached images show no annotated visible person (they may simply not be visible).');
  }
  const priorities = new Set(sos.map((s) => s.priority));
  if (priorities.has('LOW') && priorities.has('CRITICAL')) out.push('SOS reports disagree on priority (LOW and CRITICAL).');
  if (members.some((m) => m.verification === VERIFICATION.VERIFIED) && members.some((m) => m.verification === VERIFICATION.NEEDS_REVIEW)) {
    out.push('Some reports are human-verified while others are still flagged for review.');
  }
  return out;
}

export function describeUncertainty(members, now = Date.now()) {
  const notes = [];
  const origins = new Set(members.map((m) => m.originDeviceId));
  if (members.length === 1) notes.push('Single report: no corroboration yet.');
  else if (origins.size === 1) notes.push('All reports come from the same device: not independent.');
  if (members.every((m) => m.verification !== VERIFICATION.VERIFIED)) notes.push('No report has been verified by a human.');
  const coarse = members.filter((m) => m.location && (m.location.accuracyM ?? 0) > 200);
  if (coarse.length) notes.push(`${coarse.length} report(s) have location accuracy worse than 200 m.`);
  const newest = Math.max(...members.map((m) => m.createdAt));
  if (now - newest > 24 * 3600 * 1000) notes.push('Newest evidence is over 24 hours old.');
  if (members.some((m) => m.isDemo)) notes.push('Contains DEMO data: not a real incident.');
  return notes;
}

/** Explainable review-priority score. Returns total 0-100 plus every factor's contribution. */
export function scoreGroup(members, weights = DEFAULT_FUSION_SETTINGS.weights, now = Date.now()) {
  const byType = (t) => members.filter((m) => m.type === t);
  const sos = byType(TYPES.SOS), vis = byType(TYPES.VISUAL), th = byType(TYPES.THERMAL), sat = byType(TYPES.SATELLITE);
  const newest = Math.max(...members.map((m) => m.createdAt));
  const ageH = Math.max(0, (now - newest) / 3600000);
  const factors = {
    sosPriority: sos.length ? Math.max(...sos.map((s) => PRIORITY_VALUE[s.priority] || 0)) : 0,
    // Presence of visual evidence, NOT a count of people.
    visualEvidence: vis.some((v) => (v.data?.personBoxes ?? 0) > 0) ? 1 : 0,
    thermalEvidence: th.length ? Math.min(1, Math.max(...th.map((t) => t.data?.maxContrast ?? 0))) : 0,
    satelliteChange: sat.length ? Math.min(1, Math.max(...sat.map((s) => (s.data?.changedPercent ?? 0) / 20))) : 0,
    sourceDiversity: (new Set(members.map((m) => m.type)).size - 1) / 3,
    independentOrigins: Math.min(1, (new Set(members.map((m) => m.originDeviceId)).size - 1) / 2),
    freshness: Math.exp(-ageH / 24),
    humanVerified: members.filter((m) => m.verification === VERIFICATION.VERIFIED).length / members.length,
  };
  let weightSum = 0;
  for (const k of Object.keys(factors)) weightSum += Math.max(0, Number(weights[k]) || 0);
  const breakdown = Object.keys(factors).map((k) => {
    const w = Math.max(0, Number(weights[k]) || 0);
    const contribution = weightSum > 0 ? (factors[k] * w * 100) / weightSum : 0;
    return { factor: k, value: factors[k], weight: w, contribution, info: FACTOR_INFO[k] };
  });
  const total = Math.round(breakdown.reduce((s, b) => s + b.contribution, 0));
  const band = total >= 70 ? 'HIGH' : total >= 40 ? 'MEDIUM' : 'LOW';
  return { total, band, breakdown };
}

/** Plain-language reasons this group was flagged. */
export function explainGroup(members, score) {
  const out = [];
  const top = [...score.breakdown].filter((b) => b.contribution > 0).sort((a, b) => b.contribution - a.contribution).slice(0, 3);
  for (const t of top) out.push(`${t.info}: +${t.contribution.toFixed(1)} points.`);
  if (members.length > 1) out.push(`${members.length} reports are within the configured distance and time window of each other.`);
  return out;
}

export async function incidentIdFor(key) {
  return 'INC-' + (await sha256Hex(key)).slice(0, 8).toUpperCase();
}

/** Full analysis used by the UI. */
export async function analyse(reports, settings = DEFAULT_FUSION_SETTINGS, reviews = {}, now = Date.now()) {
  const { groups, unlocated } = groupReports(reports, settings, reviews);
  const incidents = [];
  for (const g of groups) {
    const score = scoreGroup(g.members, settings.weights, now);
    incidents.push({
      ...g,
      incidentId: await incidentIdFor(g.key),
      score,
      reasons: explainGroup(g.members, score),
      duplicates: findDuplicates(g.members),
      conflicts: findConflicts(g.members),
      uncertainty: describeUncertainty(g.members, now),
      centroid: {
        lat: g.members.reduce((s, m) => s + m.location.lat, 0) / g.members.length,
        lon: g.members.reduce((s, m) => s + m.location.lon, 0) / g.members.length,
      },
    });
  }
  incidents.sort((a, b) => b.score.total - a.score.total);
  return { incidents, unlocated };
}
