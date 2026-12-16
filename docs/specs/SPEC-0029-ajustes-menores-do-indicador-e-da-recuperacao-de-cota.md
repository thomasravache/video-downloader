---
id: SPEC-0029
title: Ajustes menores do indicador e da recuperação de cota
tier: lite
type: fix
user_facing: false
status: implemented
created: 2026-12-11
parent:
depends_on: []
consumes_contract: []
touches: [entrypoints/background/index.ts, src/core/service.ts, tests/**]
adrs: []
external: []
size: S
approved_by: thomas
approved_at: 2026-12-11
---

# SPEC-0029 — Ajustes menores do indicador e da recuperação de cota

<!-- Tier lite: bug fix ou mudança pequena, um módulo, sem mudança de contrato público, tamanho S. type: fix | feature | refactor. user_facing: true se o defeito aparece numa jornada do usuário (o teste de regressão deveria ser E2E). Se qualquer condição falhar, use o tier full. Substitua todos os marcadores com chaves duplas. -->

## 1. Problema
Dois achados `minor` da revisão independente da SPEC-0025 (G4, 2ª rodada, @ 1237a84), aceitos para não segurar a entrega:
- **m1** — Quando um master HLS que veio do DOM é resolvido, `resolveHls` troca o candidato no último resultado de DOM da aba (`src/core/service.ts`, bloco "A contagem de cartões (SPEC-0025) agrupa pelo candidato resolvido"). Esse caminho funciona, mas nenhum teste o exercita: uma regressão ali voltaria a deixar o badge diferente do popup sem nenhum teste falhar.
- **m2** — O mapa `candidateTabs` em `entrypoints/background/index.ts` guarda a aba de cada candidato entregue ao popup e só é limpo quando a aba é fechada ou substituída (`forgetTab`). Numa aba que fica aberta e navega muito, ele cresce sem limite durante a vida do service worker.

## 2. Causa Raiz
- m1: o UT-09 e o IT-06 da SPEC-0025 cobrem o descarte por troca de documento e a recontagem de um master vindo da rede, mas não um master vindo só do DOM.
- m2: a limpeza de `candidateTabs` só acontece em `forgetTab`; a troca de documento (que apaga a lista da aba, SPEC-0024) não remove as entradas da aba.

## 3. Mudança Proposta
1. m1: só teste novo (UT-01); o código atual fica, salvo se o teste revelar defeito.
2. m2: na troca de documento da aba (o mesmo ponto que reinicia a geração do indicador), as entradas de `candidateTabs` daquela aba são removidas, como já faz `forgetTab`.

**NÃO muda:** contrato do indicador, contagem de cartões, mensagens do popup, formato do `storage.session`.

**Padrão seguido:** `forgetTab` em `entrypoints/background/index.ts`; `cardCount`/`lastDom` em `src/core/service.ts` (SPEC-0025).

**Rollback:** revert do commit.

**Outras ocorrências:** Nenhuma. O achado `minor` da SPEC-0026 (o `keepId` da nova tentativa pode tirar um manifesto em vez do candidato protegido) é só de documentação e ficou registrado no Relatório de Entrega dela.

## 4. Plano de Testes (TDD)
<!-- Mínimo: um teste de regressão que reproduz o problema e FALHA antes da correção, no nível em que o defeito aparece (IT para fronteiras de I/O, E2E para jornadas de usuário). Código sem cobertura: primeiro CH-xx fixando o comportamento atual. Tag no código: `SPEC-0029:<ID>`. Modo privado: sem tag no código; aponte o teste no fim da linha com `→ caminho::nome` (ex.: `→ tests/test_soma.py::test_soma`). Categoria sem teste: "N/A — motivo" SEM ID. -->
- Caracterização: N/A — área já coberta pelos testes da SPEC-0025.
- **UT-01** — Dado um master HLS que só o DOM da aba 7 encontrou (provider de teste, já que o `generic` só gera `file` pelo DOM) e o `cardCount(7)` = 1, quando `resolveHls` o resolve num master com uma variante e depois a playlist dessa variante aparece na rede da aba, então `cardCount(7)` continua 1 (igual ao popup), o que só vale se o último DOM da aba guarda o candidato resolvido.
- **IT-01** — Background com `fakeBrowser`: depois de um `detect` na aba e de uma troca de documento (`onResponseStarted` `main_frame` 200 `text/html`), um `resolveHls` com o id de um candidato antigo não gera nenhuma chamada de `action` (`setBadgeText`/`setIcon`) para a aba, porque o mapa não guarda mais a entrada.

## 5. Questões em Aberto
<!-- Dúvidas que impedem fechar a spec, respondidas ANTES do H1. Aberta: `- [ ] pergunta (quem responde)`. Respondida: `- [x] pergunta — resposta (quem, data)`. Com alguma aberta o G0 reprova. Sem dúvidas: escreva "Nenhuma". Dúvida que surge depois da aprovação vira impedimento (seção Registro de Impedimentos). -->
Nenhuma

## 6. Aprovação (H1)
Registrada no frontmatter (`approved_by`, `approved_at`) somente depois que o humano responder "Aprovado".

## 7. Checklist de Implementação
<!-- Preenchido na fase PLAN, após a aprovação. -->
- [x] Red: UT-01 e IT-01 (UT-01 pode passar já, por ser só cobertura; IT-01 falha pelo mapa que não é limpo)
- [x] Green: limpar `candidateTabs` da aba na troca de documento
- [x] Validar: build + suíte completa + arquitetura (G2/G3)
- [x] Review independente (G4)
- [x] Integração + CI verde (G5) e aprovação (H2)
- [x] Deploy via pipeline com smoke/E2E no ambiente (G6)
- [x] Relatório de Entrega, docs raiz e CHANGELOG (G7)

## 8. Registro de Gates
<!-- Status: PENDING | PASS | FAIL | N/A. PASS e N/A exigem evidência. -->
| Gate | Status | Evidência | Data |
|---|---|---|---|
| G0 Spec | PASS | validate: 0 erro(s) — 6d1f2e1 | 2026-12-11 |
| G1 Red | PASS | MANUAL: verify G1: PASS (red c3fb565 antes do green; red só em tests/**); `vitest --project integration tests/integration/background-candidate-tabs.test.ts` @ c3fb565: 1 falha — SPEC-0029:IT-01 "expected [ { tabId: 1, text: '' } ] to deeply equal []" (candidateTabs não limpo); UT-01 é teste de cobertura e passa (mutação no lastDom o reprova: expected 2 to be 1) | 2026-12-11 |
| G2 Green | PASS | build exit 0 (✔ Finished in 498 ms); test exit 0 (Duration  126.23s (tests 97%, import 2%, transform 1%)); lint exit 0 (✔ Finished in 265 ms); coverage exit 0 (================================================================================) — 6365530 | 2026-12-11 |
| G3 Arquitetura | PASS | arch_test exit 0 (✔ no dependency violations found (70 modules, 150 dependencies cruised)) — 6365530 | 2026-12-11 |
| G4 Review | PASS | verify G1+G4: PASS; revisão: Reviewer independente: APPROVED @ 49c5fb0, 0 blocker/0 major; mutações confirmam que UT-01 e IT-01 guardam m1 e m2; 1 minor: detect em andamento na troca de documento pode recolocar entradas em candidateTabs — limitação aceita, registrada no Relatório — 49c5fb0 | 2026-12-11 |
| G5 Integração & CI | PASS | build exit 0 (✔ Finished in 479 ms); test exit 0 (Duration  120.98s (tests 97%, import 2%, transform 1%)); test_integration exit 0 (Duration  7.11s (tests 66%, transform 17%, import 13%, setup 3%, worker 1%)); test_e2e exit 0 (86 passed (1.6m)); arch_test exit 0 (✔ no dependency violations found (70 modules, 150 dependencies cruised)); security_scan exit 0 ([90m7:15PM[0m [32mINF[0m [1mno leaks found[0m) — 999fed5 | 2026-12-11 |
| H2 Integração aprovada | PASS | aprovado por thomas — h2_policy auto-on-green (2026-10-02) e merge feito pelo Thomas (script de merge, 2026-12-12/16); PR #50 mergeado com CI verde @ 2161f2d | 2026-12-16 |
| G6 Deploy | PASS | smoke_test exit 0 (86 passed (1.7m)); nota: release v0.1.0-rc.12 (run 49861472218): verify-version, build, flavor-guard, smoke e github-release ✓; pré-release com os zips public e local; webstore aguardando aprovação do Thomas no environment — 9da29ac (árvore suja) | 2026-12-16 |
| G7 Pronto & Docs | PASS | Relatório de Entrega e Definição de Pronto: ok — b367f64 (árvore suja) | 2026-12-16 |

### Histórico de reprovações
- G1 FAIL 2026-12-11 — verify G1: PASS; `pnpm test` exit 0 (verde: Duration  122.13s (tests 97%, import 2%, transform 1%)); HEAD já verde: rode com --at c3fb565 (último commit red) — d420d19
- G1 PASS 2026-12-11 — depois de 1 reprovação(ões)

## 9. Registro de Impedimentos
<!-- Toda parada é registrada pelo Architect com `spec_graph.py impede` e fechada com `resolve` — não edite à mão. Tipos: spec (spec errada/incompleta → resolve com Emenda) | decisão (só o humano decide → resposta ou ADR) | trabalho (falta algo que exige código → SPEC-NNNN nova) | externo (acesso, ambiente, terceiro → ação tomada) | falha (3 FAILs seguidos no mesmo gate → diagnóstico e decisão). Com impedimento aberto a spec aparece como parada no INDEX e não pode ser fechada. -->
| ID | Aberto em | Fase/Gate | Tipo | Descrição | Tentativas | Responsável | Resolução | Fechado em |
|---|---|---|---|---|---|---|---|---|

## 10. Relatório de Entrega
<!-- Preenchido no CLOSE (G7). Para status implemented o validate exige tudo preenchido, todo teste do plano com PASS + evidência e a Definição de Pronto marcada. -->

### O que foi entregue
Os dois achados `minor` da revisão da SPEC-0025: (m1) a recontagem do badge depois de resolver um master HLS que veio só da página ganhou teste; (m2) ao trocar de documento, a aba esquece os candidatos da página anterior no mapa `candidateTabs`, então uma análise de HLS antiga não atualiza mais o ícone e o mapa não cresce sem limite. Publicado em `v0.1.0-rc.12`.

### Como foi feito
`entrypoints/background/index.ts`: helper `forgetCandidates(tabId)` extraído de `forgetTab` e chamado também no ramo de troca de documento (`main_frame` com `replacesDocument`), junto do `clearNetwork` e do reinício do indicador. `src/core/service.ts` não mudou (m1 era só cobertura). TDD: red c3fb565, green 6365530.

### Prova de Correção
G1 (manual) em c3fb565: IT-01 falhando com "expected [ { tabId: 1, text: '' } ] to deeply equal []"; UT-01 é teste de cobertura e passa. O Reviewer desfez as duas correções e os dois testes reprovaram ("expected 2 to be 1" e a mesma falha do IT-01). Depois da correção, passam (G2 @ 6365530, G5 @ 999fed5, `main` @ 9da29ac).

### Verificação
| Teste | Comportamento | Resultado | Evidência |
|---|---|---|---|
| UT-01 | master HLS só do DOM resolvido: badge continua igual ao popup depois da variante aparecer na rede | PASS | `pnpm test` 696 passed @ 9da29ac |
| IT-01 | depois da troca de documento, `resolveHls` de candidato antigo não chama `action` para a aba | PASS | `pnpm test:integration` 361 passed @ 9da29ac |

### Definição de Pronto
- [x] Teste de regressão falhou antes e passa depois da correção
- [x] Suíte completa, arquitetura e CI verdes (G2, G3, G5)
- [x] Review independente sem achados blocker/major (G4)
- [x] Padrão existente mantido
- [x] Disponível no ambiente-alvo via pipeline (G6)
- [x] Documentação/CHANGELOG atualizados quando aplicável (G7)
- [x] Outras ocorrências registradas como novas specs (ou nenhuma)

### Deploy
`v0.1.0-rc.12` pelo `release.yml` (run 49861472218): verify-version, build, flavor-guard, smoke e GitHub prerelease ✓ (zips `public` e `local`). O job `webstore` (STAGED_PUBLISH) aguarda a aprovação do environment `webstore`, decisão do dono. Smoke/E2E repetido na `main` integrada em 2026-12-16: 86 passed (G6).

### Pendências
- Minor aceito do G4: se um `detect` ainda estiver rodando quando a página troca, ele pode recolocar entradas da página anterior no `candidateTabs`. O efeito é inofensivo (a contagem é recalculada pelo estado atual). Fica registrado aqui, sem spec.

## 11. Emendas
<!-- Mudança em spec aprovada: uma linha por emenda, aprovada pelo humano. -->
| Versão | Data | Mudança | Motivo | Specs impactadas | Aprovado por |
|---|---|---|---|---|---|
| 1 | 2026-12-11 | UT-01 ganha o passo em que a playlist da variante aparece na rede (sem ele o teste passa com ou sem a troca no último DOM) e usa provider de teste; IT-01 observa a ausência de chamadas de `action` para a aba (o texto do badge é '' nos dois casos) | Ambiguidades levantadas pelo Test-writer no red (c3fb565) | — | Architect, sob a autorização de piloto automático "com o recomendado" do Thomas (2026-12-09) |
