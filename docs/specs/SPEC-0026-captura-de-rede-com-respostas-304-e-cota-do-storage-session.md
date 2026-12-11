---
id: SPEC-0026
title: Captura de rede com respostas 304 e cota do storage.session
tier: lite
type: fix
user_facing: true
status: implemented
created: 2026-12-09
parent: SPEC-0023
depends_on: []
consumes_contract: []
touches:
  - src/core/network.ts
  - src/core/service.ts
  - entrypoints/background/index.ts
  - entrypoints/background/network.ts
  - src/core/diagnostics.ts
  - tests/unit/**
  - tests/integration/**
  - e2e/**
adrs: [ADR-0001, ADR-0002, ADR-0009]
external: []
size: S
approved_by: Thomas Ravache
approved_at: 2026-12-09
---

# SPEC-0026 — Captura de rede com respostas 304 e cota do storage.session

<!-- Tier lite: bug fix ou mudança pequena, um módulo, sem mudança de contrato público, tamanho S. type: fix | feature | refactor. user_facing: true se o defeito aparece numa jornada do usuário (o teste de regressão deveria ser E2E). Se qualquer condição falhar, use o tier full. Substitua todos os marcadores com chaves duplas. -->

## 1. Problema
Pendência da SPEC-0024 (não-objetivo, risco baixo e não verificado): (a) uma resposta `304 Not Modified` de manifesto ou arquivo de vídeo, servida do cache do navegador, pode não passar pela classificação de rede e o vídeo não aparece no popup; (b) com muitas abas e respostas, a lista por aba e a revisão (`vd:netrev:<aba>`) em `storage.session` podem esbarrar na cota da área (10 MB), e a gravação falha sem aviso. Primeiro passo: reproduzir os dois casos com teste antes de decidir a correção.

## 2. Causa Raiz
Levantamento no código (2026-12-09):
- **304:** `classifyMedia` (`src/core/network.ts:89`) só aceita `GET` com status 200 ou 206; qualquer outro status é descartado antes de olhar extensão e Content-Type. O teste `tests/unit/network-classify.test.ts:168-172` fixa o descarte de 304. A captura usa só `webRequest.onResponseStarted` (`entrypoints/background/index.ts:163-185`) e não lê `fromCache`. Não está confirmado se o Chrome entrega 304 ou 200 com `fromCache: true` numa revalidação condicional; o E2E-01 decide.
- **Cota:** a lista por aba (`vd:net:<aba>`, até 50 entradas de 0,5–30 KB, com o `hls` resolvido) e a revisão (`vd:netrev:<aba>`) ficam no `storage.session` (10 MB), junto com os jobs HLS (`vd:jobs`). Não há teto global nem reação ao erro de cota: `add` só registra `network.store_failed` (`src/core/service.ts:934-939`) e o candidato some. A lista e a revisão são gravadas em dois `set` (`network.ts:293-296`): se o segundo falha, a lista muda sem a revisão e o popup não se atualiza.
- **Chaves órfãs:** não há `tabs.onReplaced` (aba pré-renderizada ou trocada), então `vd:net:*` e `vd:netrev:*` da aba antiga ficam no `storage.session` até o navegador reiniciar.

## 3. Mudança Proposta
1. `classifyMedia` aceita status 304 com as mesmas regras de extensão e Content-Type do 200; o tamanho mínimo só vale quando o tamanho é conhecido (como hoje).
2. A lista e a revisão da aba são gravadas num único `storage.session.set` (atômico): nunca mais lista nova com revisão velha.
3. Quando um `set` da rede falha (em `add` ou `update`), o `NetworkStore` apaga as chaves `vd:net:*`/`vd:netrev:*` de abas que não existem mais (lista das abas abertas pela porta), corta a lista da aba para metade do teto (`MAX_PER_TAB / 2`, saindo primeiro os `file` mais antigos) e tenta gravar uma vez mais; toda gravação que muda a lista leva a revisão incrementada no mesmo `setMany` (sem `setMany`, a revisão é gravada antes da lista). Se ainda falhar, registra `network.store_failed` com `{ tabId, reason, retried: true }` e incrementa o contador `network.store_failed` do diagnóstico.
4. `tabs.onReplaced` esquece a aba substituída (mesmo caminho do `tabs.onRemoved`).

NÃO muda: o formato das entradas da lista, o teto de 50 por aba, a ordem de eviction da SPEC-0024 (D5), as chaves de `vd:jobs` e a regra de troca de documento (D7).

**Padrão seguido:** `NetworkStore` e `classifyMedia` em `src/core/network.ts` (SPEC-0010/SPEC-0024), o tratamento de erro de `service.onNetworkResponse` e a ligação de `tabs.onRemoved` em `entrypoints/background/index.ts`.

**Rollback:** revert do merge na `main` e publicação da rc anterior; nada é persistido em disco (só `storage.session`).

**Outras ocorrências:** Nenhuma — `vd:jobs` (`src/core/hls-download/jobs.ts`) já trata o próprio erro de gravação; a limpeza de órfãos do item 3 libera espaço para ele também.

## 4. Plano de Testes (TDD)
<!-- Mínimo: um teste de regressão que reproduz o problema e FALHA antes da correção, no nível em que o defeito aparece (IT para fronteiras de I/O, E2E para jornadas de usuário). Código sem cobertura: primeiro CH-xx fixando o comportamento atual. Tag no código: `SPEC-0026:<ID>`. Modo privado: sem tag no código; aponte o teste no fim da linha com `→ caminho::nome` (ex.: `→ tests/test_soma.py::test_soma`). Categoria sem teste: "N/A — motivo" SEM ID. -->
- **CH-01** — Dado o `NetworkStore` atual com uma porta em memória, quando chegam 60 `file` e 1 manifesto e depois a aba é esquecida, então a lista tem o manifesto e os 49 `file` mais recentes, e `forget` remove `vd:net:<aba>` e `vd:netrev:<aba>`. (guarda: passa antes da mudança)
- **UT-01** — Dado `classifyMedia` com `GET` 304 para `.m3u8` sem Content-Type, `.mp4` sem Content-Type nem Content-Length e `.mp4` com `text/html`, então os resultados são `hls`, `file` e `null`; 204, 301, 403, 404 e 500 continuam descartados (o teste antigo passa a cobrir só esses).
- **UT-02** — Dada uma porta cujo `set` grava as chaves recebidas numa só chamada, quando `add` acrescenta um candidato, então lista e revisão chegam no mesmo `set`; e com uma porta cujo `set` rejeita, nem a lista nem a revisão mudam.
- **UT-03** — Dada uma porta cujo primeiro `set` rejeita com erro de cota e que tem chaves `vd:net:` de abas fechadas, quando `add` grava, então as chaves das abas fechadas são removidas, a lista da aba é cortada para 25 (manifestos ficam) e o segundo `set` grava; com o segundo `set` também rejeitando, o diagnóstico tem `network.store_failed` com `retried: true`, o contador sobe e nenhuma URL aparece.
- **UT-04** — Dada uma URL já na lista e uma porta cujo primeiro `set` rejeita com erro de cota, quando `add` a observa de novo, então a nova tentativa grava a lista cortada e a revisão incrementada no mesmo `setMany`; e `update` de um candidato (com `hls` resolvido) sob o mesmo erro limpa órfãos, corta e tenta de novo, mantendo o candidato atualizado na lista.
- **UT-05** — Dada uma porta sem `setMany`, quando `add` grava e só a escrita da lista falha, então a revisão já foi gravada antes (o popup só se atualiza de novo; nunca fica com lista nova e revisão velha); e o contador `network.store_failed` só sobe quando a falha vem depois da nova tentativa (erro de leitura registra o log sem contar).
- **IT-01** — Background com `fakeBrowser`: `tabs.onReplaced(novo, antigo)` remove `vd:net:<antigo>` e `vd:netrev:<antigo>`; e uma resposta 304 de `.m3u8` na aba vira candidato e incrementa a revisão.
- **E2E-01** — [jornada: baixar-hls] Página de fixture servida com `ETag`/`Cache-Control: no-cache` para o `.m3u8`; o usuário abre a página, recarrega (revalidação condicional) e abre o popup: o vídeo HLS aparece. Se o Chrome entregar 200 com `fromCache` em vez de 304, o teste passa antes da correção e o item 1 vira só robustez (registrado no Relatório de Entrega).

## 5. Questões em Aberto
<!-- Dúvidas que impedem fechar a spec, respondidas ANTES do H1. Aberta: `- [ ] pergunta (quem responde)`. Respondida: `- [x] pergunta — resposta (quem, data)`. Com alguma aberta o G0 reprova. Sem dúvidas: escreva "Nenhuma". Dúvida que surge depois da aprovação vira impedimento (seção Registro de Impedimentos). -->
- [x] Tratar 304 e cota agora? — Sim, aprovado em piloto automático (Thomas Ravache, 2026-12-09: "as specs estão todas aprovadas")

## 6. Aprovação (H1)
Registrada no frontmatter (`approved_by`, `approved_at`) somente depois que o humano responder "Aprovado".

## 7. Checklist de Implementação
**Fase 0: Caracterização**
- [x] CH-01 escrito com a tag `SPEC-0026:CH-01`, passando no código atual, commitado antes de qualquer mudança

**Fase 1: Correção**
- [x] Red: UT-01, UT-02, UT-03, IT-01 e E2E-01 falhando pelo motivo certo (E2E-01 pode passar antes: registrar)
- [x] Green: 304 aceito; lista e revisão num só `set`; limpeza de órfãos + corte + nova tentativa; `tabs.onReplaced`
- [x] Validar: build + suíte completa + arquitetura (G2/G3)
- [x] Emenda 2: Red UT-04 e UT-05; Green revisão na nova tentativa, `update` com recuperação, revisão antes da lista sem `setMany`, contador

**Fase final: Integração, entrega e documentação**
- [x] Review independente (G4)
- [x] Integração + CI verde (G5) e aprovação (H2)
- [x] Deploy via pipeline com smoke/E2E no ambiente (G6)
- [x] Relatório de Entrega, docs raiz e CHANGELOG (G7)

## 8. Registro de Gates
<!-- Status: PENDING | PASS | FAIL | N/A. PASS e N/A exigem evidência. -->
| Gate | Status | Evidência | Data |
|---|---|---|---|
| G0 Spec | PASS | validate: 0 erro(s) — fc66e21 | 2026-12-09 |
| G1 Red | PASS | verify G1: PASS; `pnpm test` exit 1 (red: ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[5/5]⎯) — 0dc1833 | 2026-12-09 |
| G2 Green | PASS | build exit 0 (✔ Finished in 437 ms); test exit 0 (Duration  79.15s (tests 96%, import 3%, transform 1%)); lint exit 0 (✔ Finished in 233 ms); coverage exit 0 (================================================================================) — 71466ad | 2026-12-09 |
| G3 Arquitetura | PASS | arch_test exit 0 (✔ no dependency violations found (66 modules, 146 dependencies cruised)) — 71466ad | 2026-12-09 |
| G4 Review | PASS | verify G1+G4: PASS; revisão: Reviewer independente (2 rodadas): APPROVED @ 71466ad, 0 blocker/0 major; achados da 1ª rodada corrigidos (Emenda 2); 1 minor: keepId pode tirar um manifesto em vez do candidato protegido (só na nova tentativa, com mais de 24 manifestos) — registrado no Relatório — 71466ad | 2026-12-09 |
| G5 Integração & CI | PASS | build exit 0 (✔ Finished in 435 ms); test exit 0 (Duration  78.74s (tests 96%, import 2%, transform 1%)); test_integration exit 0 (Duration  5.54s (tests 69%, transform 15%, import 13%, setup 3%, worker 1%)); test_e2e exit 0 (86 passed (1.5m)); arch_test exit 0 (✔ no dependency violations found (66 modules, 146 dependencies cruised)); security_scan exit 0 ([90m6:25PM[0m [32mINF[0m [1mno leaks found[0m) — 91b0a32 | 2026-12-09 |
| H2 Integração aprovada | PASS | aprovado por thomas — h2_policy auto-on-green (2026-10-02) e pedido de merge no chat em 2026-12-11; PR #46 mergeado com CI verde @ 9c1895e | 2026-12-11 |
| G6 Deploy | PASS | smoke_test exit 0 (86 passed (1.7m)); nota: release v0.1.0-rc.11 (run 48873602939): verify-version, build, flavor-guard, smoke e github-release ✓; pré-release com os zips public e local; webstore aguardando aprovação do Thomas no environment — 5e5a6dd | 2026-12-11 |
| G7 Pronto & Docs | PASS | Relatório de Entrega e Definição de Pronto: ok — de39a63 (árvore suja) | 2026-12-11 |

### Histórico de reprovações
- G4 FAIL 2026-12-09 — Reviewer independente: CHANGES_REQUESTED @ 6eb60aa — 1 major (retry de URL já vista grava lista cortada sem revisão), 3 minor; Emenda 2 — c5afbb7
- G4 PASS 2026-12-09 — depois de 1 reprovação(ões)

## 9. Registro de Impedimentos
<!-- Toda parada é registrada pelo Architect com `spec_graph.py impede` e fechada com `resolve` — não edite à mão. Tipos: spec (spec errada/incompleta → resolve com Emenda) | decisão (só o humano decide → resposta ou ADR) | trabalho (falta algo que exige código → SPEC-NNNN nova) | externo (acesso, ambiente, terceiro → ação tomada) | falha (3 FAILs seguidos no mesmo gate → diagnóstico e decisão). Com impedimento aberto a spec aparece como parada no INDEX e não pode ser fechada. -->
| ID | Aberto em | Fase/Gate | Tipo | Descrição | Tentativas | Responsável | Resolução | Fechado em |
|---|---|---|---|---|---|---|---|---|

## 10. Relatório de Entrega
<!-- Preenchido no CLOSE (G7). Para status implemented o validate exige tudo preenchido, todo teste do plano com PASS + evidência e a Definição de Pronto marcada. -->

### O que foi entregue
Captura de rede robusta a revalidação e a cota: `classifyMedia` aceita 304 com as regras do 200; lista e revisão da aba são gravadas num único `setMany`; quando o `storage.session` recusa uma gravação (em `add` ou `update`), a store apaga as chaves de abas fechadas, corta a lista da aba para 25 (manifestos e o candidato atual ficam) e tenta de novo, sempre levando a revisão junto; se ainda falhar, registra `network.store_failed` com `retried: true` e o contador. `tabs.onReplaced` esquece a aba substituída. Publicado em `v0.1.0-rc.11`.

### Como foi feito
`src/core/network.ts` (`classifyMedia`, `NetworkStore.writeList` com limpeza, corte e nova tentativa; `SessionStoragePort.setMany`/`openTabIds`), `src/core/service.ts` (contagem só para `NetworkStoreWriteError`), `src/core/diagnostics.ts` (contador) e `entrypoints/background/index.ts` (`forgetTab` em `onRemoved` e `onReplaced`), seguindo a referência `NetworkStore` da SPEC-0010/0024. Sem permissões nem dependências novas. TDD: caracterização ee9a311, scaffold 75cd14a, red 10fec3e, 0dc1833 e a546eed (Emenda 2), green 6eb60aa e 20bbb77.

### Prova de Correção
G1 registrou o red em 0dc1833 com CH-01 passando. Achado do E2E-01: numa revalidação condicional o Chrome entrega à extensão 200 com `fromCache: true`, não 304, e o teste passou antes da correção; aceitar 304 ficou como robustez, como a spec previa. Os defeitos reais eram a gravação em dois passos, a falta de reação à cota e as chaves órfãs de `onReplaced`: os testes UT-02..05 e IT-01 falhavam antes e passam depois (G2 @ 71466ad, G5 @ 91b0a32, `main` @ 6d1f2e1).

### Verificação
| Teste | Comportamento | Resultado | Evidência |
|---|---|---|---|
| CH-01 | eviction (manifesto + 49 `file` recentes) e `forget` preservados | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-01 | 304 aceito para `.m3u8`/`.mp4`; 204/301/403/404/500 descartados | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-02 | lista e revisão no mesmo `set`; falha não muda nenhuma | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-03 | cota: limpa órfãos, corta para 25, nova tentativa, log sem URL | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-04 | nova tentativa leva a revisão (URL já vista) e `update` também se recupera | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| UT-05 | sem `setMany`, revisão antes da lista; contador só após nova tentativa | PASS | `pnpm test` 681 passed @ 6d1f2e1 |
| IT-01 | `onReplaced` apaga as chaves da aba antiga; 304 de `.m3u8` vira candidato | PASS | `pnpm test:integration` 358 passed @ 6d1f2e1 |
| E2E-01 | HLS revalidado pelo cache aparece no popup | PASS | G6 smoke `pnpm test:e2e` 86 passed @ 34c1aa1; CI release v0.1.0-rc.11 job smoke ✓ |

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
- Minor do G4 sem mudança de código: o `keepId` da nova tentativa protege o candidato atual também na ordem D5, então, quando ele é o único `file`, sai um manifesto no lugar dele (só no caminho de corte, com mais de 24 manifestos na aba). Fica documentado aqui.
- SPEC-0029 (proposta) — ajustes menores do indicador (SPEC-0025).

## 11. Emendas
<!-- Mudança em spec aprovada: uma linha por emenda, aprovada pelo humano. -->
| Versão | Data | Mudança | Motivo | Specs impactadas | Aprovado por |
|---|---|---|---|---|---|
| 1 (escopo) | 2026-12-09 | `touches` ganha `src/core/diagnostics.ts` (contador `network.store_failed` em `NetworkOutcome`). A porta do `storage.session` ganha `setMany` (gravação atômica) e `openTabIds` (abas abertas), opcionais. O harness de integração passa a ter um stub de `tabs.onReplaced`, que o `fakeBrowser` não implementa. No G1 o Chrome entregou 200 com `fromCache: true` na revalidação condicional (E2E-01 passa antes da correção), então o item 1 (304) é só robustez | descoberto no G1 pelo Test-writer | — | Architect, sob a autorização de piloto automático "com o recomendado" do Thomas (2026-12-09) |
| 2 | 2026-12-09 | Nova tentativa sempre grava a revisão junto com a lista mudada (também para URL já vista); limpeza + corte + nova tentativa valem para `update`; sem `setMany`, revisão antes da lista; contador `network.store_failed` só para falha depois da nova tentativa. Testes novos UT-04 e UT-05 | G4 (CHANGES_REQUESTED @ 6eb60aa): achado major (lista cortada sem revisão) e minors 2–4 do Reviewer | — | Architect, sob a autorização de piloto automático "com o recomendado" do Thomas (2026-12-09) |
