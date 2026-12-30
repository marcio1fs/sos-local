// app.js — orquestração do SOS Local
// Fluxo: localização → zonas → proximidade (1 km) → alerta sonoro + nova rota.
// Internacionalização (pt/en/es), perfis de país, mapa local e câmeras públicas.

import { distanceToZone, makeCircle, fmtDist, fmtDur, bearingBetween, destinationPoint } from './geo.js';
import { ZONE_TYPES, buildDemoZones, zonesFromGeoJSON } from './zones.js';
import {
  unlockAudio, startSiren, stopSiren, muteFor, speak, vibrate,
  setSoundOn, getSoundOn, setSpeechLang,
} from './alerts.js';
import { geocode, findSafeRoute, findEscapeRoute } from './routing.js';
import { createFallDetector } from './fall.js';
import {
  t, setLang, getLang, detectLang, applyI18n, zoneText, sevText, speechLang, LANG_NAMES,
} from './i18n.js';
import { COUNTRIES, COUNTRY_ORDER, detectCountry } from './countries.js';
import { fetchOfficialZones, isZoneActiveNow } from './official.js';

const L = window.L;

const ALERT_RADIUS = 1000;  // regra do app: alerta a 1 km da zona
const CLEAR_RADIUS = 1250;  // histerese: só encerra o alerta passando de 1,25 km
const LS = {
  settings: 'sos.settings',
  userZones: 'sos.userZones',
  imported: 'sos.importedZones',
  official: 'sos.officialZones',
};

const $ = (id) => document.getElementById(id);

/** Escapa texto vindo de fontes/importação antes de ir para innerHTML/popup. */
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeHttpsUrl(u) {
  try {
    const url = new URL(String(u || ''));
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

// ---------------------------------------------------------------- estado
const state = {
  position: null,      // {lat, lng, acc, simulated}
  realPos: null,
  simPos: null,
  sim: null,
  zones: [],
  zoneCenter: null,    // centro usado na geração das zonas demo
  layers: { flood: true, landslide: true, weather: true, crime: true, accident: true },
  simMode: false,      // zonas (DEMO) só existem neste modo
  officialMeta: null,  // {fetchedAt, sources, cached}
  zoneLayers: new Map(), // id → L.polygon
  cameraLayer: null,
  activeAlert: null,     // {zone, dist}
  dismissedZone: null,
  destination: null,     // {name, lat, lng}
  route: null,
  routeLine: null,
  meMarker: null,
  accCircle: null,
  log: [],
  soundReady: false,
  country: 'BR',
  basemap: 'street',
};

function initialCenter() {
  return (COUNTRIES[state.country] || COUNTRIES.BR).center;
}

// ---------------------------------------------------------------- mapa
const map = L.map('map', { zoomControl: false, attributionControl: true }).setView(initialCenter(), 12);
L.control.zoom({ position: 'bottomright' }).addTo(map);

// Estilos de mapa local + cadeia de fallback entre provedores de tiles.
const MAP_STYLES = {
  street: {
    providers: [
      {
        name: 'OpenStreetMap',
        url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        options: { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
      },
      {
        name: 'CARTO',
        url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
        options: { maxZoom: 19, subdomains: 'abcd', attribution: '&copy; <a href="https://carto.com/">CARTO</a> &copy; OpenStreetMap' },
      },
      {
        name: 'Esri',
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        options: { maxZoom: 19, attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap' },
      },
    ],
  },
  satellite: {
    providers: [
      {
        name: 'Esri World Imagery',
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        options: { maxZoom: 19, attribution: '&copy; Esri, Maxar, Earthstar Geographics' },
      },
    ],
  },
  terrain: {
    providers: [
      {
        name: 'Esri World Topo',
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        options: { maxZoom: 19, attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap' },
      },
    ],
  },
};

let tileLayers = [];
let basemapOk = false;
let basemapWarned = false;

function loadBasemap(styleKey, pi = 0) {
  const providers = (MAP_STYLES[styleKey] || MAP_STYLES.street).providers;
  if (pi >= providers.length) {
    if (styleKey !== 'street') {
      loadBasemap('street', 0); // fallback cruzado para o estilo de rua
      return;
    }
    if (!basemapWarned) {
      basemapWarned = true;
      log(t('tag_map'), t('basemap_log_off'));
      toast(t('toast_basemap_off'), 4200);
    }
    return;
  }
  const p = providers[pi];
  let errors = 0;
  const layer = L.tileLayer(p.url, p.options);
  layer.on('tileload', () => {
    if (!basemapOk) {
      basemapOk = true;
      log(t('tag_map'), t('basemap_log_ok', { n: p.name }));
    }
  });
  layer.on('tileerror', () => {
    if (basemapOk) return;
    errors++;
    if (errors < 3) return;
    map.removeLayer(layer);
    tileLayers = tileLayers.filter((l) => l !== layer);
    if (pi < providers.length - 1) {
      log(t('tag_map'), t('basemap_log_fail', { n: p.name, m: providers[pi + 1].name }));
      loadBasemap(styleKey, pi + 1);
    } else if (styleKey !== 'street') {
      loadBasemap('street', 0);
    } else if (!basemapWarned) {
      basemapWarned = true;
      log(t('tag_map'), t('basemap_log_off'));
      toast(t('toast_basemap_off'), 4200);
    }
  });
  tileLayers.push(layer);
  layer.addTo(map);
}

function switchBasemap(key) {
  if (!MAP_STYLES[key]) key = 'street';
  state.basemap = key;
  for (const l of tileLayers) map.removeLayer(l);
  tileLayers = [];
  basemapOk = false;
  basemapWarned = false;
  loadBasemap(key, 0);
  log(t('tag_map'), t('log_basemap', { n: t('bm_' + key) }));
}

// O iframe do preview pode montar o layout DEPOIS do init (container 0×0 →
// Leaflet em branco). Revalida o tamanho em vários momentos e ao redimensionar.
function invalidateMap() {
  try {
    map.invalidateSize({ animate: false });
  } catch { /* ignora */ }
}
requestAnimationFrame(invalidateMap);
[150, 500, 1500, 3500, 7000].forEach((ms) => setTimeout(invalidateMap, ms));
window.addEventListener('resize', invalidateMap);
window.addEventListener('load', invalidateMap);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) invalidateMap();
});

// ---------------------------------------------------------------- utilitários
function nowTime() {
  const loc = getLang() === 'pt' ? 'pt-BR' : getLang() === 'es' ? 'es-ES' : 'en-US';
  return new Date().toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

let toastTimer = null;
function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function log(tag, msg) {
  state.log.unshift({ t: nowTime(), tag, msg });
  state.log = state.log.slice(0, 60);
  renderLog();
}

function renderLog() {
  const ul = $('logList');
  if (!state.log.length) {
    ul.innerHTML = `<li class="log-empty">${t('log_empty')}</li>`;
    return;
  }
  ul.innerHTML = state.log
    .map((e) => `<li><span class="t">${esc(e.t)}</span><span><b>${esc(e.tag)}</b> ${esc(e.msg)}</span></li>`)
    .join('');
}

function saveSettings() {
  try {
    localStorage.setItem(LS.settings, JSON.stringify({
      sound: getSoundOn(),
      layers: state.layers,
      sens: $('fallSens').value,
      banner: $('demoBanner').classList.contains('hidden'),
      lang: getLang(),
      country: state.country,
      basemap: state.basemap,
    }));
  } catch { /* sem localStorage */ }
}

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LS.settings) || '{}');
    if (s.layers) state.layers = { ...state.layers, ...s.layers };
    if (s.sens) $('fallSens').value = s.sens;
    if (s.sound === false) setSoundOn(false);
    if (s.banner) $('demoBanner').classList.add('hidden');
    setLang(s.lang || detectLang());
    state.country = (s.country && COUNTRIES[s.country]) ? s.country : detectCountry();
    state.basemap = (s.basemap && MAP_STYLES[s.basemap]) ? s.basemap : 'street';
  } catch {
    setLang(detectLang());
    state.country = detectCountry();
  }
}

