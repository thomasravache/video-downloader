/**
 * Contrato usado (SPEC-0025 §6, "Ligação no background"), background real + fakeBrowser do WXT:
 *  - carga do worker, `runtime.onStartup` e `runtime.onInstalled` -> indicator.setDefault():
 *      action.setIcon({ path: IDLE_ICONS }) e action.setBadgeText({ text: '' }), sem tabId;
 *  - `tabs.onUpdated` com `status: 'complete'`, candidato novo na rede, `detect` e `tabs.onActivated` ->
 *      updateForTab(tabId, await service.cardCount(tabId), geração lida antes do await);
 *  - service.cardCount = cartões do popup (rede + último DOM da aba), não só a rede (I3);
 *  - navegação que troca o documento (resposta `main_frame`, regra da SPEC-0024) -> resetForTab: uma
 *    atualização que começou antes dela é descartada (I4).
 *  - Emenda v2: `onBeforeRequest` de `main_frame`, resposta `main_frame` 204 e 200 com
 *    `Content-Disposition: attachment` não trocam o documento: badge e geração ficam (IT-05);
 *    `resolveHls` concluído atualiza o badge com o `cardCount` (variante agrupada no master), IT-06.
 * O fake do WXT não implementa `action.setIcon` (lança "not implemented"): aqui ele vira um espião. O
 * fake guarda o texto do badge por aba e o global, lido por `action.getBadgeText`.
 */
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { ACTIVE_ICONS, IDLE_ICONS } from '../../entrypoints/background/action-indicator';
import { groupCandidates } from '../../src/core/candidates';
import type { DetectResponse, ResolveHlsResponse } from '../../src/core/contracts';
import { injected, page, startBackground, video } from './support/background';
import type { BackgroundHarness } from './support/background';
import { HLS_TYPE, body, startPlaylistServer } from './support/playlist-server';

const PAGE = 'https://site.example.test/aula';
const NEXT_PAGE = 'https://site.example.test/outra';
const MP4 = 'https://cdn.example.test/media/aula.mp4';
const MP4_HEADERS = { 'Content-Type': 'video/mp4', 'Content-Length': '5000000' };

type Fn = (...args: unknown[]) => unknown;

afterEach(() => {
  vi.restoreAllMocks();
});

const trigger = (event: unknown, ...args: unknown[]) =>
  (event as { trigger(...a: unknown[]): Promise<unknown> }).trigger(...args);

/** Deixa terminar as cadeias assíncronas que os listeners disparam sem await. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const badge = (tabId?: number) =>
  fakeBrowser.action.getBadgeText(tabId === undefined ? {} : { tabId });

/** Espiões de `action` instalados ANTES de `background.main()` (para ver a carga do worker). */
function spyAction(): { setIcon: MockInstance; setBadgeText: MockInstance } {
  const action = fakeBrowser.action as unknown as Record<string, Fn>;
  const setIcon = vi.spyOn(action, 'setIcon').mockResolvedValue(undefined);
  // Mantém a implementação do fake (o texto do badge continua legível por getBadgeText).
  const setBadgeText = vi.spyOn(action, 'setBadgeText');
  return { setIcon, setBadgeText };
}

/** Chamadas sem `tabId` (estado global). */
const globalCalls = (spy: MockInstance) =>
  spy.mock.calls
    .map(([details]) => details as Record<string, unknown>)
    .filter((details) => !('tabId' in details) || details['tabId'] === undefined);

describe('background: estado padrão global e reaplicação após carregar (I2)', () => {
  it('SPEC-0025:IT-02 na carga do worker, em onStartup e em onInstalled o estado global fica cinza e sem badge; tabs.onUpdated com status complete reaplica o ícone ativo e o badge da aba com candidatos', async () => {
    const { setIcon, setBadgeText } = spyAction();
    const bg = startBackground();
    await settle();

    expect(globalCalls(setIcon)).toContainEqual({ path: IDLE_ICONS });
    expect(globalCalls(setBadgeText)).toContainEqual({ text: '' });
    expect(await badge()).toBe('');

    for (const event of [fakeBrowser.runtime.onStartup, fakeBrowser.runtime.onInstalled]) {
      setIcon.mockClear();
      setBadgeText.mockClear();
      await trigger(event, { reason: 'update' });
      await settle();
      expect(globalCalls(setIcon)).toContainEqual({ path: IDLE_ICONS });
      expect(globalCalls(setBadgeText)).toContainEqual({ text: '' });
    }

    const tabId = await bg.newTab(PAGE);
    await bg.network.respond({ url: MP4, tabId, headers: MP4_HEADERS });
    expect(await badge(tabId)).toBe('1');
    // O Chrome apaga o ícone e o badge da aba quando a página carrega.
    await fakeBrowser.action.setBadgeText({ tabId, text: '' });
    setIcon.mockClear();

    const tab = await fakeBrowser.tabs.get(tabId);
    await trigger(fakeBrowser.tabs.onUpdated, tabId, { status: 'complete' }, tab);
    await settle();

    expect(await badge(tabId)).toBe('1');
    expect(setIcon).toHaveBeenCalledWith({ tabId, path: ACTIVE_ICONS });
  });
});

