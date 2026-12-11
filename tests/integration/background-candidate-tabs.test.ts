/**
 * Contrato usado (SPEC-0029 §3.2, m2; SPEC-0025 Emenda v2; SPEC-0024 D7), background real + fakeBrowser do WXT:
 *  - o `detect` registra a aba de cada candidato entregue ao popup; um `resolveHls` concluído com sucesso
 *    atualiza o indicador DESSA aba (`action.setIcon`/`action.setBadgeText` com `tabId`);
 *  - a troca de documento da aba (resposta `main_frame` 200 `text/html`) apaga a lista e reinicia o
 *    indicador e, depois da SPEC-0029, também esquece a aba dos candidatos entregues antes dela (como o
 *    `forgetTab`). Um `resolveHls` posterior com o id de um candidato antigo não encontra aba: nenhuma
 *    chamada de `action` para a aba, badge inalterado.
 * O candidato antigo continua resolvível pelo service (a memória de candidatos não é limpa na troca de
 * documento), então o efeito observável do mapa velho é a atualização do indicador da aba.
 */
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { DetectResponse } from '../../src/core/contracts';
import { injected, page, startBackground } from './support/background';
import { HLS_TYPE, body, startPlaylistServer } from './support/playlist-server';

const PAGE = 'https://site.example.test/aula';
const NEXT_PAGE = 'https://site.example.test/outra';

type Fn = (...args: unknown[]) => unknown;

afterEach(() => {
  vi.restoreAllMocks();
});

/** Deixa terminar as cadeias assíncronas que os listeners disparam sem await. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const badge = (tabId: number) => fakeBrowser.action.getBadgeText({ tabId });

/** Chamadas do espião com o `tabId` dado. */
const callsFor = (spy: MockInstance, tabId: number) =>
  spy.mock.calls
    .map(([details]) => details as Record<string, unknown>)
    .filter((details) => details['tabId'] === tabId);

const HLS_MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=3200000,RESOLUTION=1920x1080
v1080.m3u8
`;
const HLS_MEDIA = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXTINF:4.0,
seg0.ts
#EXT-X-ENDLIST
`;
const HLS_HEADERS = { 'Content-Type': HLS_TYPE, 'Content-Length': '700' };

describe('background: aba dos candidatos depois da troca de documento (SPEC-0029 m2)', () => {
  it('SPEC-0029:IT-01 depois de um detect na aba e de uma troca de documento (main_frame 200 text/html), um resolveHls com o id de um candidato antigo não encontra aba e não altera o badge', async () => {
    const server = await startPlaylistServer({
      '/hls/master.m3u8': body(HLS_MASTER),
      '/hls/v1080.m3u8': body(HLS_MEDIA),
    });
    try {
      const bg = startBackground();
      const action = fakeBrowser.action as unknown as Record<string, Fn>;
      const setIcon = vi.spyOn(action, 'setIcon').mockResolvedValue(undefined);
      // Mantém a implementação do fake (o texto do badge continua legível por getBadgeText).
      const setBadgeText = vi.spyOn(action, 'setBadgeText');

      const masterUrl = `${server.origin}/hls/master.m3u8`;
      const tabId = await bg.newTab(PAGE);
      await bg.network.respond({ url: masterUrl, tabId, headers: HLS_HEADERS });
      expect(await badge(tabId)).toBe('1');

      // O popup abre: detect da aba (página sem <video>), que entrega o master.
      bg.executeScript.mockResolvedValue([injected({ frameId: 0, snapshot: page([]) })]);
      const detected = (await bg.send({ type: 'detect', tabId })) as DetectResponse;
      if (!detected.ok) {
        throw new Error(`detect falhou: ${JSON.stringify(detected)}`);
      }
      await settle();
      const old = detected.candidates.find((c) => c.mediaUrl === masterUrl);
      expect(old).toBeDefined();
      expect(await badge(tabId)).toBe('1');

      // A aba troca de documento: lista e badge apagados.
      await bg.network.mainFrameResponse(tabId, NEXT_PAGE);
      await settle();
      expect(await badge(tabId)).toBe('');

      setIcon.mockClear();
      setBadgeText.mockClear();

      // Popup da página anterior ainda aberto pede a resolução do candidato antigo.
      await bg.send({ type: 'resolveHls', candidateId: old?.id });
      await settle();

      expect(
        callsFor(setBadgeText, tabId),
        'o candidato antigo não pode ser atribuído à aba (candidateTabs limpo na troca de documento)',
      ).toEqual([]);
      expect(callsFor(setIcon, tabId)).toEqual([]);
      expect(await badge(tabId)).toBe('');
    } finally {
      await server.close();
    }
  });
});
