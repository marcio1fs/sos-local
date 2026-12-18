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

Teste automatizado: `npm test` = verificador de i18n (216 chaves × 3 idiomas)
+ **22 verificações em jsdom** (alerta ≤ 1 km, rotas, SOS, queda, simulação,
troca de idioma/país/mapa, IDs de UI).

## 🌍 Internacionalização (novo)

- **3 idiomas**: Português (Brasil), English, Español — interface completa, toasts,
  registro de eventos, falha (TTS) e busca de endereços, com seletor em
  *⚙️ Ajustes → Idioma* (detecção automática pelo navegador, persistida).
- **11 perfis de país** com **números de emergência locais** e **fontes oficiais
  governamentais** (polícia, defesa civil, bombeiros, meteorologia):
  🇧🇷 190/192/193/199 · 🇵🇹 112 · 🇺🇸🇨🇦 911 · 🇲🇽 911 · 🇪🇸 112 · 🇫🇷 17/18/115/112 ·
  🇩🇪 110/112 · 🇬🇧 999/112 · 🇯🇵 110/119 · 🇦🇺 000/112 · 🇮🇳 112.
  Ao trocar o país, o centro do mapa e as zonas demo migram para a capital.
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
| Mapa de zonas: enchente, deslizamento, alto risco, acidente | ✅ (dados demo) |
| Alerta a ≤ 1.000 m: som + fala + vibração + mensagem na tela | ✅ |
| Histerese de saída em 1.250 m (evita alerta piscando) | ✅ |
| Rota segura (folga 300 m / 1.000 m) e rota de fuga | ✅ |
| SOS com emergência local (por país), WhatsApp, Google Maps, cópia | ✅ |
| Detecção de queda (acelerômetro, 10 s para responder) | ✅ |
| Reportar acidente no ponto atual | ✅ |
| Importar zonas oficiais em GeoJSON | ✅ |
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
js/zones.js       → tipos de zona + zonas demo + importação GeoJSON
js/alerts.js      → sirene (WebAudio), fala (SpeechSynthesis), vibração
js/routing.js     → Nominatim (busca) + OSRM (rotas) + avaliação de folga
js/fall.js        → detecção de queda (queda livre + impacto)
js/app.js         → orquestração: localização → proximidade → alerta → rota
vendor/leaflet/   → Leaflet local (sem CDN)
test/i18n-check.mjs → consistência das chaves de tradução
test/smoke.mjs    → teste de fumaça em jsdom
docs/PROMPT-MELHORADO.md → engenharia de prompt deste projeto
```

## ⚠️ Dados e limitações (leia)

- **As zonas marcadas "(DEMO)" são sintéticas**, geradas ao redor da sua posição
  apenas para demonstrar o funcionamento. **Não descrevem lugares reais.**
- Este app **não inventa** áreas de crime: em produção, importe dados oficiais
  (defesa civil, IPP/ISP, relatos verificados) via GeoJSON em *Cuidados →
  Importar GeoJSON*. Cada zona exibe a fonte.
- Rotas/buscas usam APIs **públicas** (OSRM/Nominatim) com limite de uso —
  troque por provedor próprio em produção.
- Sua localização **não sai do aparelho** (sem backend, sem rastreamento).
- Em caso de emergência real, ligue **190 / 192 / 193 / 199** — o app é um
  complemento, não substitui o serviço de emergência.
