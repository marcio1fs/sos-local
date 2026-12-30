// harness.js — executado DENTRO do jsdom (mesmo eval do app) após o boot()
// Valida IDs, camadas, alerta de proximidade, rotas, SOS, queda e simulação.
// Requer: window.__appSource (código-fonte do app, para varredura de IDs).

window.__smoke = (async () => {
  const results = [];
  const t = (name, fn) => {
    try {
      fn();
      results.push('PASS ' + name);
    } catch (e) {
      results.push('FAIL ' + name + ' → ' + (e && e.message));
    }
  };
  const ta = async (name, fn) => {
    try {
      await fn();
      results.push('PASS ' + name);
    } catch (e) {
      results.push('FAIL ' + name + ' → ' + (e && e.message));
    }
  };

  // 1) todos os IDs referenciados em $('...') existem no HTML
  t('IDs referenciados existem', () => {
    const src = window.__appSource || '';
    const ids = [...src.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]);
    const missing = [...new Set(ids)].filter((id) => !document.getElementById(id));
    if (missing.length) throw new Error('ausentes: ' + missing.join(', '));
  });

  // 2) boot renderizou camadas e log
  t('chips de camada renderizados (5)', () => {
    const n = document.querySelectorAll('#layerBar .chip').length;
    if (n !== 5) throw new Error('chips=' + n);
  });
  t('sem zonas DEMO fora da simulação', () => {
    if (state.zones.some((z) => z.demo)) throw new Error('demo presente no boot');
  });
  await ta('alertas oficiais carregam (INMET + CEMADEN)', async () => {
    for (let i = 0; i < 50 && !state.zones.some((z) => z.official); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const off = state.zones.filter((z) => z.official);
    if (off.length !== 4) throw new Error('oficiais=' + off.length);
    if (!off.some((z) => z.source === 'INMET')) throw new Error('sem INMET');
    if (!off.some((z) => z.source === 'CEMADEN')) throw new Error('sem CEMADEN');
    if (!document.getElementById('officialStatus').textContent.includes('INMET')) {
      throw new Error('status oficial não renderizou');
    }
  });
  t('log de eventos iniciado', () => {
    if (!document.querySelector('#logList li')) throw new Error('log vazio');
  });

  // 3) áudio desbloqueado pelo clique
  t('botão de som ativa áudio', () => {
    document.getElementById('soundBtn').click();
    if (document.getElementById('soundBtn').textContent !== '🔊') {
      throw new Error('ícone=' + document.getElementById('soundBtn').textContent);
    }
  });

  // 4) abas e painel
  t('abas alternam painéis', () => {
    for (const tab of document.querySelectorAll('.tab')) {
      tab.click();
      const panel = document.getElementById('tab-' + tab.dataset.tab);
      if (!panel.classList.contains('active')) throw new Error('painel ' + tab.dataset.tab);
    }
    document.querySelector('.tab[data-tab="rota"]').click();
  });
  t('painel inferior abre/fecha', () => {
    const sheet = document.getElementById('sheet');
    const was = sheet.classList.contains('expanded');
    document.getElementById('sheetGrip').click();
    if (sheet.classList.contains('expanded') === was) throw new Error('sem mudança de estado');
  });

  // 5) alerta de proximidade (≤ 1 km)
  t('alerta dispara a ≤ 1 km e expõe a mensagem', () => {
    const c = initialCenter();
    const zone = {
      id: 'teste-proximidade', type: 'crime', name: 'Zona de teste', severity: 'alta',
      lat: c[0], lng: c[1], radius: 300, ring: makeCircle(c[0], c[1], 300),
      demo: false, source: 'teste',
    };
    state.zones.push(zone);
    renderZones();
    state.realPos = { lat: zone.lat + 0.007, lng: zone.lng, acc: 20, simulated: false };
    state.sim = null;
    applyPosition();
    const ov = document.getElementById('alertOverlay');
    if (ov.classList.contains('hidden')) throw new Error('overlay oculto');
    const msg = document.querySelector('#alertOverlay .alert-msg').textContent;
    if (!/se afaste ou mude de rota/i.test(msg)) throw new Error('mensagem: ' + msg);
    if (!state.activeAlert) throw new Error('sem activeAlert');
  });
  t('botão Entendi fecha o alerta', () => {
    document.getElementById('alertOkBtn').click();
    if (!document.getElementById('alertOverlay').classList.contains('hidden')) {
      throw new Error('overlay aberto');
    }
  });

  // 6) rotas (fetch falsificado: OSRM/Nominatim)
  await ta('rota segura é traçada', async () => {
    state.destination = {
      name: 'Centro, Itapetinga',
      lat: state.realPos.lat + 0.02,
      lng: state.realPos.lng + 0.02,
    };
    await traceSafeRoute();
    if (!state.route) throw new Error('sem rota');
    if (!document.getElementById('routeInfo').querySelector('.route-badge')) throw new Error('sem badge');
    if (!state.routeLine) throw new Error('sem polilinha');
  });
  await ta('rota de fuga é gerada', async () => {
    const before = state.routeLine;
    await escapeRoute();
    if (!state.routeLine || state.routeLine === before) throw new Error('linha não atualizada');
  });
  t('limpar rota', () => {
    document.getElementById('clearRouteBtn').click();
    if (state.routeLine) throw new Error('linha persiste');
  });

  // 7) SOS e acidente
  t('painel SOS abre/fecha', () => {
    document.getElementById('sosBigBtn').click();
    if (document.getElementById('sosOverlay').classList.contains('hidden')) throw new Error('fechado');
    document.getElementById('sosCloseBtn').click();
    if (!document.getElementById('sosOverlay').classList.contains('hidden')) throw new Error('aberto');
  });
  t('reportar acidente cria zona', () => {
    const n = state.zones.length;
    reportAccident();
    if (state.zones.length !== n + 1) throw new Error('zona não criada');
  });

  // 8) detecção de queda (contagem regressiva)
  t('contagem de queda aparece e cancela', () => {
    startFallCountdown();
    if (document.getElementById('fallOverlay').classList.contains('hidden')) throw new Error('overlay oculto');
    document.getElementById('fallOkBtn').click();
    if (!document.getElementById('fallOverlay').classList.contains('hidden')) throw new Error('overlay aberto');
  });

  // 9) simulação de aproximação
  t('simulação inicia (com DEMO) e para (sem DEMO)', () => {
    toggleSimulation(true);
    if (!state.sim) throw new Error('sim não iniciou');
    if (!state.zones.some((z) => z.demo)) throw new Error('demo ausente na simulação');
    if (!document.getElementById('simBtn2').checked) throw new Error('checkbox desmarcado');
    toggleSimulation(false);
    if (state.sim) throw new Error('sim não parou');
    if (state.zones.some((z) => z.demo)) throw new Error('demo persistiu após simulação');
    if (!state.zones.some((z) => z.official)) throw new Error('oficiais sumiram com a simulação');
  });

  // 10) internacionalização, país e mapa local
  t('idioma EN troca a interface', () => {
    const sel = document.getElementById('langSelect');
    sel.value = 'en';
    sel.dispatchEvent(new window.Event('change'));
    const head = document.querySelector('[data-i18n="sources_head"]').textContent;
    if (!head.includes('Official sources')) throw new Error('sources_head=' + head);
    const msg = document.querySelector('#alertOverlay .alert-msg').textContent;
    if (!/move away/i.test(msg)) throw new Error('alert_msg=' + msg);
    if (document.documentElement.lang !== 'en') throw new Error('lang attr=' + document.documentElement.lang);
  });
  t('idioma ES troca a interface', () => {
    const sel = document.getElementById('langSelect');
    sel.value = 'es';
    sel.dispatchEvent(new window.Event('change'));
    const head = document.querySelector('[data-i18n="sources_head"]').textContent;
    if (!head.includes('Fuentes oficiales')) throw new Error(head);
    const tab = document.querySelector('.tab[data-tab="ajustes"]').textContent;
    if (!tab.includes('Ajustes')) throw new Error('tab=' + tab);
  });
  t('país altera números de emergência', () => {
    const sel = document.getElementById('countrySelect');
    sel.value = 'US';
    sel.dispatchEvent(new window.Event('change'));
    const html = document.getElementById('sosCalls').innerHTML;
    if (!html.includes('911')) throw new Error('sem 911: ' + html.slice(0, 60));
    if (!document.getElementById('emergInfo').textContent.includes('911')) throw new Error('emergInfo');
    sel.value = 'FR';
    sel.dispatchEvent(new window.Event('change'));
    if (!document.getElementById('sosCalls').innerHTML.includes('17')) throw new Error('FR sem 17');
    if (!document.getElementById('sosMiniCalls').innerHTML.includes('18')) throw new Error('FR sem 18');
    sel.value = 'BR';
    sel.dispatchEvent(new window.Event('change'));
    if (!document.getElementById('sosCalls').innerHTML.includes('190')) throw new Error('BR sem 190');
  });
  t('fontes oficiais renderizam por país', () => {
    const n = document.querySelectorAll('#sourcesList li').length;
    if (n < 3) throw new Error('n=' + n);
    const txt = document.getElementById('sourcesList').textContent;
    if (!txt.includes('Defesa Civil')) throw new Error('BR sem Defesa Civil: ' + txt.slice(0, 80));
  });
  t('mapa local alterna satélite e volta à rua', () => {
    const sel = document.getElementById('basemapSelect');
    sel.value = 'satellite';
    sel.dispatchEvent(new window.Event('change'));
    if (state.basemap !== 'satellite') throw new Error('basemap=' + state.basemap);
    sel.value = 'street';
    sel.dispatchEvent(new window.Event('change'));
    if (state.basemap !== 'street') throw new Error('street falhou');
  });
  t('volta para PT-BR', () => {
    const sel = document.getElementById('langSelect');
    sel.value = 'pt';
    sel.dispatchEvent(new window.Event('change'));
    const head = document.querySelector('[data-i18n="sources_head"]').textContent;
    if (!head.includes('Fontes oficiais')) throw new Error(head);
    const msg = document.querySelector('#alertOverlay .alert-msg').textContent;
    if (!/se afaste/i.test(msg)) throw new Error('msg=' + msg);
  });

  // 11) fora do raio não há alerta (ponto ~5,5 km ao norte do centro, longe de toda zona)
  t('fora do raio não há alerta', () => {
    if (state.activeAlert) dismissAlert('teste');
    const c = initialCenter();
    state.realPos = { lat: -25, lng: -38, acc: 30, simulated: false }; // oceano, longe das fixtures
    applyPosition();
    if (state.activeAlert) throw new Error('alerta indevido');
    if (!document.getElementById('alertOverlay').classList.contains('hidden')) {
      throw new Error('overlay indevido');
    }
  });

  window.__results = results;
})();
