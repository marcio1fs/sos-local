# Engenharia de Prompt — "SOS Local"

Este documento contém (1) o **prompt original** analisado, (2) a **versão melhorada**
pronta para uso e (3) as **sugestões de melhoria** explicadas.

---

## 1. Prompt original (analisado)

> "crie um app para mim para ajudar pessoas em locais de risco como enchentes,
> deslizamento de encostas, acidentes com localização por cinal de celular detecção
> de queda de idoso e tambem mapear ares de risco dominadas pelo crime organizado
> quando o usuario estiver chegando perto 1 km de distancia da zona perigosa o
> aplicativo comesse a emitir um alerta sonoro e apareça a mensagem na tela zona
> de risco por favor se afaste ou mude de rota e que o app sugira uma nova rota"

**Pontos fortes do original (mantidos na versão melhorada):**
- Exige mensagem exata na tela ("zona de risco por favor se afaste ou mude de rota");
- Regra numérica concreta (alerta a **1 km**);
- Pede as três saídas do alerta: **som + mensagem + nova rota**;
- Lista os quatro cenários de risco (enchente, deslizamento, acidentes, crime);
- Inclui um caso de uso humano importante e raro em prompts: **queda de idoso**.

**Fraquezas:** ver seção 3.

---

## 2. Prompt MELHORADO (pronto para colar em qualquer agente de IA)

```text
PAPEL
Você é engenheiro(a) full-stack sênior com experiência em geolocalização, PWA,
apps de segurança pública e acessibilidade. Escreve código de produção,
explica decisões e testa o que entrega.

OBJETIVO
Construir o "SOS Local": aplicativo web progressivo (PWA), em português do Brasil,
que ajude pessoas em situações de risco — enchentes, deslizamentos de encosta,
acidentes e áreas de violência — oferecendo localização confiável, alerta sonoro
de proximidade, rota de fuga e detecção de queda de idoso.

USUÁRIO-ALVO
Moradores de áreas de risco, motoristas em trânsito, idosos e seus cuidadores.
Uso sob estresse, com uma mão, em tela pequena, possivelmente com sinal ruim.

FUNCIONALIDADES (com prioridade e critérios de aceite)

P0 — Localização confiável
- Usar Geolocation API (GPS; quando indisponível, o próprio navegador usa
  wifi/sinal de celular). Exibir sempre a precisão (±m) e a fonte estimada
  (GPS / wi-fi / sinal de celular).
- Botão SOS: mostra coordenadas + precisão, compartilha via Web Share/WhatsApp,
  copia, abre no Google Maps e dispara ligações rápidas 190 (Polícia),
  192 (SAMU), 193 (Bombeiros), 199 (Defesa Civil).
- Aceite: com GPS negado ou sem sinal, o app continua utilizável (centro padrão
  + aviso claro), sem telas em branco.

P0 — Mapa de zonas de risco
- Camadas por tipo: enchente 🌊, deslizamento ⛰️, zona de alto risco 🚨,
  acidente 🚗; filtro por camada; cores e rótulos distintos.
- Os dados NUNCA podem ser inventados: cada zona exibe fonte e data.
  Nesta primeira versão, usar zonas de demonstração claramente marcadas "(DEMO)"
  + importação de GeoJSON para dados oficiais (defesa civil, IPP/ISP, relatos
  verificados). Banner permanente avisando que são dados demonstrativos.
- Aceite: usuário consegue ligar/desligar cada camada e ver a contagem de zonas.

P0 — Alerta de proximidade a 1 km
- Ao entrar a ≤ 1.000 m (medido até a borda do polígono, não do centro):
  (a) sirene/áudio em loop; (b) vibração; (c) fala "Zona de risco. Por favor,
  se afaste ou mude de rota."; (d) mensagem em tela cheia exatamente:
  "ZONA DE RISCO — Por favor, se afaste ou mude de rota."
- Histerese: só encerrar o alerta ao ultrapassar 1.250 m (evita flicker).
- Áudio só após gesto do usuário (política de autoplay) + botão silenciar 30 s.
- Aceite: teste automatizado simulando aproximação comprova disparo a 1.000 m
  e encerramento a 1.250 m.

P0 — Sugestão de nova rota
- Com destino definido: rota que evita TODAS as zonas ativas com folga mínima
  (≥ 300 m para enchente/deslizamento/acidente; ≥ 1.000 m para zona de alto risco),
  tentando até 3 rotas com pontos de desvio e escolhendo a mais segura.
- Sem destino (dentro do alerta): "rota de fuga" — sai da zona em direção oposta.
- Mostrar badge "ROTA SEGURA" / "ATENÇÃO", distância, tempo e folga mínima.
- Aceite: rota desenhada no mapa e log do motivo da escolha.

P1 — Detecção de queda de idoso
- Acelerômetro (DeviceMotion): queda livre (< limiar g) + impacto (pico > limiar)
  em até 1,5 s = queda. Limiares configuráveis (alta/média/baixa sensibilidade).
- Ao detectar: contagem regressiva de 10 s na tela com "Estou bem" e
  "Socorro agora"; ao expirar, aciona o fluxo SOS (som + coordenadas).
- Pedir permissão de movimento em gesto do usuário (iOS 13+); desligar quando
  ausente; explicar no app como usar (no bolso/cesto do carrinho).
- Aceite: com aparelho compatível, simulação do padrão de aceleração dispara
  a contagem; "Estou bem" cancela.

P1 — Reportar acidente
- Botão que registra acidente no ponto atual com carimbo de tempo (local, com
  nota de que exige backend para compartilhar entre usuários).

P2 — Modo simulação de aproximação (para demonstrar o alerta sem sair de casa),
importação/restauração de GeoJSON, registro de eventos (log), ajustes persistidos.

REQUISITOS NÃO FUNCIONAIS
- Mobile-first, alto contraste, alvos de toque ≥ 44 px, tema escuro, safe-areas.
- Funciona em HTTPS (geolocalização e sensores exigem).
- Privacidade (LGPD): localização NUNCA sai do aparelho nesta versão; sem
  rastreamento, sem cookies de terceiros, sem analytics.
- Idioma pt-BR; textos curtos; tom calmo (não induzir pânico).

STACK (definida, não negociável nesta fase)
- HTML/CSS/JS puro + Leaflet (mapa), servido como site estático.
- Rotas: OSRM público; busca: Nominatim (OpenStreetMap) — com nota de que
  produção exige provedor próprio e tratamento de falha/offline.
- Testes: smoke test em jsdom cobrindo alerta, rotas, SOS e queda.

FORA DE ESCOPO (não fazer)
- Não inventar/nomear bairros ou áreas reais como "dominadas pelo crime
  organizado" sem fonte verificável — isso coloca vidas em risco.
- Sem login, conta, backend ou compartilhamento entre usuários nesta fase.
- Sem enviar coordenadas a nenhum servidor.

ENTREGÁVEIS
1. Código-fonte completo e organizado; 2. preview executável; 3. README com
como rodar/testar; 4. teste automatizado passando; 5. resumo das decisões e
limitações conhecidas.

CRITÉRIOS DE ACEITE GERAIS
- Alerta dispara exatamente a ≤ 1.000 m e some a > 1.250 m (testado).
- App permanece funcional com permissão de localização negada.
- Nenhum erro de console no fluxo principal; 100% dos testes passando.
- Todos os dados de risco exibidos têm fonte visível.
```

