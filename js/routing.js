// routing.js — geocodificação (Nominatim) e rotas seguras (OSRM público)
// Observação: usa APIs públicas de demonstração. Em produção, troque por
// provedor próprio (Google/Mapbox/OSRM próprio) respeitando rate limits.

import { distanceToZone, haversine, destinationPoint, bearingBetween } from './geo.js';
import { ZONE_TYPES } from './zones.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM = 'https://router.project-osrm.org/route/v1/driving';

/** Busca endereço → [{name, lat, lng}] */
export async function geocode(query) {
  const url = `${NOMINATIM}?format=jsonv2&limit=5&accept-language=pt-BR&q=${encodeURIComponent(query)}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('Serviço de busca indisponível');
  const data = await r.json();
  return data.map((x) => ({
    name: x.display_name,
    lat: parseFloat(x.lat),
    lng: parseFloat(x.lon),
  }));
}

/** Rota de carro entre waypoints [[lat,lng], ...] → {coords:[[lat,lng]..], distance, duration} */
async function osrmRoute(waypoints) {
  const path = waypoints.map(([la, lo]) => `${lo},${la}`).join(';');
  const url = `${OSRM}/${path}?overview=full&geometries=geojson&alternatives=false&steps=false`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('Serviço de rota indisponível');
  const j = await r.json();
  if (j.code !== 'Ok' || !j.routes || !j.routes.length) throw new Error('Rota não encontrada');
  const rt = j.routes[0];
  return {
    coords: rt.geometry.coordinates.map(([lo, la]) => [la, lo]),
    distance: rt.distance,
    duration: rt.duration,
  };
}

/**
 * Verifica a folga da rota em relação a todas as zonas.
 * Retorna {ok, minDist, required, closest}
 */
export function routeClearance(coords, zones) {
  let minDist = Infinity;
  let closest = null;
  let required = 0;
  const step = Math.max(1, Math.floor(coords.length / 300)); // amostra p/ performance
  for (const z of zones) {
    const need = (ZONE_TYPES[z.type] || ZONE_TYPES.flood).clearance;
    for (let i = 0; i < coords.length; i += step) {
      const d = distanceToZone(coords[i][0], coords[i][1], z.ring);
      if (d < minDist) {
        minDist = d;
        closest = z;
      }
      if (d < need) return { ok: false, minDist: d, required: need, closest: z };
    }
    required = Math.max(required, need);
  }
  return { ok: true, minDist, required, closest };
}

/** Gera pontos de desvio perpendiculares à linha origem→destino (para fuga/retoque) */
function detourCandidates(origin, dest) {
  const [oLat, oLng] = origin;
  const [dLat, dLng] = dest;
  const mid = [(oLat + dLat) / 2, (oLng + dLng) / 2];
  const b = bearingBetween(oLat, oLng, dLat, dLng);
  const cands = [];
  for (const frac of [0.4, 0.6]) {
    const p = destinationPoint(oLat, oLng, b, haversine(oLat, oLng, dLat, dLng) * frac);
    for (const side of [90, -90]) {
      cands.push(destinationPoint(p[0], p[1], b + side, 2200));
    }
  }
  return cands;
}

/**
 * Tenta achar uma rota que mantenha a folga mínima de todas as zonas.
 * @returns {route, safe, label, clearance}
 */
export async function findSafeRoute(origin, dest, zones, label = 'Rota segura') {
  const attempts = [{ wps: [origin, dest], name: 'Rota direta' }];
  for (const via of detourCandidates(origin, dest)) {
    attempts.push({ wps: [origin, via, dest], name: 'Rota com desvio' });
  }

  let best = null;
  let tries = 0;
  for (const a of attempts) {
    if (tries >= 4) break;
    tries++;
    try {
      const rt = await osrmRoute(a.wps);
      const cl = routeClearance(rt.coords, zones);
      const entry = { route: rt, safe: cl.ok, label: a.name, clearance: cl };
      if (cl.ok) return { ...entry, label };
      if (!best || cl.minDist > best.clearance.minDist) best = entry;
    } catch {
      /* tenta a próxima */
    }
  }
  if (best) return { ...best, label: `${label} (parcial)` };
  throw new Error('Não foi possível calcular a rota (verifique sua conexão)');
}

/**
 * Rota de FUGA: sai da zona de risco atual seguindo para longe dela.
 * Não precisa de destino definido — usado pelo alerta de proximidade.
 */
export async function findEscapeRoute(origin, zone, zones) {
  const dLat = origin[0] - zone.lat;
  const dLng = origin[1] - zone.lng;
  let len = haversine(origin[0], origin[1], zone.lat, zone.lng);
  if (len < 50) len = 1; // dentro da zona: escala mínima
  const scale = (2500 + (zone.radius || 0)) / len;
  const dest = [
    origin[0] + dLat * scale,
    origin[1] + dLng * scale,
  ];
  return findSafeRoute(origin, dest, zones, 'Rota de fuga');
}
