---
id: SPEC-0025
title: "Indicador da toolbar confiável: ícones no manifesto, estado padrão e contagem única"
tier: full
type: fix
user_facing: true
status: implemented
created: 2026-11-26
parent: SPEC-0023
depends_on: [SPEC-0024]
consumes_contract: []
contract_version: 2
touches:
  - wxt.config.ts
  - public/icon/**
  - entrypoints/background/action-indicator.ts
  - entrypoints/background/index.ts
  - src/core/service.ts
  - tests/unit/**
  - tests/integration/**
  - e2e/**
adrs: [ADR-0001, ADR-0002, ADR-0009, ADR-0010]
external: []
size: S
approved_by: Thomas Ravache
approved_at: 2026-11-27
---

# SPEC-0025 — Indicador da toolbar confiável: ícones no manifesto, estado padrão e contagem única

## 1. Visão Geral
A SPEC-0022 entregou o indicador da toolbar: ícone colorido com badge quando a aba tem vídeo, cinza quando não tem. Na prática o ícone ClipDrop não aparece até a extensão chamar `setIcon` para a aba. O badge pode mostrar um número diferente do que o popup lista, e pode ficar com uma contagem antiga depois de uma navegação. Esta spec corrige o indicador para que o ícone e o número batam sempre com o popup.

## 2. Motivação & Escopo
**Motivação:** o dono relatou bugs "na parte do ícone" (2026-11-26). Achados confirmados na revisão e no build (`.output/chrome-mv3-{local,public}/manifest.json`):

| # | Defeito | Onde |
|---|---|---|
| I1 | O manifesto não declara `icons` nem `action.default_icon`. Os PNGs em `public/icon/icon-16.png` não seguem o padrão de nome que o WXT detecta, então `chrome://extensions` e a toolbar mostram o ícone genérico do Chrome | `wxt.config.ts` (`buildManifest`) |
| I2 | Nenhum estado padrão global: o ícone cinza só é aplicado por aba. Abas novas, páginas `chrome://` e abas abertas antes da instalação ficam com o ícone genérico. O Chrome também apaga o ícone e o badge da aba a cada navegação | `entrypoints/background/action-indicator.ts:39,74` |
| I3 | Duas fontes de contagem: ao abrir o popup, o badge recebe a lista combinada (DOM + rede); cada resposta de rede e cada troca de aba sobrescrevem com só a rede. Um vídeo achado só no DOM mostra "1" e depois some | `entrypoints/background/index.ts:139,179,249` |
| I4 | A cadeia assíncrona de `onResponseStarted` não é ordenada com a limpeza da navegação. Uma resposta da página anterior que termina depois pinta a contagem antiga na página nova | `entrypoints/background/index.ts:125-159` |
| I5 | O tooltip vem do `<title>ClipDrop</title>` do popup, não de `__MSG_extName__`: não é traduzido e não mostra " (local)" | `entrypoints/popup/index.html:6` → `action.default_title` |
| I6 | Erros das APIs de `action` são engolidos sem log, contra o §8 da SPEC-0022 | `entrypoints/background/action-indicator.ts:43-90` |
| I7 | Texto branco sobre o badge `#6366F1` dá cerca de 4,47:1, abaixo do 4,5:1 prometido no §5 da SPEC-0022 | `action-indicator.ts` (cor do badge) |
| I8 | Os testes UT-01 e UT-02 da SPEC-0022 não verificam qual conjunto de ícones é usado, e nenhum teste verifica o manifesto ou os PNGs | `tests/unit/action-indicator.test.ts` |

**Objetivos (dentro do escopo):**
- I1: `buildManifest` declara `icons` (conjunto ativo, 16/32/48/128) e `action.default_icon` (conjunto cinza) nos dois flavors, apontando para os PNGs que já existem em `public/icon/`.
- I2: no `runtime.onStartup`, no `runtime.onInstalled` e na carga do service worker, o estado global (sem `tabId`) fica cinza e sem badge. Depois de cada página carregada (`tabs.onUpdated` com `status: 'complete'`), o estado da aba é reaplicado.
- I3: uma fonte só: `service.cardCount(tabId)` = número de cartões que o popup mostraria, calculado com a mesma combinação e o mesmo agrupamento do popup (`mergeCandidates` → `hideRedundantCandidates` → `groupCandidates`), sobre a lista de rede e o último resultado de DOM da aba. Todo ponto que atualiza o badge usa essa contagem.
- I4: cada aba tem uma geração, incrementada quando a lista é apagada por navegação (a regra de troca de documento da SPEC-0024). Uma atualização que começou em uma geração anterior é descartada. Atualizações da mesma aba são serializadas.
- I5: `action.default_title` = `__MSG_extName__`, com " (local)" no build local, que já vem dos `_locales`.
- I6: toda falha de `setIcon`, `setBadgeText` ou `setBadgeBackgroundColor`, exceto "aba não existe", vira `action.update_failed` no diagnóstico, sem URL.
- I7: cor do badge `#4F46E5` com texto `#FFFFFF`, contraste de cerca de 6,3:1.
- I8: os testes verificam o caminho dos ícones, o manifesto gerado e a existência dos PNGs.

**Não-objetivos (fora do escopo):**
- Redesenhar os ícones ou alinhar ao mockup do Stitch: spec separada, por decisão do dono (2026-11-26). Isso inclui o contraste do ícone cinza na toolbar escura do Chrome (cerca de 3,3:1), que depende do desenho.
- Ícones diferentes por flavor: o tooltip com " (local)" já distingue os builds.
- SPA (troca de URL sem recarregar): o badge segue a lista de rede, que a SPEC-0024 mantém nesse caso.

## 3. Dependências
- **Implementações necessárias:** SPEC-0024 — a regra de troca de documento (`replacesDocument`), a revisão da lista e o agrupamento por `groupKey` são a base da geração (I4) e da contagem (I3)
- **Contratos consumidos:** N/A — a dependência é de implementação (mesmos arquivos do background)
- **Pré-requisitos externos:** N/A — `tabs.onUpdated` com `status` não exige a permissão `tabs`; os PNGs já existem

## 4. Decisão Arquitetural
**Contexto:** projeto existente. O indicador fica em `entrypoints/background/action-indicator.ts` atrás da porta `ActionPort` (SPEC-0022). A combinação e o agrupamento de candidatos ficam em `src/core/candidates.ts` e `src/core/service.ts`, e o popup os consome pela resposta do `detect`. Referências: `createActionIndicator` (contrato da SPEC-0022) e `buildManifest` em `wxt.config.ts` (que já monta permissões por flavor).

**Decisão:**
1. `ActionIndicator` ganha `setDefault()` (estado global) e passa a receber a geração: `updateForTab(tabId, count, generation)`. O próprio indicador descarta gerações antigas e serializa por aba.
2. `createDetectService` expõe `cardCount(tabId)`, que reaproveita a função de combinação usada pelo `detect` e guarda o último resultado de DOM por aba em memória. Se o service worker for reiniciado, a contagem cai para só a rede até o próximo `detect`.
3. Os ícones entram no manifesto por `buildManifest`, sem renomear arquivos, porque a SPEC-0022 e os testes citam os caminhos atuais.

**Justificativa:** mantém o indicador como adaptador fino (ADR-0001) e põe a regra de contagem no core, onde é testável. O popup e o badge passam a usar o mesmo cálculo, sem duplicar lógica.

**Desvio do padrão existente:** nenhum. O contrato `ActionIndicator` da SPEC-0022 muda (assinatura nova de `updateForTab` e `setDefault`). É interno ao background, e o CT-01 da SPEC-0022 é atualizado por esta spec.

**Alternativas descartadas:**
- *Renomear os PNGs para o padrão que o WXT detecta sozinho:* resolve o I1, mas não o ícone padrão cinza da toolbar (`default_icon`), e quebra caminhos já citados.
- *Badge com só a contagem da rede:* simples, mas diverge do popup sempre que o vídeo vem só do DOM (o I3).

**ADRs:** ADR-0001, ADR-0002, ADR-0009, ADR-0010

## 5. Requisitos Não-Funcionais
- **Desempenho e escala:** no máximo uma atualização de `action` em andamento por aba; atualizações antigas são descartadas sem chamar a API. Verificado em UT-04.
- **Segurança:** N/A — ícones locais, sem rede; nenhuma entrada externa nova.
- **Privacidade e dados pessoais:** o log `action.update_failed` tem só `tabId` e o nome do erro (UT-06).
- **Disponibilidade e resiliência:** API de `action` ausente ou parcial continua tolerada, como no UT-03 da SPEC-0022 (CH-01).
- **Acessibilidade (UI):** contraste do badge ≥ 4,5:1, calculado em UT-07; tooltip traduzido (UT-08).
- **Custo:** N/A — extensão local.

## 6. Artefato A — Contrato
**Interface:** `entrypoints/background/action-indicator.ts`, `service.cardCount` e manifesto gerado.

```ts
export interface ActionPort {            // igual à SPEC-0022
  setIcon(details: { tabId?: number; path: Record<number, string> }): Promise<void> | void;
  setBadgeText(details: { tabId?: number; text: string }): Promise<void> | void;
  setBadgeBackgroundColor(details: { tabId?: number; color: string }): Promise<void> | void;
  setBadgeTextColor?(details: { tabId?: number; color: string }): Promise<void> | void;
}

export interface ActionIndicator {
  /** Estado global (sem tabId): IDLE_ICONS, badge vazio. */
  setDefault(): Promise<void>;
  /** Aplica o estado da aba se `generation` for a atual dela; serializado por aba. count > 0 → ativo. */
  updateForTab(tabId: number, count: number, generation: number): Promise<void>;
  /** Incrementa a geração da aba e aplica o estado cinza. Devolve a nova geração. */
  resetForTab(tabId: number): Promise<number>;
  /** Geração atual da aba (0 se nunca reiniciada). */
  generationOf(tabId: number): number;
}
export function createActionIndicator(action?: ActionPort, diagnostics?: Pick<Diagnostics, 'log'>): ActionIndicator;
export const BADGE_COLOR = '#4F46E5';
export const BADGE_TEXT_COLOR = '#FFFFFF';

