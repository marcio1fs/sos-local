# 🛟 SOS Local

App para segurança de pessoas em áreas de risco: **enchentes, deslizamentos,
acidentes e zonas de alto risco**, com localização por GPS/sinal de celular,
**alerta sonoro a 1 km**, **sugestão de rota segura/fuga** e **detecção de queda
de idoso**.

## Como rodar

```bash
npm install        # apenas na primeira vez (instala o Leaflet + jsdom p/ testes)
npm start          # sobe em http://localhost:8080
```

Ou simplesmente sirva a pasta com qualquer servidor estático:

```bash
python3 -m http.server 8080
```

> Geolocalização, sensores e áudio exigem **HTTPS** (ou `localhost`).

## Como testar (sem sair de casa)

1. Toque no **🔇** no topo para ativar os alertas sonoros.
2. Abra a aba **🧓 Cuidados** e marque **Modo simulação de aproximação** —
   seu marcador se aproxima de uma zona até disparar o alerta:
   **"ZONA DE RISCO — Por favor, se afaste ou mude de rota"** com sirene,
   vibração e sugestão de nova rota.
3. Na aba **🗺️ Rota**: busque um destino e use **Traçar rota segura**
   (evita zonas com folga mínima) ou **Rota de fuga** (sair da zona atual).
4. No celular: ligue o **Detecção de queda** e simule uma queda
   (queda livre + impacto) — o app aguenta 10 s para "Estou bem" e, se não
   responder, aciona o SOS.

Teste automatizado: `npm test` = verificador de i18n (chaves × 3 idiomas)
+ conversão INMET/CEMADEN com respostas reais capturadas (`test/fixtures/`)
+ verificações em jsdom (alertas oficiais, alerta ≤ 1 km, rotas, SOS, queda,
simulação com/sem DEMO, troca de idioma/país/mapa, IDs de UI).

## 🌍 Internacionalização (novo)

- **3 idiomas**: Português (Brasil), English, Español — interface completa, toasts,
  registro de eventos, falha (TTS) e busca de endereços, com seletor em
  *⚙️ Ajustes → Idioma* (detecção automática pelo navegador, persistida).
- **11 perfis de país** com **números de emergência locais** e **fontes oficiais
  governamentais** (polícia, defesa civil, bombeiros, meteorologia):
  🇧🇷 190/192/193/199 · 🇵🇹 112 · 🇺🇸🇨🇦 911 · 🇲🇽 911 · 🇪🇸 112 · 🇫🇷 17/18/115/112 ·
  🇩🇪 110/112 · 🇬🇧 999/112 · 🇯🇵 110/119 · 🇦🇺 000/112 · 🇮🇳 112.
  Ao trocar o país, o centro do mapa migra para a capital (alertas oficiais ao vivo são do Brasil).
- **Mapa local** (⚙️ Ajustes → Estilo): **Rua** (OpenStreetMap), **Satélite**
  (Esri World Imagery) e **Terreno** (Esri Topo), com cadeia automática de
  fallback entre provedores.
