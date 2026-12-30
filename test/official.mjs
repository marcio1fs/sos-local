// official.mjs — conversão INMET/CEMADEN com respostas reais capturadas
// (test/fixtures/, 2026-12-29) e fallback proxy→direto, sem rede.
// Uso: node test/official.mjs

import { readFileSync } from 'node:fs';
import {
  zonesFromInmet, zonesFromCemaden, fetchOfficialZones, isZoneActiveNow,
} from '../js/official.js';

let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + ' → ' + e.message); }
};
const eq = (a, b, msg) => { if (a !== b) throw new Error(`${msg}: ${a} !== ${b}`); };

const inmet = JSON.parse(readFileSync('test/fixtures/inmet-ativos.json', 'utf8'));
const cemaden = JSON.parse(readFileSync('test/fixtures/cemaden-alertas.json', 'utf8'));

check('INMET: avisos reais viram zonas com polígono, fonte e validade', () => {
  const zones = zonesFromInmet(inmet);
  eq(zones.length, 2, 'qtd');
  const tempestade = zones.find((z) => z.name.includes('Tempestade'));
  const calor = zones.find((z) => z.name.includes('Onda de Calor'));
  if (!tempestade || !calor) throw new Error('eventos ausentes');
  eq(tempestade.type, 'flood', 'tempestade→flood');
  eq(calor.type, 'weather', 'onda de calor→weather');
  for (const z of zones) {
    eq(z.source, 'INMET', 'fonte');
    eq(z.official, true, 'official');
    eq(z.demo, false, 'não-demo');
    if (!z.ring || z.ring.length < 3) throw new Error('sem polígono');
    if (!z.validFrom || !z.validUntil) throw new Error('sem validade');
    if (!z.description) throw new Error('sem riscos/instruções');
  }
});

check('INMET: severidade mapeada e aviso encerrado/inválido ignorado', () => {
  const zones = zonesFromInmet({
    hoje: [
      { ...inmet.hoje[0], severidade: 'Grande Perigo' },
      { ...inmet.hoje[0], id_aviso: 999, encerrado: true },
      { ...inmet.hoje[0], id_aviso: 998, poligono: 'não-json' },
    ],
    futuro: [],
  });
  eq(zones.length, 1, 'qtd');
  eq(zones[0].severity, 'crítica', 'grande perigo→crítica');
});

check('CEMADEN: alertas reais por município (hidro→flood, massa→landslide)', () => {
  const zones = zonesFromCemaden(cemaden);
  eq(zones.length, 2, 'qtd');
  const hidro = zones.find((z) => z.type === 'flood');
  const massa = zones.find((z) => z.type === 'landslide');
  if (!hidro || !massa) throw new Error('tipos ausentes');
  eq(hidro.source, 'CEMADEN', 'fonte');
  eq(hidro.municipal, true, 'municipal');
  eq(hidro.severity, 'alta', 'Alto→alta');
  eq(massa.severity, 'média', 'Moderado→média');
  if (!hidro.validFrom || hidro.validUntil !== null) throw new Error('validade CEMADEN');
  // status encerrado não entra
  eq(zonesFromCemaden({ alertas: [{ ...cemaden.alertas[0], status: 0 }] }).length, 0, 'encerrado fora');
});

check('validade: futuro/expirado não está ativo agora', () => {
  const now = Date.parse('2026-12-29T12:00:00-03:00');
  eq(isZoneActiveNow({ validFrom: '2026-12-29T00:00:00-03:00', validUntil: '2026-12-29T23:59:00-03:00' }, now), true, 'vigente');
  eq(isZoneActiveNow({ validFrom: '2026-12-30T00:00:00-03:00', validUntil: null }, now), false, 'futuro');
  eq(isZoneActiveNow({ validFrom: null, validUntil: '2026-12-28T23:59:00-03:00' }, now), false, 'expirado');
});

const okJson = (data) => async () => ({ ok: true, json: async () => data });

await (async () => {
  // proxy ok → INMET + CEMADEN
  try {
    const fetchFn = async (url) => {
      if (String(url).includes('/api/alertas')) {
        return { ok: true, json: async () => ({ inmet, cemaden, errors: {} }) };
      }
      throw new Error('não devia chamar direto');
    };
    const r = await fetchOfficialZones(fetchFn);
    eq(r.via, 'proxy', 'via');
    eq(r.zones.length, 4, 'zonas');
    eq(r.sources.cemaden.ok, true, 'cemaden ok');
    console.log('PASS fetch: proxy traz INMET + CEMADEN');
  } catch (e) { failed++; console.log('FAIL fetch proxy → ' + e.message); }

  // proxy fora → INMET direto, CEMADEN reportado indisponível (sem esconder)
  try {
    const fetchFn = async (url) => {
      if (String(url).includes('/api/alertas')) return { ok: false, status: 404, json: async () => ({}) };
      if (String(url).includes('apiprevmet3')) return { ok: true, json: async () => inmet };
      throw new Error('url inesperada ' + url);
    };
    const r = await fetchOfficialZones(fetchFn);
    eq(r.via, 'direto', 'via');
    eq(r.zones.length, 2, 'só INMET');
    eq(r.sources.cemaden.ok, false, 'cemaden indisponível');
    if (!r.sources.cemaden.error) throw new Error('erro CEMADEN não reportado');
    console.log('PASS fetch: fallback direto INMET + lacuna CEMADEN explícita');
  } catch (e) { failed++; console.log('FAIL fetch fallback → ' + e.message); }

  // tudo fora → erro (app mantém zonas anteriores/cache)
  try {
    await fetchOfficialZones(async () => { throw new Error('offline'); });
    failed++; console.log('FAIL fetch offline → devia lançar');
  } catch {
    console.log('PASS fetch: offline lança erro (app mantém cache)');
  }
})();

if (failed) process.exit(1);
console.log('✅ official: conversão e fallback OK');
