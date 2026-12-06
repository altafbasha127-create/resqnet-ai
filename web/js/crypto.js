// Cryptography with the browser's built-in Web Crypto API (no libraries).
//
// - Device identity: ECDSA P-256 key pair. The private key is generated as
//   NON-EXTRACTABLE and stored in IndexedDB as a CryptoKey object, so page
//   scripts can use it to sign but can never read the raw key bytes.
// - Bundles: AES-256-GCM, key derived from a shared team passphrase with
//   PBKDF2-SHA256 (210,000 iterations) and a random salt per bundle.
// - Every bundle is signed, and receivers pin each peer's public key on
//   first contact (trust on first use) and compare fingerprints out-of-band.

import { uuid, sha256Hex, canonicalJSON } from './util.js';

const PBKDF2_ITERATIONS = 210000;

export function assertCryptoAvailable() {
  if (!globalThis.crypto || !crypto.subtle) {
    throw new Error('Web Crypto is unavailable. Open RESQNET over https:// or http://localhost (browsers disable crypto on plain http).');
  }
}

export function bytesToB64(bytes) {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Loads this device's identity, creating it on first run. */
export async function getIdentity(db) {
  assertCryptoAvailable();
  let ident = await db.getSetting('identity');
  let keys = await db.get('keys', 'signing');
  if (!ident || !keys) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    keys = { id: 'signing', privateKey: pair.privateKey, publicKey: pair.publicKey, publicJwk };
    await db.put('keys', keys);
    // Random per-install ID: not derived from hardware, phone number or accounts.
    ident = { deviceId: uuid(), createdAt: Date.now() };
    await db.setSetting('identity', ident);
  }
  const fingerprint = await keyFingerprint(keys.publicJwk);
  return { deviceId: ident.deviceId, privateKey: keys.privateKey, publicJwk: keys.publicJwk, fingerprint };
}

/** Short human-comparable fingerprint of a public key, e.g. "3F9A-01BC-77D2". */
export async function keyFingerprint(publicJwk) {
  const hex = await sha256Hex(canonicalJSON({ crv: publicJwk.crv, kty: publicJwk.kty, x: publicJwk.x, y: publicJwk.y }));
  return hex.slice(0, 12).toUpperCase().match(/.{4}/g).join('-');
}

async function deriveAesKey(passphrase, salt) {
  if (!passphrase || passphrase.length < 6) throw new Error('Team passphrase must be at least 6 characters (set it in Settings).');
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypts a string. Returns base64 fields safe to put in JSON. */
export async function encryptText(plaintext, passphrase) {
  assertCryptoAvailable();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return { alg: 'AES-256-GCM/PBKDF2-SHA256', iter: PBKDF2_ITERATIONS, salt: bytesToB64(salt), iv: bytesToB64(iv), ct: bytesToB64(new Uint8Array(ct)) };
}

export async function decryptText(enc, passphrase) {
  assertCryptoAvailable();
  let key;
  try {
    key = await deriveAesKey(passphrase, b64ToBytes(enc.salt));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(enc.iv) }, key, b64ToBytes(enc.ct));
    return new TextDecoder().decode(pt);
  } catch (e) {
    if (e && /passphrase must be/.test(e.message)) throw e;
    throw new Error('Could not decrypt: wrong team passphrase, or the file was modified/corrupted.');
  }
}

export async function signText(privateKey, text) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(text));
  return bytesToB64(new Uint8Array(sig));
}

export async function verifyText(publicJwk, text, sigB64) {
  try {
    const key = await crypto.subtle.importKey('jwk', publicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64ToBytes(sigB64), new TextEncoder().encode(text));
  } catch {
    return false;
  }
}
