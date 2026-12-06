// Browser test suite for RESQNET AI's core logic. Open /tests.html.
import { Database } from './db.js';
import { getIdentity, encryptText, decryptText, keyFingerprint } from './crypto.js';
import { createReport, applyEdit, canEdit, computeHash, validateReport, displayStatus, approximateLocation, TYPES, STATUS, LIMITS, VERIFICATION } from './reports.js';
import { buildReportBundle, importBundleText, ineligibleReason, sealEnvelope } from './exchange.js';
import { groupReports, scoreGroup, analyse, findDuplicates, DEFAULT_FUSION_SETTINGS } from './fusion.js';
import { analyseChange, analyseThermal, classifyThermal, otsuThreshold, connectedComponents } from './imaging.js';
import { demoReports } from './demo.js';
import { canonicalJSON, haversineM } from './util.js';
import { buildAlertMessage, smsHref, telHref, validateContact } from './emergency.js';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function eq(a, b, msg) { if (a !== b) throw new Error(`${msg || 'expected equal'}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); }
async function rejects(fn, re, msg) {
  try { await fn(); } catch (e) { if (re && !re.test(e.message)) throw new Error(`${msg || 'wrong error'}: ${e.message}`); return; }
  throw new Error(msg || 'expected an error');
}

const PASS = 'correct horse battery';
const dbs = [];
async function device(name, alias) {
  const dbName = `resqnet-test-${name}-${Math.random().toString(36).slice(2)}`;
  const db = new Database(dbName);
  dbs.push(db);
  const identity = await getIdentity(db);
  return { db, identity, alias, passphrase: PASS };
}
const sos = (dev, extra = {}) => createReport({ type: TYPES.SOS, category: 'Flood', description: 'Water rising', priority: 'HIGH', queue: true, location: { lat: 33.7, lon: 73.05, accuracyM: 50, precision: 'approx' }, ...extra }, dev.identity.deviceId);

// synthetic RGBA images (no canvas needed)
function img(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = fn(x, y); const p = (y * w + x) * 4; data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255; }
  return { data, width: w, height: h };
}
// Non-repeating "terrain" texture (smooth value noise), like real aerial imagery.
const hash2 = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
const texture = (x, y) => { const v = Math.round(70 + 110 * noise(x / 6, y / 6)); return [v, v, v]; };

// ---------------- 1. SOS offline ----------------
test('1. SOS report is created and stored with no network', async () => {
  const A = await device('a', 'Alpha');
  const r = await sos(A);
  eq(r.status, STATUS.QUEUED, 'status');
  eq(r.payloadHash.length, 64, 'hash length');
  await A.db.put('reports', r);
  const back = await A.db.get('reports', r.id);
  eq(back.description, 'Water rising');
  eq(back.payloadHash, r.payloadHash);
});

test('1b. Invalid SOS input is rejected (category, location, description length)', async () => {
  const A = await device('a1', 'A');
  await rejects(() => createReport({ type: TYPES.SOS, category: '', priority: 'HIGH' }, A.identity.deviceId), /category/i);
  await rejects(() => createReport({ type: TYPES.SOS, category: 'Fire', priority: 'HIGH', location: { lat: 200, lon: 0 } }, A.identity.deviceId), /location/i);
  await rejects(() => createReport({ type: TYPES.SOS, category: 'Fire', priority: 'HIGH', description: 'x'.repeat(LIMITS.MAX_DESC + 1) }, A.identity.deviceId), /Description/);
});

test('1c. Only unshared reports can be edited; editing re-hashes', async () => {
  const A = await device('a2', 'A');
  const r = await sos(A);
  assert(canEdit(r));
  const e = await applyEdit(r, { description: 'Water rising fast' });
  assert(e.payloadHash !== r.payloadHash, 'hash changes');
  assert(!canEdit({ ...r, status: STATUS.SENT }), 'sent cannot be edited');
});

test('1d. Approximate location rounds to ~110 m', () => {
  const l = approximateLocation(33.712345, 73.056789, 8);
  eq(l.lat, 33.712); eq(l.lon, 73.057); eq(l.accuracyM, 111); eq(l.precision, 'approx');
});

// ---------------- 2/3. analyses saved ----------------
test('2. Satellite change analysis finds the changed block and is saved', async () => {
  const A = await device('sat', 'A');
  const before = img(120, 90, texture);
  const after = img(120, 90, (x, y) => (x >= 60 && x < 90 && y >= 30 && y < 60 ? [20, 20, 20] : texture(x, y)));
  const res = analyseChange(before, after);
  assert(res.changedPercent > 5 && res.changedPercent < 15, `changed% ${res.changedPercent}`);
  assert(res.regions.length >= 1, 'region found');
  const big = res.regions[0];
  assert(big.x >= 55 && big.x <= 65 && big.y >= 25 && big.y <= 35, `region position ${big.x},${big.y}`);
  const r = await createReport({ type: TYPES.SATELLITE, category: 'Visible change', priority: 'MEDIUM', data: { changedPercent: res.changedPercent, regionCount: res.regions.length } }, A.identity.deviceId);
  await A.db.put('reports', r);
  eq((await A.db.get('reports', r.id)).data.regionCount, res.regions.length);
});

test('2b. Identical images show ~0% change; a pure shift is aligned away', () => {
  const a = img(100, 80, texture);
  eq(analyseChange(a, a).changedPercent, 0, 'identical');
  const shifted = img(100, 80, (x, y) => texture(x + 3, y + 2));
  const res = analyseChange(a, shifted);
  eq(res.shift.dx, -3, 'dx'); eq(res.shift.dy, -2, 'dy');
  assert(res.changedPercent < 1, `shifted change ${res.changedPercent}`);
});

test('3. Visual evidence (manual annotation) record is saved and reloaded', async () => {
  const A = await device('vis', 'A');
  const r = await createReport({ type: TYPES.VISUAL, category: 'Visual evidence', priority: 'HIGH', data: { method: 'manual-annotation', detector: 'none', personBoxes: 2, boxes: [] } }, A.identity.deviceId);
  await A.db.put('reports', r);
  const back = await A.db.get('reports', r.id);
  eq(back.data.personBoxes, 2); eq(back.data.detector, 'none');
});

// ---------------- exchange ----------------
async function sendAndAck(from, to, ids, peerId = null) {
  const built = await buildReportBundle(from, { peerId, reportIds: ids });
  await built.commit();
  const res = await importBundleText(to, JSON.stringify(built.bundle));
  const ack = await importBundleText(from, JSON.stringify(res.ackBundle));
  return { built, res, ack };
}

test('4. Duplicate reports are rejected by ID', async () => {
  const A = await device('d-a', 'Alpha'), B = await device('d-b', 'Bravo');
  const r = await sos(A); await A.db.put('reports', r);
  const built = await buildReportBundle(A, { reportIds: [r.id] });
  const text = JSON.stringify(built.bundle);
  const first = await importBundleText(B, text);
  eq(first.accepted, 1, 'first accepted');
  const second = await importBundleText(B, text);
  eq(second.accepted, 0, 'second accepted'); eq(second.duplicates, 1, 'duplicates');
  eq((await B.db.all('reports')).length, 1, 'stored once');
});

test('5. Payload integrity: tampered content, ciphertext or signature is rejected', async () => {
  const A = await device('i-a', 'Alpha'), B = await device('i-b', 'Bravo'), M = await device('i-m', 'Mallory');
  const r = await sos(A); await A.db.put('reports', r);
  const built = await buildReportBundle(A, { reportIds: [r.id] });
  // a) flip ciphertext
  const t1 = structuredClone(built.bundle);
  t1.enc.ct = (t1.enc.ct[0] === 'A' ? 'B' : 'A') + t1.enc.ct.slice(1);
  await rejects(() => importBundleText(B, JSON.stringify(t1)), /Signature/);
  // b) attacker re-signs a bundle containing a modified report: hash mismatch -> rejected
  const forged = { ...r, description: 'FAKE' };
  const env = await sealEnvelope(M.identity, 'Mallory', PASS, 'REPORTS', null, { reports: [{ ...forged, hopCount: 1 }] });
  const res = await importBundleText(B, JSON.stringify(env));
  eq(res.accepted, 0, 'not accepted'); eq(res.rejected.length, 1, 'rejected');
  assert(/integrity/.test(res.rejected[0].reason), res.rejected[0].reason);
  // c) wrong passphrase
  await rejects(() => importBundleText({ ...B, passphrase: 'wrong-pass' }, JSON.stringify(built.bundle)), /passphrase/);
  // d) hash is deterministic & key-order independent
  eq(canonicalJSON({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
  eq(await computeHash(r), r.payloadHash);
});

test('5b. Pinned key: a device ID presenting a new key is rejected', async () => {
  const A = await device('k-a', 'Alpha'), B = await device('k-b', 'Bravo'), M = await device('k-m', 'Mallory');
  const r = await sos(A); await A.db.put('reports', r);
  const b1 = await buildReportBundle(A, { reportIds: [r.id] });
  await importBundleText(B, JSON.stringify(b1.bundle));
  const impostor = { ...M.identity, deviceId: A.identity.deviceId };
  const env = await sealEnvelope(impostor, 'Alpha', PASS, 'REPORTS', null, { reports: [] });
  await rejects(() => importBundleText(B, JSON.stringify(env)), /different key/);
});

test('6. Store-and-forward: A → B → C with hop counts; no echo back to the source', async () => {
  const A = await device('f-a', 'Alpha'), B = await device('f-b', 'Bravo'), C = await device('f-c', 'Charlie');
  const r = await sos(A); await A.db.put('reports', r);
  await sendAndAck(A, B, [r.id]);
  const atB = await B.db.get('reports', r.id);
  eq(atB.hopCount, 1, 'hop at B'); eq(atB.status, STATUS.RECEIVED);
  eq(ineligibleReason(atB, A.identity.deviceId), 'this device already has it', 'no echo to A');
  await sendAndAck(B, C, [r.id], null);
  const atC = await C.db.get('reports', r.id);
  eq(atC.hopCount, 2, 'hop at C'); eq(atC.originDeviceId, A.identity.deviceId, 'origin kept');
  eq((await B.db.get('reports', r.id)).status, STATUS.ACKNOWLEDGED, 'B forward acknowledged');
  eq(ineligibleReason(await B.db.get('reports', r.id), C.identity.deviceId), 'this device already has it', 'no resend to C');
});

test('6b. Forwarding limit, expiry, drafts and demo data are not sent', async () => {
  const A = await device('l-a', 'A');
  const r = await sos(A);
  eq(ineligibleReason({ ...r, hopCount: LIMITS.MAX_HOPS }, null), 'forwarding limit reached');
  eq(ineligibleReason({ ...r, expiresAt: Date.now() - 1 }, null), 'expired');
  eq(ineligibleReason({ ...r, status: STATUS.CREATED }, null), 'draft: queue it first');
  eq(ineligibleReason({ ...r, isDemo: true }, null), 'DEMO data is never exchanged');
  eq(ineligibleReason({ ...r, verification: VERIFICATION.REJECTED }, null), 'rejected by reviewer, not forwarded');
  eq(ineligibleReason(r, null), null, 'queued is eligible');
});

test('7. Acknowledgement: SENT → ACKNOWLEDGED only after ACK; SENT shows PENDING after timeout', async () => {
  const A = await device('a-a', 'Alpha'), B = await device('a-b', 'Bravo');
  const r = await sos(A); await A.db.put('reports', r);
  const built = await buildReportBundle(A, { reportIds: [r.id] });
  await built.commit();
  const sent = await A.db.get('reports', r.id);
  eq(sent.status, STATUS.SENT, 'sent');
  eq(displayStatus(sent, sent.sentAt + 31 * 60000, 30 * 60000), STATUS.PENDING, 'pending after timeout');
  const res = await importBundleText(B, JSON.stringify(built.bundle));
  eq((await A.db.get('reports', r.id)).status, STATUS.SENT, 'still sent before ACK import');
  const ack = await importBundleText(A, JSON.stringify(res.ackBundle));
  eq(ack.acknowledged, 1);
  const done = await A.db.get('reports', r.id);
  eq(done.status, STATUS.ACKNOWLEDGED); assert(done.peersHaving.includes(B.identity.deviceId), 'peer recorded');
  const t = await A.db.get('transfers', built.bundle.bundleId);
  eq(t.state, 'ACKNOWLEDGED', 'transfer state');
  // ACK for someone else is refused
  const C = await device('a-c', 'Charlie');
  await rejects(() => importBundleText(C, JSON.stringify(res.ackBundle)), /different device/);
});

test('8. Interrupted transfer: cancelled share changes nothing, failure keeps the report, truncated file rejected', async () => {
  const A = await device('x-a', 'Alpha'), B = await device('x-b', 'Bravo');
  const r = await sos(A); await A.db.put('reports', r);
  const built = await buildReportBundle(A, { reportIds: [r.id] });
  eq((await A.db.get('reports', r.id)).status, STATUS.QUEUED, 'cancelled share: unchanged');
  await built.fail(new Error('Bluetooth transfer interrupted'));
  const failed = await A.db.get('reports', r.id);
  eq(failed.status, STATUS.FAILED); assert(/interrupted/.test(failed.lastError));
  eq(ineligibleReason(failed, null), null, 'failed report stays in retry queue');
  const text = JSON.stringify(built.bundle);
  await rejects(() => importBundleText(B, text.slice(0, Math.floor(text.length / 2))), /not valid JSON/);
  eq((await B.db.all('reports')).length, 0, 'nothing stored from partial file');
  const retry = await sendAndAck(A, B, [r.id]);
  eq(retry.ack.acknowledged, 1, 'retry succeeds');
});

// ---------------- fusion ----------------
test('9. Incident grouping by distance and time window', async () => {
  const A = await device('g-a', 'A');
  const near1 = await sos(A, { location: { lat: 33.7000, lon: 73.0500, accuracyM: 50 } });
  const near2 = await sos(A, { location: { lat: 33.7010, lon: 73.0505, accuracyM: 50 }, category: 'Fire', description: 'Smoke visible' });
  const far = await sos(A, { location: { lat: 33.8, lon: 73.2, accuracyM: 50 } });
  const old = await sos(A, { location: { lat: 33.7002, lon: 73.0501, accuracyM: 50 }, createdAt: Date.now() - 30 * 3600000 });
  assert(haversineM(33.7, 73.05, 33.701, 73.0505) < 250);
  const { groups, unlocated } = groupReports([near1, near2, far, old, { ...near1, id: 'x', location: null }], DEFAULT_FUSION_SETTINGS);
  const sizes = groups.map((g) => g.members.length).sort();
  eq(JSON.stringify(sizes), '[1,1,2]', 'group sizes');
  eq(unlocated.length, 1, 'unlocated');
  const g2 = groups.find((g) => g.members.length === 2);
  assert(g2.links.length === 1 && g2.links[0].distanceM < 250, 'link explained');
  const rej = groupReports([near1, near2], DEFAULT_FUSION_SETTINGS, { [g2.key]: 'REJECTED' });
  eq(rej.groups.length, 2, 'rejected grouping split');
});

test('10. Review-priority score is explainable and follows the weights', async () => {
  const A = await device('s-a', 'A');
  const crit = await sos(A, { priority: 'CRITICAL' });
  const low = await sos(A, { priority: 'LOW' });
  const sc = scoreGroup([crit]), sl = scoreGroup([low]);
  assert(sc.total > sl.total, 'critical scores higher');
  const sum = sc.breakdown.reduce((s, b) => s + b.contribution, 0);
  assert(Math.abs(Math.round(sum) - sc.total) <= 1, 'breakdown sums to total');
  assert(sc.total >= 0 && sc.total <= 100, 'range');
  const onlySos = scoreGroup([crit], { sosPriority: 1, visualEvidence: 0, thermalEvidence: 0, satelliteChange: 0, sourceDiversity: 0, independentOrigins: 0, freshness: 0, humanVerified: 0 });
  eq(onlySos.total, 100, 'single weight → 100 for CRITICAL');
  const visA = await createReport({ type: TYPES.VISUAL, category: 'Visual evidence', priority: 'HIGH', data: { personBoxes: 5 } }, A.identity.deviceId);
  const visB = await createReport({ type: TYPES.VISUAL, category: 'Visual evidence', priority: 'HIGH', data: { personBoxes: 1 } }, A.identity.deviceId);
  eq(scoreGroup([visA]).total, scoreGroup([visB]).total, 'people count does not inflate score');
});

test('10b. Demo dataset: fusion finds the corroborated incident, duplicates and conflicts', async () => {
  const reps = await demoReports();
  assert(reps.every((r) => r.isDemo), 'all demo');
  const { incidents, unlocated } = await analyse(reps, DEFAULT_FUSION_SETTINGS, {});
  eq(unlocated.length, 1, 'one unlocated');
  const top = incidents[0];
  assert(top.members.length >= 5, `top group size ${top.members.length}`);
  assert(top.duplicates.length >= 1, 'duplicate flagged');
  assert(incidents.some((i) => i.conflicts.length > 0), 'conflict flagged');
  assert(top.uncertainty.some((u) => /DEMO/.test(u)), 'demo noted');
  assert(findDuplicates(top.members).length >= 1);
});

// ---------------- persistence ----------------
test('11. Data persists after closing and reopening the database (app restart)', async () => {
  const A = await device('p-a', 'A');
  const r = await sos(A); await A.db.put('reports', r);
  const id1 = A.identity.deviceId, fp1 = A.identity.fingerprint;
  A.db.close();
  const reopened = new Database(A.db.name);
  dbs.push(reopened);
  const ident2 = await getIdentity(reopened);
  eq(ident2.deviceId, id1, 'same device ID'); eq(ident2.fingerprint, fp1, 'same key');
  eq((await reopened.get('reports', r.id)).payloadHash, r.payloadHash, 'report survives');
});

// ---------------- 12. detector / thermal / crypto ----------------
test('12. Missing detector is reported honestly; RGB photos are not treated as thermal', () => {
  const photo = img(80, 60, (x, y) => [30 + x * 2, 120 + (y % 30), 200 - x]); // colourful scene with blue/green
  eq(classifyThermal(photo).kind, 'rgb-photo', 'rgb detected');
  const gray = img(80, 60, (x, y) => { const v = 40 + ((x * y) % 20); return [v, v, v]; });
  eq(classifyThermal(gray).kind, 'grayscale', 'grayscale detected');
});

test('12b. Thermal analysis finds warm blobs and reports relative values', () => {
  const t = img(100, 80, (x, y) => {
    const d1 = Math.hypot(x - 25, y - 30), d2 = Math.hypot(x - 70, y - 55);
    const v = d1 < 6 || d2 < 8 ? 240 : 50 + ((x + y) % 10);
    return [v, v, v];
  });
  const res = analyseThermal(t);
  eq(res.regions.length, 2, 'two regions');
  assert(res.regions.every((r) => r.relativeIntensity > 0.8 && r.relativeIntensity <= 1), 'relative intensity');
});

test('12c. Encryption round-trip and short passphrase rejection', async () => {
  const enc = await encryptText('hello', PASS);
  eq(await decryptText(enc, PASS), 'hello');
  await rejects(() => encryptText('x', '123'), /at least 6/);
  const fp = await keyFingerprint({ kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' });
  assert(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(fp), fp);
});

test('12d. Image helpers: Otsu threshold and connected components', () => {
  const vals = new Float32Array(200).map((_, i) => (i < 100 ? 20 : 200));
  const t = otsuThreshold(vals);
  assert(t >= 20 && t < 200, `otsu ${t}`);
  const bin = new Uint8Array(100); bin[0] = bin[1] = bin[10] = 1; bin[99] = 1;
  const regs = connectedComponents(bin, 10, 10, 1);
  eq(regs.length, 2); eq(regs[0].area, 3);
  eq(validateReport({}).length > 0, true);
});

// ---------------- 13. emergency alerts ----------------
test('13. Emergency alert message includes situation, exact location and map link', () => {
  const msg = buildAlertMessage({ situation: 'Fire', location: { lat: 33.700312, lon: 73.050221, accuracyM: 12 }, note: '2 injured', senderName: 'Sam', at: Date.UTC(2026, 11, 5, 12, 0) });
  assert(msg.startsWith('SOS EMERGENCY'), 'header');
  assert(msg.includes('Situation: Fire'), 'situation');
  assert(msg.includes('33.700312, 73.050221 (+/-12 m)'), 'coords');
  assert(msg.includes('https://maps.google.com/?q=33.700312,73.050221'), 'map link');
  assert(msg.includes('Details: 2 injured') && msg.includes('From: Sam'), 'details/name');
  const noLoc = buildAlertMessage({ situation: 'Emergency (one-tap SOS)', location: null });
  assert(/Location: not available/.test(noLoc), 'no-location wording');
  assert(!/From:/.test(noLoc), 'no name when empty');
});

test('13b. SMS link targets all contacts with the encoded message (Android and iOS forms)', () => {
  const a = smsHref(['+92 300 1234567', '(051) 111-222'], 'Help at 1,2 & now', false);
  eq(a, 'sms:+923001234567,051111222?body=Help%20at%201%2C2%20%26%20now');
  const i = smsHref(['112'], 'Hi', true);
  eq(i, 'sms:112&body=Hi');
  eq(telHref('+1 (555) 010-0'), 'tel:+15550100');
});

test('13c. Emergency contact validation', () => {
  eq(validateContact({ name: 'City Hospital', type: 'Hospital', phone: '+1 555 0100' }).length, 0, 'valid');
  assert(validateContact({ name: '', type: 'Hospital', phone: '123' }).length > 0, 'empty name');
  assert(validateContact({ name: 'X', type: 'Hospital', phone: 'call me' }).length > 0, 'bad phone');
  assert(validateContact({ name: 'X', type: 'Pizza', phone: '1122' }).length > 0, 'bad type');
});

test('13d. One-tap SOS report (no user input) is valid, CRITICAL, exact location, queued for exchange', async () => {
  const A = await device('ot', 'A');
  const r = await createReport({ type: TYPES.SOS, category: 'Emergency (one-tap)', priority: 'CRITICAL', queue: true, description: 'One-tap emergency SOS. No details entered by the user.', location: { lat: 33.7, lon: 73.05, accuracyM: 9, precision: 'exact' } }, A.identity.deviceId);
  eq(r.status, STATUS.QUEUED); eq(r.priority, 'CRITICAL'); eq(r.location.precision, 'exact');
  eq(ineligibleReason(r, null), null, 'eligible for Bluetooth/bundle exchange');
});

// ---------------- runner ----------------
(async () => {
  const out = document.getElementById('results');
  let pass = 0, fail = 0;
  const t0 = performance.now();
  for (const t of tests) {
    const row = document.createElement('div');
    row.className = 't-row';
    try {
      await t.fn();
      pass++;
      row.innerHTML = `<span class="t-pass">✔ PASS</span><span>${t.name}</span>`;
    } catch (e) {
      fail++;
      row.innerHTML = `<span class="t-fail">✘ FAIL</span><span>${t.name}<pre>${String(e && e.stack || e).replace(/</g, '&lt;')}</pre></span>`;
      console.error(t.name, e);
    }
    out.appendChild(row);
  }
  for (const db of dbs) { db.close(); await Database.deleteDatabase(db.name); }
  const s = document.getElementById('summary');
  s.innerHTML = `<b class="${fail ? 't-fail' : 't-pass'}">${pass} passed, ${fail} failed</b> <span class="muted">(${tests.length} tests, ${((performance.now() - t0) / 1000).toFixed(1)} s)</span>`;
  s.dataset.done = '1';
  window.__testResult = { pass, fail, total: tests.length };
})();
