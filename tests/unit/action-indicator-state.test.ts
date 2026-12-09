/**
 * Contrato usado (SPEC-0025 §6), entrypoints/background/action-indicator.ts:
 *   createActionIndicator(action?: ActionPort, diagnostics?: Pick<Diagnostics, 'log'>): ActionIndicator
 *     updateForTab(tabId, count, generation): aplica o estado da aba só se `generation` for a atual dela
 *       (0 para aba nunca reiniciada); count > 0 -> ACTIVE_ICONS + badge String(count) + BADGE_COLOR;
 *       count = 0 -> IDLE_ICONS + badge ''.
 *     setDefault(): estado global (sem tabId): setIcon({ path: IDLE_ICONS }) + setBadgeText({ text: '' }).
 *     resetForTab(tabId): incrementa a geração da aba, aplica o estado cinza e devolve a nova geração;
 *       generationOf(tabId) = geração atual (0 se nunca reiniciada). Atualização de geração antiga não
 *       chama a API; atualizações da mesma aba são serializadas (no máximo uma chamada em andamento).
 *   API `action` ausente, ou método que lança "No tab with id", nunca propaga exceção.
 *   Outra falha de setIcon/setBadgeText/setBadgeBackgroundColor -> diagnostics.log(_, 'action.update_failed',
 *     _, { tabId, reason: <nome do erro> }), sem URL nem mensagem do erro.
 *   BADGE_COLOR = '#4F46E5', BADGE_TEXT_COLOR = '#FFFFFF' (contraste ≥ 4,5:1).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  ACTIVE_ICONS,
  BADGE_COLOR,
  BADGE_TEXT_COLOR,
  IDLE_ICONS,
  createActionIndicator,
} from '../../entrypoints/background/action-indicator';
import { createDiagnostics } from '../../src/core/diagnostics';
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

interface Call {
  method: keyof ActionPort;
  details: { tabId?: number; [key: string]: unknown };
}

/** `ActionPort` gravador: registra cada chamada; `delayMs` simula a API assíncrona do Chrome. */
function recordingPort(delayMs = 0) {
  const calls: Call[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const record =
    (method: keyof ActionPort) =>
    async (details: Call['details']): Promise<void> => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      calls.push({ method, details });
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      inFlight -= 1;
    };
  const port = {
    setIcon: vi.fn(record('setIcon')),
    setBadgeText: vi.fn(record('setBadgeText')),
    setBadgeBackgroundColor: vi.fn(record('setBadgeBackgroundColor')),
    setBadgeTextColor: vi.fn(record('setBadgeTextColor')),
  } satisfies ActionPort;
  return {
    port,
    calls,
    maxInFlight: () => maxInFlight,
    /** Último texto de badge aplicado à aba (undefined se nenhum). */
    badgeOf: (tabId: number) =>
      calls.filter((c) => c.method === 'setBadgeText' && c.details.tabId === tabId).at(-1)?.details[
        'text'
      ],
  };
}

describe('indicador da toolbar: estado padrão global (I2)', () => {
  it('SPEC-0025:UT-02 setDefault() chama setIcon com IDLE_ICONS e setBadgeText vazio, ambos sem tabId', async () => {
    const { port } = recordingPort();
    const indicator = createActionIndicator(port);

    await indicator.setDefault();

    expect(port.setIcon).toHaveBeenCalledWith({ path: IDLE_ICONS });
    expect(port.setBadgeText).toHaveBeenCalledWith({ text: '' });
    for (const [details] of [...port.setIcon.mock.calls, ...port.setBadgeText.mock.calls]) {
      expect(details).not.toHaveProperty('tabId');
    }
  });
});

