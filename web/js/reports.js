// The report model shared by every module (SOS, satellite, visual, thermal).
// A report is the unit that is stored, hashed, exchanged and fused.

import { uuid, canonicalJSON, sha256Hex, isValidLatLon, dataUrlBytes } from './util.js';

export const TYPES = { SOS: 'SOS', SATELLITE: 'SATELLITE', VISUAL: 'VISUAL', THERMAL: 'THERMAL' };
export const TYPE_LABEL = {
  SOS: 'SOS report',
  SATELLITE: 'Satellite change',
  VISUAL: 'Visual evidence',
  THERMAL: 'Thermal anomaly',
};

// Delivery lifecycle: CREATED -> QUEUED -> SENT -> ACKNOWLEDGED.
// PENDING = sent but no acknowledgement within the timeout. FAILED = rejected / export error.
// RECEIVED = arrived from another device (can then be forwarded: RECEIVED -> SENT -> ACKNOWLEDGED).
export const STATUS = {
  CREATED: 'CREATED', QUEUED: 'QUEUED', SENT: 'SENT', ACKNOWLEDGED: 'ACKNOWLEDGED',
  PENDING: 'PENDING', FAILED: 'FAILED', RECEIVED: 'RECEIVED',
};

export const VERIFICATION = { UNVERIFIED: 'UNVERIFIED', NEEDS_REVIEW: 'NEEDS_REVIEW', VERIFIED: 'VERIFIED', REJECTED: 'REJECTED' };
export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
export const SOS_CATEGORIES = [
  'Building collapse', 'Flood', 'Fire', 'Medical emergency', 'Person reported trapped',
  'Landslide', 'Road blocked', 'Supplies needed', 'Other',
];

export const LIMITS = {
  MAX_HOPS: 5, // a report travels at most 5 device-to-device hops
  DEFAULT_TTL_H: 72, // reports expire after 72 hours by default
  MAX_ATTACHMENT_BYTES: 256 * 1024,
  MAX_ATTACHMENTS: 3,
  MAX_DESC: 1000,
  MAX_NAME: 60,
  MAX_REPORTS_PER_BUNDLE: 500,
};

// Only these fields are covered by the payload hash. Local-only state (status,
// verification, history, who has it) is deliberately excluded.
const HASHED_FIELDS = [
  'id', 'incidentId', 'originDeviceId', 'createdAt', 'type', 'category', 'description',
  'location', 'reporterName', 'priority', 'data', 'attachments', 'expiresAt', 'isDemo',
];

export function hashableContent(r) {
  const o = {};
  for (const k of HASHED_FIELDS) o[k] = r[k] === undefined ? null : r[k];
  return o;
}