// src/core/service.ts
/** Número de cartões que o popup mostraria para a aba: rede + último DOM, combinados e agrupados como no detect. */
cardCount(tabId: number): Promise<number>;
```

**Manifesto gerado (os dois flavors):**
```json
{
  "icons": { "16": "icon/icon-16.png", "32": "icon/icon-32.png", "48": "icon/icon-48.png", "128": "icon/icon-128.png" },
  "action": {
    "default_title": "__MSG_extName__",
    "default_popup": "popup.html",
    "default_icon": { "16": "icon/icon-idle-16.png", "32": "icon/icon-idle-32.png", "48": "icon/icon-idle-48.png", "128": "icon/icon-idle-128.png" }
  }
}
```

**Ligação no background:** carga do worker, `onStartup` e `onInstalled` → `setDefault()`. Navegação que troca o documento (SPEC-0024: `onResponseStarted` + `replacesDocument`) → `resetForTab`; `onBeforeRequest` de `main_frame` não mexe no indicador (Emenda v2). Candidato novo na rede, `detect`, `resolveHls` concluído (Emenda v2), troca de aba e `tabs.onUpdated` com `status: 'complete'` → `updateForTab(tabId, await service.cardCount(tabId), geração lida antes do await)`. `tabs.onRemoved` → descarta o estado da aba.

**Design:** N/A — usa os ícones e as cores atuais (só a cor do badge escurece).

**Arquivos/módulos afetados:** ver `touches`.

### 6.1 Mapa de Comportamentos
| Cenário | Condição / Entrada | Resultado esperado | Testes |
|---|---|---|---|
| Ícone no manifesto | `pnpm build` nos dois flavors | `icons` e `action.default_icon` declarados; todo PNG citado existe na saída | UT-01, IT-01 |
| Estado padrão global | worker carregado, `onStartup` ou `onInstalled` | `setIcon` sem `tabId` com `IDLE_ICONS`; badge global vazio | UT-02, IT-02 |
| Aba com vídeos | `cardCount = 2` | `ACTIVE_ICONS`, badge "2", cor `#4F46E5` | UT-03 |
| Aba sem vídeos | `cardCount = 0` | `IDLE_ICONS`, badge vazio | UT-03 |
| Reaplicar após carregar | `tabs.onUpdated` com `status: 'complete'` em uma aba com 1 cartão | ícone ativo e badge "1" reaplicados | IT-02 |
| Contagem única | vídeo só no DOM (rede vazia), seguido de troca de aba e volta | o badge mostra "1" o tempo todo | UT-05, IT-03 |
| Fontes redundantes | 3 candidatos de rede que o popup agrupa em 1 cartão | badge "1" | UT-05 |
| Resposta atrasada da página anterior | geração 1 → navegação (geração 2) → chega a atualização da geração 1 | descartada; o badge continua vazio | UT-04, IT-04 |
| Tooltip | build `local` e build `public` | `default_title = __MSG_extName__`; o locale local termina em " (local)" | UT-08, IT-01 |
| Falha da API | `setIcon` lança "erro genérico" | log `action.update_failed` com `tabId` e o nome do erro, sem URL | UT-06 |
| Aba fechada | `setIcon` lança "No tab with id" | sem log, sem exceção | UT-06, CH-01 |
| Contraste do badge | `BADGE_COLOR` vs `BADGE_TEXT_COLOR` | razão ≥ 4,5:1 | UT-07 |
| Popup e badge batem | página de fixture com 1 vídeo direto | o badge mostra o mesmo número de cartões do popup | E2E-01 |
| Navegação que não troca o documento | `main_frame` 204/205, `Content-Disposition: attachment` ou só `onBeforeRequest` | badge mantido (geração não muda) | IT-05 |
| HLS resolvido depois | rede com master não resolvido + playlist de variante (badge "2"); `resolveHls` agrupa a variante no master | badge passa a "1", igual ao popup | IT-06 |
| DOM da página anterior | navegação que troca o documento durante um `detect` | o resultado de DOM antigo não entra na contagem da página nova | UT-09 |

