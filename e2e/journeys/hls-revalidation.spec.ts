/**
 * Playlist HLS revalidada pelo cache do navegador (SPEC-0026:E2E-01), nos dois flavors.
 *
 * Servidor: e2e/support/revalidating-hls-server.ts (loopback). A página não tem cache e a playlist tem
 * `ETag` + `Cache-Control: no-cache`: na recarga o documento é trocado (200, a lista da aba é apagada, D7 da
 * SPEC-0024) e o `fetch` da playlist é revalidado com `If-None-Match`, respondido com `304 Not Modified`.
 *
 * O `context.route` do harness (isolamento de rede) desliga o cache HTTP no Playwright; este teste o retira
 * (`unrouteAll`) para que a revalidação aconteça. O isolamento continua pelo `--host-resolver-rules`.
 *
 * O teste registra (anotação `chrome-webrequest-304` e console) o que o Chrome entregou ao
 * `webRequest.onResponseStarted` para a playlist em cada carga: `statusCode`, `fromCache`, `statusLine`.
 * Se o Chrome entregar 200 com `fromCache` em vez de 304, o teste passa antes da correção (ver a spec).
 */
import type { Worker } from '@playwright/test';
import { expect, test } from '../support/extension';
import { startRevalidatingHlsServer } from '../support/revalidating-hls-server';
import type { RevalidatingHlsServer } from '../support/revalidating-hls-server';
import { storedCaptureUrls, waitForNetworkObserver, waitForStoredCapture } from './hls-support';
import { openPopupForTab, tabIdOf } from './support';

interface SeenResponse {
  event: string;
  statusCode: number;
  fromCache: boolean;
  statusLine: string;
}

interface WebRequestEvent {
  addListener(
    callback: (details: {
      url: string;
      statusCode: number;
      fromCache: boolean;
      statusLine: string;
    }) => void,
    filter: { urls: string[] },
  ): void;
}

/** Observa, no service worker da extensão, o que o Chrome entrega ao `webRequest` para a playlist. */
async function watchPlaylistResponses(serviceWorker: Worker): Promise<void> {
  await serviceWorker.evaluate(() => {
    const scope = globalThis as unknown as {
      chrome: { webRequest: Record<string, WebRequestEvent> };
      __spec0026Seen?: SeenResponse[];
    };
    const seen: SeenResponse[] = [];
    scope.__spec0026Seen = seen;
    for (const event of ['onHeadersReceived', 'onResponseStarted', 'onCompleted']) {
      scope.chrome.webRequest[event]?.addListener(
        (details) => {
          if (details.url.includes('/hls/playlist.m3u8')) {
            seen.push({
              event,
              statusCode: details.statusCode,
              fromCache: details.fromCache,
              statusLine: details.statusLine,
            });
          }
        },
        { urls: ['http://127.0.0.1/*'] },
      );
    }
  });
}

async function playlistResponses(serviceWorker: Worker): Promise<SeenResponse[]> {
  return serviceWorker.evaluate(
    () => (globalThis as unknown as { __spec0026Seen?: SeenResponse[] }).__spec0026Seen ?? [],
  );
}

async function storedRevision(serviceWorker: Worker, tabId: number): Promise<number> {
  return serviceWorker.evaluate(
    async (key) => {
      const chromeApi = (
        globalThis as unknown as {
          chrome: { storage: { session: { get(k: string): Promise<Record<string, unknown>> } } };
        }
      ).chrome;
      const value = (await chromeApi.storage.session.get(key))[key];
      return typeof value === 'number' ? value : 0;
    },
    `vd:netrev:${String(tabId)}`,
  );
}

test.describe('playlist HLS revalidada pelo cache', () => {
  let server: RevalidatingHlsServer;

  test.beforeEach(async () => {
    server = await startRevalidatingHlsServer();
  });

  test.afterEach(async () => {
    await server.close();
  });

  test('SPEC-0026:E2E-01 [jornada: baixar-hls] recarregar a página revalida o .m3u8 (ETag/no-cache) e o popup ainda lista o vídeo HLS', async ({
    context,
    serviceWorker,
    extensionId,
    fixturesUrl,
  }) => {
    await waitForNetworkObserver(context, serviceWorker, fixturesUrl);
    // Sem rotas o Playwright religa o cache HTTP (a revalidação condicional depende dele).
    await context.unrouteAll({ behavior: 'wait' });
    await watchPlaylistResponses(serviceWorker);

    const page = await context.newPage();
    await page.goto(`${server.url}pages/revalidate.html`);
    await expect(page.locator('body')).toHaveAttribute('data-fetched', 'done');
    const tabId = await tabIdOf(page, serviceWorker);
    await waitForStoredCapture(serviceWorker, tabId, '/hls/playlist.m3u8');
    const revisionBeforeReload = await storedRevision(serviceWorker, tabId);

    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-fetched', 'done');

    // Pré-condição: o navegador revalidou a playlist e o servidor respondeu 304.
    const playlistRequests = server.requests.filter((r) => r.path === '/hls/playlist.m3u8');
    expect(playlistRequests, JSON.stringify(server.requests)).toEqual([
      { path: '/hls/playlist.m3u8', conditional: false, status: 200 },
      { path: '/hls/playlist.m3u8', conditional: true, status: 304 },
    ]);
    await expect
      .poll(async () => (await playlistResponses(serviceWorker)).length, {
        message: 'webRequest viu as duas respostas da playlist',
      })
      .toBeGreaterThanOrEqual(4);
    const seen = await playlistResponses(serviceWorker);
    const report = JSON.stringify(seen);
    test.info().annotations.push({ type: 'chrome-webrequest-304', description: report });
    console.log(`SPEC-0026:E2E-01 webRequest da playlist: ${report}`);

    // A recarga trocou o documento: a lista da aba foi apagada (a revisão sobe) antes da nova captura.
    await expect
      .poll(() => storedRevision(serviceWorker, tabId), {
        message: 'lista da aba apagada pela recarga (revisão incrementada)',
      })
      .toBeGreaterThan(revisionBeforeReload);
    await expect
      .poll(
        async () =>
          (await storedCaptureUrls(serviceWorker, tabId)).filter((url) =>
            url.endsWith('/hls/playlist.m3u8'),
          ).length,
        {
          timeout: 5_000,
          message: `captura da playlist revalidada gravada para a aba (webRequest: ${report})`,
        },
      )
      .toBe(1);

    const popup = await openPopupForTab(context, extensionId, tabId);
    const item = popup.getByTestId('candidate-item');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('HLS');
  });
});
