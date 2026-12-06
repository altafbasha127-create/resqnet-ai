// Store-and-forward exchange engine.
//
// Browsers cannot act as a Bluetooth LE peripheral, so two browsers cannot open a
// BLE link to each other. Instead RESQNET packs reports into an encrypted, signed
// "bundle" file that is moved by any offline channel the phone already has:
// the OS share sheet (Bluetooth file transfer, Nearby/Quick Share, AirDrop), USB, SD card.
//
// Protocol (all files are JSON):
//   Device A: buildReportBundle()  -> bundle (kind REPORTS)  -> share to B
//   Device B: importBundleText()   -> stores new reports, rejects duplicates/tampered/expired,
//                                     returns an ACK bundle   -> share back to A
//   Device A: importBundleText(ACK)-> marks reports ACKNOWLEDGED
//
// Nothing is marked delivered without an ACK. Reports are never deleted on failure.

import { canonicalJSON, uuid } from './util.js';
import { encryptText, decryptText, signText, verifyText, keyFingerprint } from './crypto.js';
import { STATUS, VERIFICATION, LIMITS, validateReport, computeHash, isExpired, hashableContent, withHistory } from './reports.js';

export const BUNDLE_FORMAT = 'resqnet-bundle';
export const BUNDLE_VERSION = 1;
const MAX_BUNDLE_CHARS = 25 * 1024 * 1024;

/** Why a report cannot be sent to this peer right now (null = eligible). */
export function ineligibleReason(r, peerId, now = Date.now()) {
  if (r.isDemo) return 'DEMO data is never exchanged';
  if (isExpired(r, now)) return 'expired';
  if (r.verification === VERIFICATION.REJECTED) return 'rejected by reviewer, not forwarded';
  if (!r.received && r.status === STATUS.CREATED) return 'draft: queue it first';
  if (r.hopCount + 1 > LIMITS.MAX_HOPS) return 'forwarding limit reached';
  if (peerId && (r.originDeviceId === peerId || r.receivedFrom === peerId || (r.peersHaving || []).includes(peerId))) {
    return 'this device already has it';
  }
  return null;
}

/** Reports that are suggested for the next bundle (queued, unacknowledged, or received for forwarding). */
export function defaultSelection(reports, peerId, now = Date.now()) {
  return reports.filter((r) => {
    if (ineligibleReason(r, peerId, now)) return false;
    return [STATUS.QUEUED, STATUS.SENT, STATUS.PENDING, STATUS.FAILED, STATUS.RECEIVED].includes(r.status) ||
      (r.status === STATUS.ACKNOWLEDGED && peerId);
  });
}

export async function sealEnvelope(identity, alias, passphrase, kind, to, payload) {
  const env = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    kind,
    bundleId: uuid(),
    createdAt: Date.now(),
    from: { deviceId: identity.deviceId, alias: alias || 'RESQNET device', publicJwk: identity.publicJwk },
    to: to || null,
    enc: await encryptText(JSON.stringify(payload), passphrase),
  };
  env.sig = await signText(identity.privateKey, canonicalJSON(env));
  return env;
}

function bundleFilename(kind, alias) {
  const safe = String(alias || 'device').replace(/[^a-z0-9]+/gi, '-').slice(0, 24) || 'device';
  const t = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  return `resqnet-${kind.toLowerCase()}-${safe}-${t}.json`;
}

/**
 * Builds an encrypted REPORTS bundle. Nothing changes in the database until the
 * caller confirms the file actually left the device with commit(); fail(err)
 * records an export failure. Cancelling the share sheet should call neither.
 */
