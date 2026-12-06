// RESQNET AI - application shell: startup, settings, router, navigation, onboarding.

import { Database } from './db.js';
import { getIdentity, assertCryptoAvailable } from './crypto.js';
import { DEFAULT_FUSION_SETTINGS } from './fusion.js';
import { icon, toast, openModal } from './ui.js';
import { escapeHtml as esc } from './util.js';

import * as dashboard from './views/dashboard.js';
import * as sos from './views/sos.js';
import * as network from './views/network.js';
import * as incidents from './views/incidents.js';
import * as mapView from './views/map.js';
import * as satellite from './views/satellite.js';
import * as evidence from './views/evidence.js';
import * as thermal from './views/thermal.js';
import * as history from './views/history.js';
import * as settingsView from './views/settings.js';
import * as more from './views/more.js';
import { createVoiceGuard, voiceSupported } from './voice.js';
import { oneTapSOS } from './views/emergencyFlow.js';
import * as safetykit from './views/safetykit.js';

export const NAV = [
  { id: 'dashboard', label: 'Home', icon: 'home', view: dashboard, primary: true },
  { id: 'sos', label: 'SOS Centre', short: 'SOS', icon: 'sos', view: sos, primary: true },
  { id: 'network', label: 'Device Exchange', short: 'Network', icon: 'network', view: network, primary: true },
  { id: 'incidents', label: 'Incident Fusion', short: 'Incidents', icon: 'incidents', view: incidents, primary: true },
  { id: 'map', label: 'Offline Map', icon: 'map', view: mapView },
  { id: 'satellite', label: 'Satellite Change', icon: 'satellite', view: satellite },
  { id: 'evidence', label: 'Survivor Evidence', icon: 'eye', view: evidence },
  { id: 'thermal', label: 'Thermal Analysis', icon: 'thermal', view: thermal },
  { id: 'safetykit', label: 'Safety Kit', icon: 'shield', view: safetykit },
  { id: 'history', label: 'Incident History', icon: 'history', view: history },
  { id: 'settings', label: 'Settings', icon: 'settings', view: settingsView },
];
const ROUTES = Object.fromEntries([...NAV.map((n) => [n.id, n]), ['more', { id: 'more', label: 'More', view: more }]]);

function defaultSettings(deviceId) {
  return {
    alias: `Responder-${deviceId.slice(0, 4).toUpperCase()}`,
    passphrase: '',
    ackTimeoutMin: 30,
    ttlH: 72,
    fusion: structuredClone(DEFAULT_FUSION_SETTINGS),
    onboarded: false,
    contacts: [], // emergency contacts: {id, name, type, phone}
    senderName: '', // optional name included in emergency alerts
  };
}

const syncNative = () => { try { window.ResqNative?.setContacts(JSON.stringify(ctx.settings.contacts || []), ctx.settings.senderName || ''); } catch { /* not in the Android app */ } };

const ctx = {
  db: new Database('resqnet'),
  identity: null,
  settings: null,
  navigate(hash) { if (location.hash === hash) route(); else location.hash = hash; },
  async saveSettings(patch) {
    ctx.settings = { ...ctx.settings, ...patch };
    await ctx.db.setSetting('prefs', ctx.settings);
    syncNative();
    renderChrome();
  },
  refresh() { route(); },
};

let cleanup = null;
let routeToken = 0;

async function route() {
  const token = ++routeToken;
  const raw = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const [path, query] = raw.split('?');
  const r = ROUTES[path] || ROUTES.dashboard;
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } }
  cleanup = null;
  const main = document.getElementById('view');
  main.innerHTML = '<div class="loading">Loading…</div>';
  highlightNav(r.id);
  document.title = `${r.label} · RESQNET AI`;
  try {
    if (params.auto === '1' && r.id === 'sos') { history.replaceState(null, '', '#/sos'); setTimeout(() => oneTapSOS(ctx), 300); }
    const result = await r.view.render(main, ctx, params);
    if (token !== routeToken) { if (typeof result === 'function') result(); return; }
    cleanup = result;
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    if (token === routeToken) {
      main.innerHTML = `<div class="card danger-card"><h2>${icon('alert')} This screen hit a problem</h2>
        <p>${esc(e.message || String(e))}</p><p class="muted">Other screens keep working. Your data is safe.</p>
        <button class="btn" onclick="location.reload()">Reload</button></div>`;
    }
  }
}

