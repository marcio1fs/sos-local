// app.js — orquestração do SOS Local
// Fluxo principal: localização → zonas → proximidade (1 km) → alerta sonoro + nova rota.

import { haversine, distanceToZone, makeCircle, fmtDist, fmtDur, bearingBetween, destinationPoint } from './geo.js';
import { ZONE_TYPES, buildDemoZones, zonesFromGeoJSON } from './zones.js';
import {
  unlockAudio, startSiren, stopSiren, muteFor, speak, vibrate,
  setSoundOn, getSoundOn,
} from './alerts.js';
import { geocode, findSafeRoute, findEscapeRoute } from './routing.js';
import { createFallDetector } from './fall.js';

const L = window.L;

const DEFAULT_CENTER = [-15.0856, -39.9478]; // Itapetinga-BA (fallback sem GPS)
const ALERT_RADIUS = 1000;  // regra do app: alerta a 1 km da zona
const CLEAR_RADIUS = 1250;  // histerese: só encerra o alerta passando de 1,25 km
const LS = {
  settings: 'sos.settings',
  userZones: 'sos.userZones',
  imported: 'sos.importedZones',
};

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- estado
const state = {
  position: null,      // {lat, lng, acc, simulated}
  realPos: null,
  simPos: null,
  sim: null,
  zones: [],
  layers: { flood: true, landslide: true, crime: true, accident: true },
  zoneLayers: new Map(), // id → L.polygon
  activeAlert: null,     // {zone, dist}
  dismissedZone: null,
  destination: null,     // {name, lat, lng}
  route: null,
  routeLine: null,
  meMarker: null,
  accCircle: null,
  log: [],
  soundReady: false,
};

// ---------------------------------------------------------------- mapa
const map = L.map('map', { zoomControl: false, attributionControl: true }).setView(DEFAULT_CENTER, 13);
L.control.zoom({ position: 'bottomright' }).addTo(map);

// Basemap com cadeia de fallback: se um provedor de tiles falhar (bloqueio de
// rede/CSP/preview), tenta o próximo automaticamente.
const TILE_PROVIDERS = [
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
];
let basemapOk = false;
let basemapWarned = false;

function loadBasemap(i) {
  const p = TILE_PROVIDERS[i];
  let errors = 0;
  const layer = L.tileLayer(p.url, p.options);
  layer.on('tileload', () => {
    if (!basemapOk) {
      basemapOk = true;
      log('mapa', `Basemap ${p.name} carregado`);
    }
  });
  layer.on('tileerror', () => {
    if (basemapOk) return;
    errors++;
    if (errors < 3) return;
    if (i < TILE_PROVIDERS.length - 1) {
      map.removeLayer(layer);
      log('mapa', `${p.name} indisponível → tentando ${TILE_PROVIDERS[i + 1].name}`);
      loadBasemap(i + 1);
    } else if (!basemapWarned) {
      basemapWarned = true;
      log('mapa', 'Basemap sem conexão — zonas, marcador e rotas continuam visíveis');
      toast('Mapa base indisponível — as zonas de risco continuam visíveis', 4200);
    }
  });
  layer.addTo(map);
}
loadBasemap(0);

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
let toastTimer = null;
function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function log(tag, msg) {
  const t = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  state.log.unshift({ t, tag, msg });
  state.log = state.log.slice(0, 60);
  renderLog();
}

function renderLog() {
  const ul = $('logList');
  if (!state.log.length) {
    ul.innerHTML = '<li class="log-empty">Nenhum evento ainda.</li>';
    return;
  }
  ul.innerHTML = state.log
    .map((e) => `<li><span class="t">${e.t}</span><span><b>${e.tag}</b> ${e.msg}</span></li>`)
    .join('');
}