## 7. Artefato B — Plano de Testes (TDD)

### 7.1 Testes de Caracterização
- **CH-01** — Dado o indicador atual sem `ActionPort`, ou com métodos que lançam "No tab with id", quando atualizado, então não lança exceção (fixa o UT-03 da SPEC-0022). (guarda: passa antes da mudança)

### 7.2 Testes Unitários
- **UT-01** — Dado `buildManifest('local')` e `buildManifest('public')`, então ambos têm `icons` com os caminhos ativos 16/32/48/128 e `action.default_icon` com os caminhos cinza, e cada caminho existe em `public/`.
- **UT-02** — Dado o indicador, quando `setDefault()` roda, então chama `setIcon({ path: IDLE_ICONS })` e `setBadgeText({ text: '' })` sem `tabId`.
- **UT-03** — Dados `updateForTab(7, 2, 0)` e `updateForTab(7, 0, 0)`, então o primeiro usa exatamente `ACTIVE_ICONS`, o badge "2" e `#4F46E5`, e o segundo usa exatamente `IDLE_ICONS` e o badge vazio.
- **UT-04** — Dado `resetForTab(7)`, que leva a geração a 1, quando chega `updateForTab(7, 3, 0)`, então nenhuma API é chamada; e duas atualizações simultâneas da mesma aba rodam em sequência, ficando a última.
- **UT-05** — Dado `service.cardCount` com 1 candidato só do DOM e a rede vazia, então devolve 1; com 3 candidatos de rede que `groupCandidates` reúne em 1 cartão, devolve 1; com dois masters de `groupKey` diferentes, devolve 2.
- **UT-06** — Dado `setIcon` que lança `Error('boom')`, então o diagnóstico recebe `action.update_failed` com `{ tabId, reason: 'Error' }` e nenhuma URL; e com "No tab with id: 7", nada é registrado.
- **UT-07** — Dadas `BADGE_COLOR` e `BADGE_TEXT_COLOR`, quando se calcula a razão de contraste WCAG, então ela é ≥ 4,5.
- **UT-08** — Dado `buildManifest(flavor)`, então `action.default_title` é `__MSG_extName__` nos dois flavors.
- **UT-09** — Dado um `detect` em andamento cuja aba sofre `clearNetwork` (troca de documento) antes do fim da coleta, quando a coleta termina, então o resultado de DOM não é guardado e `cardCount` da aba devolve 0.

