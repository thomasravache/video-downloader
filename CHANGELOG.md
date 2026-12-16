# Changelog

Todas as mudanças relevantes deste projeto são documentadas aqui.

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/)
e o projeto adota [Versionamento Semântico](https://semver.org/lang/pt-BR/).
Cada entrada cita a spec de origem (`SPEC-NNNN`); gere-as com `spec_graph.py report SPEC-NNNN --changelog`.

## [Unreleased]

## [0.1.0-rc.13] - 2026-12-16

### Fixed
- `pnpm typecheck` passa a checar por tipo os providers de cada flavor (registro gerado em `.wxt/providers-registry.ts` no `wxt prepare`), e o teste do typecheck dos dois flavors deixa de depender do eco do pnpm, passando também com `pnpm -s test` (SPEC-0031)

## [0.1.0-rc.12] - 2026-12-12

### Fixed
- O build público deixa de levar código específico do YouTube: o agrupamento de streams do googlevideo passa a vir de um módulo só do flavor `local`, com guardas no `flavor-guard`, no dependency-cruiser e no build; `pnpm typecheck` checa os dois flavors (SPEC-0027)
- Ao trocar de página, a aba esquece os vídeos da página anterior, e uma análise de HLS antiga não atualiza mais o ícone; a contagem do badge para um master HLS vindo da página ganha teste (SPEC-0029)
- `pnpm test:e2e <arquivo> --flavor public|local` passa a rodar só o arquivo pedido (SPEC-0030)

## [0.1.0-rc.11] - 2026-12-11

### Fixed
- O ícone da extensão aparece na toolbar desde a instalação, com estado padrão e dica traduzida, e o número no badge passa a ser o mesmo número de cartões do popup, também em downloads e em vídeos HLS (SPEC-0025)
- Respostas 304 da rede passam a ser capturadas; quando o `storage.session` enche, a lista limpa as abas fechadas, corta os itens mais antigos e tenta gravar de novo, sempre avisando o popup; abas substituídas pelo navegador deixam de acumular dados (SPEC-0026)
- O build falha quando `FLAVOR` diverge do modo, `FLAVOR` passa a ser tipado e o Vitest funciona com `FLAVOR=local` (SPEC-0007)

### Security
- `cross-spawn` transitivo fixado em 7.1.2

## [0.1.0-rc.10] - 2026-11-27

### Fixed
- O popup acompanha os vídeos que aparecem depois de aberto (revisão da lista de rede a cada 1 s, nova coleta na página a cada 3 s por até 30 s com a lista vazia ou a página restrita) e ganha os botões "Procurar de novo" e "Tentar de novo" (SPEC-0024)
- A falha da coleta em um frame deixa de esconder o vídeo que a rede capturou (SPEC-0024)
- Vídeos dentro de shadow DOM aberto passam a ser encontrados (SPEC-0024)
- Requisições de mídia feitas pelo service worker do site são atribuídas às abas abertas da mesma origem (SPEC-0024)
- Arquivos com `binary/octet-stream`, sem Content-Type ou `.mov` (`video/quicktime`) passam a ser aceitos; segmentos fMP4 `.mp4` deixam de virar cartões e de expulsar o manifesto da lista (SPEC-0024)
- A lista só é apagada quando o documento principal da aba é de fato trocado (não em 204 nem em link de download) (SPEC-0024)
- Aulas diferentes no mesmo caminho com `?id=` diferente viram cartões separados; parâmetros de assinatura continuam agrupados (SPEC-0024)
- Respostas de rede descartadas deixam de gerar trabalho no background (SPEC-0024)

### Security
- `vite` transitivo fixado em 8.3.8 (GHSA-587h-7wmj-h5pm)

## [0.1.0-rc.9] - 2026-10-08

### Added
- Rebranding ClipDrop com nova UI dark e indicador dinamico na toolbar (SPEC-0022)

## [0.1.0-rc.8] - 2026-10-08

### Fixed
- Transmux de audio HLS packed AAC com ID3 e normalizacao de track_id (SPEC-0021)

## [0.1.0-rc.7] - 2026-10-07

### Added
- Suporte a video HLS em MPEG-TS com audio separado e unificacao de cartoes (SPEC-0020)

## [0.1.0-rc.6] - 2026-10-07

### Added
- Suporte a HLS com audio separado em TS ou ADTS e desduplicacao no YouTube (SPEC-0019)

## [0.1.0-rc.5] - 2026-10-07

### Fixed
- Corrigir transmuxer HLS TS com MP4 compativel, ignorar legendas e enriquecer titulo (SPEC-0018)

## [0.1.0-rc.4] - 2026-10-06

### Added
- Contexto de requisição da página para buscar playlists e segmentos recusados com 403 (SPEC-0016, ADR-0015)
- HLS com criptografia AES-128 por chave de sessão no flavor local (SPEC-0017, ADR-0015)

## [0.1.0-rc.3] - 2026-10-03

### Added
- Download de HLS cujos segmentos são trechos de um único arquivo (`EXT-X-BYTERANGE`, `EXT-X-MAP` com `BYTERANGE`), com requisições `Range` validadas (só `206` com `Content-Range` coerente) e recusa antecipada acima do limite (SPEC-0013)
- Vídeo e áudio em playlists separadas (`EXT-X-MEDIA TYPE=AUDIO`) são baixados e juntados num único MP4, sem recodificar, com a biblioteca Mediabunny (MPL-2.0) carregada só quando há áudio separado; áudio criptografado, ao vivo ou inválido recusa o download inteiro (SPEC-0014, ADR-0014)
- Aviso de licenças de terceiros (`THIRD_PARTY_NOTICES.txt`) na raiz do pacote, sem nada na interface (SPEC-0014)
- Popup com um cartão por vídeo: fontes redundantes ficam recolhidas em "Outras fontes (N)" e, havendo mais de um idioma, um seletor de áudio; o MP4 mantém o idioma da faixa escolhida (SPEC-0015)

### Changed
- O cartão "arquivo" da página que aponta para a própria playlist HLS passa a ser o cartão HLS, com o título da página, em vez de oferecer o download do texto da playlist (SPEC-0013)
- O cartão `blob` ("Not supported yet") deixa de aparecer quando há outra fonte baixável na aba (SPEC-0013)
- Limite de memória de 512 MiB para downloads com junção de áudio e vídeo (SPEC-0014)

### Fixed
- Playlist com byte range deixa de falhar com "Could not read this video's playlist" (SPEC-0013)

## [0.1.0-rc.2] - 2026-10-02

### Added
- Detecção em iframes e acesso por site: permissão opcional pedida no popup no build `public` (SPEC-0009, ADR-0012)
- Detecção por rede (media sniffing) observando requisições de mídia, sem bloquear nem alterar tráfego (SPEC-0010)
- Playlists HLS: parser, escolha de variante e candidato no popup; HLS criptografado ou com DRM aparece como protegido (SPEC-0011)
- Download de HLS sem criptografia: busca dos segmentos, junção em MP4 e barra de progresso com cancelamento; playlists ao vivo, criptografadas ou com byte range são recusadas (SPEC-0012, ADR-0013)

### Changed
- Chrome mínimo 116 (`minimum_chrome_version`) por causa do documento offscreen (SPEC-0012)

## [0.1.0-rc.1] - 2026-10-02

### Added
- Detecção de vídeos diretos (MP4/WebM sem DRM) na página e download pelo popup; vídeos com DRM aparecem como protegidos, sem ação de download (SPEC-0005)
- Builds `public` (Chrome Web Store) e `local` a partir do mesmo código, com registro de providers por flavor (SPEC-0005, ADR-0011)
- Pipeline de release por tag: verificação de versão, `flavor-guard`, smoke E2E, GitHub Release e envio à Chrome Web Store (API v2) com aprovação (SPEC-0006)
- Harness de testes: Vitest (unit/integration), Playwright com a extensão carregada, dependency-cruiser e cobertura (SPEC-0003)
- Pipeline de CI no GitHub Actions com CodeQL, varredura de segredos, Dependabot e job SDD (SPEC-0004)
- Repositório e tooling: projeto WXT + TypeScript com builds `public` e `local`, i18n pt-BR/en, lint/format/typecheck, enforcement SDD e licença MIT (SPEC-0002)