export function computeHash(r) {
  return sha256Hex(canonicalJSON(hashableContent(r)));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMG_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

/** Returns a list of problems; empty list means valid. Used on create AND on import. */
export function validateReport(r) {
  const e = [];
  if (!r || typeof r !== 'object') return ['Report is not an object'];
  if (typeof r.id !== 'string' || !UUID_RE.test(r.id)) e.push('Invalid report ID');
  if (!Object.values(TYPES).includes(r.type)) e.push('Unknown report type');
  if (!Number.isFinite(r.createdAt)) e.push('Invalid creation time');
  if (typeof r.originDeviceId !== 'string' || r.originDeviceId.length < 8) e.push('Invalid origin device');
  if (typeof r.description !== 'string' || r.description.length > LIMITS.MAX_DESC) e.push(`Description must be at most ${LIMITS.MAX_DESC} characters`);
  if (r.category != null && (typeof r.category !== 'string' || r.category.length > 60)) e.push('Invalid category');
  if (r.type === TYPES.SOS && !r.category) e.push('Choose an incident category');
  if (!PRIORITIES.includes(r.priority)) e.push('Invalid priority');
  if (r.reporterName != null && (typeof r.reporterName !== 'string' || r.reporterName.length > LIMITS.MAX_NAME)) e.push(`Name must be at most ${LIMITS.MAX_NAME} characters`);
  if (r.location != null) {
    const l = r.location;
    if (typeof l !== 'object' || !isValidLatLon(l.lat, l.lon)) e.push('Invalid location');
    else if (l.accuracyM != null && !(Number.isFinite(l.accuracyM) && l.accuracyM >= 0)) e.push('Invalid location accuracy');
  }
  if (!Array.isArray(r.attachments)) e.push('Invalid attachments');
  else {
    if (r.attachments.length > LIMITS.MAX_ATTACHMENTS) e.push(`At most ${LIMITS.MAX_ATTACHMENTS} attachments`);
    for (const a of r.attachments) {
      if (typeof a !== 'string' || !IMG_RE.test(a)) { e.push('Attachment is not a JPEG/PNG/WebP image'); break; }
      if (dataUrlBytes(a) > LIMITS.MAX_ATTACHMENT_BYTES) { e.push('Attachment larger than 256 KB'); break; }
    }
  }
  if (!Number.isFinite(r.expiresAt) || r.expiresAt <= r.createdAt) e.push('Invalid expiry time');
  if (!Number.isInteger(r.hopCount) || r.hopCount < 0 || r.hopCount > LIMITS.MAX_HOPS) e.push('Invalid hop count');
  return e;
}

/** Coarsens a location to ~110 m so exact positions are not shared unless the user opts in. */
export function approximateLocation(lat, lon, accuracyM) {
  return {
    lat: Math.round(lat * 1000) / 1000,
    lon: Math.round(lon * 1000) / 1000,
    accuracyM: Math.max(Number.isFinite(accuracyM) ? accuracyM : 0, 111),
    precision: 'approx',
  };
}

export async function createReport(fields, deviceId, { ttlHours = LIMITS.DEFAULT_TTL_H } = {}) {
  const now = Date.now();
  const createdAt = fields.createdAt ?? now;
  const r = {
    id: uuid(),
    incidentId: fields.incidentId ?? null,
    originDeviceId: deviceId,
    createdAt,
    updatedAt: now,
    type: fields.type,
    category: fields.category ?? null,
    description: String(fields.description ?? '').trim(),
    location: fields.location ?? null,
    reporterName: fields.reporterName ? String(fields.reporterName).trim() || null : null,
    priority: fields.priority || 'MEDIUM',
    data: fields.data ?? null,
    attachments: fields.attachments || [],
    expiresAt: createdAt + ttlHours * 3600 * 1000,
    isDemo: !!fields.isDemo,
    hopCount: 0,
    status: fields.queue ? STATUS.QUEUED : STATUS.CREATED,
    verification: fields.verification || VERIFICATION.UNVERIFIED,
    received: false,
    receivedFrom: null,
    receivedFromAlias: null,
    receivedAt: null,
    peersHaving: [],
    deliveries: [],
    sentAt: null,
    ackedAt: null,
    lastError: null,
    history: [{ at: now, event: 'CREATED' }],
  };
  if (fields.queue) r.history.push({ at: now, event: 'QUEUED' });
  const errors = validateReport(r);
  if (errors.length) throw new Error(errors.join('; '));
  r.payloadHash = await computeHash(r);
  return r;
}

/** Only own reports that have never been sent can be edited (the hash changes). */
export function canEdit(r) {
  return !r.received && (r.status === STATUS.CREATED || r.status === STATUS.QUEUED);
}

export async function applyEdit(r, changes) {
  if (!canEdit(r)) throw new Error('Only unshared reports can be edited.');
  const next = { ...r, ...changes, updatedAt: Date.now() };
  const errors = validateReport(next);
  if (errors.length) throw new Error(errors.join('; '));
  next.payloadHash = await computeHash(next);
  next.history = [...(r.history || []), { at: next.updatedAt, event: 'EDITED' }];
  return next;
}

export function isExpired(r, now = Date.now()) {
  return r.expiresAt <= now;
}

/** Status for display: a SENT report with no ACK after the timeout shows as PENDING. */
export function displayStatus(r, now = Date.now(), ackTimeoutMs = 30 * 60 * 1000) {
  if (r.status === STATUS.SENT && r.sentAt && now - r.sentAt > ackTimeoutMs) return STATUS.PENDING;
  return r.status;
}

export function withHistory(r, event, detail) {
  return { ...r, history: [...(r.history || []), { at: Date.now(), event, detail: detail || undefined }] };
}