function highlightNav(id) {
  const isPrimary = NAV.find((n) => n.id === id)?.primary;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const target = a.dataset.nav;
    const active = target === id || (target === 'more' && !isPrimary && id !== 'dashboard');
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

function renderChrome() {
  const side = document.getElementById('sidenav');
  side.innerHTML = NAV.map((n) => `<a href="#/${n.id}" data-nav="${n.id}">${icon(n.icon)}<span>${n.label}</span></a>`).join('');
  const bottom = document.getElementById('bottomnav');
  bottom.innerHTML = NAV.filter((n) => n.primary).map((n) => `<a href="#/${n.id}" data-nav="${n.id}" class="${n.id === 'sos' ? 'sos-tab' : ''}">${icon(n.icon, 22)}<span>${n.short || n.label}</span></a>`).join('') +
    `<a href="#/more" data-nav="more">${icon('more', 22)}<span>More</span></a>`;
  document.getElementById('device-alias').textContent = ctx.settings.alias;
  updateNetChip();
  const raw = location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard';
  highlightNav(raw);
}

function updateNetChip() {
  const chip = document.getElementById('net-chip');
  if (!chip) return;
  const online = navigator.onLine;
  chip.className = `chip ${online ? 'chip-info' : 'chip-ok'}`;
  chip.title = online ? 'Internet available, not required' : 'Offline mode, fully operational';
  chip.innerHTML = `${icon(online ? 'wifi' : 'wifiOff', 16)}<span>${online ? 'Internet available · not required' : 'Offline mode · fully operational'}</span>`;
}

function updateOfflineChip(ready, msg) {
  const chip = document.getElementById('sw-chip');
  if (!chip) return;
  chip.className = `chip ${ready ? 'chip-ok' : 'chip-warn'}`;
  chip.innerHTML = `${icon(ready ? 'shield' : 'alert', 16)}<span>${esc(msg)}</span>`;
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) { updateOfflineChip(false, 'Offline install unsupported'); return; }
  try {
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    updateOfflineChip(true, 'Offline-ready');
    ctx.offlineReady = true;
  } catch (e) {
    console.warn('Service worker registration failed', e);
    updateOfflineChip(false, 'Offline cache unavailable');
  }
}

function onboarding() {
  const steps = [
    `<div class="onb-hero">${icon('shield', 44)}</div><h2>Welcome to RESQNET AI</h2>
     <p class="lead">When the network goes down, intelligence stays alive.</p>
     <p>RESQNET stores emergency reports and image evidence on this device, analyses them locally and exchanges them with other RESQNET devices <b>without internet</b>.</p>
     <div class="notice warn">${icon('alert', 18)}<div><b>Research prototype.</b> Not a certified emergency system. Always contact official emergency services when you can, and never enter dangerous areas.</div></div>`,
    `<h2>How offline exchange works</h2>
     <ol class="steps"><li>Create an SOS report or image analysis. It is saved on this device.</li>
     <li>On the Network screen, create an encrypted <b>bundle</b> and send it with your phone's share menu (Bluetooth, Nearby Share, AirDrop, USB…).</li>
     <li>The other device imports it and creates an <b>acknowledgement</b> file to send back.</li>
     <li>Only then is your report marked <b>ACKNOWLEDGED</b>.</li></ol>
     <p class="muted small">Both devices need RESQNET and the same team passphrase. Browsers can't create direct Bluetooth links between phones, so RESQNET uses the file sharing your phone already has.</p>`,
    `<h2>Set up this device</h2>
     <label>Device alias (shown to other devices)<input id="onb-alias" maxlength="40" value="${esc(ctx.settings.alias)}"></label>
     <label>Team passphrase (shared in person with your team, min 6 characters)<input id="onb-pass" type="password" minlength="6" placeholder="Can be set later in Settings"></label>
     <p class="muted small">Location is never attached unless you choose to for a specific report. No accounts, contacts or phone numbers are collected.</p>`,
  ];
  let i = 0;
  const m = openModal('<div id="onb"></div>', { onClose: () => { if (!ctx.settings.onboarded) ctx.saveSettings({ onboarded: true }); } });
  const draw = () => {
    m.el.querySelector('#onb').innerHTML = `${steps[i]}
      <div class="row between onb-nav"><span class="muted small">Step ${i + 1} of ${steps.length}</span>
      <div class="row gap">${i > 0 ? '<button class="btn ghost" data-o="back">Back</button>' : ''}
      <button class="btn primary" data-o="next">${i === steps.length - 1 ? 'Get started' : 'Next'}</button></div></div>`;
    const back = m.el.querySelector('[data-o="back"]');
    if (back) back.onclick = () => { i--; draw(); };
    m.el.querySelector('[data-o="next"]').onclick = async () => {
      if (i < steps.length - 1) { i++; draw(); return; }
      const alias = m.el.querySelector('#onb-alias').value.trim().slice(0, 40) || ctx.settings.alias;
      const pass = m.el.querySelector('#onb-pass').value;
      if (pass && pass.length < 6) { toast('Passphrase must be at least 6 characters', 'error'); return; }
      await ctx.saveSettings({ alias, passphrase: pass || ctx.settings.passphrase, onboarded: true });
      m.close();
      route();
    };
  };
  draw();
}

