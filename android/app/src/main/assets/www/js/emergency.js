// Emergency alerting: contacts, alert messages, SMS/call links and a live location tracker.
//
// Browser limits (stated honestly in the UI):
// - A web page cannot send SMS silently. We open the phone's SMS app with every
//   contact and the full message pre-filled; the user presses Send once.
//   SMS works over the cellular network without mobile data or internet.
// - A web page cannot switch Bluetooth on. We show its status and ask the user.
// - Photos cannot go into an SMS link, so they are sent via the share sheet.

export const CONTACT_TYPES = ['Hospital', 'Ambulance', 'Fire brigade', 'Rescue', 'Police', 'Family / friend', 'Other'];

const PHONE_RE = /^\+?[0-9][0-9 ()\-]{1,22}$/;

export function normalizePhone(p) {
  return String(p || '').replace(/[^\d+]/g, '');
}

export function validateContact(c) {
  const errors = [];
  if (!c || typeof c !== 'object') return ['Invalid contact'];
  if (!c.name || !String(c.name).trim() || String(c.name).length > 60) errors.push('Name is required (max 60 characters)');
  if (!PHONE_RE.test(String(c.phone || '').trim()) || normalizePhone(c.phone).replace('+', '').length < 3) errors.push('Enter a valid phone number (digits, optional +)');
  if (!CONTACT_TYPES.includes(c.type)) errors.push('Choose a contact type');
  return errors;
}

/** Google Maps link for the receiver (opens offline as plain coordinates too). */
export function mapLink(loc) {
  return `https://maps.google.com/?q=${loc.lat.toFixed(6)},${loc.lon.toFixed(6)}`;
}

/** Builds the plain-text alert sent to emergency contacts. Short enough for 1-3 SMS. */
export function buildAlertMessage({ situation, location, note, senderName, at = Date.now(), withPhoto = false }) {
  const lines = ['SOS EMERGENCY - please send help.'];
  lines.push(`Situation: ${situation || 'Emergency (not specified)'}`);
  if (note && String(note).trim()) lines.push(`Details: ${String(note).trim().slice(0, 200)}`);
  if (location) {
    lines.push(`Location: ${location.lat.toFixed(6)}, ${location.lon.toFixed(6)}${location.accuracyM ? ` (+/-${Math.round(location.accuracyM)} m)` : ''}`);
    lines.push(`Map: ${mapLink(location)}`);
  } else {
    lines.push('Location: not available (GPS off or no fix). Call me to confirm.');
  }
  if (senderName && String(senderName).trim()) lines.push(`From: ${String(senderName).trim().slice(0, 60)}`);
  lines.push(`Time: ${new Date(at).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`);
  if (withPhoto) lines.push('Photo sent separately.');
  lines.push('(Sent via RESQNET emergency app)');
  return lines.join('\n');
}

export function isIOS(ua = navigator.userAgent) {
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && typeof document !== 'undefined' && 'ontouchend' in document);
}

/** sms: link with several recipients and a body (Android uses ?body=, iOS uses &body=). */
export function smsHref(phones, body, ios = isIOS()) {
  const to = phones.map(normalizePhone).filter(Boolean).join(',');
  return `sms:${to}${ios ? '&' : '?'}body=${encodeURIComponent(body)}`;
}

export function telHref(phone) {
  return `tel:${normalizePhone(phone)}`;
}

/** Keeps the latest GPS fix while active so a one-tap SOS can respond instantly. */
class LocationTracker {
  constructor() {
    this.last = null; // {lat, lon, accuracyM, at}
    this.error = null;
    this.watchId = null;
    this.listeners = new Set();
  }

  get supported() { return typeof navigator !== 'undefined' && 'geolocation' in navigator; }

  start() {
    if (!this.supported || this.watchId !== null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (p) => { this.last = { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy), at: Date.now() }; this.error = null; this._emit(); },
      (e) => { this.error = e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable'; this._emit(); },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 },
    );
  }

  stop() {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  /** Last fix if not older than maxAgeMs. */
  fresh(maxAgeMs = 120000) {
    return this.last && Date.now() - this.last.at <= maxAgeMs ? this.last : null;
  }

  /** One-off fix (resolves null instead of throwing, so an SOS never blocks on GPS). */
  getOnce(timeoutMs = 8000) {
    const cached = this.fresh(30000);
    if (cached) return Promise.resolve(cached);
    if (!this.supported) return Promise.resolve(null);
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      setTimeout(() => finish(this.fresh(10 * 60000)), timeoutMs + 500);
      navigator.geolocation.getCurrentPosition(
        (p) => { this.last = { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy), at: Date.now() }; this._emit(); finish(this.last); },
        (e) => { this.error = e.code === 1 ? 'denied' : 'unavailable'; this._emit(); finish(this.fresh(10 * 60000)); },
        { enableHighAccuracy: true, maximumAge: 30000, timeout: timeoutMs },
      );
    });
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const fn of this.listeners) { try { fn(this.last, this.error); } catch { /* ignore */ } } }
}

export const tracker = new LocationTracker();

/** Bluetooth adapter status where the browser exposes it (Chrome/Edge). Returns 'on' | 'off' | 'unknown'. */
export async function bluetoothStatus() {
  try {
    if (navigator.bluetooth && typeof navigator.bluetooth.getAvailability === 'function') {
      return (await navigator.bluetooth.getAvailability()) ? 'on' : 'off';
    }
  } catch { /* ignore */ }
  return 'unknown';
}