- **Câmeras públicas**: importe GeoJSON de câmeras oficiais (Point com
  `properties.name`/`properties.url`) — referência: projeto
  [OSIRIS](https://osirisai.live) (17 mil+ câmeras públicas do mundo).

## Funcionalidades

| Recurso | Status |
|---|---|
| Localização GPS/wi-fi/sinal de celular com precisão ±m | ✅ |
| Mapa de zonas: enchente, deslizamento, clima severo, alto risco, acidente | ✅ (oficial ao vivo no Brasil) |
| Alerta a ≤ 1.000 m: som + fala + vibração + mensagem na tela | ✅ |
| Histerese de saída em 1.250 m (evita alerta piscando) | ✅ |
| Rota segura (folga 300 m / 1.000 m) e rota de fuga | ✅ |
| SOS com emergência local (por país), WhatsApp, Google Maps, cópia | ✅ |
| Detecção de queda (acelerômetro, 10 s para responder) | ✅ |
| Reportar acidente no ponto atual | ✅ |
| Alertas oficiais INMET + CEMADEN automáticos (Brasil todo) | ✅ |
| Importar zonas em GeoJSON | ✅ |
| 3 idiomas (pt/en/es) + 11 países com fontes oficiais | ✅ |
| Mapa local: rua / satélite / terreno | ✅ |
| Câmeras públicas via GeoJSON (padrão OSIRIS) | ✅ |
| Modo simulação de aproximação | ✅ |
| Registro de eventos (log) e ajustes persistidos | ✅ |

## Arquitetura

```
index.html        → estrutura e overlays (alerta, queda, SOS, ajustes)
css/styles.css    → tema escuro mobile-first, alto contraste
js/i18n.js        → dicionário pt/en/es + tradução do DOM
js/countries.js   → perfis de país: emergências, fontes oficiais, centros
js/geo.js         → haversine, polígonos, distâncias até a borda
js/zones.js       → tipos de zona + zonas demo (só simulação) + importação GeoJSON
js/official.js    → fontes oficiais INMET/CEMADEN: busca + conversão p/ zonas
api/alertas.js    → proxy serverless (Vercel) p/ o CEMADEN (sem CORS) + cache
js/alerts.js      → sirene (WebAudio), fala (SpeechSynthesis), vibração
js/routing.js     → Nominatim (busca) + OSRM (rotas) + avaliação de folga
js/fall.js        → detecção de queda (queda livre + impacto)
js/app.js         → orquestração: localização → proximidade → alerta → rota
vendor/leaflet/   → Leaflet local (sem CDN)
test/i18n-check.mjs → consistência das chaves de tradução
test/smoke.mjs    → teste de fumaça em jsdom
docs/PROMPT-MELHORADO.md → engenharia de prompt deste projeto
```

## 🏛️ Dados oficiais reais (Brasil)

Ao abrir (país = Brasil), o app baixa automaticamente os alertas vigentes —
sem chave de API e sem enviar sua localização (baixa a lista nacional e
filtra no aparelho). Atualiza a cada 15 min e em *Ajustes → Alertas oficiais*;
sem conexão, mantém o último conjunto salvo e avisa a data.

| Fonte | O que entra no mapa | Endpoint público |
|---|---|---|
| **INMET** | Avisos meteorológicos vigentes e futuros (tempestade, chuvas intensas, onda de calor…) com **polígono real**, severidade, riscos, instruções e validade | `apiprevmet3.inmet.gov.br/avisos/ativos` (CORS aberto; feed CAP/RSS em domínio público, citando a fonte) |
| **CEMADEN** | Alertas vigentes de **risco hidrológico** (enchente) e **movimentos de massa** (deslizamento) por município, com nível (Moderado/Alto/Muito Alto) | `painelalertas.cemaden.gov.br/wsAlertas2` (sem CORS → via proxy `api/alertas.js` na Vercel) |

- Cada zona oficial mostra **fonte, emissão/atualização e validade** no popup.
  Aviso futuro/expirado aparece no mapa, mas **não dispara** o alerta de 1 km.
- O CEMADEN não publica o polígono da área de risco neste feed: o círculo no
  mapa é só referência visual ao redor do ponto do município — **não é o
  limite da área de risco** (o popup avisa).
- **Defesa Civil Nacional** não tem feed público de alertas vigentes legível
  por máquina sem cadastro de órgão (Idap é para órgãos emissores; S2iD/dados
  abertos traz reconhecimentos de emergência, não alertas com geometria).
  Cadastre-se também nos canais dela: **SMS com seu CEP para 40199**,
  WhatsApp (61) 2034-4611 e Defesa Civil Alerta (Cell Broadcast).
- Rodando local sem Vercel (`npm start`), o proxy não existe: o app busca o
  INMET direto e informa que o CEMADEN está indisponível nesse modo.
- Cobertura é a das fontes: município sem alerta vigente **não** significa
  ausência de risco. Zonas fixas de risco (setorização SGB/CPRM etc.) ainda
  entram via importação GeoJSON em *Ajustes → Importar zonas*.

## ⚠️ Dados e limitações (leia)

- **As zonas marcadas "(DEMO)" são sintéticas e só aparecem no modo
  simulação**, geradas ao redor da sua posição para demonstrar o alerta.
  **Não descrevem lugares reais.** Fora da simulação, só zonas oficiais,
  importadas ou reportadas por você.
- Este app **não inventa** áreas de crime/risco: sem dado oficial, nenhuma
  zona é criada. Cada zona exibe a fonte.
- Rotas/buscas usam APIs **públicas** (OSRM/Nominatim) com limite de uso —
  troque por provedor próprio em produção.
- Sua localização **não sai do aparelho** (sem backend, sem rastreamento).
- Em caso de emergência real, ligue **190 / 192 / 193 / 199** — o app é um
  complemento, não substitui o serviço de emergência.