describe('background: contagem única do popup e do badge (I3)', () => {
  it('SPEC-0025:IT-03 detect com 1 vídeo só do DOM põe o badge em "1"; tabs.onActivated para outra aba e a volta mantêm "1"', async () => {
    const bg = startBackground();
    vi.spyOn(fakeBrowser.action as unknown as Record<string, Fn>, 'setIcon').mockResolvedValue(
      undefined,
    );

    const { tabId, candidates } = await bg.detect(page([video({ src: MP4, currentSrc: MP4 })]));
    await settle();
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ source: 'dom' });
    expect(await badge(tabId)).toBe('1');

    const other = await bg.newTab('https://other.example.test/');
    const { windowId } = await fakeBrowser.tabs.get(tabId);
    await trigger(fakeBrowser.tabs.onActivated, { tabId: other, windowId });
    await settle();
    expect(await badge(tabId)).toBe('1');

    await trigger(fakeBrowser.tabs.onActivated, { tabId, windowId });
    await settle();
    expect(await badge(tabId)).toBe('1');
  });
});

describe('background: resposta atrasada da página anterior (I4)', () => {
  it('SPEC-0025:IT-04 uma resposta de rede da página anterior cujo tabs.get resolve depois da navegação não altera o badge da página nova', async () => {
    const bg = startBackground();
    vi.spyOn(fakeBrowser.action as unknown as Record<string, Fn>, 'setIcon').mockResolvedValue(
      undefined,
    );
    const tabId = await bg.newTab(PAGE);

    // `tabs.get` (título da aba, lido depois da classificação) fica preso até a navegação terminar.
    const tabsGet = vi.spyOn(fakeBrowser.tabs as unknown as Record<string, Fn>, 'get');
    // A implementação do harness (com cache por aba), instalada por startBackground.
    const original = tabsGet.getMockImplementation();
    if (original === undefined) {
      throw new Error('o harness não instalou tabs.get');
    }
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = 0;
    tabsGet.mockImplementation(async (...args: unknown[]) => {
      held += 1;
      await gate;
      return original(...args);
    });

    await bg.network.respond({ url: MP4, tabId, headers: MP4_HEADERS });
    expect(held, 'a resposta da página anterior está presa em tabs.get').toBeGreaterThan(0);

    await bg.network.mainFrameResponse(tabId, NEXT_PAGE);
    expect(await badge(tabId)).toBe('');

    release();
    await settle();

    expect(await badge(tabId)).toBe('');
  });
});

/** Prende `tabs.get` (título da aba, lido depois da classificação) até `release()`. */
function holdTabsGet(): { release: () => void; held: () => number } {
  const tabsGet = vi.spyOn(fakeBrowser.tabs as unknown as Record<string, Fn>, 'get');
  const original = tabsGet.getMockImplementation();
  if (original === undefined) {
    throw new Error('o harness não instalou tabs.get');
  }
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = 0;
  tabsGet.mockImplementation(async (...args: unknown[]) => {
    held += 1;
    await gate;
    return original(...args);
  });
  return {
    release: () => {
      release();
    },
    held: () => held,
  };
}

