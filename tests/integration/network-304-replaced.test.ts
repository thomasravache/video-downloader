/**
 * Contrato usado (SPEC-0026:IT-01), background real + fakeBrowser (tests/integration/support/background.ts):
 *  - `browser.tabs.onReplaced.addListener((addedTabId, removedTabId) => ...)` esquece a aba substituída pelo
 *    mesmo caminho do `tabs.onRemoved`: `vd:net:<removed>` e `vd:netrev:<removed>` saem do storage.session;
 *  - uma resposta `GET 304` de `.m3u8` (revalidação do cache, sem Content-Type) na aba vira candidato `hls`
 *    na lista da aba e incrementa a revisão (`network-revision`).
 */
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetectResponse, VideoCandidate } from '../../src/core/contracts';
import { injected, page, startBackground } from './support/background';
import type { BackgroundHarness } from './support/background';

const PAGE = 'https://site.example.test/aula';
const MP4 = 'https://cdn.example.test/v/aula.mp4';
const HLS = 'https://cdn.example.test/hls/master.m3u8';
const MP4_HEADERS = { 'Content-Type': 'video/mp4', 'Content-Length': '5000000' };

let bg: BackgroundHarness;

beforeEach(() => {
  bg = startBackground();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function sessionKeys(): Promise<string[]> {
  return Object.keys(await fakeBrowser.storage.session.get(null));
}

async function revisionOf(tabId: number): Promise<number> {
  const response = (await bg.send({ type: 'network-revision', tabId })) as {
    ok: boolean;
    revision?: number;
  };
  expect(response.ok).toBe(true);
  return response.revision ?? -1;
}

async function detectTab(tabId: number): Promise<VideoCandidate[]> {
  bg.executeScript.mockResolvedValue([injected({ frameId: 0, snapshot: page([]) })]);
  const response = (await bg.send({ type: 'detect', tabId })) as DetectResponse;
  if (!response.ok) {
    throw new Error(`detect falhou: ${JSON.stringify(response)}`);
  }
  return response.candidates;
}

describe('captura de rede: aba substituída e resposta 304', () => {
  it('SPEC-0026:IT-01 tabs.onReplaced(novo, antigo) remove vd:net:<antigo> e vd:netrev:<antigo>', async () => {
    const oldTab = await bg.newTab(PAGE);
    const newTab = await bg.newTab(PAGE);
    await bg.network.respond({ url: MP4, tabId: oldTab, headers: MP4_HEADERS });
    expect(await sessionKeys()).toEqual(
      expect.arrayContaining([`vd:net:${String(oldTab)}`, `vd:netrev:${String(oldTab)}`]),
    );

    await bg.replaceTab(newTab, oldTab);

    const after = await sessionKeys();
    expect(after).not.toContain(`vd:net:${String(oldTab)}`);
    expect(after).not.toContain(`vd:netrev:${String(oldTab)}`);
  });

  it('SPEC-0026:IT-01 resposta 304 de .m3u8 sem Content-Type na aba vira candidato hls e incrementa a revisão', async () => {
    const tabId = await bg.newTab(PAGE);
    const before = await revisionOf(tabId);

    await bg.network.respond({ url: HLS, tabId, statusCode: 304, headers: {} });

    expect(await revisionOf(tabId)).toBe(before + 1);
    const candidates = await detectTab(tabId);
    expect(candidates.map((c) => ({ mediaUrl: c.mediaUrl, kind: c.kind }))).toEqual([
      { mediaUrl: HLS, kind: 'hls' },
    ]);
  });
});