### 7.3 Testes de Integração
- **IT-01** — `pnpm build` (fixture `build-artifacts`): os dois manifestos de `.output/` têm `icons`, `action.default_icon` e `default_title = __MSG_extName__`; todo PNG citado existe; `_locales/*/messages.json` do local termina em " (local)".
- **IT-02** — Background com `fakeBrowser`: na carga, `setDefault` é chamado; `tabs.onUpdated` com `status: 'complete'` para uma aba com candidatos reaplica o ícone ativo e o badge.
- **IT-03** — `detect` com 1 vídeo só do DOM põe o badge em "1"; um `tabs.onActivated` para outra aba e a volta mantêm "1".
- **IT-04** — Uma resposta de rede da página anterior que termina depois da navegação (o `tabs.get` resolve depois da limpeza) não altera o badge da página nova.
- **IT-05** — Com badge "1" numa aba, `onBeforeRequest` de `main_frame` sem resposta, `onResponseStarted` de `main_frame` 204 e 200 com `Content-Disposition: attachment` mantêm o badge "1" e a geração; 200 `text/html` apaga o badge.
- **IT-06** — A rede da aba tem um master HLS não resolvido e uma playlist de variante (badge "2"); depois de `resolveHls` do master, o badge passa a "1", o mesmo número de cartões que o popup mostra.

