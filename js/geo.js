// geo.js — utilitários geodésicos (distâncias em metros, polígonos, deslocamentos)

const R = 6371008.8; // raio médio da Terra (m)
export const toRad = (d) => (d * Math.PI) / 180;
export const toDeg = (r) => (r * 180) / Math.PI;

/** Distância em linha reta entre dois pontos (haversine) — metros */
export function haversine(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Ponto dentro do polígono? (ray casting; ring = [[lat,lng],...]) */
export function pointInPolygon(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0];
    const xi = ring[i][1];
    const yj = ring[j][0];
    const xj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Projeção equiretangular local → metros (escala correta na latitude do observador) */
function proj(lat, lng, lat0) {
  return [toRad(lng) * R * Math.cos(toRad(lat0)), toRad(lat) * R];
}

/** Distância em metros do ponto ao segmento a→b */
export function distToSegmentM(lat, lng, a, b, lat0) {
  const [px, py] = proj(lat, lng, lat0);
  const [ax, ay] = proj(a[0], a[1], lat0);
  const [bx, by] = proj(b[0], b[1], lat0);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Distância em metros do ponto ao polígono (0 se estiver dentro) */
export function distanceToZone(lat, lng, ring) {
  if (!ring || ring.length < 3) return Infinity;
  if (pointInPolygon(lat, lng, ring)) return 0;
  let min = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    min = Math.min(min, distToSegmentM(lat, lng, ring[j], ring[i], lat));
    if (min === 0) break;
  }
  return min;
}

/** Cria polígono circular aproximado (raio em metros) */
export function makeCircle(lat, lng, radiusM, points = 32) {
  const ring = [];
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.max(0.1, Math.cos(toRad(lat))));
  for (let i = 0; i < points; i++) {
    const b = (i / points) * 2 * Math.PI;
    ring.push([lat + dLat * Math.sin(b), lng + dLng * Math.cos(b)]);
  }
  ring.push(ring[0].slice());
  return ring;
}

/** Desloca um ponto em metros (norte/eeste) */
export function offsetPoint(lat, lng, dNorthM, dEastM) {
  const nLat = lat + dNorthM / 111320;
  const nLng = lng + dEastM / (111320 * Math.max(0.1, Math.cos(toRad(lat))));
  return [nLat, nLng];
}

/** Ponto a `distM` metros na direção `bearingGraus` a partir de (lat,lng) */
export function destinationPoint(lat, lng, bearingDeg, distM) {
  const brg = toRad(bearingDeg);
  const dr = distM / R;
  const lat1 = toRad(lat);
  const lng1 = toRad(lng);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(dr) + Math.cos(lat1) * Math.sin(dr) * Math.cos(brg)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brg) * Math.sin(dr) * Math.cos(lat1),
      Math.cos(dr) - Math.sin(lat1) * Math.sin(lat2)
    );
  return [toDeg(lat2), toDeg(lng2)];
}

/** Rumo (bearing) em graus de a→b */
export function bearingBetween(lat1, lng1, lat2, lng2) {
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δλ = toRad(lng2 - lng1);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Formata distância amigável em pt-BR */
export function fmtDist(m) {
  if (!isFinite(m)) return '—';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

/** Formata duração em segundos */
export function fmtDur(s) {
  if (s < 60) return `${Math.round(s)} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