// ---------------------------------------------------------------- zonas
function rebuildZones(center, keepExtras = true) {
  const extras = keepExtras ? state.zones.filter((z) => z.source !== 'demo') : [];
  state.zoneCenter = center.slice();
  // Zonas (DEMO) só existem no modo simulação; fora dele, só dados reais
  // (oficiais INMET/CEMADEN, importados ou reportados pelo usuário).
  state.zones = [...(state.simMode ? buildDemoZones(center) : []), ...extras];
  renderZones();
}

/** Substitui as zonas de uma origem (oficial/importada) mantendo as demais. */
function replaceZones(predicate, fresh) {
  state.zones = [...state.zones.filter((z) => !predicate(z)), ...fresh];
  renderZones();
  if (state.position) checkProximity();
}

function fmtWhen(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(getLang() === 'pt' ? 'pt-BR' : getLang(), {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function zonePopupHtml(z, type) {
  const lines = [
    `<b>${type.icon} ${esc(z.name)}</b>`,
    `${t('popup_type')}: ${esc(zoneText(z.type, 'label'))}`,
    `${t('popup_sev')}: ${esc(sevText(z.severity))}`,
  ];
  if (z.description) lines.push(esc(z.description));
  if (z.municipal) lines.push(`<small>${t('popup_municipal')}</small>`);
  const from = fmtWhen(z.validFrom);
  const until = fmtWhen(z.validUntil);
  if (from || until) lines.push(`<small>${t('popup_valid')}: ${esc(from || '—')} → ${esc(until || '—')}</small>`);
  const issued = fmtWhen(z.updatedAt || z.issuedAt);
  if (issued) lines.push(`<small>${t('popup_issued')}: ${esc(issued)}</small>`);
  if (z.demo) {
    lines.push(`<small>${t('popup_demo')}</small>`);
  } else {
    const url = safeHttpsUrl(z.sourceUrl);
    const src = esc(z.source || 'importado');
    lines.push(`<small>${t('popup_source')}: ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${src}</a>` : src}</small>`);
  }
  return lines.join('<br>');
}

function renderZones() {
  // remove camadas de zonas que saíram (ex.: demo ao sair da simulação,
  // alerta oficial encerrado numa atualização)
  const alive = new Set(state.zones.map((z) => z.id));
  for (const [id, poly] of state.zoneLayers) {
    if (!alive.has(id)) { map.removeLayer(poly); state.zoneLayers.delete(id); }
  }
  for (const z of state.zones) {
    if (state.zoneLayers.has(z.id)) continue;
    const type = ZONE_TYPES[z.type] || ZONE_TYPES.flood;
    const poly = L.polygon(z.ring, {
      color: type.color,
      weight: 2,
      fillColor: type.color,
      fillOpacity: 0.22,
      dashArray: z.demo ? '6 6' : null,
    });
    poly.bindTooltip(`${type.icon} ${esc(z.name)}`, {
      permanent: true,
      direction: 'center',
      className: 'zone-label',
      sticky: false,
    });
    poly.bindPopup(zonePopupHtml(z, type));
    if (state.layers[z.type] !== false) poly.addTo(map);
    state.zoneLayers.set(z.id, poly);
  }
  renderChips();
}

/** Recria os polígonos (usado ao trocar idioma — rótulos nas tooltips) */
function refreshZoneLabels() {
  for (const [, poly] of state.zoneLayers) map.removeLayer(poly);
  state.zoneLayers.clear();
  renderZones();
}

function renderChips() {
  const bar = $('layerBar');
  bar.innerHTML = '';
  for (const [key, type] of Object.entries(ZONE_TYPES)) {
    const count = state.zones.filter((z) => z.type === key).length;
    const on = state.layers[key] !== false;
    const btn = document.createElement('button');
    btn.className = 'chip' + (on ? '' : ' off');
    btn.innerHTML = `<span class="dot" style="background:${type.color}"></span>${type.icon} ${zoneText(key, 'short')} · ${count}`;
    btn.title = t('popup_type') + ': ' + zoneText(key, 'label');
    btn.onclick = () => {
      state.layers[key] = !state.layers[key];
      for (const z of state.zones) {
        if (z.type !== key) continue;
        const poly = state.zoneLayers.get(z.id);
        if (!poly) continue;
        if (state.layers[key]) poly.addTo(map);
        else map.removeLayer(poly);
      }
      if (!state.layers[key] && state.activeAlert && state.activeAlert.zone.type === key) {
        dismissAlert(t('r_layer'));
      }
      renderChips();
      saveSettings();
    };
    bar.appendChild(btn);
  }
}

function nearestZone(ref) {
  let best = null;
  let bestD = Infinity;
  for (const z of state.zones) {
    if (state.layers[z.type] === false) continue;
    if (z.official && !isZoneActiveNow(z)) continue;
    const d = distanceToZone(ref[0], ref[1], z.ring);
    if (d < bestD) { bestD = d; best = z; }
  }
  return { zone: best, dist: bestD };
}

// ---------------------------------------------------------------- localização
function setPill(cls, text) {
  const p = $('gpsPill');
  p.className = 'pill ' + cls;
  p.textContent = text;
}

function applyPosition() {
  const pos = state.sim ? state.simPos : state.realPos;
  state.position = pos;
  if (!pos) return;

  const latlng = [pos.lat, pos.lng];
  if (!state.meMarker) {
    state.meMarker = L.marker(latlng, {
      icon: L.divIcon({ className: 'me-marker', iconSize: [18, 18] }),
      zIndexOffset: 1000,
    }).addTo(map);
    state.accCircle = L.circle(latlng, {
      radius: pos.acc || 30,
      color: '#3b82f6',
      weight: 1,
      fillOpacity: 0.08,
    }).addTo(map);
    map.setView(latlng, 16);
  } else {
    state.meMarker.setLatLng(latlng);
    state.accCircle.setLatLng(latlng);
    state.accCircle.setRadius(pos.acc || 30);
  }

  const n = Math.round(pos.acc || 0);
  if (pos.simulated) setPill('warn', t('pill_sim'));
  else if (!state.realPos) setPill('warn', t('pill_locating'));
  else if (pos.acc <= 35) setPill('ok', t('pill_gps', { n }));
  else if (pos.acc <= 200) setPill('ok', t('pill_wifi', { n }));
  else setPill('warn', t('pill_cell', { n }));

  checkProximity();
}

let geoStarted = false;
function startGeolocation() {
  if (geoStarted) return;
  geoStarted = true;
  if (!navigator.geolocation) {
    setPill('err', t('pill_nogps'));
    log(t('tag_gps'), t('log_gps_none'));
    return;
  }
  setPill('warn', t('pill_locating'));
  navigator.geolocation.watchPosition(
    (p) => {
      const first = !state.realPos;
      state.realPos = {
        lat: p.coords.latitude,
        lng: p.coords.longitude,
        acc: p.coords.accuracy || 50,
        simulated: false,
      };
      if (first) {
        log(t('tag_gps'), t('log_gps_ok', { n: Math.round(state.realPos.acc) }));
      }
      applyPosition();
    },
    (err) => {
      const msgs = { 1: t('geo_err1'), 2: t('geo_err2'), 3: t('geo_err3') };
      setPill('err', t('pill_noloc'));
      log(t('tag_gps'), msgs[err.code] || t('geo_err_fb'));
      toast(msgs[err.code] || t('geo_err_fb'), 3500);
    },
    { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 }
  );
}

// ---------------------------------------------------------------- proximidade + alerta
function checkProximity() {
  const pos = state.position;
  if (!pos) return;
  const { zone, dist } = nearestZone([pos.lat, pos.lng]);

  if (zone && dist <= ALERT_RADIUS) {
    if (!state.activeAlert || state.activeAlert.zone.id !== zone.id) {
      if (state.dismissedZone === zone.id) {
        $('sheetTitle').textContent = t('sheet_zone', { z: zone.name, d: fmtDist(dist) });
        return;
      }
      triggerAlert(zone, dist);
    } else {
      state.activeAlert.dist = dist;
      $('alertDist').textContent = t('alert_dist', { d: fmtDist(dist) });
    }
    return;
  }

  if (state.activeAlert) {
    const still = nearestZone([pos.lat, pos.lng]);
    if (!still.zone || still.dist > CLEAR_RADIUS) dismissAlert(t('r_safe'));
    else {
      state.activeAlert.dist = still.dist;
      $('alertDist').textContent = t('alert_dist', { d: fmtDist(still.dist) });
    }
  } else {
    $('sheetTitle').textContent = pos.simulated
      ? t('sheet_sim')
      : t('sheet_pos', { n: Math.round(pos.acc || 0) });
    state.dismissedZone = null;
  }
}

function triggerAlert(zone, dist) {
  state.activeAlert = { zone, dist };
  state.dismissedZone = null;
  $('alertZone').textContent = `${ZONE_TYPES[zone.type].icon} ${zone.name}`;
  $('alertDist').textContent = t('alert_dist', { d: fmtDist(dist) });
  $('alertOverlay').classList.remove('hidden');
  $('sheetTitle').textContent = t('sheet_alert', { d: fmtDist(dist) });

  if (getSoundOn() && state.soundReady) {
    startSiren();
    speak(t('speech_risk'));
  }
  vibrate([350, 150, 350, 150, 500]);
  log(t('tag_alert'), t('log_alert', { d: fmtDist(dist), z: zone.name }));
}

function dismissAlert(reason) {
  if (!state.activeAlert) return;
  const z = state.activeAlert.zone;
  state.dismissedZone = reason === t('r_safe') ? null : z.id;
  state.activeAlert = null;
  stopSiren();
  $('alertOverlay').classList.add('hidden');
  log(t('tag_alert_lc'), t('log_alert_end', { r: reason, z: z.name }));
}

// ---------------------------------------------------------------- simulação
function toggleSimulation(on) {
  const chk = $('simBtn2');
  if (on) {
    if (state.sim) return;
    const ref = state.realPos ? [state.realPos.lat, state.realPos.lng] : (state.zoneCenter || initialCenter());
    state.simMode = true;
    rebuildZones(ref); // zonas (DEMO) só existem durante a simulação
    const zone = state.zones.find((z) => z.demo && z.type === 'crime')
      || state.zones.find((z) => z.demo);
    if (!zone) { state.simMode = false; rebuildZones(ref); chk.checked = false; toast(t('toast_no_zones')); return; }
    const b = bearingBetween(ref[0], ref[1], zone.lat, zone.lng);
    const start = destinationPoint(zone.lat, zone.lng, (b + 180) % 360, zone.radius + 2500);
    state.sim = { zone, start, t0: Date.now(), dur: 15000, timer: null };
    state.simPos = { lat: start[0], lng: start[1], acc: 12, simulated: true };
    state.sim.timer = setInterval(tickSim, 150);
    chk.checked = true;
    toast(t('toast_sim_start', { z: zone.name }), 3200);
    log(t('tag_sim'), t('log_sim_start', { z: zone.name }));
    applyPosition();
  } else {
    if (!state.sim) { chk.checked = false; return; }
    clearInterval(state.sim.timer);
    const wasZone = state.sim.zone.name;
    state.sim = null;
    state.simPos = null;
    state.simMode = false;
    rebuildZones(state.zoneCenter || initialCenter()); // remove as zonas (DEMO)
    chk.checked = false;
    applyPosition();
    log(t('tag_sim'), t('log_sim_stop', { z: wasZone }));
    if (state.activeAlert) dismissAlert(t('r_simstop'));
  }
}

function tickSim() {
  const s = state.sim;
  if (!s) return;
  let frac = (Date.now() - s.t0) / s.dur;
  if (frac >= 1) frac = 1;
  const e = frac < 0.5 ? 2 * frac * frac : 1 - Math.pow(-2 * frac + 2, 2) / 2;
  state.simPos = {
    lat: s.start[0] + (s.zone.lat - s.start[0]) * e,
    lng: s.start[1] + (s.zone.lng - s.start[1]) * e,
    acc: 12,
    simulated: true,
  };
  applyPosition();
  if (frac >= 1) {
    clearInterval(s.timer);
    state.sim = null;
    state.simPos = null;
    state.simMode = false;
    rebuildZones(state.zoneCenter || initialCenter()); // remove as zonas (DEMO)
    $('simBtn2').checked = false;
    applyPosition();
    log(t('tag_sim'), t('log_sim_done'));
    toast(t('toast_sim_done'));
  }
}

// ---------------------------------------------------------------- rotas
function drawRoute(route, safe) {
  if (state.routeLine) map.removeLayer(state.routeLine);
  state.routeLine = L.polyline(route.coords, {
    color: safe ? '#22c55e' : '#f59e0b',
    weight: 6,
    opacity: 0.9,
    dashArray: safe ? null : '10 8',
  }).addTo(map);
  map.fitBounds(state.routeLine.getBounds(), { padding: [40, 40] });
}

function renderRouteInfo(result, extra = '') {
  const el = $('routeInfo');
  el.classList.remove('hidden');
  const badge = result.safe
    ? `<span class="route-badge safe">${t('badge_safe')}</span>`
    : `<span class="route-badge unsafe">${t('badge_warn')}</span>`;
  const clr = result.clearance
    ? `<br><small>${t('clr_min', { d: fmtDist(result.clearance.minDist) })}${result.clearance.closest ? ` (${esc(result.clearance.closest.name)})` : ''}</small>`
    : '';
  el.innerHTML =
    `${badge}<b>${esc(result.label)}</b><br>` +
    `🚗 ${fmtDist(result.route.distance)} · ⏱ ${fmtDur(result.route.duration)}` +
    clr + (extra ? `<br>${extra}` : '');
  state.route = result;
}

async function traceSafeRoute() {
  if (!state.position) { toast(t('toast_need_loc')); return; }
  if (!state.destination) { toast(t('toast_need_dest')); return; }
  const btn = $('traceSafeBtn');
  btn.disabled = true;
  btn.textContent = t('btn_calc');
  try {
    const origin = [state.position.lat, state.position.lng];
    const dest = [state.destination.lat, state.destination.lng];
    const result = await findSafeRoute(origin, dest, state.zones);
    drawRoute(result.route, result.safe);
    renderRouteInfo(result, t('route_dest', { n: state.destination.name.split(',')[0] }));
    log(t('tag_route'), t('log_route', {
      label: result.label,
      d: fmtDist(result.route.distance),
      s: result.safe ? t('word_safe') : t('word_partial'),
    }));
    toast(result.safe ? t('toast_route_ok') : t('toast_route_partial'), 3500);
    if (state.activeAlert) dismissAlert(t('r_newroute'));
  } catch (err) {
    toast(err.message || t('toast_route_fail'), 3500);
    log(t('tag_route'), t('log_route_err', { m: err.message || '?' }));
  } finally {
    btn.disabled = false;
    btn.textContent = t('btn_trace_safe');
  }
}

async function escapeRoute() {
  if (!state.position) { toast(t('toast_need_loc')); return; }
  const origin = [state.position.lat, state.position.lng];
  const target = state.activeAlert?.zone || nearestZone(origin).zone;
  if (!target) { toast(t('toast_no_zone')); return; }
  const btn = $('escapeBtn');
  btn.disabled = true;
  btn.textContent = t('btn_calc');
  try {
    const result = await findEscapeRoute(origin, target, state.zones);
    drawRoute(result.route, result.safe);
    renderRouteInfo(result, t('route_from', { n: target.name }));
    log(t('tag_route'), t('log_escape', { n: target.name, d: fmtDist(result.route.distance) }));
    toast(t('toast_escape_ok'));
    if (state.activeAlert) dismissAlert(t('r_escape'));
  } catch (err) {
    toast(err.message || t('toast_escape_fail'), 3500);
    log(t('tag_route'), t('log_route_err', { m: err.message || '?' }));
  } finally {
    btn.disabled = false;
    btn.textContent = t('btn_escape');
  }
}

function clearRoute() {
  if (state.routeLine) { map.removeLayer(state.routeLine); state.routeLine = null; }
  state.route = null;
  state.destination = null;
  $('destInput').value = '';
  $('destResults').classList.add('hidden');
  $('routeInfo').classList.add('hidden');
}

async function searchDestination() {
  const q = $('destInput').value.trim();
  if (q.length < 3) { toast(t('toast_search_min')); return; }
  const btn = $('destSearchBtn');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const results = await geocode(q);
    const ul = $('destResults');
    if (!results.length) {
      ul.innerHTML = `<li>${t('res_none')}</li>`;
      ul.classList.remove('hidden');
      return;
    }
    ul.innerHTML = '';
    for (const r of results) {
      const li = document.createElement('li');
      li.textContent = r.name;
      li.onclick = () => {
        state.destination = r;
        $('destInput').value = r.name.split(',')[0];
        ul.classList.add('hidden');
        $('routeInfo').classList.remove('hidden');
        $('routeInfo').innerHTML = `<span class="route-badge info">${t('badge_dest')}</span><b>${esc(r.name)}</b>`;
        log(t('tag_route'), t('log_dest', { n: r.name.split(',')[0] }));
        toast(t('dest_set'));
      };
      ul.appendChild(li);
    }
    ul.classList.remove('hidden');
  } catch (err) {
    toast(err.message || t('err_search'), 3000);
  } finally {
    btn.disabled = false;
    btn.textContent = t('btn_search');
  }
}

// ---------------------------------------------------------------- SOS
function coordsText() {
  const p = state.position;
  if (!p) return t('coords_unavail');
  const link = `https://www.google.com/maps?q=${p.lat},${p.lng}`;
  return `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)} (±${Math.round(p.acc || 0)} m)\n${link}`;
}

function openSOS() {
  const p = state.position;
  $('sosCoord').textContent = p ? `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}` : t('loc_unavail');
  $('sosAcc').textContent = p
    ? `±${Math.round(p.acc || 0)} m${p.simulated ? ' 🧪' : ''} · ${nowTime()}`
    : t('gps_searching');
  $('sosOverlay').classList.remove('hidden');
  if (getSoundOn() && state.soundReady) { startSiren(); speak(t('speech_sos')); }
  vibrate([200, 100, 200, 100, 200]);
  log(t('tag_sos'), t('log_sos_open'));
}

function closeSOS() {
  $('sosOverlay').classList.add('hidden');
  stopSiren();
}

async function shareLocation() {
  const text = t('share_text', { c: coordsText() });
  try {
    if (navigator.share) {
      await navigator.share({ title: t('share_title'), text });
      log(t('tag_sos'), t('log_sos_share'));
      return;
    }
  } catch { /* usuário cancelou ou falhou — tenta copiar */ }
  copyText(text, t('copy_whatsapp'));
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast(okMsg);
  }
}

function reportAccident() {
  const p = state.position;
  if (!p) { toast(t('toast_need_loc')); return; }
  const zone = {
    id: 'acc-' + Date.now(),
    type: 'accident',
    name: t('accident_name'),
    severity: 'alta',
    lat: p.lat,
    lng: p.lng,
    radius: 150,
    ring: makeCircle(p.lat, p.lng, 150),
    demo: false,
    source: 'usuário',
  };
  state.zones.push(zone);
  persistUserZones();
  renderZones();
  toast(t('toast_accident'));
  log(t('tag_report'), t('log_accident'));
}

function persistUserZones() {
  try {
    const user = state.zones.filter((z) => z.source === 'usuário');
    localStorage.setItem(LS.userZones, JSON.stringify(user));
  } catch { /* ignora */ }
}

function loadUserZones() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS.userZones) || '[]');
    for (const z of arr) if (z && z.ring) state.zones.push(z);
  } catch { /* ignora */ }
}

