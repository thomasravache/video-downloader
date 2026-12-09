/**
 * Contrato usado (SPEC-0025 §6, "Ligação no background"), background real + fakeBrowser do WXT:
 *  - carga do worker, `runtime.onStartup` e `runtime.onInstalled` -> indicator.setDefault():
 *      action.setIcon({ path: IDLE_ICONS }) e action.setBadgeText({ text: '' }), sem tabId;
 *  - `tabs.onUpdated` com `status: 'complete'`, candidato novo na rede, `detect` e `tabs.onActivated` ->
 *      updateForTab(tabId, await service.cardCount(tabId), geração lida antes do await);
 *  - service.cardCount = cartões do popup (rede + último DOM da aba), não só a rede (I3);
 *  - navegação que troca o documento (resposta `main_frame`, regra da SPEC-0024) -> resetForTab: uma
 *    atualização que começou antes dela é descartada (I4).
 * O fake do WXT não implementa `action.setIcon` (lança "not implemented"): aqui ele vira um espião. O
 * fake guarda o texto do badge por aba e o global, lido por `action.getBadgeText`.
 */
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { ACTIVE_ICONS, IDLE_ICONS } from '../../entrypoints/background/action-indicator';
import { page, startBackground, video } from './support/background';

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
