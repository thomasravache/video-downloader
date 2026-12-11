import { providers } from 'virtual:providers';
import { keyPolicy } from 'virtual:aes128-policy';
import { streamKey } from 'virtual:stream-key';
import { createDiagnostics } from '../../src/core/diagnostics';
import { NetworkStore, replacesDocument } from '../../src/core/network';
import { createService } from '../../src/core/service';
import type { FrameSnapshot, PageSnapshot } from '../../src/core/contracts';
import { collectVideos } from './collect-videos';
import { toNetworkResponse } from './network';
import { createOffscreenPort } from './offscreen';
import { createPlaylistFetcher } from './playlist-fetcher';
import { createRequestContextManager } from './request-context';
import type { DnrPort } from './request-context';
import { createActionIndicator } from './action-indicator';
import type { ActionPort } from './action-indicator';

function isPageSnapshot(value: unknown): value is PageSnapshot {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { pageUrl, videos, crossOriginFrames } = value as Record<string, unknown>;
  return (
    typeof pageUrl === 'string' &&
    Array.isArray(videos) &&
    Array.isArray(crossOriginFrames) &&
    (crossOriginFrames as unknown[]).every((o) => typeof o === 'string')
  );
}

/**
 * Background (service worker efêmero): liga o `src/core` às APIs do navegador. Estado só em
 * memória; o popup reconstrói tudo com uma nova detecção ao abrir (ADR-0006).
 */
