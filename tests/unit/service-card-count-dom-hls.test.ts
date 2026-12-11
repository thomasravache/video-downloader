/**
 * Contrato usado (SPEC-0029 §3.1, m1; SPEC-0025 §6, I3), src/core/service.ts:
 *   - `detect` guarda o último resultado de DOM da aba; `cardCount(tabId)` =
 *     groupCandidates(mergeCandidates(<último DOM>, NetworkStore.forTab(tabId))).length;
 *   - `resolveHls` de um master que só o DOM encontrou troca, no último DOM da aba, o candidato pelo
 *     resolvido (com `hls`): a contagem passa a agrupar as variantes sob ele, como o popup.
 * O provider é um dublê que devolve um master HLS do DOM (os providers de site do flavor local fazem isso;
 * o `generic` só produz `kind: 'file'`). As playlists vêm de um `fetchPlaylist` em memória.
 */
import { describe, expect, it, vi } from 'vitest';
import { groupCandidates } from '../../src/core/candidates';
import type {
  DetectResponse,
  Provider,
  ResolveHlsResponse,
  VideoCandidate,
} from '../../src/core/contracts';
import { createDiagnostics } from '../../src/core/diagnostics';
import { mergeCandidates } from '../../src/core/network';
import { createService } from '../../src/core/service';
import { SELF, candidate, newStore } from './support/detect-service';

const TAB = 7;
const PAGE = 'https://site.example.test/aula';
const CDN = 'https://cdn.example.test/curso';
const MASTER_URL = `${CDN}/master.m3u8`;
const VARIANT_URL = `${CDN}/720p.m3u8`;

const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720
720p.m3u8
`;
const MEDIA = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXTINF:6.0,
seg0.ts
#EXT-X-ENDLIST
`;

/** Master HLS achado só no DOM, ainda sem `hls`. */
const domMaster: VideoCandidate = candidate(TAB, MASTER_URL, {
  providerId: 'site-dublê',
  pageUrl: PAGE,
  frameUrl: PAGE,
  kind: 'hls',
  source: 'dom',
  support: 'unsupported-stream',
});

function setup() {
  const provider: Provider = {
    id: 'site-dublê',
    flavors: ['local'],
    matches: () => true,
    detect: () => Promise.resolve([{ ...domMaster }]),
  };
  const fetchPlaylist = vi.fn((url: string) => {
    if (url === MASTER_URL) {
      return Promise.resolve(MASTER);
    }
    if (url === VARIANT_URL) {
      return Promise.resolve(MEDIA);
    }
    return Promise.reject(new Error('HLS_FETCH_FAILED: status 404'));
  });
  const network = newStore();
  const service = createService({
    extensionId: SELF,
    providers: [provider],
    scripting: { collectVideos: vi.fn().mockResolvedValue([]) },
    downloads: { download: vi.fn().mockResolvedValue(1) },
    tabs: { getUrl: () => Promise.resolve(PAGE) },
    permissions: {
      contains: () => Promise.resolve(false),
      request: () => Promise.resolve(false),
    },
    diagnostics: createDiagnostics(),
    network,
    playlists: { fetchPlaylist },
  });
  return { service, network };
}

describe('service.cardCount: master HLS só do DOM resolvido depois (SPEC-0029 m1)', () => {
  it('SPEC-0029:UT-01 master HLS só do DOM da aba 7 com cardCount 1, resolvido num master de uma variante: o último DOM guarda o resolvido e cardCount continua 1, igual ao popup (também quando a variante aparece na rede)', async () => {
    const { service, network } = setup();

    const detected = (await service.handle(
      { type: 'detect', tabId: TAB },
      { id: SELF },
    )) as DetectResponse;
    if (!detected.ok) {
      throw new Error(`detect falhou: ${JSON.stringify(detected)}`);
    }
    expect(detected.candidates).toHaveLength(1);
    expect(detected.candidates[0]).toMatchObject({ id: domMaster.id, kind: 'hls', source: 'dom' });
    expect(await network.forTab(TAB)).toEqual([]);
    expect(await service.cardCount(TAB)).toBe(1);

    const resolved = (await service.handle(
      { type: 'resolveHls', candidateId: domMaster.id },
      { id: SELF },
    )) as ResolveHlsResponse;
    if (!resolved.ok) {
      throw new Error(`resolveHls falhou: ${JSON.stringify(resolved)}`);
    }
    expect(resolved.hls.type).toBe('master');
    expect(resolved.hls.variants).toHaveLength(1);

    expect(await service.cardCount(TAB)).toBe(1);

    // A playlist da variante aparece na rede da aba: o popup (com o master resolvido) a agrupa sob o
    // master; o `cardCount` só dá o mesmo se o último DOM guardou o candidato resolvido (senão, 2).
    await network.add(
      TAB,
      candidate(TAB, VARIANT_URL, { kind: 'hls', support: 'unsupported-stream' }),
    );
    const popupCards = groupCandidates(
      mergeCandidates(
        detected.candidates.map((c) => (c.id === domMaster.id ? { ...c, hls: resolved.hls } : c)),
        await network.forTab(TAB),
      ),
    ).length;
    expect(popupCards).toBe(1);
    expect(await service.cardCount(TAB)).toBe(popupCards);
  });
});
