// official.js — dados reais de órgãos oficiais brasileiros (sem chave de API).
//
// Fontes verificadas em 2026-12-29:
//  • INMET — GET https://apiprevmet3.inmet.gov.br/avisos/ativos
//    JSON { hoje: [...], futuro: [...] } com polígono GeoJSON (string),
//    evento (descricao), severidade, início/fim, riscos e instruções.
//    Responde com CORS refletindo a origem → o navegador pode chamar direto.
//    Licença do feed RSS/CAP equivalente: domínio público, citando a fonte.
//  • CEMADEN — GET https://painelalertas.cemaden.gov.br/wsAlertas2
//    JSON { alertas: [...], atualizado } com alertas vigentes por município
//    (risco hidrológico / movimentos de massa, nível, lat/lng do município).
//    NÃO envia cabeçalho CORS → no navegador só via proxy próprio
//    (api/alertas.js na Vercel). Sem proxy, o app usa só o INMET e avisa.
//
// Defesa Civil Nacional: os alertas à população (Idap/SMS 40199/Cell
// Broadcast) não têm feed público legível por máquina sem cadastro de órgão;
// o S2iD/dados abertos traz reconhecimentos de emergência (histórico), não
// alertas vigentes com geometria. Por isso não é fonte de zonas aqui — o app
// orienta SMS 40199/199 no README e nos Ajustes.
//
// Regra do projeto: nunca inventar zona. Toda zona oficial carrega fonte,
// data de emissão/atualização e validade; sem dado oficial, nenhuma zona.

import { makeCircle, haversine } from './geo.js';

export const OFFICIAL_SOURCES = {
  inmet: {
    name: 'INMET',
    url: 'https://apiprevmet3.inmet.gov.br/avisos/ativos',
    page: 'https://alertas2.inmet.gov.br/',
  },
  cemaden: {
    name: 'CEMADEN',
    url: 'https://painelalertas.cemaden.gov.br/wsAlertas2',
    page: 'https://painelalertas.cemaden.gov.br/',
  },
};

// Raio apenas visual/de alerta ao redor do ponto do município (o CEMADEN não
// publica o polígono da área de risco neste feed). O popup deixa isso claro:
// é o município sob alerta, não o limite da área de risco.
export const CEMADEN_RADIUS_M = 5000;

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

function cleanText(s, max = 600) {
  const txt = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return txt.length > max ? txt.slice(0, max - 1) + '…' : txt;
}

