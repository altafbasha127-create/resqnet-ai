// DEMO MODE: inserts clearly labelled sample records (isDemo = true).
// Demo records show a DEMO badge everywhere, are never exchanged with other
// devices, and can be removed with one click. Coordinates are illustrative.
import { createReport, TYPES, VERIFICATION, withHistory } from './reports.js';

const H = 3600 * 1000;
const BASE = { lat: 33.7000, lon: 73.0500 }; // illustrative demo area

function at(dLat, dLon, acc = 120) {
  return { lat: +(BASE.lat + dLat).toFixed(5), lon: +(BASE.lon + dLon).toFixed(5), accuracyM: acc, precision: 'approx' };
}

export async function demoReports(ttlHours = 72) {
  const now = Date.now();
  const specs = [
    // Incident 1: collapse, corroborated by several sources from different (demo) devices
    { origin: 'DEMO-DEVICE-ALPHA', t: -2.0, type: TYPES.SOS, category: 'Building collapse', priority: 'CRITICAL', description: 'DEMO: Three-storey building partially collapsed. Voices reported from the east side.', location: at(0, 0, 60), verification: VERIFICATION.NEEDS_REVIEW },
    { origin: 'DEMO-DEVICE-BRAVO', t: -1.6, type: TYPES.SOS, category: 'Person reported trapped', priority: 'HIGH', description: 'DEMO: Neighbour says family member inside collapsed building.', location: at(0.0008, 0.0006, 110) },
    { origin: 'DEMO-DEVICE-CHARLIE', t: -1.2, type: TYPES.THERMAL, category: 'Thermal anomaly', priority: 'MEDIUM', description: 'DEMO: Drone thermal frame over the site.', location: at(0.0004, -0.0005, 80), data: { imageKind: 'grayscale', regionCount: 2, maxContrast: 0.62, percentile: 98, regions: [], method: 'relative-intensity-v1' } },
    { origin: 'DEMO-DEVICE-ALPHA', t: -1.0, type: TYPES.VISUAL, category: 'Visual evidence', priority: 'HIGH', description: 'DEMO: Photo from street level, two people visible near debris.', location: at(-0.0005, 0.0004, 50), data: { method: 'manual-annotation', detector: 'none', personBoxes: 2, boxes: [] } },
    { origin: 'DEMO-DEVICE-DELTA', t: -3.5, type: TYPES.SATELLITE, category: 'Visible change', priority: 'MEDIUM', description: 'DEMO: Before/after comparison of the block.', location: at(0.0002, 0.0002, 150), data: { changedPercent: 14.2, regionCount: 9, alignmentQuality: 'good', correlation: 0.86, shift: { dx: 2, dy: -1 }, threshold: 34, method: 'image-differencing-v1' } },
    // Possible duplicate of the first SOS (same device, similar text, minutes apart)
    { origin: 'DEMO-DEVICE-ALPHA', t: -1.9, type: TYPES.SOS, category: 'Building collapse', priority: 'CRITICAL', description: 'DEMO: Three storey building partially collapsed, voices reported east side.', location: at(0.0001, 0.0001, 60) },
    // Incident 2: flooding with a conflicting satellite result
    { origin: 'DEMO-DEVICE-BRAVO', t: -5.0, type: TYPES.SOS, category: 'Flood', priority: 'HIGH', description: 'DEMO: Street flooded knee-deep, elderly residents need help leaving.', location: at(0.021, -0.017, 200) },
    { origin: 'DEMO-DEVICE-DELTA', t: -6.0, type: TYPES.SATELLITE, category: 'Visible change', priority: 'LOW', description: 'DEMO: Pre-event and older post-event tiles; little visible change.', location: at(0.0213, -0.0168, 300), data: { changedPercent: 0.6, regionCount: 1, alignmentQuality: 'fair', correlation: 0.61, shift: { dx: 0, dy: 1 }, threshold: 30, method: 'image-differencing-v1' } },
    // Incident 3: single report
    { origin: 'DEMO-DEVICE-CHARLIE', t: -0.5, type: TYPES.SOS, category: 'Road blocked', priority: 'MEDIUM', description: 'DEMO: Landslide debris blocking the main access road.', location: at(-0.034, 0.028, 150) },
    // Unlocated
    { origin: 'DEMO-DEVICE-ECHO', t: -0.3, type: TYPES.SOS, category: 'Supplies needed', priority: 'LOW', description: 'DEMO: Shelter needs drinking water and blankets. Location not shared.', location: null },
  ];
  const out = [];
  for (const s of specs) {
    const r = await createReport({
      type: s.type, category: s.category, priority: s.priority, description: s.description, location: s.location,
      data: s.data || null, isDemo: true, createdAt: Math.round(now + s.t * H), verification: s.verification,
    }, s.origin, { ttlHours });
    out.push(withHistory(r, 'DEMO DATA LOADED', 'sample record, not a real incident'));
  }
  return out;
}

export async function loadDemo(db, ttlHours) {
  const reps = await demoReports(ttlHours);
  await db.putMany('reports', reps);
  return reps.length;
}

export async function clearDemo(db) {
  const all = await db.all('reports');
  const demo = all.filter((r) => r.isDemo);
  for (const r of demo) await db.delete('reports', r.id);
  return demo.length;
}
