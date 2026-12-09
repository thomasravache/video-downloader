/**
 * Contrato `ActionIndicator` (SPEC-0022 §6, atualizado pela SPEC-0025 §6):
 *   setDefault(): Promise<void>                                   estado global, sem tabId
 *   updateForTab(tabId, count, generation): Promise<void>         aplica só na geração atual da aba
 *   resetForTab(tabId): Promise<number>                           nova geração (estado cinza)
 *   generationOf(tabId): number                                   0 se nunca reiniciada
 *   createActionIndicator(action?: ActionPort, diagnostics?: Pick<Diagnostics, 'log'>)
 *   BADGE_COLOR = '#4F46E5'; BADGE_TEXT_COLOR = '#FFFFFF'
 */
import { describe, expect, it, vi } from 'vitest';
import {
  BADGE_COLOR,
  BADGE_TEXT_COLOR,
  IDLE_ICONS,
  createActionIndicator,
} from '../../entrypoints/background/action-indicator';
import type { ActionIndicator, ActionPort } from '../../entrypoints/background/action-indicator';
import { createDiagnostics } from '../../src/core/diagnostics';

describe('contrato ActionIndicator (CT-01)', () => {
  it('SPEC-0025:CT-01 SPEC-0022:CT-01 createActionIndicator cumpre o contrato da SPEC-0025 (setDefault, updateForTab com geração, resetForTab, generationOf) com um ActionPort no formato do Chrome', async () => {
    // Formato do Chrome: métodos que devolvem Promise ou nada, setBadgeTextColor presente.
    const chromeLike = {
      setIcon: vi.fn<ActionPort['setIcon']>(() => Promise.resolve()),
      setBadgeText: vi.fn<ActionPort['setBadgeText']>(() => undefined),
      setBadgeBackgroundColor: vi.fn<ActionPort['setBadgeBackgroundColor']>(() =>
        Promise.resolve(),
      ),
      setBadgeTextColor: vi.fn<NonNullable<ActionPort['setBadgeTextColor']>>(() =>
        Promise.resolve(),
      ),
    } satisfies ActionPort;

    const indicator: ActionIndicator = createActionIndicator(chromeLike, createDiagnostics());

    expect(typeof indicator.setDefault).toBe('function');
    expect(typeof indicator.updateForTab).toBe('function');
    expect(typeof indicator.resetForTab).toBe('function');
    expect(typeof indicator.generationOf).toBe('function');
    expect(BADGE_COLOR.toUpperCase()).toBe('#4F46E5');
    expect(BADGE_TEXT_COLOR.toUpperCase()).toBe('#FFFFFF');

    await expect(indicator.setDefault()).resolves.toBeUndefined();
    expect(chromeLike.setIcon).toHaveBeenLastCalledWith({ path: IDLE_ICONS });

    expect(indicator.generationOf(1)).toBe(0);
    await expect(indicator.updateForTab(1, 2, 0)).resolves.toBeUndefined();
    expect(chromeLike.setBadgeText).toHaveBeenLastCalledWith({ tabId: 1, text: '2' });

    const generation = await indicator.resetForTab(1);
    expect(generation).toBe(1);
    expect(indicator.generationOf(1)).toBe(generation);
    expect(chromeLike.setBadgeText).toHaveBeenLastCalledWith({ tabId: 1, text: '' });

    await expect(indicator.updateForTab(1, 4, generation)).resolves.toBeUndefined();
    expect(chromeLike.setBadgeText).toHaveBeenLastCalledWith({ tabId: 1, text: '4' });
    // Outras abas não são afetadas pela geração da aba 1.
    expect(indicator.generationOf(2)).toBe(0);
  });
});
