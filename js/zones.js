// zones.js — tipos de zona de risco + dados de demonstração
// IMPORTANTE: as zonas "(DEMO)" são exemplos sintéticos e só aparecem no
// modo simulação. Fora dele, as zonas vêm das fontes oficiais (INMET e
// CEMADEN, ver js/official.js) ou de GeoJSON importado pelo usuário.

import { makeCircle, offsetPoint } from './geo.js';

export const ZONE_TYPES = {
  flood: {
    label: 'Enchente / alagamento',
    short: 'Enchente',
    color: '#3b82f6',
    fill: '#3b82f633',
    icon: '🌊',
    clearance: 300, // rota considerada segura se mantiver ≥ 300 m
  },
  landslide: {
    label: 'Risco de deslizamento',
    short: 'Deslizamento',
    color: '#f59e0b',
    fill: '#f59e0b33',
    icon: '⛰️',
    clearance: 300,
  },
  crime: {
    label: 'Zona de alto risco',
    short: 'Zona de risco',
    color: '#ef4444',
    fill: '#ef444433',
    icon: '🚨',
    clearance: 1000, // maior folga: alerta a 1 km conforme regra do app
  },
  weather: {
    label: 'Clima severo (aviso oficial)',
    short: 'Clima',
    color: '#eab308',
    fill: '#eab30833',
    icon: '⛈️',
    clearance: 300,
  },
  accident: {
    label: 'Acidente na via',
    short: 'Acidente',
    color: '#a855f7',
    fill: '#a855f733',
    icon: '🚗',
    clearance: 300,
  },
};

/** Zonas sintéticas geradas AO REDOR da posição atual (ou de Itapetinga-BA como padrão). */
export function buildDemoZones(center) {
  const [cLat, cLng] = center;
  const defs = [
    { id: 'z1', type: 'flood',     name: 'Enchente — margem do rio (DEMO)',                  dN: 950,   dE: -750,  r: 500, severity: 'alta' },
    { id: 'z2', type: 'landslide', name: 'Deslizamento — encosta (DEMO)',                    dN: -1350, dE: 950,   r: 400, severity: 'alta' },
    { id: 'z3', type: 'crime',     name: 'Zona de alto risco — crime organizado (DEMO)',     dN: 1900,  dE: 1600,  r: 600, severity: 'crítica' },
    { id: 'z4', type: 'accident',  name: 'Acidente na via (DEMO)',                           dN: -700,  dE: -1700, r: 200, severity: 'média' },
    { id: 'z5', type: 'crime',     name: 'Zona de alto risco — corredor (DEMO)',             dN: -2400, dE: -2100, r: 500, severity: 'alta' },
    { id: 'z6', type: 'flood',     name: 'Alagamento — baixada (DEMO)',                      dN: 2600,  dE: -1200, r: 450, severity: 'média' },
    { id: 'z7', type: 'landslide', name: 'Encosta instável (DEMO)',                          dN: 3000,  dE: 2400,  r: 450, severity: 'alta' },
  ];
  return defs.map((d) => {
    const [lat, lng] = offsetPoint(cLat, cLng, d.dN, d.dE);
    return { ...d, lat, lng, radius: d.r, ring: makeCircle(lat, lng, d.r), demo: true, source: 'demo' };
  });
}

/** Converte uma FeatureCollection GeoJSON em zonas do app. */
export function zonesFromGeoJSON(fc) {
  const out = [];
  const aliases = {
    enchente: 'flood', inundacao: 'flood', alagamento: 'flood', flood: 'flood',
    deslizamento: 'landslide', encosta: 'landslide', landslide: 'landslide',
    crime: 'crime', risco: 'crime', organizado: 'crime',
    acidente: 'accident', accident: 'accident',
    clima: 'weather', tempo: 'weather', weather: 'weather', tempestade: 'weather',
  };
  (fc.features || []).forEach((f, i) => {
    const p = f.properties || {};
    const rawType = String(p.type || p.categoria || p.tipo || '').toLowerCase();
    const type = aliases[rawType] || 'flood';
    const g = f.geometry;
    if (!g) return;
    let ring = null;
    let lat = null;
    let lng = null;
    let radius = 250;
    if (g.type === 'Polygon') {
      ring = g.coordinates[0].map(([lo, la]) => [la, lo]);
      const lats = ring.map((c) => c[0]);
      const lngs = ring.map((c) => c[1]);
      lat = lats.reduce((a, b) => a + b, 0) / lats.length;
      lng = lngs.reduce((a, b) => a + b, 0) / lngs.length;
    } else if (g.type === 'Point') {
      [lng, lat] = g.coordinates;
      radius = Number(p.raio_m || p.radius || 300);
      ring = makeCircle(lat, lng, radius);
    } else {
      return; // MultiPolygon etc. — fora do escopo desta versão
    }
    out.push({
      id: p.id || `geo-${i}`,
      type,
      name: String(p.name || p.nome || `${ZONE_TYPES[type].label} (importado)`).slice(0, 160),
      severity: p.severity || p.gravidade || 'alta',
      lat, lng, radius,
      ring,
      demo: false,
      source: String(p.source || 'geojson').slice(0, 80),
      description: String(p.description || p.descricao || '').slice(0, 600),
    });
  });
  return out;
}
