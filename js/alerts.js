// alerts.js — som (sirene via WebAudio), fala (SpeechSynthesis) e vibração

let ctx = null;
let sirenTimer = null;
let mutedUntil = 0;
let soundOn = true;
let speechLangCode = 'pt-BR';

/** Idioma do SpeechSynthesis (definido pelo i18n) */
export function setSpeechLang(code) {
  speechLangCode = code || 'pt-BR';
}

/** Precisa ser chamado a partir de um clique do usuário (política de autoplay). */
export function unlockAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume();
    // bipe de confirmação curto
    const t = ctx.currentTime;
    beep(880, t, 0.08);
    soundOn = true;
    return true;
  } catch {
    return false;
  }
}

function beep(freq, start, dur, vol = 0.22) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'square';
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(vol, start + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g);
  g.connect(ctx.destination);
  o.start(start);
  o.stop(start + dur + 0.05);
}

/** Sirene de alerta em loop (dois tons alternados). */
export function startSiren() {
  if (!ctx || !soundOn) return;
  stopSiren();
  const cycle = () => {
    if (Date.now() < mutedUntil || !soundOn) return;
    const t = ctx.currentTime;
    beep(988, t, 0.22, 0.25); // Si
    beep(740, t + 0.28, 0.22, 0.25); // Fá#
    beep(988, t + 0.56, 0.22, 0.25);
    beep(1175, t + 0.84, 0.3, 0.25); // Si agudo
  };
  cycle();
  sirenTimer = setInterval(cycle, 1800);
}

export function stopSiren() {
  if (sirenTimer) clearInterval(sirenTimer);
  sirenTimer = null;
}

export function isSirenOn() {
  return !!sirenTimer;
}

export function muteFor(ms) {
  mutedUntil = Date.now() + ms;
}

export function isMuted() {
  return Date.now() < mutedUntil;
}

export function setSoundOn(on) {
  soundOn = on;
  if (!on) stopSiren();
}

export function getSoundOn() {
  return soundOn;
}

/** Fala em pt-BR (se houver voz disponível). */
export function speak(text) {
  if (!soundOn || isMuted() || !('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = speechLangCode;
    u.rate = 1.05;
    u.volume = 1;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch {
    /* silencioso */
  }
}

/** Vibração (suportada na maioria de navegadores Android). */
export function vibrate(pattern) {
  try {
    if (!navigator.vibrate) return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    navigator.vibrate(pattern);
  } catch {
    /* silencioso */
  }
}
