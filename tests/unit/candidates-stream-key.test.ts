/**
 * SPEC-0027 — agrupamento de cartões do YouTube (master googlevideo + media playlist `itag/313`).
 *
 * CH-01 caracteriza o comportamento atual de `groupCandidates` (a regra de `id` do googlevideo junta a
 * playlist `itag/313` ao master do mesmo `id`): passa antes da mudança e, depois dela, com o `streamKey`
 * do YouTube injetado.
 *
 * Contrato usado (SPEC-0027 §6):
 *  - `groupCandidates(candidates, opts?: { streamKey?: StreamKeyFn })` em src/core/candidates.ts; sem
 *    `opts.streamKey`, só o agrupamento por caminho/`groupKey`;
 *  - `streamKey: StreamKeyFn` em src/youtube/stream-key.ts (só no flavor local): `id` de `/id/<id>/` ou
 *    `?id=` em `googlevideo.com`/`*.googlevideo.com`; `undefined` em qualquer outra URL.
 */
import { describe, expect, it, vi } from 'vitest';
import { groupCandidates } from '../../src/core/candidates';
import type { VideoCandidate } from '../../src/core/contracts';
import { streamKey } from '../../src/youtube/stream-key';

const VIDEO_ID = '679c932c0f1248ab';
const YT = `https://rr1---sn-abc.googlevideo.com/videoplayback/expire/123/id/${VIDEO_ID}`;

function candidate(
  id: string,
  mediaUrl: string,
  over: Partial<VideoCandidate> = {},
): VideoCandidate {
  return {
    id,
    providerId: 'network',
    tabId: 1,
    pageUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    mediaUrl,
    protection: 'none',
    support: 'downloadable',
    frameId: 0,
    frameUrl: '',
    kind: 'hls',
    source: 'network',
    ...over,
  };
}

/** Master googlevideo resolvido, com a variante `itag/137` (caminho diferente da playlist `itag/313`). */
const master = candidate('c-yt-master', `${YT}/itag/0/source/youtube/hls_variant/file/index.m3u8`, {
  hls: {
    type: 'master',
    variants: [
      {
        index: 0,
        url: `${YT}/itag/137/source/youtube/playlist/index.m3u8`,
        bandwidth: 4_000_000,
        label: '1080p',
      },
    ],
    encrypted: false,
    live: false,
    fmp4: false,
  },
});

/** Media playlist `itag/313` do mesmo `id`, capturada na rede. */
const itagPlaylist = candidate(
  'c-yt-itag-313',
  `${YT}/itag/313/source/youtube/hls_playlist/file/index.m3u8`,
);

describe('SPEC-0027 agrupamento do YouTube', () => {
  it('SPEC-0027:CH-01 (guarda: passa antes da mudança) master googlevideo + playlist itag/313 do mesmo id viram um cartão com a playlist relacionada', () => {
    const groups = groupCandidates([master, itagPlaylist], { streamKey });

    expect(groups).toHaveLength(1);
    expect(groups[0]?.primary.id).toBe('c-yt-master');
    expect(groups[0]?.related.map((c) => c.id)).toEqual(['c-yt-itag-313']);
  });

  it('SPEC-0027:UT-01 groupCandidates com o streamKey do YouTube injetado junta a playlist itag/313 ao master do mesmo id, consultando a função injetada', () => {
    const injected = vi.fn(streamKey);

    const groups = groupCandidates([master, itagPlaylist], { streamKey: injected });

    expect(groups).toHaveLength(1);
    expect(groups[0]?.primary.id).toBe('c-yt-master');
    expect(groups[0]?.related.map((c) => c.id)).toEqual(['c-yt-itag-313']);
    // A regra vem da porta: a chave da playlist é pedida à função injetada.
    expect(injected).toHaveBeenCalledWith(itagPlaylist.mediaUrl);
  });

  it('SPEC-0027:UT-02 groupCandidates sem streamKey agrupa só por caminho: master e playlist itag/313 ficam em cartões separados, sem exceção', () => {
    const input = [master, itagPlaylist];

    const groups = groupCandidates(input);

    expect(groups.map((g) => g.primary.id)).toEqual(['c-yt-master', 'c-yt-itag-313']);
    expect(groups.map((g) => g.related)).toEqual([[], []]);
    // O agrupamento por caminho continua: a variante do master (mesmo caminho) é recolhida sob ele.
    const variant = candidate(
      'c-yt-variant-137',
      `${YT}/itag/137/source/youtube/playlist/index.m3u8?expire=999`,
    );
    const withVariant = groupCandidates([master, variant, itagPlaylist]);
    expect(withVariant.map((g) => g.primary.id)).toEqual(['c-yt-master', 'c-yt-itag-313']);
    expect(withVariant[0]?.related.map((c) => c.id)).toEqual(['c-yt-variant-137']);
  });
});

describe('SPEC-0027 regra do YouTube isolada (src/youtube/stream-key.ts)', () => {
  it('SPEC-0027:UT-03 streamKey extrai o id só de URLs googlevideo (/id/<id>/ ou ?id=) e devolve undefined para outro host e URL inválida', () => {
    expect(
      streamKey('https://rr1---sn.googlevideo.com/videoplayback/id/abc/itag/313/index.m3u8'),
    ).toBe('abc');
    expect(streamKey('https://rr1---sn.googlevideo.com/x?id=def')).toBe('def');
    expect(streamKey('https://cdn.x/id/abc/')).toBeUndefined();
    expect(streamKey('não é uma url')).toBeUndefined();
  });
});