// ---------------------------------------------------------------- dados oficiais (INMET + CEMADEN)
function renderOfficialStatus() {
  const el = $('officialStatus');
  if (!el) return;
  const meta = state.officialMeta;
  if (!meta) { el.textContent = t('official_never'); return; }
  const d = fmtWhen(meta.fetchedAt) || meta.fetchedAt;
  if (meta.cached) { el.textContent = t('official_cached', { d }); return; }
  const failed = ['inmet', 'cemaden'].filter((k) => !meta.sources?.[k]?.ok);
  el.textContent = failed.length
    ? t('official_partial', { d, s: failed.map((k) => k.toUpperCase()).join(' + ') })
    : t('official_updated', {
        d,
        i: meta.sources?.inmet?.count ?? 0,
        c: meta.sources?.cemaden?.count ?? 0,
      });
}

/** Restaura o último conjunto oficial salvo (offline não fica sem zonas). */
function restoreOfficialCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS.official) || 'null');
    if (raw && Array.isArray(raw.zones) && raw.zones.length) {
      state.zones.push(...raw.zones);
      state.officialMeta = { fetchedAt: raw.fetchedAt, sources: raw.sources, cached: true };
      renderZones();
      renderOfficialStatus();
    }
  } catch { /* cache inválido — busca na rede */ }
}

