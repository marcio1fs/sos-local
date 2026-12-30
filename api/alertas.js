// api/alertas.js — proxy serverless (Vercel) para as fontes oficiais.
//
// Por quê: o feed do CEMADEN (painelalertas.cemaden.gov.br/wsAlertas2) não
// envia cabeçalho CORS, então o navegador não consegue lê-lo direto. O INMET
// (apiprevmet3.inmet.gov.br/avisos/ativos) tem CORS, mas passa pelo mesmo
// proxy para cache compartilhado e payload enxuto (sem ícone base64 nem a
// lista gigante de municípios/geocodes). Sem segredos, sem chave de API.
//
// Resposta: { fetchedAt, inmet: {...}|null, cemaden: {...}|null, errors: {} }
// Uma fonte fora do ar não derruba a outra.

const UPSTREAMS = {
  inmet: 'https://apiprevmet3.inmet.gov.br/avisos/ativos',
  cemaden: 'https://painelalertas.cemaden.gov.br/wsAlertas2',
};

async function fetchUpstream(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'SOSLocal/1.0 (+alertas oficiais INMET/CEMADEN)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Remove campos pesados que o app não usa (ícone base64, municípios, geocodes).
function slimInmet(data) {
  const slim = (a) => {
    const { icone, municipios, geocodes, microrregioes, mesorregioes, ...rest } = a || {};
    return rest;
  };
  return {
    hoje: (data?.hoje || []).map(slim),
    futuro: (data?.futuro || []).map(slim),
  };
}

export default async function handler(req, res) {
  const [inmet, cemaden] = await Promise.allSettled([
    fetchUpstream(UPSTREAMS.inmet),
    fetchUpstream(UPSTREAMS.cemaden),
  ]);
  const errors = {};
  if (inmet.status === 'rejected') errors.inmet = String(inmet.reason?.message || inmet.reason);
  if (cemaden.status === 'rejected') errors.cemaden = String(cemaden.reason?.message || cemaden.reason);

  // Cache na borda da Vercel: alertas mudam devagar; 10 min + stale é seguro
  // e protege as fontes oficiais de rajadas.
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1800');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const body = {
    fetchedAt: new Date().toISOString(),
    inmet: inmet.status === 'fulfilled' ? slimInmet(inmet.value) : null,
    cemaden: cemaden.status === 'fulfilled' ? cemaden.value : null,
    errors,
  };
  res.status(body.inmet || body.cemaden ? 200 : 502).json(body);
}
