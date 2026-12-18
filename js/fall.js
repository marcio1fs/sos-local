// fall.js — detecção de queda de idoso via acelerômetro (DeviceMotion)
// Algoritmo: queda livre (aceleração < limiar) seguida de impacto (pico > limiar)
// dentro de 1,5 s. Sensível a limiares configuráveis.

const SENS = {
  alta:  { free: 0.35, impact: 2.6, cooldown: 5000 },
  media: { free: 0.45, impact: 2.2, cooldown: 4000 },
  baixa: { free: 0.55, impact: 1.8, cooldown: 3000 },
};

export function createFallDetector({ onFall, sensitivity = 'media' }) {
  let cfg = SENS[sensitivity] || SENS.media;
  let lastFreeAt = 0;
  let armed = true;
  let enabled = false;

  const handler = (e) => {
    if (!armed) return;
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    const mag = Math.hypot(a.x, a.y, a.z) / 9.81; // em unidades de g
    const now = Date.now();

    if (mag < cfg.free) {
      lastFreeAt = now; // início de queda livre
    } else if (
      lastFreeAt &&
      now - lastFreeAt <= 1500 &&
      mag >= cfg.impact &&
      now - lastFreeAt >= 80
    ) {
      lastFreeAt = 0;
      armed = false;
      onFall(mag);
      setTimeout(() => {
        armed = true;
      }, cfg.cooldown);
    } else if (now - lastFreeAt > 1500) {
      lastFreeAt = 0;
    }
  };

  return {
    get enabled() {
      return enabled;
    },
    get supported() {
      return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
    },
    async enable() {
      if (!('DeviceMotionEvent' in window)) {
        return { ok: false, reason: 'Este dispositivo não tem acelerômetro.' };
      }
      // iOS 13+: exige permissão explícita em gesto do usuário
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        try {
          const p = await DeviceMotionEvent.requestPermission();
          if (p !== 'granted') {
            return { ok: false, reason: 'Permissão de movimento negada.' };
          }
        } catch (err) {
          return { ok: false, reason: 'Permissão de movimento não concedida.' };
        }
      }
      window.addEventListener('devicemotion', handler);
      enabled = true;
      return { ok: true };
    },
    disable() {
      window.removeEventListener('devicemotion', handler);
      enabled = false;
      lastFreeAt = 0;
    },
    setSensitivity(s) {
      cfg = SENS[s] || SENS.media;
    },
  };
}
