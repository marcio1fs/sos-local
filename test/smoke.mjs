// smoke.mjs — carrega o app num jsdom e roda o harness (test/harness.js)
// Uso: node test/smoke.mjs

import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('index.html', 'utf8')
  .replace(/<script src="vendor\/leaflet\/leaflet\.js"><\/script>/, '')
  .replace(/<script type="module" src="js\/app\.js"><\/script>/, '');

const dom = new JSDOM(html, {
  url: 'https://preview.test/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
});
const { window } = dom;

// Determinismo: navegador "brasileiro" → idioma pt e país BR por padrão
Object.defineProperty(window.navigator, 'language', { value: 'pt-BR', configurable: true });
Object.defineProperty(window.navigator, 'languages', { value: ['pt-BR'], configurable: true });

const pageErrors = [];
window.addEventListener('error', (e) => pageErrors.push(String(e.message)));

// ---- stubs de APIs de navegador ausentes no jsdom ----
window.AudioContext = class {
  constructor() {
    this.state = 'running';
    this.currentTime = 0;
    this.destination = {};
  }
  resume() { return Promise.resolve(); }
  createOscillator() {
    return {
      type: 'sine',
      frequency: { value: 440 },
      connect() {},
      start() {},
      stop() {},
    };
  }
  createGain() {
    return {
      gain: {
        setValueAtTime() {},
        exponentialRampToValueAtTime() {},
      },
      connect() {},
    };
  }
};

const cannedRoute = (coords) => ({
  ok: true,
  json: async () => ({
    code: 'Ok',
    routes: [
      {
        distance: 1840,
        duration: 320,
        geometry: { coordinates: coords.map(([la, lo]) => [lo, la]) },
      },
    ],
  }),
});

const inmetFixture = JSON.parse(readFileSync('test/fixtures/inmet-ativos.json', 'utf8'));
const cemadenFixture = JSON.parse(readFileSync('test/fixtures/cemaden-alertas.json', 'utf8'));
window.fetch = async (url) => {
  const u = String(url);
  if (u.includes('/api/alertas')) {
    return { ok: true, json: async () => ({ inmet: inmetFixture, cemaden: cemadenFixture, errors: {} }) };
  }
  if (u.includes('router.project-osrm.org')) {
    // rota em linha reta origem→destino (2 pontos) para testar a folga real
    const m = u.match(/driving\/([-\d.]+),([-\d.]+)(?:;([-\d.]+),([-\d.]+))?/);
    if (m) {
      const a = [parseFloat(m[2]), parseFloat(m[1])];
      const b = m[3] ? [parseFloat(m[4]), parseFloat(m[3])] : a;
      const pts = [];
      for (let i = 0; i <= 8; i++) {
        pts.push([a[0] + ((b[0] - a[0]) * i) / 8, a[1] + ((b[1] - a[1]) * i) / 8]);
      }
      return cannedRoute(pts);
    }
  }
  if (u.includes('nominatim')) {
    return { ok: true, json: async () => [] };
  }
  return { ok: false, json: async () => ({}) };
};

// ---- monta o código: leaflet (clássico) + app (ESM → concatenado) + harness ----
const leafletSrc = readFileSync('vendor/leaflet/leaflet.js', 'utf8');
const order = ['geo', 'i18n', 'countries', 'zones', 'official', 'alerts', 'routing', 'fall', 'app'];
const appSrc = order.map((n) => readFileSync(`js/${n}.js`, 'utf8')).join('\n;\n');
const stripped = appSrc
  .replace(/^import[\s\S]*?from\s+'[^']+';\s*$/gm, '')
  .replace(/^export\s+/gm, '');
const harness = readFileSync('test/harness.js', 'utf8');

window.__appSource = stripped;

try {
  window.eval(leafletSrc + '\n;\n' + stripped + '\n;\n' + harness);
  await window.__smoke;
} catch (e) {
  console.error('ERRO FATAL ao executar o app:', e);
  process.exit(2);
}

const results = window.__results || [];
let failed = 0;
for (const r of results) {
  console.log(r);
  if (r.startsWith('FAIL')) failed++;
}
if (pageErrors.length) {
  console.log('\nErros de página:');
  for (const e of pageErrors) console.log('  - ' + e);
}
console.log(`\n${results.length - failed}/${results.length} testes passaram`);
window.close();
process.exit(failed || pageErrors.length ? 1 : 0);