/** "2026-12-29 00:00" (horário de Brasília) → ISO com fuso. */
function brDateTime(s) {
  const m = String(s || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return `${m[1]}T${m[2]}:${m[3] || '00'}-03:00`;
}

function validCoord(lat, lng) {
  return (
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -35 && lat <= 6 && lng >= -75 && lng <= -32 // caixa do Brasil
  );
}

function ringStats(ring) {
  const lats = ring.map((c) => c[0]);
  const lngs = ring.map((c) => c[1]);
  const lat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const lng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
  let radius = 0;
  for (const [la, lo] of ring) radius = Math.max(radius, haversine(lat, lng, la, lo));
  return { lat, lng, radius: Math.round(radius) };
}

const INMET_SEVERITY = {
  'grande perigo': 'crítica',
  perigo: 'alta',
  'perigo potencial': 'média',
};

function inmetType(descricao) {
  const d = norm(descricao);
  if (/chuva|tempestade|acumulado/.test(d)) return 'flood';
  return 'weather'; // onda de calor, baixa umidade, ventos, granizo, geada…
}

/** Converte a resposta de /avisos/ativos em zonas do app. */
export function zonesFromInmet(payload) {
  const out = [];
  const items = [...(payload?.hoje || []), ...(payload?.futuro || [])];
  for (const a of items) {
    if (!a || a.encerrado) continue;
    let ring = null;
    try {
      const poly = typeof a.poligono === 'string' ? JSON.parse(a.poligono) : a.poligono;
      const coords = poly?.coordinates?.[0];
      if (Array.isArray(coords)) {
        ring = coords
          .map(([lo, la]) => [Number(la), Number(lo)])
          .filter(([la, lo]) => validCoord(la, lo));
      }
    } catch { /* polígono inválido → ignora o aviso */ }
    if (!ring || ring.length < 3) continue;
    const { lat, lng, radius } = ringStats(ring);
    const evento = cleanText(a.descricao || 'Aviso meteorológico', 80);
    const severidade = cleanText(a.severidade || '', 40);
    const riscos = (Array.isArray(a.riscos) ? a.riscos : []).map((r) => cleanText(r, 300));
    const instrucoes = (Array.isArray(a.instrucoes) ? a.instrucoes : []).map((r) => cleanText(r, 300));
    out.push({
      id: `inmet-${a.id_aviso || a.id}`,
      type: inmetType(evento),
      name: `${evento}${severidade ? ' — ' + severidade : ''} (INMET)`,
      severity: INMET_SEVERITY[norm(severidade)] || 'alta',
      lat, lng, radius, ring,
      demo: false,
      official: true,
      source: 'INMET',
      sourceUrl: OFFICIAL_SOURCES.inmet.page,
      issuedAt: brDateTime(a.updated_at) || a.updated_at || null,
      validFrom: brDateTime(a.inicio),
      validUntil: brDateTime(a.fim),
      description: [...riscos, ...instrucoes].filter(Boolean).join(' '),
      area: cleanText(a.estados || '', 200),
    });
  }
  return out;
}

const CEMADEN_SEVERITY = {
  'muito alto': 'crítica',
  alto: 'alta',
  moderado: 'média',
};

/** Converte a resposta de /wsAlertas2 em zonas do app (status 1 = vigente). */
export function zonesFromCemaden(payload) {
  const out = [];
  for (const a of payload?.alertas || []) {
    if (!a || Number(a.status) !== 1) continue;
    const lat = Number(a.latitude);
    const lng = Number(a.longitude);
    if (!validCoord(lat, lng)) continue;
    const evento = cleanText(a.evento || 'Alerta CEMADEN', 80);
    const municipio = cleanText(a.municipio || '', 80);
    const uf = cleanText(a.uf || '', 2);
    out.push({
      id: `cemaden-${a.cod_alerta}`,
      type: /massa|deslizamento|geolog/.test(norm(evento)) ? 'landslide' : 'flood',
      name: `${evento} — ${municipio}/${uf} (CEMADEN)`,
      severity: CEMADEN_SEVERITY[norm(a.nivel)] || 'alta',
      lat, lng,
      radius: CEMADEN_RADIUS_M,
      ring: makeCircle(lat, lng, CEMADEN_RADIUS_M),
      demo: false,
      official: true,
      source: 'CEMADEN',
      sourceUrl: OFFICIAL_SOURCES.cemaden.page,
      issuedAt: brDateTime(a.datahoracriacao),
      updatedAt: brDateTime(a.ult_atualizacao),
      validFrom: brDateTime(a.datahoracriacao),
      validUntil: null, // vigente até o CEMADEN encerrar no painel
      description: '',
      area: `${municipio}/${uf}`,
      municipal: true,
    });
  }
  return out;
}

/** Zona oficial está vigente agora? (avisos futuros/expirados não alertam) */
export function isZoneActiveNow(zone, now = Date.now()) {
  if (zone.validFrom && now < Date.parse(zone.validFrom)) return false;
  if (zone.validUntil && now > Date.parse(zone.validUntil)) return false;
  return true;
}

async function fetchJson(fetchFn, url, timeoutMs = 15000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetchFn(url, ctrl ? { signal: ctrl.signal } : undefined);
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'sem resposta'}`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Busca os alertas oficiais vigentes (Brasil todo).
 * 1ª tentativa: proxy próprio /api/alertas (Vercel) — traz INMET + CEMADEN.
 * Fallback (ex.: rodando local sem serverless): INMET direto (tem CORS);
 * CEMADEN fica indisponível e isso é reportado, nunca escondido.
 * Retorna { zones, fetchedAt, via, sources: { inmet: {ok,count,error}, cemaden: {...} } }
 */
export async function fetchOfficialZones(fetchFn = fetch) {
  const sources = {
    inmet: { ok: false, count: 0, error: null },
    cemaden: { ok: false, count: 0, error: null },
  };
  let zones = [];
  let via = 'proxy';
  try {
    const data = await fetchJson(fetchFn, '/api/alertas');
    if (!data || (!data.inmet && !data.cemaden)) throw new Error('proxy sem dados');
    if (data.inmet) {
      const z = zonesFromInmet(data.inmet);
      zones.push(...z);
      sources.inmet = { ok: true, count: z.length, error: null };
    } else {
      sources.inmet.error = data.errors?.inmet || 'indisponível';
    }
    if (data.cemaden) {
      const z = zonesFromCemaden(data.cemaden);
      zones.push(...z);
      sources.cemaden = { ok: true, count: z.length, error: null };
    } else {
      sources.cemaden.error = data.errors?.cemaden || 'indisponível';
    }
  } catch (proxyErr) {
    via = 'direto';
    try {
      const data = await fetchJson(fetchFn, OFFICIAL_SOURCES.inmet.url);
      const z = zonesFromInmet(data);
      zones = z;
      sources.inmet = { ok: true, count: z.length, error: null };
    } catch (err) {
      sources.inmet.error = String(err?.message || err);
    }
    sources.cemaden.error = 'sem proxy (CORS) — publique na Vercel ou use /api/alertas';
    if (!sources.inmet.ok) {
      throw Object.assign(new Error('fontes oficiais indisponíveis'), { sources, via });
    }
  }
  return { zones, fetchedAt: new Date().toISOString(), via, sources };
}