export default defineBackground(() => {
  // `storage.session` vive só na memória do navegador e sobrevive à suspensão do service worker.
  const diagnostics = createDiagnostics();
  const action = (browser as { action?: ActionPort }).action;
  const indicator = createActionIndicator(action, diagnostics);
  const network = new NetworkStore({
    get: async (key) => (await browser.storage.session.get(key))[key],
    set: (key, value) => browser.storage.session.set({ [key]: value }),
    remove: (key) => browser.storage.session.remove(key),
    keys: async () => Object.keys(await browser.storage.session.get(null)),
    // SPEC-0026: lista e revisão da aba numa só gravação (atômica).
    setMany: (items) => browser.storage.session.set(items),
    openTabIds: async () =>
      (await browser.tabs.query({})).flatMap((tab) => (tab.id === undefined ? [] : [tab.id])),
  });
  // Contexto de requisição da página (SPEC-0016): só o flavor local tem a permissão
  // `declarativeNetRequestWithHostAccess`; sem a API (public) não há repetição com contexto.
  const dnr = (browser as { declarativeNetRequest?: DnrPort }).declarativeNetRequest;
  const requestContext =
    dnr === undefined
      ? undefined
      : createRequestContextManager({
          dnr: {
            updateSessionRules: (options) => dnr.updateSessionRules(options),
            getSessionRules: () => dnr.getSessionRules(),
          },
          extensionId: browser.runtime.id,
        });
  // Regras órfãs de um service worker anterior saem na partida (melhor esforço).
  void requestContext?.removeOrphans().catch((error: unknown) => {
    diagnostics.log('warn', 'context.cleanup_failed', diagnostics.newCorrelationId(), {
      reason: error instanceof Error ? error.name : 'unknown',
    });
  });
  const service = createService({
    extensionId: browser.runtime.id,
    providers,
    diagnostics,
    network,
    playlists: createPlaylistFetcher(),
    ...(keyPolicy !== undefined && { keyPolicy }),
    ...(streamKey !== undefined && { streamKey }),
    scripting: {
      async collectVideos(tabId) {
        const injections = await browser.scripting.executeScript({
          target: { tabId, allFrames: true },
          func: collectVideos,
        });
        // Frame sem acesso ou que recarregou durante a injeção vem sem `result`: é ignorado.
        const frames: FrameSnapshot[] = [];
        for (const injection of injections) {
          if (isPageSnapshot(injection.result)) {
            frames.push({ frameId: injection.frameId, snapshot: injection.result });
          }
        }
        if (frames.length === 0) {
          throw new Error('nenhum frame permitiu a coleta de vídeos');
        }
        return frames;
      },
    },
    permissions: {
      contains: (origins) => browser.permissions.contains({ origins }),
      request: (origins) => browser.permissions.request({ origins }),
    },
    downloads: {
      download: (options) => browser.downloads.download(options),
      cancel: (downloadId) => browser.downloads.cancel(downloadId),
    },
    jobStore: {
      get: async (key) => (await browser.storage.session.get(key))[key],
      set: (key, value) => browser.storage.session.set({ [key]: value }),
    },
    offscreen: createOffscreenPort(),
    ...(requestContext !== undefined && { requestContext }),
    tabs: {
      async getUrl(tabId) {
        return (await browser.tabs.get(tabId)).url;
      },
      async getTitle(tabId) {
        const { title } = await browser.tabs.get(tabId);
        return typeof title === 'string' && title.trim() !== '' ? title : undefined;
      },
      // D8: só abas onde a extensão já tem acesso ao host entram no filtro de URL (ADR-0012).
      async openTabs(origin) {
        const tabs = await browser.tabs.query({ url: `${origin}/*` });
        return tabs.flatMap((tab) =>
          tab.id === undefined
            ? []
            : [{ id: tab.id, ...(tab.url !== undefined && { url: tab.url }) }],
        );
      },
    },
  });

  /**
   * Aba de cada candidato entregue ao popup pelo `detect`: o `resolveHls` chega só com o id e a geração da
   * aba precisa ser lida antes da resolução (SPEC-0025, Emenda v2).
   */
  const candidateTabs = new Map<string, number>();
  /** Remove as entradas da aba em `candidateTabs` (aba fechada/substituída ou documento trocado, SPEC-0029). */
  const forgetCandidates = (tabId: number): void => {
    for (const [id, owner] of candidateTabs) {
      if (owner === tabId) {
        candidateTabs.delete(id);
      }
    }
  };

  /**
   * SPEC-0025 (I3, I4): o badge mostra os cartões do popup (`cardCount`), aplicado só se a aba não tiver
   * trocado de documento desde `generation` (lida antes de qualquer await de quem chama).
   */
  const refreshIndicator = async (
    tabId: number,
    generation = indicator.generationOf(tabId),
  ): Promise<void> => {
    await indicator.updateForTab(tabId, await service.cardCount(tabId), generation);
  };

  // SPEC-0025 (I2): estado global cinza e sem badge (abas novas, páginas `chrome://`, abas anteriores à
  // instalação), na carga do worker, na partida do navegador e na instalação/atualização.
  void indicator.setDefault();
  browser.runtime.onStartup.addListener(() => {
    void indicator.setDefault();
  });
  browser.runtime.onInstalled.addListener(() => {
    void indicator.setDefault();
  });

  // Observação apenas (nunca bloqueante, nunca lê corpo). Registrados de forma síncrona, no topo
  // do service worker, para que os eventos o acordem (ADR-0012, SPEC-0010).
  const filter = { urls: ['http://*/*', 'https://*/*'] };
  const unavailable = (reason: string): void => {
    diagnostics.log('warn', 'network.unavailable', diagnostics.newCorrelationId(), { reason });
  };
  // Sem `webRequest` a detecção continua só pelo DOM. Cada registro tem o próprio try/catch e o
  // diagnóstico guarda só o nome do erro (a mensagem pode conter URLs/tokens).
  const webRequest = (browser as { webRequest?: typeof browser.webRequest }).webRequest;
  if (webRequest === undefined) {
    unavailable('no_api');
  } else {
    try {
      webRequest.onResponseStarted.addListener(
        (details) => {
          // D7: a lista é apagada quando o documento principal é de fato trocado (não em 204, download ou
          // navegação cancelada). Síncrono, antes de qualquer gravação desta resposta.
          if (details.type === 'main_frame' && details.tabId >= 0 && replacesDocument(details)) {
            void service.clearNetwork(details.tabId);
            void indicator.resetForTab(details.tabId);
            forgetCandidates(details.tabId);
          }
          // SPEC-0025 (I4): gerações lidas antes do await; a resposta da página anterior que termina
          // depois da troca de documento é descartada pelo indicador.
          // (Abas atribuídas pelo `initiator`, SPEC-0024 D8, só são conhecidas depois: geração atual.)
          const generation = details.tabId >= 0 ? indicator.generationOf(details.tabId) : undefined;
          void (async () => {
            // D10: aba, lista e badge só para a resposta que virou candidato.
            const tabs = await service.onNetworkResponse(toNetworkResponse(details));
            for (const tabId of tabs) {
              await refreshIndicator(tabId, tabId === details.tabId ? generation : undefined);
            }
          })();
        },
        filter,
        ['responseHeaders'],
      );
    } catch (error) {
      unavailable(error instanceof Error ? error.name : 'unknown');
    }
    try {
      webRequest.onBeforeRequest.addListener(
        // Registrado (SPEC-0010), mas sem efeito: a lista de rede e o indicador da aba só reiniciam no
        // `onResponseStarted` que troca o documento (SPEC-0024 D7; SPEC-0025, Emenda v2). Uma navegação
        // que não troca o documento (download, 204/205, cancelada) mantém badge e cartões.
        () => undefined,
        { ...filter, types: ['main_frame'] },
      );
    } catch (error) {
      unavailable(error instanceof Error ? error.name : 'unknown');
    }
  }

  const forgetTab = (tabId: number): void => {
    forgetCandidates(tabId);
    service.onTabRemoved(tabId);
    void service.forgetNetwork(tabId);
    // A nova geração descarta as atualizações em andamento da aba fechada.
    void indicator.resetForTab(tabId);
  };
  browser.tabs.onRemoved.addListener((tabId) => {
    forgetTab(tabId);
  });
  // SPEC-0026: aba pré-renderizada/trocada: a antiga some como se fosse fechada.
  try {
    browser.tabs.onReplaced.addListener((_addedTabId, removedTabId) => {
      forgetTab(removedTabId);
    });
  } catch {
    // Ignora erro se onReplaced não estiver implementado
  }

  // SPEC-0025 (I2): o Chrome apaga o ícone e o badge da aba quando a página carrega; reaplica.
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'complete') {
      void refreshIndicator(tabId);
    }
  });

  const tabsActivated = (browser as { tabs?: { onActivated?: typeof browser.tabs.onActivated } })
    .tabs?.onActivated;
  if (tabsActivated !== undefined) {
    try {
      tabsActivated.addListener((activeInfo) => {
        void refreshIndicator(activeInfo.tabId);
      });
    } catch {
      // Ignora erro se onActivated não estiver implementado
    }
  }

  // Download concluído/interrompido: fecha o job em `saving` (SPEC-0012). Registro síncrono, no topo.
  // Só API ausente/não implementada (ex.: fake de browser.* do WXT) é tolerada; outra falha propaga.
  const downloadsChanged = (
    browser as { downloads?: { onChanged?: typeof browser.downloads.onChanged } }
  ).downloads?.onChanged;
  const downloadsUnavailable = (reason: string): void => {
    diagnostics.log('warn', 'downloads.unavailable', diagnostics.newCorrelationId(), { reason });
  };
  if (downloadsChanged === undefined) {
    downloadsUnavailable('no_api');
  } else {
    try {
      downloadsChanged.addListener((delta) => {
        void service.onDownloadChanged(delta);
      });
    } catch (error) {
      if (!(error instanceof Error) || !/not implemented/i.test(error.message)) {
        throw error;
      }
      downloadsUnavailable('not_implemented');
    }
  }

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const target =
      typeof message === 'object' && message !== null
        ? (message as { target?: unknown }).target
        : undefined;
    if (target === 'offscreen') {
      // Comando ao documento offscreen: quem responde é ele.
      return false;
    }
    if (target === 'background') {
      // Evento do offscreen (SPEC-0012): responde só depois de processar.
      void service.onOffscreenMessage(message, sender).then((ok) => {
        sendResponse({ ok });
      });
      return true;
    }
    if (
      typeof message === 'object' &&
      message !== null &&
      (message as { type?: unknown }).type === 'ping'
    ) {
      sendResponse({ type: 'pong', version: browser.runtime.getManifest().version });
      // Resposta síncrona; `return true` mantém o fake runtime do WXT aguardando o sendResponse.
      return true;
    }
    // No Chrome o listener só mantém o canal aberto com `return true` + sendResponse assíncrono.
    const request = (typeof message === 'object' && message !== null ? message : {}) as {
      type?: unknown;
      tabId?: unknown;
      candidateId?: unknown;
    };
    // SPEC-0025 (I4): aba e geração lidas antes da detecção ou da resolução do HLS.
    const tabId =
      request.type === 'detect' && typeof request.tabId === 'number'
        ? request.tabId
        : request.type === 'resolveHls' && typeof request.candidateId === 'string'
          ? candidateTabs.get(request.candidateId)
          : undefined;
    const generation = tabId === undefined ? undefined : indicator.generationOf(tabId);
    void service.handle(message, sender).then((response) => {
      sendResponse(response);
      if (tabId === undefined || !response.ok) {
        return;
      }
      if ('candidates' in response) {
        for (const candidate of response.candidates) {
          candidateTabs.set(candidate.id, candidate.tabId);
        }
      }
      // Detecção feita ou HLS resolvido: os cartões da aba podem ter mudado (Emenda v2).
      if ('candidates' in response || 'hls' in response) {
        void refreshIndicator(tabId, generation);
      }
    });
    return true;
  });
});
