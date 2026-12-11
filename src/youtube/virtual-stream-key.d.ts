/**
 * Tipos do módulo virtual `virtual:stream-key` (SPEC-0027): `undefined` no flavor `public`, a regra do
 * YouTube (`src/youtube/stream-key.ts`) no `local`.
 */
declare module 'virtual:stream-key' {
  export const streamKey: import('../core/candidates').StreamKeyFn | undefined;
}
