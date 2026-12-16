---
id: SPEC-0030
title: Rodar um arquivo E2E com --flavor
tier: lite
type: fix
user_facing: false
status: implemented
created: 2026-12-11
parent:
depends_on: []
consumes_contract: []
touches: [e2e/support/run.ts, tests/**]
adrs: []
external: []
size: S
approved_by: thomas
approved_at: 2026-12-11
---

# SPEC-0030 — Rodar um arquivo E2E com --flavor

<!-- Tier lite: bug fix ou mudança pequena, um módulo, sem mudança de contrato público, tamanho S. type: fix | feature | refactor. user_facing: true se o defeito aparece numa jornada do usuário (o teste de regressão deveria ser E2E). Se qualquer condição falhar, use o tier full. Substitua todos os marcadores com chaves duplas. -->

## 1. Problema
`pnpm test:e2e e2e/journeys/hls-youtube.spec.ts --flavor public` (ou com o arquivo depois da flag) falha antes de rodar qualquer teste com `Project(s) "e2e/journeys/hls-youtube.spec.ts" not found`. Só a suíte inteira (`pnpm test:e2e [--flavor X]`) funciona; para um arquivo é preciso chamar `pnpm exec playwright test <arquivo> --project=X` direto. Achado do Test-writer da SPEC-0027 (2026-12-11).

## 2. Causa Raiz
`e2e/support/run.ts` traduz `--flavor X` para `--project X` (dois argumentos). No Playwright, `--project` aceita vários valores, então o caminho do arquivo que vem depois é lido como um segundo nome de projeto.

## 3. Mudança Proposta
`run.ts` passa o flavor como um argumento só, `--project=X`, para cada flavor escolhido. NÃO muda: o nome dos projetos, o comportamento sem `--flavor` (roda os dois), a validação de flavor inválido e o repasse dos demais argumentos.

**Padrão seguido:** o próprio `e2e/support/run.ts` e os testes de scripts em `tests/tooling/scripts.test.ts`.

**Rollback:** revert do commit.

**Outras ocorrências:** Nenhuma — os outros scripts chamam o Playwright sem `--project` ou pelo `run.ts`.

## 4. Plano de Testes (TDD)
<!-- Mínimo: um teste de regressão que reproduz o problema e FALHA antes da correção, no nível em que o defeito aparece (IT para fronteiras de I/O, E2E para jornadas de usuário). Código sem cobertura: primeiro CH-xx fixando o comportamento atual. Tag no código: `SPEC-0030:<ID>`. Modo privado: sem tag no código; aponte o teste no fim da linha com `→ caminho::nome` (ex.: `→ tests/test_soma.py::test_soma`). Categoria sem teste: "N/A — motivo" SEM ID. -->
- Caracterização: N/A — o comportamento da suíte inteira é coberto pelo próprio CI (`pnpm test:e2e`).
- **UT-01** — Dado o `run.ts` com o executável do Playwright trocado por um que só registra os argumentos, quando recebe `e2e/x.spec.ts --flavor public`, então os argumentos são `test --project=public e2e/x.spec.ts`; com `--flavor public --flavor local`, `--project=public --project=local`; sem `--flavor`, nenhum `--project`; com `--flavor foo`, sai com código 2.
- Integração/E2E: N/A — o UT-01 verifica a linha de comando entregue ao Playwright; rodar o Playwright de verdade não acrescenta nada à regressão.

## 5. Questões em Aberto
<!-- Dúvidas que impedem fechar a spec, respondidas ANTES do H1. Aberta: `- [ ] pergunta (quem responde)`. Respondida: `- [x] pergunta — resposta (quem, data)`. Com alguma aberta o G0 reprova. Sem dúvidas: escreva "Nenhuma". Dúvida que surge depois da aprovação vira impedimento (seção Registro de Impedimentos). -->
Nenhuma

## 6. Aprovação (H1)
Registrada no frontmatter (`approved_by`, `approved_at`) somente depois que o humano responder "Aprovado".

## 7. Checklist de Implementação
<!-- Preenchido na fase PLAN, após a aprovação. -->
- [x] Red: UT-01 falhando pelo motivo certo
- [x] Green: `--project=<flavor>` como um argumento só
- [x] Validar: build + suíte completa + arquitetura (G2/G3)
- [x] Review independente (G4)
- [x] Integração + CI verde (G5) e aprovação (H2)
- [x] Deploy via pipeline com smoke/E2E no ambiente (G6)
- [x] Relatório de Entrega, docs raiz e CHANGELOG (G7)

## 8. Registro de Gates
<!-- Status: PENDING | PASS | FAIL | N/A. PASS e N/A exigem evidência. -->
| Gate | Status | Evidência | Data |
|---|---|---|---|
| G0 Spec | PASS | validate: 0 erro(s) — 864b819 | 2026-12-11 |
| G1 Red | PASS | verify G1: PASS; `pnpm test` exit 1 (red: ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯) — 39a36f7 | 2026-12-11 |
| G2 Green | PASS | build exit 0 (✔ Finished in 453 ms); test exit 0 (Duration  91.14s (tests 96%, import 3%, transform 1%)); lint exit 0 (✔ Finished in 248 ms); coverage exit 0 (================================================================================) — 3eb749c | 2026-12-11 |
| G3 Arquitetura | PASS | arch_test exit 0 (✔ no dependency violations found (67 modules, 146 dependencies cruised)) — 3eb749c | 2026-12-11 |
| G4 Review | PASS | verify G1+G4: PASS; revisão: Reviewer independente: APPROVED @ 109dadf, 0 blocker/0 major; arquivo único com --flavor public/local e --grep conferidos de verdade; 3 minor no teste (asserção exata no caso de dois flavors, shebang com process.execPath, forma --flavor=x sem caso) — registrados no Relatório — 109dadf | 2026-12-11 |
| G5 Integração & CI | PASS | build exit 0 (✔ Finished in 449 ms); test exit 0 (Duration  177.26s (tests 96%, import 2%, transform 1%)); test_integration exit 0 (Duration  10.27s (tests 63%, transform 17%, import 16%, setup 4%, worker 1%)); test_e2e exit 0 (86 passed (2.6m)); arch_test exit 0 (✔ no dependency violations found (70 modules, 150 dependencies cruised)); security_scan exit 0 ([90m9:44AM[0m [32mINF[0m [1mno leaks found[0m) — 01120ac | 2026-12-12 |
| H2 Integração aprovada | PASS | aprovado por thomas — h2_policy auto-on-green (2026-10-02) e merge feito pelo Thomas (script de merge, 2026-12-12/16); PR #51 mergeado com CI verde @ 9769567 | 2026-12-16 |
| G6 Deploy | PASS | smoke_test exit 0 (86 passed (1.7m)); nota: release v0.1.0-rc.12 (run 49861472218): verify-version, build, flavor-guard, smoke e github-release ✓; pré-release com os zips public e local; webstore aguardando aprovação do Thomas no environment — 9da29ac (árvore suja) | 2026-12-16 |
| G7 Pronto & Docs | PASS | Relatório de Entrega e Definição de Pronto: ok — b367f64 (árvore suja) | 2026-12-16 |

## 9. Registro de Impedimentos
<!-- Toda parada é registrada pelo Architect com `spec_graph.py impede` e fechada com `resolve` — não edite à mão. Tipos: spec (spec errada/incompleta → resolve com Emenda) | decisão (só o humano decide → resposta ou ADR) | trabalho (falta algo que exige código → SPEC-NNNN nova) | externo (acesso, ambiente, terceiro → ação tomada) | falha (3 FAILs seguidos no mesmo gate → diagnóstico e decisão). Com impedimento aberto a spec aparece como parada no INDEX e não pode ser fechada. -->
| ID | Aberto em | Fase/Gate | Tipo | Descrição | Tentativas | Responsável | Resolução | Fechado em |
|---|---|---|---|---|---|---|---|---|

## 10. Relatório de Entrega
<!-- Preenchido no CLOSE (G7). Para status implemented o validate exige tudo preenchido, todo teste do plano com PASS + evidência e a Definição de Pronto marcada. -->

### O que foi entregue
`pnpm test:e2e <arquivo> --flavor public|local` passa a rodar só o arquivo pedido no projeto escolhido; antes falhava com `Project(s) "<arquivo>" not found`. Publicado em `v0.1.0-rc.12` (ferramenta de desenvolvimento, sem efeito na extensão).

### Como foi feito
`e2e/support/run.ts` passa cada flavor como um argumento só, `--project=<flavor>`, em vez de `--project <flavor>`, que o Playwright lia como lista e engolia o caminho do arquivo. Sem flavor, roda os dois projetos como antes. TDD: red 39a36f7, green 3eb749c.

### Prova de Correção
G1 em 39a36f7: dois casos falhando porque o executor recebia `--project public` em dois argumentos. Depois da correção, os quatro casos passam (G2 @ 3eb749c, G5 @ 01120ac, `main` @ 9da29ac). O Implementer e o Reviewer rodaram de verdade `pnpm test:e2e e2e/journeys/hls-youtube.spec.ts --flavor public` e `--flavor=local`: só aquele arquivo, 3 testes, no projeto certo.

### Verificação
| Teste | Comportamento | Resultado | Evidência |
|---|---|---|---|
| UT-01 | `--flavor` vira `--project=<flavor>` antes do arquivo; sem flavor, nenhum `--project`; flavor inválido sai com 2 | PASS | `pnpm test` 696 passed @ 9da29ac |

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
- Minors aceitos do G4 no teste: o caso com dois flavors usa `toContain` em vez da lista exata; o shebang do Playwright falso usa `process.execPath` (quebraria com espaço no caminho do Node); a forma `--flavor=x` não tem caso próprio (conferida rodando de verdade). Ficam registrados aqui, sem spec.

## 11. Emendas
<!-- Mudança em spec aprovada: uma linha por emenda, aprovada pelo humano. -->
| Versão | Data | Mudança | Motivo | Specs impactadas | Aprovado por |
|---|---|---|---|---|---|
