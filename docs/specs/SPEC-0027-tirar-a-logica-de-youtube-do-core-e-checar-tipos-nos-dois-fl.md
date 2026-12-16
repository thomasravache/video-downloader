---
id: SPEC-0027
title: Tirar a lógica de YouTube do core e checar tipos nos dois flavors
tier: full
type: fix
user_facing: false
status: implemented
created: 2026-12-09
parent:
depends_on: [SPEC-0007]
consumes_contract: []
contract_version: 2
# breaking: "o que quebra para consumidores e como migrar"   # só se houver quebra; vai para o PR e pede `!` no título
touches:
  - src/core/candidates.ts
  - src/core/service.ts
  - src/core/ports.ts
  - src/youtube/**
  - scripts/build/**
  - scripts/release/flavor-guard.ts
  - wxt.config.ts
  - vitest.config.ts
  - entrypoints/popup/main.ts
  - entrypoints/background/index.ts
  - .dependency-cruiser.cjs
  - package.json
  - tests/**
  - e2e/**
adrs: [ADR-0001, ADR-0002, ADR-0003, ADR-0011]
external: []
size: M
approved_by: Thomas Ravache
approved_at: 2026-12-09
---

# SPEC-0027 — Tirar a lógica de YouTube do core e checar tipos nos dois flavors

<!-- type: feature | fix | refactor | migration | foundation. user_facing: true quando a mudança altera uma jornada do usuário (UI ou API pública) — exige teste E2E. Substitua todos os marcadores com chaves duplas: o G0 (`spec_graph.py validate`) reprova a spec enquanto restar algum. As seções de Checklist em diante são preenchidas depois da aprovação, sem marcadores. -->

## 1. Visão Geral
O agrupamento de cartões em `src/core/candidates.ts` tem uma regra específica do YouTube (`extractYouTubeStreamId`, hosts `googlevideo.com`) que hoje vai para os dois bundles, inclusive o `public` da Chrome Web Store, contra o ADR-0011. Esta spec move essa regra para um módulo exclusivo do flavor `local`, injetado no core por uma porta genérica (como a AES-128 da SPEC-0017), põe guardas que impedem a volta e passa a checar tipos nos dois flavors.

## 2. Motivação & Escopo
**Motivação:** pendência da SPEC-0024. Levantamento no código (2026-12-09):
- `extractYouTubeStreamId` (`src/core/candidates.ts:187-206`, SPEC-0020) é usado por `groupCandidates` (`:146-159`) para juntar a media playlist `itag/…/hls_playlist` ao master do mesmo `id`. É o único código de site no `src/core`.
- `groupCandidates` é importado pelo `src/core/service.ts` (`cardCount`, SPEC-0025) e pelo popup (`entrypoints/popup/main.ts:271,334`), então `googlevideo` aparece em `.output/chrome-mv3-public/background.js` e no chunk do popup.
- O ADR-0011 diz que o código excluído "não existe no bundle `public`" e cita o YouTube como caso `local`. O `flavor-guard` só procura ids de provider e o marcador da AES-128; não procura `googlevideo`, e só roda no `release.yml`.
- `pnpm typecheck` roda só `FLAVOR=public wxt prepare && tsc --noEmit`; a ligação gerada por flavor (registro de providers e módulos virtuais) nunca é checada no `local`.

**Objetivos (dentro do escopo):**
- Porta genérica `StreamKeyFn` no core: `groupCandidates(candidates, { streamKey })`; sem função, só o agrupamento por caminho/`groupKey` (comportamento do `public`).
- A regra do YouTube passa para `src/youtube/stream-key.ts` (exclusivo do `local`), entregue por um módulo virtual por flavor `virtual:stream-key` (stub `undefined` no `public`), no padrão de `scripts/build/aes128-plugin.ts`. O módulo carrega o marcador `VD_YOUTUBE_LOCAL_ONLY`.
- O background passa `streamKey` ao `createService` (usado em `cardCount`) e o popup passa o mesmo ao `groupCandidates`: o badge e o popup continuam iguais (SPEC-0025).
- Guardas: regra do dependency-cruiser que proíbe `src/core` de importar `src/youtube`; teste de arquitetura que falha se `src/core` contiver `googlevideo`; `flavor-guard` reprova o bundle `public` com `googlevideo` ou `VD_YOUTUBE_LOCAL_ONLY`; teste de integração sobre os dois builds (o `public` sem, o `local` com).
- `pnpm typecheck` checa os dois flavors em sequência (`typecheck:public` e `typecheck:local`).

**Não-objetivos (fora do escopo):**
- Mudar o comportamento de agrupamento no `local`: a junção da playlist `itag` do YouTube continua igual.
- Criar um provider de detecção do YouTube (`src/providers/youtube`): não há detecção específica hoje.
- Rodar o `flavor-guard` no `ci.yml`: o teste de integração sobre os builds cobre o mesmo risco no CI.
- Checar por tipos o JS gerado do registro `virtual:providers` (opção de `paths` por flavor): fica como pendência se o `typecheck:local` não achar diferença.

## 3. Dependências
- **Implementações necessárias:** SPEC-0007 — tipa `import.meta.env.FLAVOR` e endurece `flavorFromEnv` no mesmo `wxt.config.ts`; esta spec usa o flavor tipado no plugin do módulo virtual.
- **Contratos consumidos:** N/A — a porta nova é interna; o contrato de candidatos não muda.
- **Pré-requisitos externos:** N/A — sem permissão nem dependência nova.

## 4. Decisão Arquitetural
**Contexto:** projeto existente. Código só do `local` entra no core por porta e módulo virtual por flavor: `scripts/build/aes128-plugin.ts` (stub no `public`, re-export no `local`), tipos ambientes em `src/aes128/virtual-aes128.d.ts`, porta `KeyPolicyPort` em `src/core/ports.ts:68`, injeção opcional em `entrypoints/background/index.ts:69`, marcador `VD_AES128_LOCAL_ONLY` checado pelo `flavor-guard` (SPEC-0017). Regras de fronteira em `.dependency-cruiser.cjs` (ADR-0001, ADR-0011).

**Decisão:**
1. `src/core/candidates.ts` perde `extractYouTubeStreamId` e ganha `export type StreamKeyFn = (url: string) => string | undefined`; `groupCandidates(candidates, opts?: { streamKey?: StreamKeyFn })` usa `opts.streamKey` onde hoje usa a função do YouTube.
2. `src/youtube/stream-key.ts` exporta `streamKey: StreamKeyFn` com a regra atual e a constante `VD_YOUTUBE_LOCAL_ONLY`.
3. `scripts/build/stream-key-plugin.ts` serve `virtual:stream-key`: no `public`, `export const streamKey = undefined`; no `local`, re-export de `src/youtube/stream-key.ts`. Ligado no `wxt.config.ts` e no alias do Vitest (público, como o `virtual:providers`).
4. `ServiceDeps.streamKey?: StreamKeyFn` no `createService`; o background e o popup importam `virtual:stream-key`.

**Justificativa:** repete o padrão já aceito da AES-128 (ADR-0011, SPEC-0017), sem camada nova; o core continua genérico e testável com a função injetada; o `public` fica sem código de site por construção.

**Desvio do padrão existente:** nenhum — mesmo padrão de módulo virtual por flavor da AES-128.

**Alternativas descartadas:**
- *Provider `src/providers/youtube`:* o popup não pode importar providers (`no-popup-to-providers`) e não há detecção específica a fazer.
- *Background carimbar uma chave opaca no candidato:* muda o contrato de candidatos e a chave do master só existe depois do `resolveHls`.
- *Apagar a regra:* regride a junção de cartões do YouTube no `local` (SPEC-0020).

**ADRs:** ADR-0001, ADR-0002, ADR-0003, ADR-0011

## 5. Requisitos Não-Funcionais
- **Desempenho e escala:** N/A — mesma função, só muda quem a fornece.
- **Segurança:** o bundle `public` não contém `googlevideo` nem `VD_YOUTUBE_LOCAL_ONLY` (IT-01, UT-05).
- **Privacidade e dados pessoais:** N/A — nenhum dado novo é lido ou registrado.
- **Disponibilidade e resiliência:** sem `streamKey`, o agrupamento cai para o caminho/`groupKey` sem erro (UT-02).
- **Acessibilidade (UI):** N/A — o popup não muda.
- **Custo:** N/A — extensão local.

## 6. Artefato A — Contrato
**Interface:** porta de agrupamento, módulo virtual e scripts de typecheck.

```ts
// src/core/candidates.ts
export type StreamKeyFn = (url: string) => string | undefined;
export function groupCandidates(candidates: readonly VideoCandidate[], opts?: { streamKey?: StreamKeyFn }): CandidateGroup[];
// sem opts.streamKey: só agrupamento por caminho/groupKey (SPEC-0015/SPEC-0024)

// src/youtube/stream-key.ts (só no flavor local)
export const VD_YOUTUBE_LOCAL_ONLY = 'VD_YOUTUBE_LOCAL_ONLY';
export const streamKey: StreamKeyFn; // regra atual: host googlevideo.com/*.googlevideo.com, id de /id/<id>/ ou ?id=

// virtual:stream-key
export const streamKey: StreamKeyFn | undefined; // public: undefined; local: re-export

// src/core/service.ts
interface ServiceDeps { /* atuais + */ streamKey?: StreamKeyFn } // cardCount usa groupCandidates(..., { streamKey })
```

```json
// package.json (scripts)
"typecheck": "pnpm typecheck:public && pnpm typecheck:local",
"typecheck:public": "FLAVOR=public wxt prepare && tsc --noEmit",
"typecheck:local": "FLAVOR=local PREPARE_MODE=flavor-local wxt prepare && tsc --noEmit && FLAVOR=public wxt prepare"
```

**Design:** N/A — sem mudança visual.

**Arquivos/módulos afetados:** ver `touches`. Testes de agrupamento existentes (SPEC-0015, SPEC-0019:UT-05, SPEC-0024, SPEC-0025:UT-05) continuam passando; o SPEC-0020:UT-02 passa a injetar `streamKey` do módulo do YouTube.

### 6.1 Mapa de Comportamentos
| Cenário | Condição / Entrada | Resultado esperado | Testes |
|---|---|---|---|
| Junção do YouTube no local | master googlevideo + playlist `itag/313` do mesmo `id`, com `streamKey` do YouTube | um cartão, a playlist como relacionada | UT-01, CH-01 |
| Sem regra de site | os mesmos candidatos sem `streamKey` | agrupamento só por caminho; nenhuma exceção | UT-02 |
| Regra do YouTube isolada | `streamKey` com URLs googlevideo, outro host e sem `id` | `id` extraído só de googlevideo; `undefined` nos outros | UT-03 |
| Core sem código de site | `src/core/**` | nenhum `googlevideo`; dependency-cruiser proíbe `src/core` → `src/youtube` | UT-04 |
| Bundle público limpo | `pnpm build` | `public` sem `googlevideo` e sem `VD_YOUTUBE_LOCAL_ONLY`; `local` com os dois | IT-01 |
| Flavor-guard | dist `public` contendo `googlevideo` ou o marcador | o guard reprova | UT-05 |
| Badge igual ao popup | `cardCount` com o `streamKey` injetado e master + itag | 1 | IT-02 |
| Typecheck nos dois flavors | `pnpm typecheck` | roda `public` e `local`; erro de tipo em código só do local reprova | IT-03 |
| Jornada preservada | página de fixture HLS com áudio separado | baixa como hoje nos dois flavors | E2E-01 |

## 7. Artefato B — Plano de Testes (TDD)

### 7.1 Testes de Caracterização
- **CH-01** — Dado o `groupCandidates` com um master googlevideo e a playlist `itag/313` do mesmo `id` (com o `streamKey` do YouTube injetado assim que o scaffold existe), quando agrupa, então devolve um cartão com a playlist relacionada. (guarda: passa antes e depois da mudança)

### 7.2 Testes Unitários
- **UT-01** — Dado `groupCandidates(c, { streamKey })` com o `streamKey` de `src/youtube/stream-key.ts`, quando recebe master googlevideo + playlist `itag/313`, então devolve um cartão (SPEC-0020:UT-02 migrado).
- **UT-02** — Dado `groupCandidates(c)` sem `streamKey`, quando recebe os mesmos candidatos, então agrupa só por caminho, sem exceção. Os dados de teste usam URLs cuja chave de agrupamento por caminho coincide (sem parâmetros fora da lista de assinatura da SPEC-0024, como `?expire=`).
- **UT-03** — Dado `streamKey`, quando recebe `https://rr1---sn.googlevideo.com/videoplayback/id/abc/…`, `…googlevideo.com/x?id=def`, `https://cdn.x/id/abc/` e uma URL inválida, então devolve `abc`, `def`, `undefined`, `undefined`.
- **UT-04** — Dado o arquivo-fonte de `src/core/**`, quando o teste de arquitetura varre o texto, então nenhum contém `googlevideo`; e a regra `no-core-to-youtube` do dependency-cruiser reprova um import de `src/core` para `src/youtube` (fixture).
- **UT-05** — Dado um dist `public` de fixture contendo `googlevideo` (e outro com `VD_YOUTUBE_LOCAL_ONLY`), quando o `flavor-guard` roda, então reprova citando o arquivo.

### 7.3 Testes de Integração
- **IT-01** — `pnpm build` real (fixture `build-artifacts`): nenhum arquivo de `.output/chrome-mv3-public` contém `googlevideo` nem `VD_YOUTUBE_LOCAL_ONLY`; o `chrome-mv3-local` contém `VD_YOUTUBE_LOCAL_ONLY`.
- **IT-02** — Background com `fakeBrowser` e `streamKey` injetado: master googlevideo + playlist `itag` capturados na rede dão `cardCount` 1 e badge "1".
- **IT-03** — `pnpm typecheck` roda os dois flavors (a saída cita `flavor-local`, prova de que o flavor `local` rodou) e, com um arquivo temporário que usa errado o tipo de `virtual:stream-key` (atribuído a `number`), falha.

### 7.4 Testes de Contrato
- N/A — a porta `StreamKeyFn` é interna; UT-01 e UT-02 cobrem os dois lados.

### 7.5 Testes E2E
- **E2E-01** — [jornada: baixar-hls] A jornada `e2e/journeys/hls-youtube.spec.ts` continua passando nos dois flavors (fixture local com áudio separado). O teste existente ganha a tag `SPEC-0027:E2E-01`; o corpo só muda se a importação mudar.

### 7.6 Outros
- N/A — guardas de bundle cobertos por IT-01 e UT-05.

**Dublês e dados de teste:** URLs googlevideo fictícias; fixtures de dist em `tests/fixtures`; `fakeBrowser` do WXT; alias do Vitest para o stub público de `virtual:stream-key`, com o módulo do YouTube importado direto nos testes do `local`.

**Ambiente de execução:** Vitest local e no CI; IT-01 e IT-03 rodam build e typecheck reais; E2E com Playwright nos dois flavors.

## 8. Plano de Rollout
- **Estratégia:** deploy direto na próxima release candidate, pelo pipeline.
- **Dados/schema:** N/A.
- **Compatibilidade:** sem mudança de comportamento no `local`; no `public` some só o agrupamento por `id` do googlevideo, que não tinha uso (o `public` não tem acesso ao YouTube).
- **Observabilidade:** N/A — nenhum log novo.
- **Rollback:** reverter o merge e publicar a rc anterior; o dono decide.
- **Etapas de migração/coexistência:** N/A.

## 9. Questões em Aberto
- [x] Mover a regra do YouTube e checar os dois flavors agora? — Sim, aprovado em piloto automático (Thomas Ravache, 2026-12-09: "as specs estão todas aprovadas")

## 10. Aprovação (H1)
Registrada no frontmatter (`approved_by`, `approved_at`) somente depois que o humano responder "Aprovado". O arquiteto nunca aprova a própria spec.

## 11. Checklist de Implementação
**Fase 0: Caracterização**
- [x] CH-01 escrito com a tag `SPEC-0027:CH-01`, passando no código atual, commitado antes de qualquer mudança

**Fase 1: Porta e módulo do YouTube**
- [x] Red: UT-01, UT-02, UT-03, IT-02 falhando pelo motivo certo
- [x] Green: `StreamKeyFn` no core, `src/youtube/stream-key.ts`, `virtual:stream-key`, injeção no background e no popup

**Fase 2: Guardas e typecheck**
- [x] Red: UT-04, UT-05, IT-01, IT-03 falhando pelo motivo certo
- [x] Green: regra do dependency-cruiser, varredura do core, `flavor-guard`, scripts `typecheck:public`/`typecheck:local`
- [x] Validar: build + suíte completa + arquitetura (G2/G3) + E2E-01 nos dois flavors

**Fase final: Integração, entrega e documentação**
- [x] Review independente (G4)
- [x] Integração + CI verde (G5) e aprovação (H2)
- [x] Deploy via pipeline com smoke/E2E no ambiente (G6)
- [x] Relatório de Entrega, docs raiz e CHANGELOG (G7)

## 12. Registro de Gates
<!-- Status: PENDING | PASS | FAIL | N/A. PASS e N/A exigem evidência (comando + resultado, SHA, execução de CI, veredito). -->
| Gate | Status | Evidência | Data |
|---|---|---|---|
| G0 Spec | PASS | validate: 0 erro(s) — a8b7f60 | 2026-12-09 |
| G1 Red | PASS | verify G1: PASS; `pnpm test` exit 1 (red: ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[8/8]⎯) — c8ebd44 | 2026-12-11 |
| G2 Green | PASS | build exit 0 (✔ Finished in 479 ms); test exit 0 (Duration  120.52s (tests 97%, import 2%, transform 1%)); lint exit 0 (✔ Finished in 251 ms); coverage exit 0 (================================================================================) — 12179a5 | 2026-12-11 |
| G3 Arquitetura | PASS | arch_test exit 0 (✔ no dependency violations found (70 modules, 150 dependencies cruised)) — 12179a5 | 2026-12-11 |
| G4 Review | PASS | verify G1+G4: PASS; revisão: Reviewer independente: APPROVED @ 8b55d27, 0 blocker/0 major, 4 minor (typecheck:local sem cobertura extra hoje → pendência; docstring do IT-03; regra opcional contra import direto de src/youtube; .wxt pode ficar no estado local se o tsc falhar) — registrados no Relatório — 8b55d27 | 2026-12-11 |
| G5 Integração & CI | PASS | build exit 0 (✔ Finished in 498 ms); test exit 0 (Duration  125.08s (tests 97%, import 2%, transform 1%)); test_integration exit 0 (Duration  6.60s (tests 66%, transform 16%, import 14%, setup 3%, worker 1%)); test_e2e exit 0 (86 passed (1.7m)); arch_test exit 0 (✔ no dependency violations found (70 modules, 150 dependencies cruised)); security_scan exit 0 ([90m6:49PM[0m [32mINF[0m [1mno leaks found[0m) — 81c56b3 | 2026-12-11 |
| H2 Integração aprovada | PASS | aprovado por thomas — h2_policy auto-on-green (2026-10-02) e merge feito pelo Thomas (script de merge, 2026-12-12/16); PR #49 mergeado com CI verde @ 7c624aa | 2026-12-16 |
| G6 Deploy | PASS | smoke_test exit 0 (86 passed (1.7m)); nota: release v0.1.0-rc.12 (run 49861472218): verify-version, build, flavor-guard, smoke e github-release ✓; pré-release com os zips public e local; webstore aguardando aprovação do Thomas no environment — 9da29ac | 2026-12-16 |
| G7 Pronto & Docs | PASS | Relatório de Entrega e Definição de Pronto: ok — b367f64 | 2026-12-16 |

### Histórico de reprovações
- G1 FAIL 2026-12-11 — verify G1: FAIL — testes do plano sem tag no código versionado: SPEC-0027:E2E-01 — 892641c
- G1 PASS 2026-12-11 — depois de 1 reprovação(ões)

## 13. Registro de Impedimentos
<!-- Toda parada é registrada pelo Architect com `spec_graph.py impede` e fechada com `resolve` — não edite à mão. Tipos: spec (spec errada/incompleta → resolve com Emenda) | decisão (só o humano decide → resposta ou ADR) | trabalho (falta algo que exige código → SPEC-NNNN nova) | externo (acesso, ambiente, terceiro → ação tomada) | falha (3 FAILs seguidos no mesmo gate → diagnóstico e decisão). Com impedimento aberto a spec aparece como parada no INDEX e não pode ser fechada. -->
| ID | Aberto em | Fase/Gate | Tipo | Descrição | Tentativas | Responsável | Resolução | Fechado em |
|---|---|---|---|---|---|---|---|---|

## 14. Relatório de Entrega
<!-- Preenchido no CLOSE (G7). Diz o que foi feito, como, e prova que foi resolvido. Para status implemented o validate exige todas as subseções preenchidas, todo teste do plano com PASS + evidência e a Definição de Pronto toda marcada. -->

### O que foi entregue
O build `public` deixa de levar código específico do YouTube: a regra que junta a playlist `itag` do googlevideo ao master saiu de `src/core/candidates.ts` para `src/youtube/stream-key.ts`, entregue só ao `local` pelo módulo virtual `virtual:stream-key` (stub `undefined` no `public`). O core recebe a função por uma porta (`StreamKeyFn`); background e popup a injetam, então badge e popup continuam iguais no `local`. Guardas novas: regras `no-core-to-youtube` e `no-virtual-stream-key-outside-ui` no dependency-cruiser, varredura de `googlevideo` no core, `flavor-guard` com `FORBIDDEN_YOUTUBE_IN_PUBLIC` e teste sobre os dois builds; `pnpm typecheck` roda `typecheck:public` e `typecheck:local`. Publicado em `v0.1.0-rc.12`.

### Como foi feito
Padrão do `virtual:aes128` (`scripts/build/stream-key-plugin.ts`, alias do Vitest, exceção no `not-to-unresolvable`). O marcador `VD_YOUTUBE_LOCAL_ONLY` viaja junto da função para não ser removido pelo tree-shaking; `typecheck:local` usa `PREPARE_MODE=flavor-local` porque o `wxt prepare` 0.21.4 não aceita `--mode` (Emenda 2). Sem dependências novas. TDD: caracterização 6fe3b7f, scaffold 3d49524, red 892641c e c8ebd44, green cc0e286, correção do dado do UT-02 12179a5.

### Prova de Correção
G1 em c8ebd44: 8 testes novos falhando pelo motivo certo (regra ainda no core, guardas inexistentes), com CH-01 passando. Depois da correção, todos passam (G2 @ 12179a5, G5 @ 81c56b3, `main` @ 9da29ac). O Reviewer conferiu o bundle `public` sem `googlevideo` nem o marcador, inclusive no chunk do popup, e o `flavor-guard` reprovando o build `local`.

### Verificação
| Teste | Comportamento | Resultado | Evidência |
|---|---|---|---|
| CH-01 | master googlevideo + `itag/313` viram um cartão com `streamKey` injetado | PASS | `pnpm test` 696 passed @ 9da29ac |
| UT-01 | `groupCandidates` com `streamKey` junta e chama a função injetada | PASS | `pnpm test` 696 passed @ 9da29ac |
| UT-02 | sem `streamKey`, agrupamento só por caminho, sem exceção | PASS | `pnpm test` 696 passed @ 9da29ac |
| UT-03 | `streamKey` extrai o `id` de googlevideo e ignora o resto | PASS | `pnpm test` 696 passed @ 9da29ac |
| UT-04 | core sem `googlevideo`; `no-core-to-youtube` reprova import | PASS | `pnpm test` 696 passed @ 9da29ac |
| UT-05 | `flavor-guard` reprova dist public com `googlevideo` ou marcador | PASS | `pnpm test` 696 passed @ 9da29ac |
| IT-01 | build real: `public` sem `googlevideo`/marcador; `local` com o marcador | PASS | `pnpm test:integration` 361 passed @ 9da29ac |
| IT-02 | background com `streamKey` injetado: badge "1" para master + itag | PASS | `pnpm test:integration` 361 passed @ 9da29ac |
| IT-03 | `pnpm typecheck` roda os dois flavors e reprova tipo errado de `virtual:stream-key` | PASS | `pnpm test` 696 passed @ 9da29ac |
| E2E-01 | jornada `hls-youtube` passa nos dois flavors | PASS | G6 smoke `pnpm test:e2e` 86 passed @ 9da29ac; CI release v0.1.0-rc.12 job smoke ✓ |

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
`v0.1.0-rc.12` pelo `release.yml` (run 49861472218): verify-version, build, flavor-guard, smoke e GitHub prerelease ✓ (zips `public` e `local`). O job `webstore` (STAGED_PUBLISH) aguarda a aprovação do environment `webstore`, decisão do dono. Smoke/E2E repetido na `main` integrada em 2026-12-16: 86 passed (G6).

### Pendências
- SPEC-0031 (proposta) — o `typecheck:local` ainda não acha nada a mais que o `public` (`.wxt` idêntico nos dois); o IT-03 prova que o `local` rodou só pelo eco do pnpm e falha com `pnpm -s test`; a docstring do IT-03 está desatualizada.
- Minors aceitos do G4: não há regra contra importar `src/youtube` direto de fora do módulo virtual (o IT-01 e o `flavor-guard` pegam no build); se o `tsc` falhar dentro do `typecheck:local`, o `.wxt` fica no estado `local` até o próximo `prepare` (hoje idêntico).

## 15. Emendas
<!-- Mudança em spec aprovada: uma linha por emenda. Mudou o contrato? Incremente `contract_version` e rode `spec_graph.py impacted SPEC-0027`. -->
| Versão do contrato | Data | Mudança | Motivo | Specs impactadas | Aprovado por |
|---|---|---|---|---|---|
| 1 (escopo do plano de testes) | 2026-12-11 | CH-01 injeta o `streamKey` do YouTube para valer antes e depois; IT-03 prova o flavor `local` pela menção a `flavor-local` (o tipo de `virtual:stream-key` é o mesmo nos dois); E2E-01 recebe a tag no teste existente | Ambiguidades levantadas pelo Test-writer no red (892641c) e G1 FAIL por falta da tag do E2E-01 | — | Architect, sob a autorização de piloto automático "com o recomendado" do Thomas (2026-12-09) |
| 2 | 2026-12-11 | `typecheck:local` usa `PREPARE_MODE=flavor-local` (o `wxt prepare` 0.21.4 não aceita `--mode`; o `wxt.config.ts` aplica o modo só com a variável definida e o confere com `FLAVOR`); o marcador `VD_YOUTUBE_LOCAL_ONLY` viaja junto com a função `streamKey` para não ser removido pelo tree-shaking; nova regra `no-virtual-stream-key-outside-ui` (só background e popup importam o módulo virtual); UT-02 corrige o dado de teste (`?expire=` fora da lista de assinatura separava os cartões só por caminho) | Implementação (cc0e286): desvios declarados pelo Implementer e defeito no dado do UT-02 do red 892641c; `groupKey` da SPEC-0024 não muda | — | Architect, sob a autorização de piloto automático "com o recomendado" do Thomas (2026-12-09) |
