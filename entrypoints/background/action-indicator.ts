import type { Diagnostics } from '../../src/core/diagnostics';

/**
 * Contrato do indicador da toolbar (SPEC-0022: Artefato A; SPEC-0025 §6).
 */
export interface ActionPort {
  setIcon(details: { tabId?: number; path: Record<number, string> }): Promise<void> | void;
  setBadgeText(details: { tabId?: number; text: string }): Promise<void> | void;
  setBadgeBackgroundColor(details: { tabId?: number; color: string }): Promise<void> | void;
  setBadgeTextColor?(details: { tabId?: number; color: string }): Promise<void> | void;
}

export interface ActionIndicator {
  /** Estado global (sem tabId): IDLE_ICONS, badge vazio. */
  setDefault(): Promise<void>;
  /** Aplica o estado da aba se `generation` for a atual dela; serializado por aba. count > 0 → ativo. */
  updateForTab(tabId: number, count: number, generation: number): Promise<void>;
  /** Incrementa a geração da aba e aplica o estado cinza. Devolve a nova geração. */
  resetForTab(tabId: number): Promise<number>;
  /** Geração atual da aba (0 se nunca reiniciada). */
  generationOf(tabId: number): number;
}

/** Cor de fundo do badge: com BADGE_TEXT_COLOR, contraste de ~6,3:1 (SPEC-0025 I7). */
export const BADGE_COLOR = '#4F46E5';
export const BADGE_TEXT_COLOR = '#FFFFFF';

export const ACTIVE_ICONS: Record<number, string> = {
  16: 'icon/icon-16.png',
  32: 'icon/icon-32.png',
  48: 'icon/icon-48.png',
  128: 'icon/icon-128.png',
};

export const IDLE_ICONS: Record<number, string> = {
  16: 'icon/icon-idle-16.png',
  32: 'icon/icon-idle-32.png',
  48: 'icon/icon-idle-48.png',
  128: 'icon/icon-idle-128.png',
};

/** Aba fechada entre o evento e a chamada: esperado, não é falha (SPEC-0022:UT-03). */
const CLOSED_TAB = /No tab with id/i;

export function createActionIndicator(
  action?: ActionPort,
  diagnostics?: Pick<Diagnostics, 'log'>,
): ActionIndicator {
  const generations = new Map<number, number>();
  /** Cauda da fila de atualizações de cada aba: no máximo uma em andamento por aba. */
  const queues = new Map<number, Promise<void>>();

  const generationOf = (tabId: number): number => generations.get(tabId) ?? 0;

  /**
   * Uma chamada da API: aba fechada é tolerada em silêncio; outra falha (método ausente incluído) vira
   * `action.update_failed` com só o nome do erro, nunca a mensagem, que pode conter URLs (ADR-0009).
   */
  async function attempt(tabId: number | undefined, invoke: () => unknown): Promise<void> {
    try {
      await invoke();
    } catch (error) {
      if (error instanceof Error && CLOSED_TAB.test(error.message)) {
        return;
      }
      diagnostics?.log('warn', 'action.update_failed', crypto.randomUUID(), {
        ...(tabId !== undefined && { tabId }),
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  /** count > 0 → ícone ativo e badge com o número; senão, cinza e sem badge. Chamadas em sequência. */
  async function apply(api: ActionPort, tabId: number | undefined, count: number): Promise<void> {
    const target = tabId === undefined ? {} : { tabId };
    if (count > 0) {
      await attempt(tabId, () => api.setIcon({ ...target, path: ACTIVE_ICONS }));
      await attempt(tabId, () => api.setBadgeText({ ...target, text: String(count) }));
      await attempt(tabId, () => api.setBadgeBackgroundColor({ ...target, color: BADGE_COLOR }));
      await attempt(tabId, () => api.setBadgeTextColor?.({ ...target, color: BADGE_TEXT_COLOR }));
    } else {
      await attempt(tabId, () => api.setIcon({ ...target, path: IDLE_ICONS }));
      await attempt(tabId, () => api.setBadgeText({ ...target, text: '' }));
    }
  }

  /** Enfileira na aba; a atualização só roda se a geração ainda for a atual quando chegar a vez dela. */
  function enqueue(tabId: number, count: number, generation: number): Promise<void> {
    const run = (queues.get(tabId) ?? Promise.resolve()).then(() =>
      action !== undefined && generation === generationOf(tabId)
        ? apply(action, tabId, count)
        : undefined,
    );
    queues.set(tabId, run);
    void run.then(() => {
      if (queues.get(tabId) === run) {
        queues.delete(tabId);
      }
    });
    return run;
  }

  return {
    setDefault: () => (action === undefined ? Promise.resolve() : apply(action, undefined, 0)),

    updateForTab(tabId, count, generation) {
      if (generation !== generationOf(tabId)) {
        return Promise.resolve();
      }
      return enqueue(tabId, count, generation);
    },

    async resetForTab(tabId) {
      // Síncrono: atualizações que começaram antes desta chamada já ficam velhas.
      const generation = generationOf(tabId) + 1;
      generations.set(tabId, generation);
      await enqueue(tabId, 0, generation);
      return generation;
    },

    generationOf,
  };
}