### 7.4 Testes de Contrato
- **CT-01** — `createActionIndicator` cumpre o contrato da seção 6 (`setDefault`, `updateForTab` com geração, `resetForTab`, `generationOf`) com um `ActionPort` no formato do Chrome; atualiza `tests/unit/action-contract.test.ts` da SPEC-0022.

### 7.5 Testes E2E
- **E2E-01** — [jornada: baixar-video-direto] Com a extensão carregada, o usuário abre a página de fixture com um `<video src>` direto e abre o popup, que lista 1 cartão. O texto do badge da aba (lido por `chrome.action.getBadgeText` no service worker) é "1"; depois de navegar para uma página sem vídeo, é "". Atualiza `e2e/journeys/clipdrop-branding.spec.ts`.

### 7.6 Outros
- N/A — o contraste é coberto por UT-07.

**Dublês e dados de teste:** `ActionPort` gravador (registra cada chamada); `fakeBrowser` do WXT; diagnóstico falso que acumula entradas; fixtures `e2e/fixtures/pages` existentes.

**Ambiente de execução:** Vitest local e no CI; IT-01 roda o build real; E2E com Playwright e a extensão carregada nos dois flavors.

## 8. Plano de Rollout
- **Estratégia:** deploy direto, na mesma release candidate da SPEC-0024 (`0.1.0-rc.10`), pelo pipeline.
- **Dados/schema:** N/A — estado só em memória do service worker.
- **Compatibilidade:** manifesto MV3 com `minimum_chrome_version: 116`; `icons` e `default_icon` são suportados.
- **Observabilidade:** log novo `action.update_failed`, no "Copiar diagnóstico".
- **Rollback:** reverter o merge e publicar a `0.1.0-rc.9`; o dono decide.
- **Etapas de migração/coexistência:** N/A.

## 9. Questões em Aberto
- [x] Alinhar o ícone e o popup ao mockup do Stitch entra aqui? — Não: só os bugs do ícone agora; o alinhamento vira spec separada (Thomas Ravache, 2026-11-26)

## 10. Aprovação (H1)
Registrada no frontmatter (`approved_by`, `approved_at`) somente depois que o humano responder "Aprovado". O arquiteto nunca aprova a própria spec.