async function start() {
  window.addEventListener('error', (e) => { console.error(e.error || e.message); toast(`Unexpected error: ${e.message}`, 'error'); });
  window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); toast(`Unexpected error: ${e.reason?.message || e.reason}`, 'error'); });
  try {
    assertCryptoAvailable();
    await ctx.db.open();
    ctx.identity = await getIdentity(ctx.db);
    const stored = await ctx.db.getSetting('prefs');
    const defaults = defaultSettings(ctx.identity.deviceId);
    ctx.settings = { ...defaults, ...(stored || {}), fusion: { ...defaults.fusion, ...(stored?.fusion || {}), weights: { ...defaults.fusion.weights, ...(stored?.fusion?.weights || {}) } } };
    if (!stored) await ctx.db.setSetting('prefs', ctx.settings);
  } catch (e) {
    document.getElementById('view').innerHTML = `<div class="card danger-card"><h2>RESQNET cannot start</h2><p>${esc(e.message)}</p>
      <p class="muted">Use a current Chrome, Edge, Firefox or Safari, opened from https:// or http://localhost, and allow site storage.</p></div>`;
    return;
  }
  syncNative();
  renderChrome();
  window.addEventListener('hashchange', route);
  window.addEventListener('online', updateNetChip);
  window.addEventListener('offline', updateNetChip);
  const vbtn = document.getElementById('voice-toggle');
  const labels = { on: ['🎙 Voice SOS: listening', 'chip-ok'], off: ['🎙 Voice SOS: off', 'chip-neutral'], denied: ['🎙 Mic blocked', 'chip-danger'], unsupported: ['🎙 Not supported here', 'chip-warn'], network: ['🎙 Needs internet', 'chip-warn'] };
  const guard = createVoiceGuard({ onTrigger: () => { toast('Emergency phrase heard. Starting SOS…', 'error'); oneTapSOS(ctx); }, onState: (st) => { const [t, c] = labels[st] || labels.off; vbtn.className = `chip voice-btn ${c}`; vbtn.textContent = t; vbtn.setAttribute('aria-pressed', String(st === 'on')); if (st === 'unsupported') toast('Voice recognition is not available in this browser. Try Chrome on Android.', 'error'); } });
  const nat = window.ResqNative;
  if (nat?.isVoiceOn()) vbtn.dispatchEvent(new Event('native-on'));
  vbtn.addEventListener('native-on', () => { vbtn.className = 'chip voice-btn chip-ok'; vbtn.textContent = '🎙 Voice SOS: listening (background)'; });
  vbtn.addEventListener('click', () => {
    if (nat) {
      if (nat.isVoiceOn()) { nat.stopVoice(); vbtn.className = 'chip voice-btn chip-neutral'; vbtn.textContent = '🎙 Voice SOS: off'; }
      else { nat.startVoice(); vbtn.dispatchEvent(new Event('native-on')); toast('Voice SOS keeps listening with the screen locked. Make sure contacts are saved in Settings.', 'info', 7000); }
    } else guard.active ? guard.stop() : guard.start();
  });
  document.getElementById('quick-sos').addEventListener('click', () => ctx.navigate('#/sos'));
  await route();
  registerServiceWorker();
  if (!ctx.settings.onboarded) onboarding();
}

export { ctx };
start();
