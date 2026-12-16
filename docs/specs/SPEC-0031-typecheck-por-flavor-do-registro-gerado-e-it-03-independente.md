---
id: SPEC-0031
title: Typecheck por flavor do registro gerado e IT-03 independente do eco do pnpm
tier: lite
type: fix
user_facing: false
status: proposed
created: 2026-12-16
parent:
depends_on: []
consumes_contract: []
touches: [package.json, wxt.config.ts, tsconfig.json, scripts/build/**, tests/**]
adrs: []
external: []
size: S
approved_by:
approved_at:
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
1. O `typecheck:local` passa a checar por tipo o registro de providers do `local` (decisão de como na Questão em Aberto).
2. O IT-03 prova que o `local` rodou por um efeito observável do próprio `typecheck:local` (por exemplo, um erro de tipo só possível no registro `local`), sem depender do eco do pnpm, e passa com `pnpm test` e `pnpm -s test`.
3. A docstring do IT-03 descreve o `PREPARE_MODE`.

NÃO muda: o comportamento dos builds e do agrupamento; os nomes dos scripts.

**Padrão seguido:** `scripts/build/stream-key-plugin.ts` e `aes128-plugin.ts` (módulos virtuais por flavor), `tests/tooling/typecheck-flavors.test.ts` (SPEC-0027).

**Rollback:** revert do commit.

**Outras ocorrências:** Nenhuma.

## 4. Plano de Testes (TDD)
<!-- Mínimo: um teste de regressão que reproduz o problema e FALHA antes da correção, no nível em que o defeito aparece (IT para fronteiras de I/O, E2E para jornadas de usuário). Código sem cobertura: primeiro CH-xx fixando o comportamento atual. Tag no código: `SPEC-0031:<ID>`. Modo privado: sem tag no código; aponte o teste no fim da linha com `→ caminho::nome` (ex.: `→ tests/test_soma.py::test_soma`). Categoria sem teste: "N/A — motivo" SEM ID. -->
- Caracterização: N/A — o IT-03 da SPEC-0027 já fixa o comportamento atual.
- **UT-01** — Dado `pnpm -s test` (modo silencioso), quando roda o teste de typecheck dos dois flavors, então ele passa e continua provando que o `local` foi checado.
- **IT-01** — Com um arquivo temporário que usa errado um tipo que só existe no registro `local`, `pnpm typecheck:local` falha e `pnpm typecheck:public` passa.

## 5. Questões em Aberto
<!-- Dúvidas que impedem fechar a spec, respondidas ANTES do H1. Aberta: `- [ ] pergunta (quem responde)`. Respondida: `- [x] pergunta — resposta (quem, data)`. Com alguma aberta o G0 reprova. Sem dúvidas: escreva "Nenhuma". Dúvida que surge depois da aprovação vira impedimento (seção Registro de Impedimentos). -->
- [ ] Como gerar tipos do registro `virtual:providers` por flavor: arquivo `.d.ts` gerado no `wxt prepare` conforme o `FLAVOR`, ou `paths` por flavor num `tsconfig.local.json`? (Architect propõe; Thomas aprova)

## 6. Aprovação (H1)
Registrada no frontmatter (`approved_by`, `approved_at`) somente depois que o humano responder "Aprovado".

## 7. Checklist de Implementação
<!-- Preenchido na fase PLAN, após a aprovação. -->

## 8. Registro de Gates
<!-- Status: PENDING | PASS | FAIL | N/A. PASS e N/A exigem evidência. -->
| Gate | Status | Evidência | Data |
|---|---|---|---|
| G0 Spec | PENDING | | |
| G1 Red | PENDING | | |
| G2 Green | PENDING | | |
| G3 Arquitetura | PENDING | | |
| G4 Review | PENDING | | |
| G5 Integração & CI | PENDING | | |
| H2 Integração aprovada | PENDING | | |
| G6 Deploy | PENDING | | |
| G7 Pronto & Docs | PENDING | | |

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
