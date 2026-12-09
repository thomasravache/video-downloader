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
  /** SPEC-0025: estado global (sem tabId): IDLE_ICONS, badge vazio. */
  setDefault(): Promise<void>;
  /**
   * Aplica o estado da aba. SPEC-0025: só se `generation` for a atual da aba; serializado por aba.
   * (Scaffold: `generation` ainda opcional e ignorado.)
   */
  updateForTab(tabId: number, videoCount: number, generation?: number): Promise<void>;
  /** SPEC-0025: incrementa a geração da aba e aplica o estado cinza. Devolve a nova geração. */
  resetForTab(tabId: number): Promise<number>;
  /** SPEC-0025: geração atual da aba (0 se nunca reiniciada). */
  generationOf(tabId: number): number;
  clearForTab(tabId: number): Promise<void>;
}

/** Cor de fundo do badge (SPEC-0025 §6; scaffold: valor atual). */
export const BADGE_COLOR = '#6366f1';
/** Cor do texto do badge (SPEC-0025 §6; scaffold: valor atual). */
export const BADGE_TEXT_COLOR = '#ffffff';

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

export function createActionIndicator(
  action?: ActionPort,
  _diagnostics?: Pick<Diagnostics, 'log'>,
): ActionIndicator {
  return {
    setDefault(): Promise<void> {
      return Promise.reject(new Error('NotImplemented'));
    },

    resetForTab(_tabId: number): Promise<number> {
      return Promise.reject(new Error('NotImplemented'));
    },

    generationOf(_tabId: number): number {
      throw new Error('NotImplemented');
    },

    async updateForTab(tabId: number, videoCount: number): Promise<void> {
      if (!action) {
        return;
      }
      try {
        if (videoCount > 0) {
          try {
            await action.setIcon({
              tabId,
              path: ACTIVE_ICONS,
            });
          } catch {
            // Tolerante se setIcon não estiver implementado (ex.: fakes do WXT)
          }
          try {
            await action.setBadgeText({
              tabId,
              text: String(videoCount),
            });
          } catch {
            // Tolerante se setBadgeText falhar
          }
          try {
            await action.setBadgeBackgroundColor({
              tabId,
              color: '#6366f1',
            });
          } catch {
            // Tolerante se setBadgeBackgroundColor falhar
          }
          if (typeof action.setBadgeTextColor === 'function') {
            try {
              await action.setBadgeTextColor({
                tabId,
                color: '#ffffff',
              });
            } catch {
              // Tolerante se setBadgeTextColor falhar
            }
          }
        } else {
          try {
            await action.setIcon({
              tabId,
              path: IDLE_ICONS,
            });
          } catch {
            // Tolerante se setIcon não estiver implementado
          }
          try {
            await action.setBadgeText({
              tabId,
              text: '',
            });
          } catch {
            // Tolerante se setBadgeText falhar
          }
        }
      } catch {
        // Tolerante a APIs ausentes, parciais ou abas fechadas (SPEC-0022:UT-03)
      }
    },

    async clearForTab(tabId: number): Promise<void> {
      await this.updateForTab(tabId, 0);
    },
  };
}
