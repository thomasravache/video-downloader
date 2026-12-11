/**
 * SPEC-0027 — regra de agrupamento do YouTube, exclusiva do flavor `local` (ADR-0011). Chega ao core pela
 * porta `StreamKeyFn` através do módulo virtual `virtual:stream-key` (stub `undefined` no `public`).
 * O marcador abaixo é procurado pelo `flavor-guard` e pelo teste de build: não pode existir no `public`.
 */
import type { StreamKeyFn } from '../core/candidates';

export const VD_YOUTUBE_LOCAL_ONLY = 'VD_YOUTUBE_LOCAL_ONLY';

/** Identificador de stream de vídeo do YouTube (`/id/<id>/` ou `?id=<id>`) em `googlevideo.com`. */
function youtubeStreamKey(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.hostname !== 'googlevideo.com' && !parsed.hostname.endsWith('.googlevideo.com')) {
    return undefined;
  }
  const pathMatch = /\/id\/([^/]+)/.exec(parsed.pathname);
  if (pathMatch?.[1]) {
    return pathMatch[1];
  }
  const queryId = parsed.searchParams.get('id');
  return queryId === null || queryId === '' ? undefined : queryId;
}

/**
 * A regra entregue pela porta. O marcador viaja junto com a função (e não só como export solto, que o
 * bundler descartaria): é por ele que o `flavor-guard` e o teste de build acham a regra num bundle.
 */
export const streamKey: StreamKeyFn = Object.assign(youtubeStreamKey, {
  localOnly: VD_YOUTUBE_LOCAL_ONLY,
});