let officialTimer = null;
async function loadOfficialZones(manual = false) {
  if (state.country !== 'BR') return; // INMET/CEMADEN cobrem o Brasil
  const btn = $('officialRefreshBtn');
  if (manual && btn) btn.disabled = true;
  if (!state.officialMeta) {
    const el = $('officialStatus');
    if (el) el.textContent = t('official_loading');
  }
  try {
    const result = await fetchOfficialZones();
    replaceZones((z) => z.official, result.zones);
    state.officialMeta = { fetchedAt: result.fetchedAt, sources: result.sources, cached: false };
    try {
      localStorage.setItem(LS.official, JSON.stringify({
        fetchedAt: result.fetchedAt, sources: result.sources, zones: result.zones,
      }));
    } catch { /* grande demais — fica só na sessão */ }
    renderOfficialStatus();
    log(t('tag_data'), t('log_official', {
      n: result.zones.length,
      i: result.sources.inmet.count,
      c: result.sources.cemaden.count,
    }));
    if (manual) toast(t('toast_official_ok', { n: result.zones.length }));
  } catch {
    // Falha de rede NÃO apaga as zonas oficiais já carregadas/em cache.
    renderOfficialStatus();
    log(t('tag_data'), t('log_official_err'));
    if (manual) toast(t('toast_official_err'), 4000);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function startOfficialRefresh() {
  loadOfficialZones(false);
  if (officialTimer) clearInterval(officialTimer);
  officialTimer = setInterval(() => loadOfficialZones(false), 15 * 60 * 1000);
  if (officialTimer && typeof officialTimer.unref === 'function') officialTimer.unref();
}

// ---------------------------------------------------------------- GeoJSON import
async function importGeoJSON(file) {
  try {
    const text = await file.text();
    const fc = JSON.parse(text);
    const imported = zonesFromGeoJSON(fc);
    if (!imported.length) { toast(t('toast_geo_none')); return; }
    imported.forEach((z) => { z.imported = true; });
    replaceZones((z) => z.imported, imported); // oficiais/demo/usuário ficam
    try {
      localStorage.setItem(LS.imported, text.slice(0, 400000));
    } catch { /* grande demais — fica só na sessão */ }
    toast(t('toast_geo_ok', { n: imported.length }));
    log(t('tag_data'), t('log_geo', { n: imported.length }));
    if (state.position) {
      const lats = imported.flatMap((z) => z.ring.map((c) => c[0]));
      const lngs = imported.flatMap((z) => z.ring.map((c) => c[1]));
      map.fitBounds([[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]], { padding: [40, 40] });
    }
  } catch (err) {
    toast(t('toast_geo_bad', { m: err.message }), 4000);
  }
}

// ---------------------------------------------------------------- câmeras públicas
async function importCameras(file) {
  try {
    const fc = JSON.parse(await file.text());
    const feats = (fc.features || []).filter((f) => f.geometry && f.geometry.type === 'Point');
    if (!feats.length) { toast(t('toast_cam_none')); return; }
    if (!state.cameraLayer) state.cameraLayer = L.layerGroup().addTo(map);
    else state.cameraLayer.clearLayers();
    let n = 0;
    for (const f of feats) {
      const [lng, lat] = f.geometry.coordinates;
      const p = f.properties || {};
      const name = String(p.name || p.nome || t('cam_default')).slice(0, 120);
      const url = safeHttpsUrl(p.url || p.link || '');
      const m = L.marker([lat, lng], {
        icon: L.divIcon({ className: 'cam-marker', html: '📷', iconSize: [22, 22] }),
      });
      m.bindPopup(`<b>📷 ${esc(name)}</b>${url ? `<br><a href="${esc(url)}" target="_blank" rel="noopener">${t('cam_open')}</a>` : ''}`);
      m.addTo(state.cameraLayer);
      n++;
    }
    toast(t('toast_cam_ok', { n }));
    log(t('tag_map'), t('log_cam', { n }));
  } catch (err) {
    toast(t('toast_geo_bad', { m: err.message }), 4000);
  }
}

function clearCameras() {
  if (state.cameraLayer) state.cameraLayer.clearLayers();
  toast(t('toast_cam_cleared'));
}

// ---------------------------------------------------------------- detecção de queda
const fall = createFallDetector({
  sensitivity: 'media',
  onFall: () => startFallCountdown(),
});

function updateFallStatus() {
  $('fallStatus').textContent = fall.enabled ? t('fall_status_on') : t('fall_status_off');
}

function startFallCountdown() {
  if (state._fallIv) clearInterval(state._fallIv);
  let left = 10;
  $('fallCount').textContent = left;
  $('fallOverlay').classList.remove('hidden');
  speak(t('speech_fall'));
  vibrate([500, 200, 500]);
  log(t('tag_fall'), t('log_fall_detected'));
  const iv = setInterval(() => {
    left--;
    $('fallCount').textContent = Math.max(0, left);
    if (left <= 0) {
      clearInterval(iv);
      $('fallOverlay').classList.add('hidden');
      speak(t('speech_help'));
      openSOS();
      log(t('tag_fall'), t('log_fall_expired'));
    }
    state._fallIv = iv;
  }, 1000);
  state._fallIv = iv;
}

function cancelFallCountdown(msg) {
  if (state._fallIv) clearInterval(state._fallIv);
  $('fallOverlay').classList.add('hidden');
  stopSiren();
  log(t('tag_fall'), msg);
  toast(msg);
}

async function setFallEnabled(on) {
  const status = $('fallStatus');
  if (on) {
    const res = await fall.enable();
    if (!res.ok) {
      $('fallToggle').checked = false;
      status.textContent = '⚠️ ' + res.reason;
      toast(res.reason, 3500);
      return;
    }
    status.textContent = t('fall_status_on');
    toast(t('toast_fall_on'));
    log(t('tag_fall'), t('log_fall_on', { s: $('fallSens').value }));
  } else {
    fall.disable();
    status.textContent = t('fall_status_off');
    log(t('tag_fall'), t('log_fall_off'));
  }
}

// ---------------------------------------------------------------- país / idioma / mapa
function renderCalls() {
  const profile = COUNTRIES[state.country] || COUNTRIES.BR;
  const mk = (e) => {
    const label = (e.label && (e.label[getLang()] || e.label.en)) || '';
    return `<a class="btn btn-call" href="tel:${e.num}">${label} <b>${e.num}</b></a>`;
  };
  $('sosCalls').innerHTML = profile.emergency.map(mk).join('');
  $('sosMiniCalls').innerHTML = profile.emergency.map(mk).join('');
  $('emergInfo').textContent = t('emerg_line', { n: profile.emergency.map((e) => e.num).join(' · ') });
}

function renderSources() {
  const p = COUNTRIES[state.country] || COUNTRIES.BR;
  $('sourcesList').innerHTML = p.sources.map((s) => `<li>${esc(p.flag)} ${esc(s)}</li>`).join('');
}

function renderCountryOptions() {
  $('countrySelect').innerHTML = COUNTRY_ORDER
    .map((c) => `<option value="${c}">${COUNTRIES[c].flag} ${COUNTRIES[c].name}</option>`)
    .join('');
  $('countrySelect').value = state.country;
  $('langSelect').value = getLang();
  $('basemapSelect').value = state.basemap;
}

/** Troca de idioma: re-traduz tudo e re-renderiza o dinâmico */
function onLanguageChange(langCode) {
  setLang(langCode);
  setSpeechLang(speechLang());
  applyI18n();
  refreshZoneLabels();
  renderChips();
  renderCalls();
  renderSources();
  renderOfficialStatus();
  updateFallStatus();
  renderLog();
  // botões com rótulo ocioso restaurados
  $('traceSafeBtn').textContent = t('btn_trace_safe');
  $('escapeBtn').textContent = t('btn_escape');
  $('destSearchBtn').textContent = t('btn_search');
  syncSound();
  if (state.activeAlert) {
    $('alertDist').textContent = t('alert_dist', { d: fmtDist(state.activeAlert.dist) });
  }
  if (state.route) renderRouteInfo(state.route);
  if (state.position && !state.activeAlert) checkProximity();
  log(t('tag_app'), t('log_lang', { n: LANG_NAMES[langCode] }));
  saveSettings();
}

function onCountryChange(code) {
  state.country = code;
  renderCalls();
  renderSources();
  if (code === 'BR') {
    startOfficialRefresh();
  } else {
    // INMET/CEMADEN são do Brasil: fora dele, não mostrar zona oficial brasileira
    replaceZones((z) => z.official, []);
    state.officialMeta = null;
    renderOfficialStatus();
  }
  if (!state.realPos) {
    rebuildZones(initialCenter());
    map.setView(initialCenter(), 12);
  }
  log(t('tag_app'), t('log_country', { n: COUNTRIES[code].name }));
  saveSettings();
}

// ---------------------------------------------------------------- eventos de UI
let syncSound = () => {};
function bindUI() {
  // som
  const soundBtn = $('soundBtn');
  syncSound = () => {
    const on = getSoundOn() && state.soundReady;
    soundBtn.textContent = on ? '🔊' : '🔇';
    soundBtn.title = on ? t('title_sound_on') : t('title_sound_off');
    $('soundToggle').checked = getSoundOn();
  };
  soundBtn.onclick = () => {
    if (!state.soundReady) {
      state.soundReady = unlockAudio();
      setSoundOn(true);
      if (state.soundReady) {
        toast(t('toast_audio_on'));
        log(t('tag_sound'), t('log_audio'));
        if (state.activeAlert) startSiren();
      } else {
        toast(t('toast_audio_blocked'));
      }
    } else {
      const next = !getSoundOn();
      setSoundOn(next);
      if (!next) stopSiren();
      else if (state.activeAlert) startSiren();
      toast(next ? t('toast_sound_on') : t('toast_sound_off'));
      saveSettings();
    }
    syncSound();
  };
  $('soundToggle').onchange = (e) => {
    setSoundOn(e.target.checked);
    if (!e.target.checked) stopSiren();
    else if (state.soundReady && state.activeAlert) startSiren();
    syncSound();
    saveSettings();
  };

  // banner
  $('bannerClose').onclick = () => {
    $('demoBanner').classList.add('hidden');
    saveSettings();
  };

  // gps pill → centralizar
  $('gpsPill').onclick = () => {
    if (state.position) map.setView([state.position.lat, state.position.lng], 16);
    else startGeolocation();
  };

  // sheet + abas
  $('sheetGrip').onclick = () => {
    const s = $('sheet');
    const open = s.classList.toggle('expanded');
    $('sheetGrip').setAttribute('aria-expanded', String(open));
  };
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((x) => x.classList.remove('active'));
      tab.classList.add('active');
      $('tab-' + tab.dataset.tab).classList.add('active');
      $('sheet').classList.add('expanded');
    };
  });

  // rota
  $('destSearchBtn').onclick = searchDestination;
  $('destInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchDestination(); });
  $('traceSafeBtn').onclick = traceSafeRoute;
  $('escapeBtn').onclick = escapeRoute;
  $('clearRouteBtn').onclick = clearRoute;

  // alerta
  $('alertOkBtn').onclick = () => dismissAlert(t('r_user'));
  $('alertMuteBtn').onclick = () => {
    muteFor(30000);
    stopSiren();
    toast(t('toast_mute'));
    log(t('tag_alert_lc'), t('log_mute'));
  };
  $('alertRouteBtn').onclick = async () => {
    if (state.destination) await traceSafeRoute();
    else await escapeRoute();
    openTab('rota');
  };

  // SOS
  $('sosBigBtn').onclick = openSOS;
  $('sosCloseBtn').onclick = closeSOS;
  $('sosShareBtn').onclick = shareLocation;
  $('sosCopyBtn').onclick = () => copyText(coordsText(), t('copy_coords'));
  $('sosMapsBtn').onclick = () => {
    const p = state.position;
    if (!p) { toast(t('loc_unavail')); return; }
    window.open(`https://www.google.com/maps?q=${p.lat},${p.lng}`, '_blank', 'noopener');
  };
  $('shareLocBtn').onclick = shareLocation;
  $('accidentBtn').onclick = reportAccident;

  // cuidados
  $('fallToggle').onchange = (e) => setFallEnabled(e.target.checked);
  $('fallSens').onchange = (e) => {
    fall.setSensitivity(e.target.value);
    saveSettings();
    log(t('tag_fall'), t('log_fall_sens', { s: e.target.value }));
  };

  // ajustes
  $('langSelect').onchange = (e) => onLanguageChange(e.target.value);
  $('countrySelect').onchange = (e) => onCountryChange(e.target.value);
  $('basemapSelect').onchange = (e) => { switchBasemap(e.target.value); saveSettings(); };
  $('simBtn2').onchange = (e) => toggleSimulation(e.target.checked);
  $('geojsonInput').onchange = (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importGeoJSON(f);
    e.target.value = '';
  };
  $('cameraInput').onchange = (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importCameras(f);
    e.target.value = '';
  };
  $('clearCamerasBtn').onclick = clearCameras;
  $('officialRefreshBtn').onclick = () => loadOfficialZones(true);
  $('resetDataBtn').onclick = () => {
    try {
      localStorage.removeItem(LS.userZones);
      localStorage.removeItem(LS.imported);
    } catch { /* */ }
    clearRoute();
    state.zones = state.zones.filter((z) => z.official || z.demo);
    renderZones();
    toast(t('toast_reset'));
    log(t('tag_data'), t('log_reset'));
  };

  // queda: botões do overlay
  $('fallOkBtn').onclick = () => cancelFallCountdown(t('fall_cancel_ok'));
  $('fallSosBtn').onclick = () => {
    cancelFallCountdown(t('fall_cancel_sos'));
    openSOS();
  };
}

