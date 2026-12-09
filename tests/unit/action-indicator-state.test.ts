/**
 * Contrato usado (SPEC-0025 §6), entrypoints/background/action-indicator.ts:
 *   createActionIndicator(action?: ActionPort, diagnostics?: Pick<Diagnostics, 'log'>): ActionIndicator
 *     updateForTab(tabId, count, generation): aplica o estado da aba só se `generation` for a atual dela
 *       (0 para aba nunca reiniciada); count > 0 -> ACTIVE_ICONS + badge String(count) + BADGE_COLOR;
 *       count = 0 -> IDLE_ICONS + badge ''.
 *   API `action` ausente, ou método que lança "No tab with id", nunca propaga exceção.
 */
import { describe, expect, it, vi } from 'vitest';
import { createActionIndicator } from '../../entrypoints/background/action-indicator';
import type { ActionIndicator, ActionPort } from '../../entrypoints/background/action-indicator';

/** `updateForTab` com a geração da SPEC-0025 (o indicador anterior ignora o 3º argumento). */
type Update = (tabId: number, count: number, generation: number) => Promise<void>;
const updateOf = (indicator: ActionIndicator): Update => indicator.updateForTab.bind(indicator);

function closedTabPort(tabId: number) {
  const fail = () => Promise.reject(new Error(`No tab with id: ${String(tabId)}.`));
  return {
    setIcon: vi.fn<ActionPort['setIcon']>(fail),
    setBadgeText: vi.fn<ActionPort['setBadgeText']>(fail),
    setBadgeBackgroundColor: vi.fn<ActionPort['setBadgeBackgroundColor']>(fail),
    setBadgeTextColor: vi.fn<NonNullable<ActionPort['setBadgeTextColor']>>(fail),
  };
}

describe('indicador da toolbar: caracterização (antes da SPEC-0025)', () => {
  it('SPEC-0025:CH-01 (guarda: passa antes da mudança) sem ActionPort, ou com métodos que lançam "No tab with id", atualizar a aba não lança exceção', async () => {
    const withoutApi = updateOf(createActionIndicator(undefined));
    await expect(withoutApi(42, 2, 0)).resolves.toBeUndefined();
    await expect(withoutApi(42, 0, 0)).resolves.toBeUndefined();

    const port = closedTabPort(42);
    const closed = updateOf(createActionIndicator(port));
    await expect(closed(42, 2, 0)).resolves.toBeUndefined();
    await expect(closed(42, 0, 0)).resolves.toBeUndefined();
    // O indicador tentou de fato falar com a API (a exceção foi contida, não evitada).
    expect(port.setIcon).toHaveBeenCalled();
    expect(port.setBadgeText).toHaveBeenCalled();
  });
});
