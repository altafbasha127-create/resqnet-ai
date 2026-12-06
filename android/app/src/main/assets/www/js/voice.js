// Voice trigger: while RESQNET is open and listening, saying an emergency phrase starts the one-tap SOS.
// Browser limits (stated in the UI): it cannot listen when the app is closed, the phone is off or the
// screen is locked, and speech recognition in most browsers needs an internet connection.
const PHRASES = [
  'emergency resqnet', 'resqnet emergency', 'resqnet help', 'help resqnet', 'emergency rescue net', 'rescue net emergency',
  'resqnet सहायता', 'आपातकाल resqnet', 'resqnet ತುರ್ತು',
];
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
export const matchesTrigger = (text) => { const t = norm(text); return PHRASES.some((p) => t.includes(norm(p))); };

export const voiceSupported = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);

export function createVoiceGuard({ onTrigger, onState, lang = 'en-IN' }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, wanted = false, wake = null, lastFire = 0;

  async function keepAwake() {
    try { if ('wakeLock' in navigator) wake = await navigator.wakeLock.request('screen'); } catch { /* optional */ }
  }
  const onVis = () => { if (wanted && document.visibilityState === 'visible') { keepAwake(); if (!rec) boot(); } };

  function boot() {
    rec = new SR();
    rec.continuous = true; rec.interimResults = true; rec.lang = lang;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (matchesTrigger(e.results[i][0].transcript) && Date.now() - lastFire > 30000) {
          lastFire = Date.now();
          navigator.vibrate?.([300, 100, 300]);
          onTrigger();
        }
      }
    };
    rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { wanted = false; onState('denied'); } else if (e.error === 'network') onState('network'); };
    rec.onend = () => { rec = null; if (wanted) setTimeout(() => { if (wanted && !rec) boot(); }, 600); else onState('off'); };
    try { rec.start(); onState('on'); } catch { /* already started */ }
  }

  return {
    start() { if (!SR) { onState('unsupported'); return; } wanted = true; keepAwake(); document.addEventListener('visibilitychange', onVis); boot(); },
    stop() { wanted = false; document.removeEventListener('visibilitychange', onVis); try { rec?.stop(); } catch { /* ignore */ } wake?.release?.().catch(() => {}); wake = null; onState('off'); },
    get active() { return wanted; },
  };
}