---

## 3. Sugestões de melhoria (por que o original foi reescrito assim)

| # | Problema no prompt original | Como foi corrigido |
|---|---|---|
| 1 | **Sem papel nem público-alvo.** O modelo escolhe qualquer arquitetura e tom. | Seção PAPEL + USUÁRIO-ALVO (uso sob estresse, uma mão, sinal ruim) — isso sozinho muda decisões de UI. |
| 2 | **Sem priorização.** Quatro features complexas no mesmo nível → MVP infinito ou entrega rasa. | Prioridades **P0/P1/P2** com o que é obrigatório vs. opcional. |
| 3 | **"Localização por sinal de celular" é ambíguo.** Não existe API de "sinal de celular" isolada em navegador. | Especificado: Geolocation API com fallback automático wi-fi/celular + exibir precisão ±m e fonte estimada. |
| 4 | **Fonte dos dados de risco não definida.** O maior risco do projeto: um app que *inventa* zonas de crime pode mandar alguém para uma área pior ou difamar um bairro. | Regra "nunca inventar": dados demo marcados "(DEMO)", importação de GeoJSON oficial, fonte/data visíveis, banner de aviso. |
| 5 | **"Área dominada pelo crime organizado" sem critério.** | Renomeada para "zona de alto risco" com obrigatoriedade de fonte verificável; produção: IPP/ISP, relatos oficiais. |
| 6 | **1 km sem definição técnica.** Do centro ou da borda? E quando sair do raio? | Distância até a **borda do polígono** + **histerese** (entra ≤ 1.000 m, sai > 1.250 m) — evita alerta piscando. |
| 7 | **Alerta sem UX.** Som sozinho é bloqueado por navegador (autoplay) e não serve a surdos/ouvindo música. | Áudio após gesto + vibração + fala (TTS) + mensagem visual + silenciar 30 s. |
| 8 | **"Sugira uma nova rota" sem critério de segurança.** Qual rota é "segura"? E se não houver destino? | Folga mínima por tipo de risco (300 m / 1.000 m), até 3 tentativas com desvio, e **rota de fuga** para o caso sem destino. |
| 9 | **Queda de idoso sem parâmetros.** O que conta como queda? E o iOS que exige permissão? | Algoritmo explícito (queda livre + impacto ≤ 1,5 s), limiares configuráveis, permissão em gesto, contagem de 10 s com "Estou bem". |
| 10 | **Sem privacidade/LGPD.** App que pega localização de idoso é dado sensível. | Cláusula: localização não sai do aparelho, sem rastreamento; alinhado à LGPD. |
| 11 | **Sem critérios de aceite.** "Criar um app" não é verificável. | Critérios mensuráveis (≤ 1.000 m, > 1.250 m, testes 100%) que viram teste automatizado. |
| 12 | **Sem stack.** Cada execução gera um projeto diferente e não rodável. | Stack fixa (PWA + Leaflet + OSRM/Nominatim) e entregáveis definidos. |
| 13 | **Sem cenário de teste.** Difícil validar sem sair andando. | **Modo simulação de aproximação** — demonstra o alerta sentado (também vira demo para stakeholders). |
| 14 | **Detalhes brasileiros ausentes.** | Emergências 190/192/193/199, pt-BR, moeda de contexto local. |
| 15 | **Risco legal/responsabilidade não endereçado.** | Fora de escopo explícito + exibição de fonte/datas + nota de limitações no README. |

**Dica geral de engenharia de prompt:** quanto mais o prompt responder
*(para quem, com que dados, o que conta como sucesso, o que é proibido)*,
menos o modelo precisa inventar — e no tema segurança, **invenção é falha**.
Detalhes numéricos (1 km, mensagem exata) são ouro; mantenha-os sempre.

---

*Prompt original preservado na seção 1 para rastreabilidade.*