function openTab(name) {
  const tab = document.querySelector(`.tab[data-tab="${name}"]`);
  if (tab) tab.click();
}

// ---------------------------------------------------------------- boot
function boot() {
  loadSettings();
  applyI18n();
  setSpeechLang(speechLang());

  const center0 = state.realPos ? [state.realPos.lat, state.realPos.lng] : initialCenter();
  rebuildZones(center0, false);
  if (!state.realPos) map.setView(center0, 12);
  loadUserZones();
  restoreOfficialCache();
  renderZones();
  renderCountryOptions();
  renderCalls();
  renderSources();
  bindUI();
  loadBasemap(state.basemap, 0);
  startGeolocation();
  setSoundOn(getSoundOn());
  $('soundToggle').checked = getSoundOn();
  $('soundBtn').textContent = '🔇';
  updateFallStatus();

  // tenta restaurar GeoJSON importado
  try {
    const raw = localStorage.getItem(LS.imported);
    if (raw) {
      const imported = zonesFromGeoJSON(JSON.parse(raw));
      imported.forEach((z) => { z.imported = true; });
      if (imported.length) {
        state.zones.push(...imported);
        renderZones();
        log(t('tag_data'), t('log_geo_restore', { n: imported.length }));
      }
    }
  } catch { /* */ }

  renderOfficialStatus();
  startOfficialRefresh();
  log(t('tag_app'), t('log_app'));
  toast(t('toast_boot'), 4200);
}

boot();