function saveSettings() {
  try {
    localStorage.setItem(LS.settings, JSON.stringify({
      sound: getSoundOn(),
      layers: state.layers,
      sens: $('fallSens').value,
      banner: $('demoBanner').classList.contains('hidden'),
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
  } catch { /* ignora */ }
}

// ---------------------------------------------------------------- zonas
function rebuildZones(center, keepExtras = true) {
  // remove polígonos antigos
  for (const [, poly] of state.zoneLayers) map.removeLayer(poly);
  state.zoneLayers.clear();

  const extras = keepExtras ? state.zones.filter((z) => z.source !== 'demo') : [];
  state.zones = [...buildDemoZones(center), ...extras];
  renderZones();
}

function renderZones() {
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
    poly.bindTooltip(`${type.icon} ${z.name}`, {
      permanent: true,
      direction: 'center',
      className: 'zone-label',
      sticky: false,
    });
    poly.bindPopup(
      `<b>${type.icon} ${z.name}</b><br>` +
      `Tipo: ${type.label}<br>Gravidade: ${z.severity || '—'}<br>` +
      `<small>${z.demo ? 'Dado demonstrativo' : 'Fonte: ' + (z.source || 'importado')}</small>`
    );
    if (state.layers[z.type] !== false) poly.addTo(map);
    state.zoneLayers.set(z.id, poly);
  }
  renderChips();
}

function renderChips() {
  const bar = $('layerBar');
  bar.innerHTML = '';
  for (const [key, type] of Object.entries(ZONE_TYPES)) {
    const count = state.zones.filter((z) => z.type === key).length;
    const on = state.layers[key] !== false;
    const btn = document.createElement('button');
    btn.className = 'chip' + (on ? '' : ' off');
    btn.innerHTML = `<span class="dot" style="background:${type.color}"></span>${type.icon} ${type.short} · ${count}`;
    btn.title = `Mostrar/ocultar ${type.label}`;
    btn.onclick = () => {
      state.layers[key] = !state.layers[key];
      for (const z of state.zones) {
        if (z.type !== key) continue;
        const poly = state.zoneLayers.get(z.id);
        if (!poly) continue;
        if (state.layers[key]) poly.addTo(map);
        else map.removeLayer(poly);
      }
      // se a zona do alerta foi ocultada, encerra o alerta
      if (!state.layers[key] && state.activeAlert && state.activeAlert.zone.type === key) {
        dismissAlert('camada ocultada');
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
    const d = distanceToZone(ref[0], ref[1], z.ring);
    const edge = d; // 0 se dentro
    if (edge < bestD) { bestD = edge; best = z; }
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

  if (pos.simulated) {
    setPill('warn', '🧪 simulando…');
  } else if (!state.realPos) {
    setPill('warn', '📍 localizando…');
  } else if (pos.acc <= 35) {
    setPill('ok', `📍 GPS ±${Math.round(pos.acc)} m`);
  } else if (pos.acc <= 200) {
    setPill('ok', `📡 ±${Math.round(pos.acc)} m (wi-fi)`);
  } else {
    setPill('warn', `📡 ±${Math.round(pos.acc)} m (sinal de celular)`);
  }

  checkProximity();
}

let geoStarted = false;
function startGeolocation() {
  if (geoStarted) return;
  geoStarted = true;
  if (!navigator.geolocation) {
    setPill('err', '⚠️ sem GPS');
    log('gps', 'Navegador sem geolocalização — usando centro padrão (Itapetinga-BA)');
    return;
  }
  setPill('warn', '📍 localizando…');
  navigator.geolocation.watchPosition(
    (p) => {
      const first = !state.realPos;
      state.realPos = {
        lat: p.coords.latitude,
        lng: p.coords.longitude,
        acc: p.coords.accuracy || 50,
        simulated: false,
      };
      // Se o GPS real ficou longe do centro das zonas demo e não há dados
      // importados, recria as zonas demo em volta da posição real.
      if (first) {
        const far = haversine(state.realPos.lat, state.realPos.lng, DEFAULT_CENTER[0], DEFAULT_CENTER[1]);
        const hasExtra = state.zones.some((z) => z.source !== 'demo');
        if (far > 6000 && !hasExtra) {
          rebuildZones([state.realPos.lat, state.realPos.lng]);
          log('gps', 'Zonas demo reposicionadas perto da sua localização');
        } else if (first) {
          log('gps', `Localização obtida (±${Math.round(state.realPos.acc)} m)`);
        }
      }
      applyPosition();
    },
    (err) => {
      const msgs = {
        1: 'Permissão de localização negada — toque no pill 📍 para tentar de novo',
        2: 'Sinal de localização indisponível',
        3: 'Tempo esgotado ao buscar localização',
      };
      setPill('err', '⚠️ sem localização');
      log('gps', msgs[err.code] || 'Erro de localização');
      toast(msgs[err.code] || 'Não foi possível obter sua localização', 3500);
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
        // usuário já dispensou esta zona; só atualiza status
        $('sheetTitle').textContent = `⚠️ ${zone.name} — ${fmtDist(dist)}`;
        return;
      }
      triggerAlert(zone, dist);
    } else {
      state.activeAlert.dist = dist;
      $('alertDist').textContent = `${fmtDist(dist)} da zona de perigo`;
    }
    return;
  }

  // fora da zona / histerese
  if (state.activeAlert) {
    const still = nearestZone([pos.lat, pos.lng]);
    if (!still.zone || still.dist > CLEAR_RADIUS) dismissAlert('área segura novamente');
    else {
      state.activeAlert.dist = still.dist;
      $('alertDist').textContent = `${fmtDist(still.dist)} da zona de perigo`;
    }
  } else {
    $('sheetTitle').textContent = pos.simulated
      ? '🧪 Simulação ativa'
      : `📍 Localização ±${Math.round(pos.acc || 0)} m`;
    state.dismissedZone = null;
  }
}

function triggerAlert(zone, dist) {
  state.activeAlert = { zone, dist };
  state.dismissedZone = null;
  $('alertZone').textContent = `${ZONE_TYPES[zone.type].icon} ${zone.name}`;
  $('alertDist').textContent = `${fmtDist(dist)} da zona de perigo`;
  $('alertOverlay').classList.remove('hidden');
  $('sheetTitle').textContent = `⚠️ ZONA DE RISCO — ${fmtDist(dist)}`;

  if (getSoundOn() && state.soundReady) {
    startSiren();
    speak('Zona de risco. Por favor, se afaste ou mude de rota.');
  }
  vibrate([350, 150, 350, 150, 500]);
  log('ALERTA', `Zona de risco a ${fmtDist(dist)} — ${zone.name}`);
}

function dismissAlert(reason) {
  if (!state.activeAlert) return;
  const z = state.activeAlert.zone;
  state.dismissedZone = reason === 'área segura novamente' ? null : z.id;
  state.activeAlert = null;
  stopSiren();
  $('alertOverlay').classList.add('hidden');
  log('alerta', `Alerta encerrado (${reason}) — ${z.name}`);
}

// ---------------------------------------------------------------- simulação
function toggleSimulation(on) {
  const chk = $('simBtn2');
  if (on) {
    if (state.sim) return;
    const ref = state.realPos ? [state.realPos.lat, state.realPos.lng] : DEFAULT_CENTER;
    const { zone } = nearestZone(ref);
    if (!zone) { chk.checked = false; toast('Nenhuma zona de risco disponível'); return; }
    const b = bearingBetween(ref[0], ref[1], zone.lat, zone.lng);
    const start = destinationPoint(zone.lat, zone.lng, (b + 180) % 360, zone.radius + 2500);
    state.sim = { zone, start, t0: Date.now(), dur: 15000, timer: null };
    state.simPos = { lat: start[0], lng: start[1], acc: 12, simulated: true };
    state.sim.timer = setInterval(tickSim, 150);
    chk.checked = true;
    toast('🧪 Simulando aproximação de ' + zone.name, 3200);
    log('sim', `Aproximação simulada → ${zone.name}`);
    applyPosition();
  } else {
    if (!state.sim) { chk.checked = false; return; }
    clearInterval(state.sim.timer);
    const wasZone = state.sim.zone.name;
    state.sim = null;
    state.simPos = null;
    chk.checked = false;
    applyPosition();
    log('sim', `Simulação encerrada (${wasZone})`);
    if (state.activeAlert) dismissAlert('simulação encerrada');
  }
}

function tickSim() {
  const s = state.sim;
  if (!s) return;
  let t = (Date.now() - s.t0) / s.dur;
  if (t >= 1) t = 1;
  // suaviza (ease-in-out leve)
  const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  state.simPos = {
    lat: s.start[0] + (s.zone.lat - s.start[0]) * e,
    lng: s.start[1] + (s.zone.lng - s.start[1]) * e,
    acc: 12,
    simulated: true,
  };
  applyPosition();
  if (t >= 1) {
    clearInterval(s.timer);
    state.sim = null;
    state.simPos = null;
    $('simBtn2').checked = false;
    applyPosition();
    log('sim', 'Simulação concluída');
    toast('Simulação concluída');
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
    ? '<span class="route-badge safe">ROTA SEGURA</span>'
    : '<span class="route-badge unsafe">ATENÇÃO — passa perto de risco</span>';
  const clr = result.clearance
    ? `<br><small>Folga mínima da rota: <b>${fmtDist(result.clearance.minDist)}</b>${result.clearance.closest ? ` (${result.clearance.closest.name})` : ''}</small>`
    : '';
  el.innerHTML =
    `${badge}<b>${result.label}</b><br>` +
    `🚗 ${fmtDist(result.route.distance)} · ⏱ ${fmtDur(result.route.duration)}` +
    clr + (extra ? `<br>${extra}` : '');
  state.route = result;
}

async function traceSafeRoute() {
  if (!state.position) { toast('Aguardando sua localização…'); return; }
  if (!state.destination) { toast('Busque um destino primeiro (campo acima)'); return; }
  const btn = $('traceSafeBtn');
  btn.disabled = true;
  btn.textContent = '⏳ Calculando…';
  try {
    const origin = [state.position.lat, state.position.lng];
    const dest = [state.destination.lat, state.destination.lng];
    const result = await findSafeRoute(origin, dest, state.zones);
    drawRoute(result.route, result.safe);
    renderRouteInfo(result, `Destino: <b>${state.destination.name.split(',')[0]}</b>`);
    log('rota', `${result.label} — ${fmtDist(result.route.distance)} (${result.safe ? 'segura' : 'parcial'})`);
    toast(result.safe ? '✅ Rota segura traçada' : '⚠️ Sem rota totalmente segura — mostrando a melhor opção', 3500);
    if (state.activeAlert) dismissAlert('nova rota gerada');
  } catch (err) {
    toast(err.message || 'Falha ao calcular rota', 3500);
    log('rota', 'Erro: ' + (err.message || 'desconhecido'));
  } finally {
    btn.disabled = false;
    btn.textContent = '🛡️ Traçar rota segura';
  }
}

async function escapeRoute() {
  if (!state.position) { toast('Aguardando sua localização…'); return; }
  const origin = [state.position.lat, state.position.lng];
  const target = state.activeAlert?.zone || nearestZone(origin).zone;
  if (!target) { toast('Nenhuma zona de risco por perto'); return; }
  const btn = $('escapeBtn');
  btn.disabled = true;
  btn.textContent = '⏳ Calculando…';
  try {
    const result = await findEscapeRoute(origin, target, state.zones);
    drawRoute(result.route, result.safe);
    renderRouteInfo(result, `Saindo de: <b>${target.name}</b>`);
    log('rota', `Rota de fuga de ${target.name} — ${fmtDist(result.route.distance)}`);
    toast('↩️ Rota de fuga gerada — siga o traçado verde');
    if (state.activeAlert) dismissAlert('rota de fuga gerada');
  } catch (err) {
    toast(err.message || 'Falha ao calcular rota de fuga', 3500);
    log('rota', 'Erro: ' + (err.message || 'desconhecido'));
  } finally {
    btn.disabled = false;
    btn.textContent = '↩️ Rota de fuga (sair da zona)';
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
  if (q.length < 3) { toast('Digite um endereço (mín. 3 letras)'); return; }
  const btn = $('destSearchBtn');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const results = await geocode(q);
    const ul = $('destResults');
    if (!results.length) {
      ul.innerHTML = '<li>Nenhum resultado.</li>';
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
        $('routeInfo').innerHTML = `<span class="route-badge info">DESTINO</span><b>${r.name}</b>`;
        log('rota', `Destino definido: ${r.name.split(',')[0]}`);
        toast('Destino definido — toque em “Traçar rota segura”');
      };
      ul.appendChild(li);
    }
    ul.classList.remove('hidden');
  } catch (err) {
    toast(err.message || 'Falha na busca', 3000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Buscar';
  }
}

// ---------------------------------------------------------------- SOS
function coordsText() {
  const p = state.position;
  if (!p) return 'Localização ainda indisponível';
  const link = `https://www.google.com/maps?q=${p.lat},${p.lng}`;
  return `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)} (±${Math.round(p.acc || 0)} m)\n${link}`;
}

function openSOS() {
  const p = state.position;
  $('sosCoord').textContent = p ? `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}` : 'Localização indisponível';
  $('sosAcc').textContent = p
    ? `Precisão ±${Math.round(p.acc || 0)} m${p.simulated ? ' (simulada)' : ''} · ${new Date().toLocaleTimeString('pt-BR')}`
    : 'Buscando GPS…';
  $('sosOverlay').classList.remove('hidden');
  if (getSoundOn() && state.soundReady) { startSiren(); speak('SOS acionado. Envie sua localização.'); }
  vibrate([200, 100, 200, 100, 200]);
  log('SOS', 'Painel de socorro aberto');
}

function closeSOS() {
  $('sosOverlay').classList.add('hidden');
  stopSiren();
}

async function shareLocation() {
  const text = `🚨 SOS Local — preciso de ajuda! Estou aqui: ${coordsText()}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'SOS Local — localização', text });
      log('SOS', 'Localização compartilhada');
      return;
    }
  } catch { /* usuário cancelou ou falhou — tenta copiar */ }
  copyText(text, 'Localização copiada — cole no WhatsApp');
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  } catch {
    // fallback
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
  if (!p) { toast('Aguardando sua localização…'); return; }
  const zone = {
    id: 'acc-' + Date.now(),
    type: 'accident',
    name: 'Acidente reportado por você',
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
  toast('🚗 Acidente reportado neste local');
  log('reporte', 'Acidente registrado no ponto atual (local — sem backend)');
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

// ---------------------------------------------------------------- GeoJSON import
async function importGeoJSON(file) {
  try {
    const text = await file.text();
    const fc = JSON.parse(text);
    const imported = zonesFromGeoJSON(fc);
    if (!imported.length) { toast('Nenhuma zona válida no arquivo (Polygon/Point)'); return; }
    // remove importações anteriores
    for (const z of state.zones.filter((x) => x.source && x.source !== 'demo' && x.source !== 'usuário')) {
      const poly = state.zoneLayers.get(z.id);
      if (poly) { map.removeLayer(poly); state.zoneLayers.delete(z.id); }
    }
    state.zones = [...state.zones.filter((z) => z.source === 'demo' || z.source === 'usuário'), ...imported];
    renderZones();
    try {
      localStorage.setItem(LS.imported, text.slice(0, 400000));
    } catch { /* grande demais — fica só na sessão */ }
    toast(`📥 ${imported.length} zona(s) importada(s)`);
    log('dados', `GeoJSON importado: ${imported.length} zonas`);
    if (state.position) {
      const lats = imported.flatMap((z) => z.ring.map((c) => c[0]));
      const lngs = imported.flatMap((z) => z.ring.map((c) => c[1]));
      map.fitBounds([[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]], { padding: [40, 40] });
    }
  } catch (err) {
    toast('Arquivo inválido: ' + err.message, 4000);
  }
}

// ---------------------------------------------------------------- detecção de queda
const fall = createFallDetector({
  sensitivity: 'media',
  onFall: () => startFallCountdown(),
});

function startFallCountdown() {
  if (state._fallIv) clearInterval(state._fallIv);
  let left = 10;
  $('fallCount').textContent = left;
  $('fallOverlay').classList.remove('hidden');
  speak('Queda detectada. Você está bem? Se não responder, o socorro será acionado.');
  vibrate([500, 200, 500]);
  log('queda', 'Queda detectada pelo acelerômetro');
  const iv = setInterval(() => {
    left--;
    $('fallCount').textContent = Math.max(0, left);
    if (left <= 0) {
      clearInterval(iv);
      $('fallOverlay').classList.add('hidden');
      speak('Acionando socorro.');
      openSOS();
      log('queda', 'Contagem expirou — SOS acionado automaticamente');
    }
    state._fallIv = iv;
  }, 1000);
  state._fallIv = iv;
}

function cancelFallCountdown(msg) {
  if (state._fallIv) clearInterval(state._fallIv);
  $('fallOverlay').classList.add('hidden');
  stopSiren();
  log('queda', msg);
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
    status.textContent = '✅ Ativo — o aparelho monitora queda livre + impacto (mantenha no bolso/cesto).';
    toast('Detecção de queda ativada');
    log('queda', 'Detector ativado (sensibilidade: ' + $('fallSens').value + ')');
  } else {
    fall.disable();
    status.textContent = 'Desligado. Requer celular com acelerômetro (HTTPS + permissão de movimento).';
    log('queda', 'Detector desativado');
  }
}

// ---------------------------------------------------------------- eventos de UI
function bindUI() {
  // som
  const soundBtn = $('soundBtn');
  const syncSound = () => {
    const on = getSoundOn() && state.soundReady;
    soundBtn.textContent = on ? '🔊' : '🔇';
    soundBtn.title = on ? 'Alertas sonoros ativos (toque para desligar)' : 'Ativar alertas sonoros';
    $('soundToggle').checked = getSoundOn();
  };
  soundBtn.onclick = () => {
    if (!state.soundReady) {
      state.soundReady = unlockAudio();
      setSoundOn(true);
      if (state.soundReady) {
        toast('🔊 Alertas sonoros ativados');
        log('som', 'Áudio desbloqueado');
        if (state.activeAlert) startSiren();
      } else {
        toast('Seu navegador bloqueou o áudio');
      }
    } else {
      const next = !getSoundOn();
      setSoundOn(next);
      if (!next) stopSiren();
      else if (state.activeAlert) startSiren();
      toast(next ? '🔊 Som ligado' : '🔇 Som desligado');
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

  // sheet + tabs
  $('sheetGrip').onclick = () => {
    const s = $('sheet');
    const open = s.classList.toggle('expanded');
    $('sheetGrip').setAttribute('aria-expanded', String(open));
  };
  document.querySelectorAll('.tab').forEach((t) => {
    t.onclick = () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      $('tab-' + t.dataset.tab).classList.add('active');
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
  $('alertOkBtn').onclick = () => dismissAlert('usuário entendeu');
  $('alertMuteBtn').onclick = () => {
    muteFor(30000);
    stopSiren();
    toast('🔕 Alerta silenciado por 30 s');
    log('alerta', 'Silenciado por 30 s');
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
  $('sosCopyBtn').onclick = () => copyText(coordsText(), 'Coordenadas copiadas');
  $('sosMapsBtn').onclick = () => {
    const p = state.position;
    if (!p) { toast('Localização indisponível'); return; }
    window.open(`https://www.google.com/maps?q=${p.lat},${p.lng}`, '_blank', 'noopener');
  };
  $('shareLocBtn').onclick = shareLocation;
  $('accidentBtn').onclick = reportAccident;

  // cuidados
  $('fallToggle').onchange = (e) => setFallEnabled(e.target.checked);
  $('fallSens').onchange = (e) => {
    fall.setSensitivity(e.target.value);
    saveSettings();
    log('queda', 'Sensibilidade: ' + e.target.value);
  };
  $('simBtn2').onchange = (e) => toggleSimulation(e.target.checked);
  $('geojsonInput').onchange = (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importGeoJSON(f);
    e.target.value = '';
  };
  $('resetDataBtn').onclick = () => {
    try {
      localStorage.removeItem(LS.userZones);
      localStorage.removeItem(LS.imported);
    } catch { /* */ }
    clearRoute();
    rebuildZones(
      state.realPos ? [state.realPos.lat, state.realPos.lng] : DEFAULT_CENTER,
      false
    );
    toast('Dados demo restaurados');
    log('dados', 'Zonas restauradas para o padrão demo');
  };

  // queda: botões do overlay
  $('fallOkBtn').onclick = () => cancelFallCountdown('Usuário confirmou que está bem');
  $('fallSosBtn').onclick = () => {
    cancelFallCountdown('SOS manual após queda');
    openSOS();
  };
}

function openTab(name) {
  const t = document.querySelector(`.tab[data-tab="${name}"]`);
  if (t) t.click();
}

// ---------------------------------------------------------------- boot
function boot() {
  loadSettings();
  rebuildZones(DEFAULT_CENTER, false);
  loadUserZones();
  renderZones();
  bindUI();
  startGeolocation();
  setSoundOn(getSoundOn());
  $('soundToggle').checked = getSoundOn();
  $('soundBtn').textContent = '🔇';

  // tenta restaurar GeoJSON importado
  try {
    const raw = localStorage.getItem(LS.imported);
    if (raw) {
      const imported = zonesFromGeoJSON(JSON.parse(raw));
      if (imported.length) {
        state.zones.push(...imported);
        renderZones();
        log('dados', `GeoJSON restaurado: ${imported.length} zonas`);
      }
    }
  } catch { /* */ }

  log('app', 'SOS Local iniciado — pronte para alertas');
  toast('🛟 SOS Local pronto — toque no 🔇 para ativar os alertas sonoros', 4200);
}

boot();
