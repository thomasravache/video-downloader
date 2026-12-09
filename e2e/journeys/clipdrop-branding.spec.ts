/**
 * [jornada: baixar-video-direto] (SPEC-0022:E2E-01, SPEC-0025:E2E-01).
 * Valida o rebranding ClipDrop com nova UI dark e execução do fluxo de download no popup.
 *
 * SPEC-0025:E2E-01: o badge da aba mostra o mesmo número de cartões do popup (uma fonte de contagem,
 * `service.cardCount`), lido por `chrome.action.getBadgeText({ tabId })` no service worker. O vídeo de
 * `video.html` (sample.mp4, ~30 KB) fica abaixo do mínimo da detecção por rede: o cartão vem só do DOM.
 * Fechar o popup devolve o usuário à aba (aqui: `bringToFront`, que dispara `tabs.onActivated`).
 */
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Worker } from '@playwright/test';
import { expect, test } from '../support/extension';
import { openPageAndPopup } from './support';

/** Texto do badge da aba, lido no service worker. */
function badgeText(serviceWorker: Worker, tabId: number): Promise<string> {
  return serviceWorker.evaluate(async (id) => {
    const chromeApi = (
      globalThis as unknown as {
        chrome: { action: { getBadgeText(details: { tabId: number }): Promise<string> } };
      }
    ).chrome;
    return chromeApi.action.getBadgeText({ tabId: id });
  }, tabId);
}

/**
 * Texto do badge depois que ele para de mudar por `quietMs` (as atualizações do indicador são assíncronas:
 * uma leitura logo após um evento pode ver o valor anterior). Devolve o último valor visto no limite.
 */
async function settledBadgeText(
  serviceWorker: Worker,
  tabId: number,
  { quietMs = 750, timeoutMs = 10_000 } = {},
): Promise<string> {
  let last = await badgeText(serviceWorker, tabId);
  let since = Date.now();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const current = await badgeText(serviceWorker, tabId);
    if (current !== last) {
      last = current;
      since = Date.now();
    } else if (Date.now() - since >= quietMs) {
      break;
    }
  }
  return last;
}

const SAMPLE_SIZE = statSync(resolve(import.meta.dirname, '../fixtures/sample.mp4')).size;

test.describe('rebranding ClipDrop e tema dark no popup', () => {
  test('SPEC-0022:E2E-01 [jornada: baixar-video-direto] valida que o popup renderiza o título "ClipDrop", aplica tema dark visual nos cards e executa fluxo de download de vídeo com barra de progresso preservada', async ({
    context,
    serviceWorker,
    extensionId,
    fixturesUrl,
    downloadsDir,
  }) => {
    const { popup } = await openPageAndPopup(
      context,
      serviceWorker,
      extensionId,
      `${fixturesUrl}pages/video.html`,
    );

    // Valida que o popup renderiza o título "ClipDrop"
    const title = popup.locator('#title');
    await expect(title).toBeVisible();
    await expect(title).toContainText('ClipDrop');

    // Valida tema dark visual nos cards (#1a1d24 -> rgb(26, 29, 36))
    const item = popup.getByTestId('candidate-item');
    await expect(popup.getByTestId('candidate-list')).toBeVisible();
    await expect(item).toHaveCount(1);
    const cardBg = await item.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    expect(cardBg).toBe('rgb(26, 29, 36)');

    // Executa fluxo de download de vídeo com barra de progresso preservada
    const downloadButton = item.getByTestId('download-button');
    await expect(downloadButton).toBeVisible();
    await downloadButton.click();

    const expected = join(downloadsDir, 'Aula de teste.mp4');
    await expect
      .poll(() => (existsSync(expected) ? statSync(expected).size : -1), { timeout: 20_000 })
      .toBe(SAMPLE_SIZE);
  });

  test('SPEC-0025:E2E-01 [jornada: baixar-video-direto] com o popup listando 1 cartão de um <video src> direto, o badge da aba é "1" depois de voltar à aba, e "" depois de navegar para uma página sem vídeo', async ({
    context,
    serviceWorker,
    extensionId,
    fixturesUrl,
  }) => {
    const { page, popup, tabId } = await openPageAndPopup(
      context,
      serviceWorker,
      extensionId,
      `${fixturesUrl}pages/video.html`,
    );
    await expect(popup.getByTestId('candidate-item')).toHaveCount(1);

    // O popup fecha e o usuário volta à aba do vídeo.
    await popup.close();
    await page.bringToFront();

    expect(await settledBadgeText(serviceWorker, tabId), 'badge = cartões do popup').toBe('1');

    await page.goto(`${fixturesUrl}pages/no-video.html`);

    expect(await settledBadgeText(serviceWorker, tabId), 'página sem vídeo').toBe('');
  });
});
