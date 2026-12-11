/**
 * SPEC-0027 — agrupamento de cartões do YouTube (master googlevideo + media playlist `itag/313`).
 *
 * CH-01 caracteriza o comportamento atual de `groupCandidates` (a regra de `id` do googlevideo junta a
 * playlist `itag/313` ao master do mesmo `id`): passa antes da mudança.
 */
import { describe, expect, it } from 'vitest';
import { groupCandidates } from '../../src/core/candidates';
import type { VideoCandidate } from '../../src/core/contracts';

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
    const groups = groupCandidates([master, itagPlaylist]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.primary.id).toBe('c-yt-master');
    expect(groups[0]?.related.map((c) => c.id)).toEqual(['c-yt-itag-313']);
  });
});