export async function buildReportBundle(ctx, { peerId = null, reportIds }) {
  const { db, identity, alias, passphrase } = ctx;
  const now = Date.now();
  const all = await db.all('reports');
  const wanted = new Set(reportIds);
  const included = [];
  const skipped = [];
  for (const r of all) {
    if (!wanted.has(r.id)) continue;
    const why = ineligibleReason(r, peerId, now);
    if (why) skipped.push({ id: r.id, reason: why });
    else included.push(r);
  }
  if (included.length === 0) throw new Error('No eligible reports selected.');
  if (included.length > LIMITS.MAX_REPORTS_PER_BUNDLE) throw new Error(`At most ${LIMITS.MAX_REPORTS_PER_BUNDLE} reports per bundle.`);

  const outgoing = included.map((r) => ({ ...hashableContent(r), payloadHash: r.payloadHash, hopCount: r.hopCount + 1 }));
  const bundle = await sealEnvelope(identity, alias, passphrase, 'REPORTS', peerId, { reports: outgoing });
  const peer = peerId ? await db.get('peers', peerId) : null;

  const commit = async () => {
    const t = Date.now();
    const updated = [];
    for (const r of included) {
      const fresh = (await db.get('reports', r.id)) || r;
      let next = {
        ...fresh,
        deliveries: [...(fresh.deliveries || []), { bundleId: bundle.bundleId, peerId, at: t, state: 'SENT' }],
        sentAt: t,
        lastError: null,
      };
      if (fresh.status !== STATUS.ACKNOWLEDGED) next.status = STATUS.SENT;
      next = withHistory(next, 'SENT', peer ? `to ${peer.alias}` : 'bundle exported (recipient unknown until ACK)');
      updated.push(next);
    }
    await db.putMany('reports', updated);
    await db.put('transfers', {
      id: bundle.bundleId, at: t, direction: 'OUT', kind: 'REPORTS', peerId, peerAlias: peer ? peer.alias : null,
      reportIds: included.map((r) => r.id), count: included.length, state: 'AWAITING_ACK',
    });
  };

  const fail = async (err) => {
    const t = Date.now();
    const updated = [];
    for (const r of included) {
      const fresh = (await db.get('reports', r.id)) || r;
      const next = { ...fresh, lastError: `Export failed: ${err?.message || err}` };
      if (fresh.status !== STATUS.ACKNOWLEDGED && fresh.status !== STATUS.RECEIVED) next.status = STATUS.FAILED;
      updated.push(withHistory(next, 'FAILED', next.lastError));
    }
    await db.putMany('reports', updated);
    await db.put('transfers', {
      id: bundle.bundleId, at: t, direction: 'OUT', kind: 'REPORTS', peerId, peerAlias: peer ? peer.alias : null,
      reportIds: included.map((r) => r.id), count: included.length, state: 'FAILED', note: String(err?.message || err),
    });
  };

  return { bundle, filename: bundleFilename('reports', alias), included, skipped, commit, fail };
}

function checkEnvelope(b) {
  if (!b || typeof b !== 'object' || b.format !== BUNDLE_FORMAT) throw new Error('This is not a RESQNET bundle file.');
  if (b.version !== BUNDLE_VERSION) throw new Error(`Unsupported bundle version ${b.version}.`);
  if (!['REPORTS', 'ACK'].includes(b.kind)) throw new Error('Unknown bundle type.');
  if (!b.from || typeof b.from.deviceId !== 'string' || !b.from.publicJwk || !b.enc || typeof b.sig !== 'string') {
    throw new Error('Bundle is incomplete or corrupted.');
  }
}

