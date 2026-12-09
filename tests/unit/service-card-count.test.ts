/**
 * Contrato usado (SPEC-0025 §6, I3), src/core/service.ts:
 *   createService(...).cardCount(tabId): Promise<number> = número de cartões que o popup mostraria para a aba:
 *     groupCandidates(mergeCandidates(<último DOM da aba, guardado pelo `detect`>, NetworkStore.forTab(tabId))).length
 *     (`groupCandidates` já aplica `hideRedundantCandidates`).
 *   Uma fonte só: o mesmo cálculo que o popup faz sobre a resposta do `detect`.
 *   Emenda v2 (UT-09): o resultado de DOM de um `detect` só é guardado se a aba não sofreu `clearNetwork`
 *     (troca de documento, SPEC-0024) durante a coleta.
 */
import { describe, expect, it, vi } from 'vitest';
import type { DetectResponse, VideoCandidate } from '../../src/core/contracts';
import type { HlsInfo } from '../../src/core/hls';
import { SELF, candidate, pageWithVideo, setupService } from './support/detect-service';

const TAB = 1;
const MP4 = 'https://cdn.example.test/v/aula.mp4';
const CDN = 'https://cdn.example.test/curso';

function masterOf(name: string, variants: string[]): VideoCandidate {
  const hls: HlsInfo = {
    type: 'master',
    variants: variants.map((v, index) => ({
      index,
      url: `${CDN}/${v}`,
      bandwidth: 1000 - index,
      label: `${String(index)}p`,
    })),
    encrypted: false,
    live: false,
    fmp4: false,
  };
  return candidate(TAB, `${CDN}/${name}`, { kind: 'hls', support: 'downloadable', hls });
}

const playlist = (name: string): VideoCandidate =>
  candidate(TAB, `${CDN}/${name}`, { kind: 'hls', support: 'unsupported-stream' });

describe('service.cardCount: contagem única do popup e do badge (I3)', () => {
  it('SPEC-0025:UT-05 1 candidato só do DOM com a rede vazia conta 1; 3 candidatos de rede reunidos por groupCandidates contam 1; dois masters de groupKey diferentes contam 2', async () => {
    // 1 candidato só do DOM (último detect da aba), rede vazia.
    const dom = setupService();
    dom.collectVideos.mockResolvedValue([{ frameId: 0, snapshot: pageWithVideo(MP4) }]);
    const detected = (await dom.service.handle(
      { type: 'detect', tabId: TAB },
      { id: SELF },
    )) as DetectResponse;
    expect(detected.ok && detected.candidates).toHaveLength(1);
    expect(await dom.network.forTab(TAB)).toEqual([]);

    expect(await dom.service.cardCount(TAB)).toBe(1);

    // 3 candidatos de rede que o popup agrupa em 1 cartão (master + 2 variantes).
    const grouped = setupService();
    await grouped.network.add(TAB, masterOf('a/master.m3u8', ['a/720p.m3u8', 'a/360p.m3u8']));
    await grouped.network.add(TAB, playlist('a/720p.m3u8'));
    await grouped.network.add(TAB, playlist('a/360p.m3u8'));
    expect(await grouped.network.forTab(TAB)).toHaveLength(3);

    expect(await grouped.service.cardCount(TAB)).toBe(1);

    // Dois masters de groupKey diferentes: dois cartões.
    const two = setupService();
    await two.network.add(TAB, masterOf('a/master.m3u8', ['a/720p.m3u8']));
    await two.network.add(TAB, masterOf('b/master.m3u8', ['b/720p.m3u8']));

    expect(await two.service.cardCount(TAB)).toBe(2);
  });
});

describe('service.cardCount: DOM da página anterior (Emenda v2)', () => {
  it('SPEC-0025:UT-09 detect em andamento cuja aba sofre clearNetwork antes do fim da coleta não guarda o DOM; cardCount devolve 0', async () => {
    const { service, collectVideos } = setupService();
    let finishCollection: (value: unknown) => void = () => undefined;
    collectVideos.mockReturnValue(
      new Promise((resolve) => {
        finishCollection = resolve;
      }),
    );

    const detecting = service.handle({ type: 'detect', tabId: TAB }, { id: SELF });
    await vi.waitFor(() => {
      expect(collectVideos).toHaveBeenCalled();
    });
    // A aba troca de documento enquanto a coleta do DOM da página anterior está em andamento.
    await service.clearNetwork(TAB);
    finishCollection([{ frameId: 0, snapshot: pageWithVideo(MP4) }]);
    await detecting;

    expect(await service.cardCount(TAB)).toBe(0);
  });
});