describe('indicador da toolbar: estado da aba (I8, I7)', () => {
  it('SPEC-0025:UT-03 updateForTab(7, 2, 0) usa exatamente ACTIVE_ICONS, badge "2" e #4F46E5; updateForTab(7, 0, 0) usa exatamente IDLE_ICONS e badge vazio', async () => {
    const { port } = recordingPort();
    const indicator = createActionIndicator(port);

    await indicator.updateForTab(7, 2, 0);

    expect(port.setIcon).toHaveBeenCalledWith({ tabId: 7, path: ACTIVE_ICONS });
    expect(port.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: '2' });
    const background = port.setBadgeBackgroundColor.mock.calls.at(-1)?.[0];
    expect(background?.tabId).toBe(7);
    expect(String(background?.['color']).toUpperCase()).toBe('#4F46E5');

    port.setIcon.mockClear();
    port.setBadgeText.mockClear();
    await indicator.updateForTab(7, 0, 0);

    expect(port.setIcon).toHaveBeenCalledWith({ tabId: 7, path: IDLE_ICONS });
    expect(port.setIcon).not.toHaveBeenCalledWith(expect.objectContaining({ path: ACTIVE_ICONS }));
    expect(port.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: '' });
  });
});

describe('indicador da toolbar: geração e serialização por aba (I4)', () => {
  it('SPEC-0025:UT-04 depois de resetForTab(7) (geração 1) updateForTab(7, 3, 0) não chama a API; duas atualizações simultâneas da aba rodam em sequência e fica a última', async () => {
    const recorder = recordingPort(5);
    const indicator = createActionIndicator(recorder.port);

    expect(indicator.generationOf(7)).toBe(0);
    await expect(indicator.resetForTab(7)).resolves.toBe(1);
    expect(indicator.generationOf(7)).toBe(1);
    expect(recorder.badgeOf(7)).toBe('');

    recorder.calls.length = 0;
    await indicator.updateForTab(7, 3, 0);
    expect(recorder.calls).toEqual([]);

    await Promise.all([indicator.updateForTab(7, 2, 1), indicator.updateForTab(7, 0, 1)]);

    expect(recorder.maxInFlight()).toBe(1);
    expect(recorder.badgeOf(7)).toBe('');
    const texts = recorder.calls
      .filter((c) => c.method === 'setBadgeText')
      .map((c) => c.details['text']);
    expect(texts).toEqual(['2', '']);
  });
});

describe('indicador da toolbar: falhas da API (I6)', () => {
  it('SPEC-0025:UT-06 setIcon que lança Error registra action.update_failed com tabId e o nome do erro, sem URL; "No tab with id: 7" não registra nada', async () => {
    const diagnostics = createDiagnostics();
    const log = vi.spyOn(diagnostics, 'log');
    const { port } = recordingPort();
    port.setIcon.mockRejectedValueOnce(
      new Error('boom em https://site.example.test/aula?token=abc'),
    );
    const indicator = createActionIndicator(port, diagnostics);

    await expect(indicator.updateForTab(7, 2, 0)).resolves.toBeUndefined();

    const failures = log.mock.calls.filter(([, event]) => event === 'action.update_failed');
    expect(failures).toHaveLength(1);
    expect(failures[0]?.[3]).toEqual(expect.objectContaining({ tabId: 7, reason: 'Error' }));
    expect(JSON.stringify(failures)).not.toMatch(/https?:\/\/|token|boom/);

    log.mockClear();
    port.setIcon.mockRejectedValueOnce(new Error('No tab with id: 7.'));
    await expect(indicator.updateForTab(7, 2, 0)).resolves.toBeUndefined();

    expect(log.mock.calls.filter(([, event]) => event === 'action.update_failed')).toEqual([]);
  });
});

/** Luminância relativa WCAG 2.x de uma cor #RRGGBB. */
function luminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) {
    throw new Error(`cor inválida: ${hex}`);
  }
  const [r, g, b] = match.slice(1).map((part) => {
    const c = parseInt(part, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

describe('indicador da toolbar: contraste do badge (I7)', () => {
  it('SPEC-0025:UT-07 a razão de contraste WCAG entre BADGE_COLOR e BADGE_TEXT_COLOR é ≥ 4,5:1', () => {
    expect(contrastRatio(BADGE_COLOR, BADGE_TEXT_COLOR)).toBeGreaterThanOrEqual(4.5);
  });
});