/** Imports a REPORTS or ACK bundle. Returns a summary (and an ACK bundle for REPORTS). */
export async function importBundleText(ctx, text) {
  const { db, identity, alias, passphrase } = ctx;
  if (typeof text !== 'string' || text.length === 0) throw new Error('The file is empty.');
  if (text.length > MAX_BUNDLE_CHARS) throw new Error('The file is too large to be a RESQNET bundle.');
  let b;
  try { b = JSON.parse(text); } catch { throw new Error('The file is not valid JSON, so it is not a RESQNET bundle.'); }
  checkEnvelope(b);
  if (b.from.deviceId === identity.deviceId) throw new Error('This file was created on this device. Import it on a different device.');

  // 1. Authenticate the sender (signature over the whole envelope).
  const { sig, ...unsigned } = b;
  if (!(await verifyText(b.from.publicJwk, canonicalJSON(unsigned), sig))) {
    throw new Error('Signature check failed: the file was altered or is not genuine.');
  }
  const fingerprint = await keyFingerprint(b.from.publicJwk);
  const known = await db.get('peers', b.from.deviceId);
  if (known && known.fingerprint !== fingerprint) {
    throw new Error(`Security warning: device "${known.alias}" is presenting a different key than before (expected ${known.fingerprint}, got ${fingerprint}). Bundle rejected.`);
  }

  // 2. Decrypt.
  const payload = JSON.parse(await decryptText(b.enc, passphrase));
  const now = Date.now();
  const senderAlias = String(b.from.alias || 'RESQNET device').slice(0, 40);
  const peer = {
    deviceId: b.from.deviceId,
    alias: senderAlias,
    publicJwk: b.from.publicJwk,
    fingerprint,
    firstSeen: known?.firstSeen || now,
    lastSeen: now,
    verified: known?.verified || false,
    reportsReceived: known?.reportsReceived || 0,
    acksReceived: known?.acksReceived || 0,
  };

  if (b.kind === 'REPORTS') {
    const incoming = Array.isArray(payload.reports) ? payload.reports.slice(0, LIMITS.MAX_REPORTS_PER_BUNDLE) : [];
    const acks = [];
    const toSave = [];
    let accepted = 0, duplicates = 0;
    const rejected = [];
    for (const rep of incoming) {
      const id = rep && typeof rep.id === 'string' ? rep.id : '(unknown)';
      const errors = validateReport(rep);
      if (errors.length) { rejected.push({ id, reason: errors[0] }); acks.push({ reportId: id, payloadHash: rep?.payloadHash || null, result: 'REJECTED', reason: errors[0] }); continue; }
      if ((await computeHash(rep)) !== rep.payloadHash) { rejected.push({ id, reason: 'integrity check failed (content does not match hash)' }); acks.push({ reportId: id, payloadHash: rep.payloadHash, result: 'REJECTED', reason: 'integrity check failed' }); continue; }
      if (isExpired(rep, now)) { rejected.push({ id, reason: 'expired' }); acks.push({ reportId: id, payloadHash: rep.payloadHash, result: 'REJECTED', reason: 'expired' }); continue; }
      const existing = await db.get('reports', rep.id);
      if (existing || rep.originDeviceId === identity.deviceId) {
        duplicates++;
        if (existing && !(existing.peersHaving || []).includes(b.from.deviceId)) {
          toSave.push({ ...existing, peersHaving: [...(existing.peersHaving || []), b.from.deviceId] });
        }
        acks.push({ reportId: rep.id, payloadHash: rep.payloadHash, result: 'DUPLICATE' });
        continue;
      }
      accepted++;
      toSave.push({
        ...hashableContent(rep),
        payloadHash: rep.payloadHash,
        hopCount: rep.hopCount,
        updatedAt: now,
        status: STATUS.RECEIVED,
        verification: VERIFICATION.UNVERIFIED,
        received: true,
        receivedFrom: b.from.deviceId,
        receivedFromAlias: senderAlias,
        receivedAt: now,
        peersHaving: [b.from.deviceId],
        deliveries: [],
        sentAt: null,
        ackedAt: null,
        lastError: null,
        history: [{ at: now, event: 'RECEIVED', detail: `from ${senderAlias} (hop ${rep.hopCount})` }],
      });
      acks.push({ reportId: rep.id, payloadHash: rep.payloadHash, result: 'ACCEPTED' });
    }
    if (toSave.length) await db.putMany('reports', toSave);
    peer.reportsReceived += accepted;
    await db.put('peers', peer);
    const ackBundle = await sealEnvelope(identity, alias, passphrase, 'ACK', b.from.deviceId, { forBundleId: b.bundleId, acks });
    await db.put('transfers', {
      id: `IN-${b.bundleId}-${now}`, at: now, direction: 'IN', kind: 'REPORTS', peerId: peer.deviceId, peerAlias: senderAlias,
      count: incoming.length, state: 'RECEIVED', note: `${accepted} new, ${duplicates} duplicate, ${rejected.length} rejected`,
    });
    return { kind: 'REPORTS', peer, accepted, duplicates, rejected, ackBundle, ackFilename: bundleFilename('ack', alias) };
  }

  // ACK bundle
  if (b.to !== identity.deviceId) throw new Error('This acknowledgement is addressed to a different device.');
  const acks = Array.isArray(payload.acks) ? payload.acks : [];
  let acknowledged = 0, failed = 0;
  const toSave = [];
  for (const a of acks) {
    const r = await db.get('reports', a.reportId);
    if (!r) continue;
    let next = { ...r, deliveries: (r.deliveries || []).map((d) => (d.bundleId === payload.forBundleId ? { ...d, peerId: b.from.deviceId, state: a.result } : d)) };
    if ((a.result === 'ACCEPTED' || a.result === 'DUPLICATE') && a.payloadHash === r.payloadHash) {
      acknowledged++;
      next.status = STATUS.ACKNOWLEDGED;
      next.ackedAt = now;
      next.lastError = null;
      if (!(next.peersHaving || []).includes(b.from.deviceId)) next.peersHaving = [...(next.peersHaving || []), b.from.deviceId];
      next = withHistory(next, 'ACKNOWLEDGED', `by ${senderAlias}${a.result === 'DUPLICATE' ? ' (already had it)' : ''}`);
    } else {
      failed++;
      const reason = a.result === 'REJECTED' ? a.reason || 'rejected' : 'peer holds a different version';
      if (next.status !== STATUS.ACKNOWLEDGED) next.status = STATUS.FAILED;
      next.lastError = `${senderAlias}: ${reason}`;
      next = withHistory(next, 'FAILED', next.lastError);
    }
    toSave.push(next);
  }
  if (toSave.length) await db.putMany('reports', toSave);
  peer.acksReceived += 1;
  await db.put('peers', peer);
  const out = await db.get('transfers', payload.forBundleId);
  if (out) await db.put('transfers', { ...out, state: failed ? 'PARTIAL_ACK' : 'ACKNOWLEDGED', peerId: peer.deviceId, peerAlias: senderAlias, ackedAt: now });
  await db.put('transfers', {
    id: `IN-ACK-${b.bundleId}-${now}`, at: now, direction: 'IN', kind: 'ACK', peerId: peer.deviceId, peerAlias: senderAlias,
    count: acks.length, state: 'RECEIVED', note: `${acknowledged} acknowledged, ${failed} not accepted`,
  });
  return { kind: 'ACK', peer, acknowledged, failed };
}