## 11. Checklist de Implementação
**Fase 0: Caracterização**
- [x] CH-01 escrito com a tag `SPEC-0025:CH-01`, passando no código atual, commitado antes de qualquer mudança

**Fase 1: Manifesto e estado padrão (I1, I2, I5)**
- [x] Red: UT-01, UT-02, UT-08, IT-01, IT-02 falhando pelo motivo certo
- [x] Green: `icons`, `action.default_icon` e `default_title` em `buildManifest`; `setDefault()` na carga do worker, em `onStartup` e em `onInstalled`; reaplicação em `tabs.onUpdated` com `status: 'complete'`

**Fase 2: Contagem e geração (I3, I4)**
- [x] Red: UT-03, UT-04, UT-05, IT-03, IT-04, CT-01 falhando pelo motivo certo
- [x] Green: `service.cardCount`, geração por aba e serialização no indicador; todos os pontos de atualização usam `cardCount`

**Fase 3: Diagnóstico e contraste (I6, I7)**
- [x] Red: UT-06, UT-07 falhando pelo motivo certo
- [x] Green: log `action.update_failed`; `BADGE_COLOR = #4F46E5`
- [x] Validar: build + suíte completa + arquitetura (G2/G3)

**Fase 4: Jornada E2E**
- [x] Red: E2E-01 (badge igual ao popup) falhando pelo motivo certo
- [x] Green: E2E-01 passando localmente nos dois flavors

**Fase final: Integração, entrega e documentação**
- [x] Review independente (G4)
- [x] Integração + CI verde (G5) e aprovação (H2)
- [x] Deploy via pipeline com smoke/E2E no ambiente (G6)
- [x] Relatório de Entrega, docs raiz e CHANGELOG (G7)

