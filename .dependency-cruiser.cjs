/**
 * Regras de fronteira do ADR-0001 / ADR-0011. `pnpm arch` = depcruise src entrypoints.
 * Limitação conhecida: globais (`chrome.*`, `browser.*` injetado pelo WXT) não são imports e,
 * portanto, não são detectáveis aqui — cobertos por lint/revisão.
 */

/** Módulos que dão acesso a APIs de extensão/navegador (proibidos no core). */
const BROWSER_API_MODULES =
  '(^|/)node_modules/(wxt/(dist/)?(browser|testing|utils/(storage|content-script|inject-script))|@wxt-dev/browser|webextension-polyfill|@webext-core|@types/chrome|@types/webextension-polyfill)(/|\\.|$)';

/** Especificadores de módulo (não resolvidos pelo cruiser) que dão acesso a APIs de extensão. */
const BROWSER_API_SPECIFIERS =
  '^(#[a-z-]+|wxt/(browser|testing)|@wxt-dev/browser|webextension-polyfill|@webext-core/|@types/(chrome|webextension-polyfill))(/|$)';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-core-to-providers',
      comment: 'ADR-0001: o core não conhece providers (inversão de dependência).',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^src/providers/' },
    },
    {
      name: 'no-core-to-entrypoints',
      comment: 'ADR-0001: o core não depende de entrypoints/UI.',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^entrypoints/' },
    },
    {
      name: 'no-provider-to-provider',
      comment: 'ADR-0011: cada provider é isolado; nenhum importa outro provider.',
      severity: 'error',
      from: { path: '^src/providers/([^/]+)/' },
      to: { path: '^src/providers/[^/]+/', pathNot: '^src/providers/$1/' },
    },
    {
      name: 'no-provider-to-ui',
      comment: 'ADR-0001: providers não dependem de entrypoints/UI.',
      severity: 'error',
      from: { path: '^src/providers/' },
      to: { path: '^entrypoints/' },
    },
    {
      name: 'no-popup-to-providers',
      comment: 'ADR-0001: o popup fala com o core/background, nunca direto com providers.',
      severity: 'error',
      from: { path: '^entrypoints/popup/' },
      to: { path: '^src/providers/' },
    },
    {
      name: 'no-core-browser-api',
      comment: 'ADR-0001: o core é puro; APIs de navegador ficam em adaptadores.',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: `${BROWSER_API_MODULES}|${BROWSER_API_SPECIFIERS}` },
    },
    {
      name: 'not-to-unresolvable',
      comment:
        'Imports não resolvidos não podem escapar das regras de fronteira. Exceção documentada: ' +
        'aliases virtuais do WXT (#imports, #build, ...), que resolvem para .wxt (excluído) — no ' +
        'core eles são proibidos por no-core-browser-api — e os módulos virtuais `virtual:providers` ' +
        '(ADR-0011), `virtual:aes128-policy` e `virtual:aes128-decrypt` (SPEC-0017) e `virtual:stream-key` ' +
        '(SPEC-0027).',
      severity: 'error',
      from: { path: '^(src|entrypoints)/' },
      to: {
        couldNotResolve: true,
        pathNot:
          '^(#[a-z]|virtual:providers$|virtual:aes128-policy$|virtual:aes128-decrypt$|virtual:stream-key$)',
      },
    },
    {
      name: 'no-virtual-providers-outside-background',
      comment:
        'ADR-0001/ADR-0011: o registro de providers (`virtual:providers`) é consumido só pelo ' +
        'background; core, providers e popup nunca o importam.',
      severity: 'error',
      from: { pathNot: '^entrypoints/background(\\.ts$|/)' },
      to: { path: '^virtual:providers$' },
    },
    {
      name: 'no-aes128-in-core',
      comment: 'SPEC-0017: src/core não importa src/aes128 diretamente (inversão via porta).',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^src/aes128/' },
    },
    {
      name: 'no-virtual-aes128-policy-outside-background',
      comment: 'SPEC-0017: apenas o background consome virtual:aes128-policy.',
      severity: 'error',
      from: { pathNot: '^entrypoints/background(\\.ts$|/)' },
      to: { path: '^virtual:aes128-policy$' },
    },
    {
      name: 'no-virtual-aes128-decrypt-outside-offscreen',
      comment: 'SPEC-0017: apenas o offscreen consome virtual:aes128-decrypt.',
      severity: 'error',
      from: { pathNot: '^entrypoints/offscreen(\\.ts$|/)' },
      to: { path: '^virtual:aes128-decrypt$' },
    },
    {
      name: 'no-core-to-youtube',
      comment:
        'SPEC-0027/ADR-0011: src/core não importa src/youtube (regra de site só do flavor local, ' +
        'injetada pela porta StreamKeyFn via virtual:stream-key).',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^src/youtube/' },
    },
    {
      name: 'no-virtual-stream-key-outside-ui',
      comment: 'SPEC-0027: apenas o background e o popup consomem virtual:stream-key.',
      severity: 'error',
      from: { pathNot: '^entrypoints/(background|popup)(\\.ts$|/)' },
      to: { path: '^virtual:stream-key$' },
    },
    {
      name: 'm3u8-parser-only-in-core',
      comment: 'ADR-0013: m3u8-parser (parse puro de HLS) só pode ser importado por src/core.',
      severity: 'error',
      from: { pathNot: '^src/core/' },
      to: { path: '(^|/)node_modules/m3u8-parser(/|$)' },
    },
    {
      name: 'mux-js-only-in-offscreen',
      comment:
        'ADR-0013: mux.js (transmux TS->MP4) só pode ser importado por entrypoints/offscreen.',
      severity: 'error',
      from: { pathNot: '^entrypoints/offscreen/' },
      to: { path: '(^|/)node_modules/mux\\.js(/|$)' },
    },
    {
      name: 'mediabunny-only-in-offscreen',
      comment:
        'ADR-0014: mediabunny (junção de trilhas MP4) só pode ser importado por entrypoints/offscreen.',
      severity: 'error',
      from: { pathNot: '^entrypoints/offscreen/' },
      to: { path: '(^|/)node_modules/mediabunny(/|$)' },
    },
    {
      name: 'offscreen-merge-only-in-offscreen',
      comment:
        'ADR-0014: a junção (entrypoints/offscreen/merge*, único módulo que importa a mediabunny) só pode ' +
        'ser importada de dentro de entrypoints/offscreen.',
      severity: 'error',
      from: { pathNot: '^entrypoints/offscreen/' },
      to: { path: '^entrypoints/offscreen/merge[^/]*$' },
    },
    {
      name: 'no-circular',
      comment: 'Ciclos de importação são proibidos.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)\\.wxt/' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
};