describe('background: navegação que não troca o documento (Emenda v2)', () => {
  it('SPEC-0025:IT-05 com badge "1", onBeforeRequest de main_frame sem resposta, main_frame 204 e 200 com Content-Disposition: attachment mantêm o badge e a geração; 200 text/html apaga o badge', async () => {
    const bg: BackgroundHarness = startBackground();
    vi.spyOn(fakeBrowser.action as unknown as Record<string, Fn>, 'setIcon').mockResolvedValue(
      undefined,
    );
    const tabId = await bg.newTab(PAGE);
    await bg.network.respond({ url: MP4, tabId, headers: MP4_HEADERS });
    expect(await badge(tabId)).toBe('1');

    // Uma segunda resposta começa ANTES dos eventos e termina depois: se a geração da aba não mudar,
    // a atualização dela é aplicada (badge "2").
    const gate = holdTabsGet();
    await bg.network.respond({
      url: 'https://cdn.example.test/media/aula-2.mp4',
      tabId,
      headers: MP4_HEADERS,
    });
    expect(gate.held(), 'a segunda resposta está presa em tabs.get').toBeGreaterThan(0);

    await bg.network.navigate(tabId, NEXT_PAGE);
    await settle();
    expect(await badge(tabId), 'só onBeforeRequest').toBe('1');

    await bg.network.mainFrameResponse(tabId, NEXT_PAGE, { statusCode: 204 });
    await settle();
    expect(await badge(tabId), 'main_frame 204').toBe('1');

    await bg.network.mainFrameResponse(tabId, `${PAGE}/apostila.html`, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': 'attachment; filename="apostila.html"',
      },
    });
    await settle();
    expect(await badge(tabId), 'main_frame 200 attachment').toBe('1');

    gate.release();
    await settle();
    expect(await badge(tabId), 'a geração não mudou: a resposta pendente vale').toBe('2');

    await bg.network.mainFrameResponse(tabId, NEXT_PAGE);
    await settle();
    expect(await badge(tabId), 'main_frame 200 text/html').toBe('');
  });
});

/** Master com duas variantes; a rede da aba vê o master e uma das variantes. */
const HLS_MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=3200000,RESOLUTION=1920x1080
v1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480
v480.m3u8
`;
const HLS_MEDIA = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXTINF:4.0,
seg0.ts
#EXT-X-ENDLIST
`;
const HLS_HEADERS = { 'Content-Type': HLS_TYPE, 'Content-Length': '700' };

describe('background: HLS resolvido depois (Emenda v2)', () => {
  it('SPEC-0025:IT-06 rede com master HLS não resolvido + playlist de variante põe o badge em "2"; depois de resolveHls do master o badge passa a "1", o número de cartões do popup', async () => {
    const server = await startPlaylistServer({
      '/hls/master.m3u8': body(HLS_MASTER),
      '/hls/v1080.m3u8': body(HLS_MEDIA),
      '/hls/v480.m3u8': body(HLS_MEDIA),
    });
    try {
      const bg = startBackground();
      vi.spyOn(fakeBrowser.action as unknown as Record<string, Fn>, 'setIcon').mockResolvedValue(
        undefined,
      );
      const masterUrl = `${server.origin}/hls/master.m3u8`;
      const tabId = await bg.newTab(PAGE);
      await bg.network.respond({ url: masterUrl, tabId, headers: HLS_HEADERS });
      await bg.network.respond({
        url: `${server.origin}/hls/v480.m3u8`,
        tabId,
        headers: HLS_HEADERS,
      });
      expect(await badge(tabId)).toBe('2');

      // O popup abre: detect da aba (página sem <video>) e resolveHls do master, como em popup/main.ts.
      bg.executeScript.mockResolvedValue([injected({ frameId: 0, snapshot: page([]) })]);
      const detected = (await bg.send({ type: 'detect', tabId })) as DetectResponse;
      if (!detected.ok) {
        throw new Error(`detect falhou: ${JSON.stringify(detected)}`);
      }
      await settle();
      expect(await badge(tabId)).toBe('2');
      const master = detected.candidates.find((c) => c.mediaUrl === masterUrl);
      expect(master).toBeDefined();

      const resolved = (await bg.send({
        type: 'resolveHls',
        candidateId: master?.id,
      })) as ResolveHlsResponse;
      expect(resolved.ok).toBe(true);
      await settle();

      // O popup reagrupa com o master resolvido: a variante fica sob ele (1 cartão).
      const popupCards = groupCandidates(
        detected.candidates.map((c) =>
          c.id === master?.id && resolved.ok ? { ...c, hls: resolved.hls } : c,
        ),
      ).length;
      expect(popupCards).toBe(1);
      expect(await badge(tabId)).toBe(String(popupCards));
    } finally {
      await server.close();
    }
  });
});
