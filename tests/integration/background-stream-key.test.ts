/**
 * SPEC-0027:IT-02 — o badge e o popup contam igual com a regra do YouTube injetada (SPEC-0025).
 *
 * Contrato usado (SPEC-0027 §4/§6):
 *  - o background importa `streamKey` de `virtual:stream-key` e o passa a `createService({ streamKey })`;
 *    `service.cardCount` usa `groupCandidates(..., { streamKey })`;
 *  - sob o Vitest, `virtual:stream-key` é o stub público (`undefined`); aqui o módulo é substituído pelo
 *    `streamKey` de src/youtube/stream-key.ts (o do flavor local), embrulhado num espião.
 * As playlists googlevideo são servidas por um `fetch` falso (o fetcher real exige URL final http(s)).
 */
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DetectResponse, ResolveHlsResponse } from '../../src/core/contracts';
import { injected, page, startBackground } from './support/background';
import { HLS_TYPE } from './support/playlist-server';

const injectedStreamKey = vi.hoisted(() => vi.fn<(url: string) => string | undefined>());

vi.mock('virtual:stream-key', async () => {
  const youtube = await import('../../src/youtube/stream-key');
  injectedStreamKey.mockImplementation(youtube.streamKey);
  return { streamKey: injectedStreamKey };
});

type Fn = (...args: unknown[]) => unknown;

const PAGE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const YT = 'https://rr1---sn-abc.googlevideo.com/videoplayback/expire/123/id/679c932c0f1248ab';
const MASTER_URL = `${YT}/itag/0/source/youtube/hls_variant/file/index.m3u8`;
const VARIANT_URL = `${YT}/itag/137/source/youtube/playlist/index.m3u8`;
/** Media playlist `itag/313` do mesmo `id`: caminho diferente de qualquer variante do master. */
const ITAG_URL = `${YT}/itag/313/source/youtube/hls_playlist/file/index.m3u8`;
const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080
${VARIANT_URL}
`;
const MEDIA = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXTINF:4.0,
seg0.ts
#EXT-X-ENDLIST
`;
const PLAYLISTS = new Map([
  [MASTER_URL, MASTER],
  [VARIANT_URL, MEDIA],
  [ITAG_URL, MEDIA],
]);
const HLS_HEADERS = { 'Content-Type': HLS_TYPE, 'Content-Length': '700' };

afterEach(() => {
  vi.restoreAllMocks();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const badge = (tabId: number) => fakeBrowser.action.getBadgeText({ tabId });

/** `fetch` falso: só as playlists googlevideo acima respondem (com `response.url` http(s), como no navegador). */
function serveMaster(): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = input instanceof Request ? input.url : String(input);
    const text = PLAYLISTS.get(url);
    if (text === undefined) {
      return Promise.resolve(new Response('', { status: 404 }));
    }
    const response = new Response(text, { status: 200, headers: { 'content-type': HLS_TYPE } });
    Object.defineProperty(response, 'url', { value: url });
    return Promise.resolve(response);
  });
}

describe('SPEC-0027:IT-02 background com streamKey injetado', () => {
  it('SPEC-0027:IT-02 master googlevideo + playlist itag do mesmo id capturados na rede dão cardCount 1 e badge "1" depois do resolveHls, com a regra vinda da porta', async () => {
    serveMaster();
    const bg = startBackground();
    vi.spyOn(fakeBrowser.action as unknown as Record<string, Fn>, 'setIcon').mockResolvedValue(
      undefined,
    );
    const tabId = await bg.newTab(PAGE);
    await bg.network.respond({ url: MASTER_URL, tabId, headers: HLS_HEADERS });
    await bg.network.respond({ url: ITAG_URL, tabId, headers: HLS_HEADERS });

    // O popup abre: detect da aba (página sem <video>) e resolveHls do master, como em popup/main.ts.
    bg.executeScript.mockResolvedValue([injected({ frameId: 0, snapshot: page([]) })]);
    const detected = (await bg.send({ type: 'detect', tabId })) as DetectResponse;
    if (!detected.ok) {
      throw new Error(`detect falhou: ${JSON.stringify(detected)}`);
    }
    const master = detected.candidates.find((c) => c.mediaUrl === MASTER_URL);
    expect(master).toBeDefined();
    expect(detected.candidates.some((c) => c.mediaUrl === ITAG_URL)).toBe(true);

    const resolved = (await bg.send({
      type: 'resolveHls',
      candidateId: master?.id,
    })) as ResolveHlsResponse;
    expect(resolved.ok, JSON.stringify(resolved)).toBe(true);
    await settle();

    expect(await badge(tabId)).toBe('1');
    // A junção veio da função injetada (virtual:stream-key), não de uma regra embutida no core.
    expect(injectedStreamKey).toHaveBeenCalledWith(ITAG_URL);
  });
});