## 12. Registro de Gates
| Gate | Status | Evidência | Data |
|---|---|---|---|
| G0 Spec | PASS | validate: 0 erro(s) — 0f94085 | 2026-11-26 |
| G1 Red | PASS | verify G1: PASS; `pnpm test` exit 1 (red: ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[10/11]⎯) — 4281f0a | 2026-12-09 |
| G2 Green | PASS | build exit 0 (✔ Finished in 444 ms); test exit 0 (Duration  80.57s (tests 96%, import 3%, transform 1%)); lint exit 0 (✔ Finished in 233 ms); coverage exit 0 (================================================================================) — 1237a84 | 2026-12-09 |
| G3 Arquitetura | PASS | arch_test exit 0 (✔ no dependency violations found (66 modules, 146 dependencies cruised)) — 1237a84 | 2026-12-09 |
| G4 Review | PASS | verify G1+G4: PASS; revisão: Reviewer independente (2 rodadas): APPROVED @ 1237a84, 0 blocker/0 major; M1, M2 e m2 da 1ª rodada corrigidos (Emenda v2); 2 minors viram pendência — 1237a84 | 2026-12-09 |
| G5 Integração & CI | PASS | build exit 0 (✔ Finished in 444 ms); test exit 0 (Duration  81.36s (tests 96%, import 2%, transform 1%)); test_integration exit 0 (Duration  5.94s (tests 68%, transform 15%, import 13%, setup 3%, worker 1%)); test_e2e exit 0 (84 passed (1.6m)); arch_test exit 0 (✔ no dependency violations found (66 modules, 146 dependencies cruised)); security_scan exit 0 ([90m5:23PM[0m [32mINF[0m [1mno leaks found[0m) — a20e91e | 2026-12-09 |
| H2 Integração aprovada | PASS | aprovado por thomas — h2_policy auto-on-green (2026-10-02) e pedido de merge no chat em 2026-12-11; PR #44 mergeado com CI verde @ ddf9cb3 | 2026-12-11 |
| G6 Deploy | PASS | smoke_test exit 0 (86 passed (1.8m)); nota: release v0.1.0-rc.11 (run 48873602939): verify-version, build, flavor-guard, smoke e github-release ✓; pré-release com os zips public e local; webstore aguardando aprovação do Thomas no environment — 2b22358 | 2026-12-11 |
| G7 Pronto & Docs | PASS | Relatório de Entrega e Definição de Pronto: ok — de39a63 | 2026-12-11 |

### Histórico de reprovações
- G4 FAIL 2026-12-09 — Reviewer independente: CHANGES_REQUESTED @ ae01296 — 2 major (M1 reset em onBeforeRequest; M2 badge não recontado após resolveHls), 3 minor; Emenda v2 — 8dbc259
- G4 PASS 2026-12-09 — depois de 1 reprovação(ões)

## 13. Registro de Impedimentos
| ID | Aberto em | Fase/Gate | Tipo | Descrição | Tentativas | Responsável | Resolução | Fechado em |
|---|---|---|---|---|---|---|---|---|

## 14. Relatório de Entrega

### O que foi entregue
Correção dos oito defeitos do indicador da toolbar (I1–I8): o manifesto declara `icons` e `action.default_icon` nos dois flavors, então o ícone aparece desde a instalação; há um estado padrão global (cinza, sem badge) reaplicado a cada página carregada; o badge usa uma fonte só, `service.cardCount(tabId)`, que dá o mesmo número de cartões do popup, também para vídeos só do DOM e para masters HLS resolvidos; atualizações antigas são descartadas por geração da aba; o tooltip é `__MSG_extName__` (com " (local)"); falhas das APIs de `action` viram `action.update_failed`; o badge passa a `#4F46E5` (contraste ~6,3:1). Publicado em `v0.1.0-rc.11`.

### Como foi feito
`buildManifest` em `wxt.config.ts` (hook `build:manifestGenerated`) declara ícones e título; `createActionIndicator` em `entrypoints/background/action-indicator.ts` ganhou `setDefault`, geração por aba, fila por aba e o log `action.update_failed`; `Service.cardCount` em `src/core/service.ts` reaproveita `mergeCandidates` → `hideRedundantCandidates` → `groupCandidates` do popup. Sem permissões nem dependências novas. TDD: red 4281f0a e da Emenda v2 (40671ed, 4633d38); green 6382d00, 44af638, ae01296; ajustes da revisão 3e122d4 e 1237a84. A Emenda v2 tirou o reinício do indicador do `onBeforeRequest` (só a troca de documento da SPEC-0024 reinicia) e passou a recontar depois do `resolveHls`.

### Prova de Correção
G1 registrou a suíte vermelha pelos motivos certos em 4281f0a (CH-01 passando); a Emenda v2 teve o próprio red (40671ed, 4633d38) antes do green 3e122d4/1237a84. Depois da correção, os mesmos testes passam (G2 @ 1237a84, G5 @ a20e91e e nova execução na `main` @ 6d1f2e1).

### Verificação
| Teste | Comportamento | Resultado | Evidência |
|---|---|---|---|
| CH-01 | indicador sem ActionPort ou com "No tab with id" não lança | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-01 | manifesto com `icons` ativos e `default_icon` cinza; PNGs existem | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-02 | `setDefault` cinza e sem badge, sem tabId | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-03 | conjuntos de ícone, badge e cor `#4F46E5` por contagem | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-04 | geração descarta atualização antiga; fila por aba | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-05 | `cardCount` = cartões do popup (DOM, agrupamento, groupKey) | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-06 | `action.update_failed` sem URL; "No tab" ignorado | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-07 | contraste do badge ≥ 4,5 | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-08 | `default_title` = `__MSG_extName__` | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-09 | DOM descartado quando a aba troca de documento durante o detect | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| IT-01 | build real: manifestos, PNGs e locale "(local)" | PASS | `pnpm test:integration` 358 passed @ 6d1f2e1 |
| IT-02 | estado padrão na carga e reaplicação em `status: complete` | PASS | `pnpm test:integration` 358 passed @ 6d1f2e1 |
| IT-03 | vídeo só do DOM mantém badge "1" ao trocar de aba | PASS | `pnpm test:integration` 358 passed @ 6d1f2e1 |
| IT-04 | resposta da página anterior não pinta a página nova | PASS | `pnpm test:integration` 358 passed @ 6d1f2e1 |
| IT-05 | 204, attachment e onBeforeRequest mantêm o badge; 200 html apaga | PASS | `pnpm test:integration` 358 passed @ 6d1f2e1 |
| IT-06 | badge recontado depois de `resolveHls` (2 → 1) | PASS | `pnpm test:integration` 358 passed @ 6d1f2e1 |
| CT-01 | contrato do indicador com ActionPort no formato do Chrome | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| E2E-01 | badge "1" com 1 cartão no popup; "" depois de navegar | PASS | G6 smoke `pnpm test:e2e` 86 passed @ 34c1aa1; CI release v0.1.0-rc.11 job smoke ✓ |

### Definição de Pronto
- [x] Todos os testes do plano passando e listados na Verificação
- [x] Todo comportamento do Mapa de Comportamentos coberto e verificado
- [x] Suíte completa, arquitetura e CI verdes no resultado integrado (G5)
- [x] Review independente sem achados blocker/major (G4)
- [x] Padrão arquitetural existente mantido, ou desvio coberto por ADR aprovado
- [x] Requisitos não-funcionais medidos com evidência (ou N/A justificado)
- [x] Disponível no ambiente-alvo via pipeline, com smoke/E2E passando no ambiente (G6)
- [x] Observabilidade e rollback prontos conforme o Plano de Rollout
- [x] Documentação raiz e CHANGELOG atualizados (G7)
- [x] Guia de jornadas e mapa do sistema atualizados quando a entrega muda uma jornada ou um componente (G7)
- [x] Pendências registradas como novas specs (ou nenhuma)

### Deploy
`v0.1.0-rc.11` pelo `release.yml` (run 48873602939): verify-version, build, flavor-guard, smoke e GitHub prerelease ✓ (zips `public` e `local`). O job `webstore` (STAGED_PUBLISH) aguarda a aprovação do environment `webstore`, decisão do dono. Smoke/E2E repetido na `main` integrada em 2026-12-11: 86 passed (G6).

### Pendências
- SPEC-0029 (proposta) — m1: teste para a troca do master HLS vindo do DOM em `lastDom`; m2: limpar `candidateTabs` na troca de documento.
- SPEC-0028 (proposta) — ícones e popup alinhados ao mockup do Stitch, incluindo o contraste do ícone cinza na toolbar escura.

## 15. Emendas
| Versão do contrato | Data | Mudança | Motivo | Specs impactadas | Aprovado por |
|---|---|---|---|---|---|
| 1 (escopo) | 2026-12-09 | Os testes SPEC-0022:UT-01..UT-03 (`tests/unit/action-indicator.test.ts`) passam a refletir o contrato da seção 6: cor `#4F46E5` (I7), `updateForTab` com geração e o fim de `clearForTab` (substituído por `resetForTab`). O serviço citado como `createDetectService` é o `createService` de `src/core/service.ts`; `cardCount` entra na interface `Service`. Contrato da seção 6 inalterado (`contract_version` 1) | descoberto no G1 pelo Test-writer: os testes antigos fixam o comportamento que a spec corrige | SPEC-0022 (UT-01..UT-03, CT-01) | Architect, sob a autorização de piloto automático "com o recomendado" do Thomas (2026-12-09) |
| 2 | 2026-12-09 | Ligação do indicador: `onBeforeRequest` de `main_frame` deixa de reiniciar a aba (só a troca de documento da SPEC-0024 reinicia); `resolveHls` concluído atualiza o badge e o último DOM da aba com o candidato resolvido; o resultado de DOM só é guardado se a aba não trocou de documento durante o `detect`. SPEC-0022:IT-02 passa a navegar por `onResponseStarted` 200 `text/html`. Testes novos UT-09, IT-05 e IT-06 | G4 (CHANGES_REQUESTED @ ae01296): achados M1, M2 e m2 do Reviewer — o badge divergia do popup em navegação sem troca de documento e em HLS resolvido depois | SPEC-0022 (IT-02) | Architect, sob a autorização de piloto automático "com o recomendado" do Thomas (2026-12-09) |
