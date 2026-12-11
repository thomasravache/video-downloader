---
id: SPEC-0007
title: Endurecer seleção de flavor e tipar FLAVOR
tier: lite
type: fix
user_facing: false
status: implemented
created: 2026-09-30
parent: SPEC-0001
depends_on: [SPEC-0002]
consumes_contract: []
touches: [wxt.config.ts, src/env.d.ts, tests/tooling/**]
adrs: [ADR-0011]
external: []
size: S
approved_by: Thomas Ravache
approved_at: 2026-12-09
---

# SPEC-0007 — Endurecer seleção de flavor e tipar FLAVOR

<!-- Tier lite: bug fix ou mudança pequena, um módulo, sem mudança de contrato público, tamanho S. type: fix | feature | refactor. user_facing: true se o defeito aparece numa jornada do usuário (o teste de regressão deveria ser E2E). Se qualquer condição falhar, use o tier full. Substitua todos os marcadores com chaves duplas. -->

## 1. Problema
`FLAVOR=public wxt build --mode flavor-local` (ou o inverso) constrói silenciosamente um output cujo nome e sufixo de locale vêm de `FLAVOR`, mas cujo modo WXT diz outra coisa; a combinação deveria falhar. Além disso `import.meta.env.FLAVOR` não tem tipo declarado, embora o contrato da SPEC-0002 prometa `'public' | 'local'`. Como ADR-0011 depende do flavor correto para manter providers `local` fora do build da loja, uma discordância silenciosa é risco de publicação (mitigado a jusante pelo flavor-guard da SPEC-0006, mas deve falhar na origem). Achados minor do Reviewer da SPEC-0002.

## 2. Causa Raiz
`flavorFromEnv` em `wxt.config.ts` usa `process.env.FLAVOR ?? mode` sem comparar as duas fontes; e não existe `src/env.d.ts` com `ImportMetaEnv`.

## 3. Mudança Proposta
`flavorFromEnv` lança `FLAVOR inválido` quando `FLAVOR` e um modo conhecido (`public` ou `flavor-local`) divergem (modo desconhecido segue o `FLAVOR`); o alias do Vitest e o `outDirTemplate` usam o flavor resolvido, não um modo fixo nem o `FLAVOR` cru; novo `src/env.d.ts` tipando `ImportMetaEnv.FLAVOR`. NÃO muda scripts, nomes de modo nem o contrato de saída.

**Padrão seguido:** `wxt.config.ts` (`resolveFlavor`/`flavorFromEnv`) e `tests/tooling/flavor.test.ts` da SPEC-0002.

**Rollback:** revert do commit.

**Outras ocorrências:** Nenhuma

## 4. Plano de Testes (TDD)
<!-- Mínimo: um teste de regressão que reproduz o problema e FALHA antes da correção, no nível em que o defeito aparece (IT para fronteiras de I/O, E2E para jornadas de usuário). Código sem cobertura: primeiro CH-xx fixando o comportamento atual. Tag no código: `SPEC-0007:<ID>`. Categoria sem teste: "N/A — motivo" SEM ID. -->
- Caracterização: N/A — área já coberta pelos testes da SPEC-0002.
- **UT-01** — Dado `FLAVOR=public` e modo `flavor-local` (e o inverso), quando `flavorFromEnv` é chamado, então lança erro contendo "FLAVOR inválido"; com valores coerentes ou só o modo, retorna o flavor.
- **UT-02** — Com `FLAVOR=local` no ambiente, o `wxt.config.ts` carrega no Vitest (o alias do registro usa o flavor de `FLAVOR`, não um modo `public` fixo) e `FLAVOR=local` com um modo desconhecido (`development`) devolve `local` sem erro.
- **IT-01** — Com `pnpm typecheck`, um arquivo temporário que atribui `import.meta.env.FLAVOR` a `'public' | 'local'` compila e um que o atribui a `number` falha.

## 5. Questões em Aberto
<!-- Dúvidas que impedem fechar a spec, respondidas ANTES do H1. Aberta: `- [ ] pergunta (quem responde)`. Respondida: `- [x] pergunta — resposta (quem, data)`. Com alguma aberta o G0 reprova. Sem dúvidas: escreva "Nenhuma". Dúvida que surge depois da aprovação vira impedimento (seção Registro de Impedimentos). -->
Nenhuma

## 6. Aprovação (H1)
Registrada no frontmatter (`approved_by`, `approved_at`) somente depois que o humano responder "Aprovado".

## 7. Checklist de Implementação
**Fase 1: Correção**
- [x] Red: UT-01 e IT-01 com a tag `SPEC-0007:<ID>`, falhando pelo motivo certo
- [x] Green: `flavorFromEnv` lança `FLAVOR inválido` na divergência; `src/env.d.ts` tipa `ImportMetaEnv.FLAVOR`
- [x] Validar: build + suíte completa + arquitetura (G2/G3)
- [x] Emenda 1: Red UT-02; Green alias do Vitest e `outDirTemplate` com o flavor resolvido

**Fase final: Integração, entrega e documentação**
- [x] Review independente (G4)
- [x] Integração + CI verde (G5) e aprovação (H2)
- [x] Deploy via pipeline com smoke/E2E no ambiente (G6)
- [x] Relatório de Entrega, docs raiz e CHANGELOG (G7)

## 8. Registro de Gates
<!-- Status: PENDING | PASS | FAIL | N/A. PASS e N/A exigem evidência. -->
| Gate | Status | Evidência | Data |
|---|---|---|---|
| G0 Spec | PASS | validate: 0 erro(s) — b3992e6 | 2026-10-02 |
| G1 Red | PASS | verify G1: PASS; `pnpm test` exit 1 (red: ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/3]⎯) — 1916aa3 | 2026-12-09 |
| G2 Green | PASS | build exit 0 (✔ Finished in 487 ms); test exit 0 (Duration  99.76s (tests 96%, import 3%, transform 1%)); lint exit 0 (✔ Finished in 281 ms); coverage exit 0 (================================================================================) — 7fa14e5 | 2026-12-09 |
| G3 Arquitetura | PASS | arch_test exit 0 (✔ no dependency violations found (67 modules, 146 dependencies cruised)) — 7fa14e5 | 2026-12-09 |
| G4 Review | PASS | verify G1+G4: PASS; revisão: Reviewer independente (2 rodadas): APPROVED @ 3c6e1de, 0 blocker/0 major/0 minor; achados da 1ª rodada corrigidos (Emenda 1) — 3c6e1de | 2026-12-09 |
| G5 Integração & CI | PASS | build exit 0 (✔ Finished in 532 ms); test exit 0 (Duration  101.92s (tests 96%, import 3%, transform 1%)); test_integration exit 0 (Duration  6.24s (tests 68%, transform 15%, import 13%, setup 3%, worker 1%)); test_e2e exit 0 (84 passed (1.6m)); arch_test exit 0 (✔ no dependency violations found (67 modules, 146 dependencies cruised)); security_scan exit 0 ([90m6:18PM[0m [32mINF[0m [1mno leaks found[0m) — 56115da | 2026-12-09 |
| H2 Integração aprovada | PASS | aprovado por thomas — h2_policy auto-on-green (2026-10-02) e pedido de merge no chat em 2026-12-11; PR #45 mergeado com CI verde @ 78a1576 | 2026-12-11 |
| G6 Deploy | PASS | smoke_test exit 0 (86 passed (1.6m)); nota: release v0.1.0-rc.11 (run 48873602939): verify-version, build, flavor-guard, smoke e github-release ✓; pré-release com os zips public e local; webstore aguardando aprovação do Thomas no environment — 34c1aa1 | 2026-12-11 |
| G7 Pronto & Docs | PASS | Relatório de Entrega e Definição de Pronto: ok — de39a63 (árvore suja) | 2026-12-11 |

### Histórico de reprovações
- G4 FAIL 2026-12-09 — Reviewer independente: CHANGES_REQUESTED @ c6e04af — 1 major (alias do Vitest com modo 'public' fixo quebra com FLAVOR=local), 2 minor; Emenda 1 — 1bc99b2
- G4 PASS 2026-12-09 — depois de 1 reprovação(ões)

## 9. Registro de Impedimentos
<!-- Toda parada é registrada pelo Architect com `spec_graph.py impede` e fechada com `resolve` — não edite à mão. Tipos: spec (spec errada/incompleta → resolve com Emenda) | decisão (só o humano decide → resposta ou ADR) | trabalho (falta algo que exige código → SPEC-NNNN nova) | externo (acesso, ambiente, terceiro → ação tomada) | falha (3 FAILs seguidos no mesmo gate → diagnóstico e decisão). Com impedimento aberto a spec aparece como parada no INDEX e não pode ser fechada. -->
| ID | Aberto em | Fase/Gate | Tipo | Descrição | Tentativas | Responsável | Resolução | Fechado em |
|---|---|---|---|---|---|---|---|---|

## 10. Relatório de Entrega
<!-- Preenchido no CLOSE (G7). Para status implemented o validate exige tudo preenchido, todo teste do plano com PASS + evidência e a Definição de Pronto marcada. -->

### O que foi entregue
O build falha na origem quando `FLAVOR` diverge do modo (`FLAVOR inválido`), `import.meta.env.FLAVOR` é tipado como `'public' | 'local'` e o Vitest funciona com `FLAVOR=local` no ambiente. Publicado em `v0.1.0-rc.11`.

### Como foi feito
`wxt.config.ts`: mapa `MODE_FLAVORS`, `envFlavor()` validado, `flavorFromEnv` comparando as duas fontes, alias do Vitest e `outDirTemplate` usando o flavor resolvido; novo `src/env.d.ts`. README documenta a regra. Sem dependências novas. TDD: red 1916aa3 e 65a4137 (Emenda 1), green c6e04af e 7fa14e5.

### Prova de Correção
G1 registrou o red em 1916aa3; a Emenda 1 teve o red 65a4137 (Vitest quebrando na carga com `FLAVOR=local`) antes do green 7fa14e5. O Reviewer confirmou os dois builds divergentes saindo com erro e a suíte inteira passando com `FLAVOR=local` (G4 @ 3c6e1de).

### Verificação
| Teste | Comportamento | Resultado | Evidência |
|---|---|---|---|
| UT-01 | FLAVOR e modo divergentes lançam `FLAVOR inválido`; coerentes devolvem o flavor | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-02 | Vitest carrega com `FLAVOR=local`; modo desconhecido segue o FLAVOR | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| IT-01 | `import.meta.env.FLAVOR` tipado: string do flavor compila, `number` falha | PASS | `pnpm test` 681 passed @ 6d1f2e1 |

### Definição de Pronto
- [x] Teste de regressão falhou antes e passa depois da correção
- [x] Suíte completa, arquitetura e CI verdes (G2, G3, G5)
- [x] Review independente sem achados blocker/major (G4)
- [x] Padrão existente mantido
- [x] Disponível no ambiente-alvo via pipeline (G6)
- [x] Documentação/CHANGELOG atualizados quando aplicável (G7)
- [x] Outras ocorrências registradas como novas specs (ou nenhuma)

### Deploy
`v0.1.0-rc.11` pelo `release.yml` (run 48873602939): verify-version, build, flavor-guard, smoke e GitHub prerelease ✓ (zips `public` e `local`). O job `webstore` (STAGED_PUBLISH) aguarda a aprovação do environment `webstore`, decisão do dono. Smoke/E2E repetido na `main` integrada em 2026-12-11: 86 passed (G6).

### Pendências
- SPEC-0027 (aprovada) — tirar a lógica de YouTube do core e checar tipos nos dois flavors; dependia desta.

## 11. Emendas
<!-- Mudança em spec aprovada: uma linha por emenda, aprovada pelo humano. -->
| Versão | Data | Mudança | Motivo | Specs impactadas | Aprovado por |
|---|---|---|---|---|---|
| 1 | 2026-12-09 | O alias do Vitest e o `outDirTemplate` passam a usar o flavor resolvido; teste novo UT-02 (Vitest com `FLAVOR=local` e modo desconhecido) | G4 (CHANGES_REQUESTED @ c6e04af): o alias com modo `public` fixo fazia todo Vitest quebrar com `FLAVOR=local` | — | Architect, sob a autorização de piloto automático "com o recomendado" do Thomas (2026-12-09) |
