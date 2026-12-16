---
id: SPEC-0031
title: Typecheck por flavor do registro gerado e IT-03 independente do eco do pnpm
tier: lite
type: fix
user_facing: false
status: approved
created: 2026-12-16
parent:
depends_on: []
consumes_contract: []
touches: [package.json, wxt.config.ts, tsconfig.json, scripts/build/**, src/providers/build/**, tests/**]
adrs: []
external: []
size: S
approved_by: thomas
approved_at: 2026-12-16
---

# SPEC-0031 — Typecheck por flavor do registro gerado e IT-03 independente do eco do pnpm

<!-- Tier lite: bug fix ou mudança pequena, um módulo, sem mudança de contrato público, tamanho S. type: fix | feature | refactor. user_facing: true se o defeito aparece numa jornada do usuário (o teste de regressão deveria ser E2E). Se qualquer condição falhar, use o tier full. Substitua todos os marcadores com chaves duplas. -->

## 1. Problema
Pendências da SPEC-0027 (G4 e fechamento, 2026-12-16):
- `pnpm typecheck:local` roda, mas hoje não acha nada a mais que o `public`: o `.wxt` gerado é idêntico nos dois flavors (`diff -r` vazio) e o tipo de `virtual:stream-key` é o mesmo. A ligação gerada por flavor (registro `virtual:providers`) nunca é checada por tipo no `local`.
- O SPEC-0027:IT-03 (`tests/tooling/typecheck-flavors.test.ts`) prova que o `local` rodou só porque o pnpm ecoa o texto do script com `flavor-local`. Com `pnpm -s test` (modo silencioso) o eco some e o teste falha com `expected '\n' to contain 'flavor-local'`, sem nenhum defeito no código.
- A docstring do IT-03 ainda cita `wxt prepare --mode flavor-local`, trocado por `PREPARE_MODE` na Emenda 2 da SPEC-0027.

## 2. Causa Raiz
O registro de providers é gerado como JS por um módulo virtual e entra no `tsc` só pela declaração ambiente comum aos dois flavors; não há `paths` nem arquivo gerado por flavor que o `tsc` leia. O IT-03 mede a saída do pnpm, não o efeito do `typecheck:local`.

## 3. Mudança Proposta
1. O plugin de `virtual:providers` (`src/providers/build/plugin.ts`), no `wxt prepare`, grava `.wxt/providers-registry.ts` com o mesmo conjunto de providers do flavor de `generateRegistrySource`, em TypeScript: um `import` por provider e `export const providers: Provider[] = [...]`. O `tsconfig.json` inclui esse arquivo, então o `tsc` checa que o default export de cada provider do flavor é um `Provider`. O arquivo não entra em nenhum bundle (o build continua usando o módulo virtual).
2. O IT-03 prova que o `local` rodou por esse efeito: um provider temporário só `local` com default export que não é `Provider` faz o `typecheck:local` falhar e o `typecheck:public` passar. Passa com `pnpm test` e `pnpm -s test`.
3. A docstring do IT-03 descreve o `PREPARE_MODE`.

NÃO muda: o comportamento dos builds e do agrupamento; os nomes dos scripts.

**Padrão seguido:** `scripts/build/stream-key-plugin.ts` e `aes128-plugin.ts` (módulos virtuais por flavor), `tests/tooling/typecheck-flavors.test.ts` (SPEC-0027).

**Rollback:** revert do commit.

**Outras ocorrências:** Nenhuma.

## 4. Plano de Testes (TDD)
<!-- Mínimo: um teste de regressão que reproduz o problema e FALHA antes da correção, no nível em que o defeito aparece (IT para fronteiras de I/O, E2E para jornadas de usuário). Código sem cobertura: primeiro CH-xx fixando o comportamento atual. Tag no código: `SPEC-0031:<ID>`. Modo privado: sem tag no código; aponte o teste no fim da linha com `→ caminho::nome` (ex.: `→ tests/test_soma.py::test_soma`). Categoria sem teste: "N/A — motivo" SEM ID. -->
- Caracterização: N/A — o teste de typecheck dos dois flavors da SPEC-0027 já fixa o comportamento atual.
- **UT-01** — Dados providers `public` e `local`, o gerador do registro tipado do flavor `public` importa só os `public` e o do `local` importa todos, com `generic` por último e `providers: Provider[]` (mesma seleção de `generateRegistrySource`).
- **IT-01** — Com um provider temporário só `local` cujo default export não é `Provider`, `pnpm typecheck:local` falha citando `.wxt/providers-registry.ts` e `pnpm typecheck:public` passa; vale com `pnpm -s` (substitui a prova pelo eco no teste de typecheck da SPEC-0027).

## 5. Questões em Aberto
<!-- Dúvidas que impedem fechar a spec, respondidas ANTES do H1. Aberta: `- [ ] pergunta (quem responde)`. Respondida: `- [x] pergunta — resposta (quem, data)`. Com alguma aberta o G0 reprova. Sem dúvidas: escreva "Nenhuma". Dúvida que surge depois da aprovação vira impedimento (seção Registro de Impedimentos). -->
- [x] Como gerar tipos do registro `virtual:providers` por flavor: arquivo gerado no `wxt prepare` conforme o `FLAVOR`, ou `paths` por flavor num `tsconfig.local.json`? — arquivo gerado no `prepare`, no padrão dos módulos virtuais por flavor (Thomas, 2026-12-16)

## 6. Aprovação (H1)
Registrada no frontmatter (`approved_by`, `approved_at`) somente depois que o humano responder "Aprovado".

## 7. Checklist de Implementação
<!-- Preenchido na fase PLAN, após a aprovação. -->
- [ ] Test-writer: UT-01 (gerador do registro tipado, em `tests/`) e IT-01 (reescrever `tests/tooling/typecheck-flavors.test.ts`: provider temporário só `local` com tipo errado; sem depender do eco do pnpm; docstring com `PREPARE_MODE`) — vermelhos pelo motivo certo
- [ ] Implementer: gerador TS em `src/providers/build/generate.ts`; gravação de `.wxt/providers-registry.ts` no `prepare` pelo plugin; `tsconfig.json` inclui o arquivo; sem mudança no bundle
- [ ] Reviewer: bundle `public` e `local` iguais ao da `main`; `pnpm -s test` verde; o arquivo gerado nunca é importado pelo código

## 8. Registro de Gates
<!-- Status: PENDING | PASS | FAIL | N/A. PASS e N/A exigem evidência. -->
| Gate | Status | Evidência | Data |
|---|---|---|---|
| G0 Spec | PASS | validate: 0 erro(s) — 0f75acd (árvore suja) | 2026-12-16 |
| G1 Red | PASS | verify G1: PASS; `pnpm test` exit 1 (red: ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[8/8]⎯) — c54876a | 2026-12-16 |
| G2 Green | PASS | build exit 0 (✔ Finished in 772 ms); test exit 0 (Duration  162.38s (tests 97%, import 2%, transform 1%)); lint exit 0 (✔ Finished in 295 ms); coverage exit 0 (================================================================================) — 6651a35 | 2026-12-16 |
| G3 Arquitetura | PASS | arch_test exit 0 (✔ no dependency violations found (71 modules, 152 dependencies cruised)) — 6651a35 | 2026-12-16 |
| G4 Review | PASS | verify G1+G4: PASS; revisão: Reviewer independente: APPROVED @ 6651a35, 0 blocker/0 major; bundles public/local idênticos à main (diff -r); com a correção revertida UT-01 e IT-01 ficam vermelhos, restaurada voltam a verdes; pnpm -s test 701 passed; 4 minor (postinstall reprova provider.json inválido; erro no cleanup pode esconder o erro original; run interrompido pode deixar o provider temporário; sobreposição possível no pnpm coverage) — 6651a35 | 2026-12-16 |
| G5 Integração & CI | PASS | build exit 0 (✔ Finished in 696 ms); test exit 0 (Duration  196.27s (tests 97%, import 2%, transform 1%)); test_integration exit 0 (Duration  9.06s (tests 63%, transform 19%, import 14%, setup 4%, worker 1%)); test_e2e exit 0 (86 passed (2.1m)); arch_test exit 0 (✔ no dependency violations found (71 modules, 152 dependencies cruised)); security_scan exit 0 ([90m4:53PM[0m [32mINF[0m [1mno leaks found[0m) — ea067f7 (árvore suja) | 2026-12-16 |
| H2 Integração aprovada | PASS | aprovado por thomas — h2_policy auto-on-green (2026-10-02) e merge feito pelo Thomas (2026-12-16); PR #55 mergeado com CI verde @ 5715f29 | 2026-12-16 |
| G6 Deploy | PENDING | | |
| G7 Pronto & Docs | PENDING | | |

### Histórico de reprovações
- G1 FAIL 2026-12-16 — verify G1: FAIL — testes do plano sem tag no código versionado: SPEC-0031:IT-03 — 78434ea
- G1 PASS 2026-12-16 — depois de 1 reprovação(ões)
- G4 FAIL 2026-12-16 — verify G1+G4: PASS; revisão: Reviewer independente: APPROVE — bundles public/local idênticos à main (diff -r), UT-01/IT-01 falham sem a correção e passam com ela, pnpm -s test 701 passed; 0 blocker/major; minors: postinstall falha com provider.json inválido, falha no cleanup pode esconder a falha original, run interrompido pode deixar o provider temporário, sobreposição possível no pnpm coverage — 6651a35
- G4 PASS 2026-12-16 — depois de 1 reprovação(ões)

## 9. Registro de Impedimentos
<!-- Toda parada é registrada pelo Architect com `spec_graph.py impede` e fechada com `resolve` — não edite à mão. Tipos: spec (spec errada/incompleta → resolve com Emenda) | decisão (só o humano decide → resposta ou ADR) | trabalho (falta algo que exige código → SPEC-NNNN nova) | externo (acesso, ambiente, terceiro → ação tomada) | falha (3 FAILs seguidos no mesmo gate → diagnóstico e decisão). Com impedimento aberto a spec aparece como parada no INDEX e não pode ser fechada. -->
| ID | Aberto em | Fase/Gate | Tipo | Descrição | Tentativas | Responsável | Resolução | Fechado em |
|---|---|---|---|---|---|---|---|---|

## 10. Relatório de Entrega
<!-- Preenchido no CLOSE (G7). Para status implemented o validate exige tudo preenchido, todo teste do plano com PASS + evidência e a Definição de Pronto marcada. -->

### O que foi entregue

### Como foi feito

### Prova de Correção
<!-- type fix: teste de regressão falhou antes (commit red + saída) e passa depois (commit green + execução). Outros tipos: "N/A". -->

### Verificação
| Teste | Comportamento | Resultado | Evidência |
|---|---|---|---|

### Definição de Pronto
- [ ] Teste de regressão falhou antes e passa depois da correção
- [ ] Suíte completa, arquitetura e CI verdes (G2, G3, G5)
- [ ] Review independente sem achados blocker/major (G4)
- [ ] Padrão existente mantido
- [ ] Disponível no ambiente-alvo via pipeline (G6)
- [ ] Documentação/CHANGELOG atualizados quando aplicável (G7)
- [ ] Outras ocorrências registradas como novas specs (ou nenhuma)

### Deploy

### Pendências

## 11. Emendas
<!-- Mudança em spec aprovada: uma linha por emenda, aprovada pelo humano. -->
| Versão | Data | Mudança | Motivo | Specs impactadas | Aprovado por |
|---|---|---|---|---|---|
