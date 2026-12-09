/**
 * Contrato usado (SPEC-0026:CH-01), src/core/network.ts:
 *   new NetworkStore(port, now?) { add, forTab (mais recentes primeiro), forget, revision }
 *   chaves 'vd:net:<tabId>' (lista) e 'vd:netrev:<tabId>' (revisão); teto MAX_PER_TAB = 50;
 *   eviction D5 (SPEC-0024): saem primeiro os `file` mais antigos, manifestos só quando não sobra `file`.
 *
 * Contrato usado (SPEC-0026:UT-02, UT-03), seção 3 da spec:
 *   SessionStoragePort.setMany?(items): grava várias chaves numa só chamada (atômica: todas ou nenhuma);
 *   SessionStoragePort.openTabIds?(): ids das abas abertas;
 *   - `add` grava a lista e a revisão da aba num único `setMany` (nunca lista nova com revisão velha);
 *   - quando a gravação falha, o NetworkStore apaga `vd:net:*`/`vd:netrev:*` de abas fora de `openTabIds()`,
 *     corta a lista da aba para MAX_PER_TAB / 2 (saem primeiro os `file` mais antigos) e tenta uma vez mais;
 *   - se ainda falhar, `service.onNetworkResponse` registra `network.store_failed` com
 *     `{ tabId, reason, retried: true }` e o contador `network.store_failed` (entrada `counters`, campo
 *     `network`) sobe; nenhuma URL no registro (ADR-0009).
 *
 * Emenda 2 (SPEC-0026:UT-04, UT-05):
 *   - a nova tentativa sempre grava a revisão incrementada junto com a lista (também quando a URL já estava
 *     na lista: o corte muda a lista); limpeza + corte + nova tentativa valem também para `update`;
 *   - sem `setMany`, a revisão é gravada antes da lista;
 *   - o contador `network.store_failed` só sobe na falha depois da nova tentativa (erro de leitura só loga).
 */
import { describe, expect, it, vi } from 'vitest';
import type { LogEntry, VideoCandidate } from '../../src/core/contracts';
import type { HlsInfo } from '../../src/core/hls';
import { createDiagnostics } from '../../src/core/diagnostics';
import { MAX_PER_TAB, NetworkStore } from '../../src/core/network';
import type { SessionStoragePort } from '../../src/core/network';
import { createService } from '../../src/core/service';
import generic from '../../src/providers/generic';
import {
  HLS_TYPE,
  SELF,
  candidate,
  memoryPort,
  newStore,
  response,
} from './support/detect-service';

const MANIFEST = 'https://cdn.example.test/hls/master.m3u8';
const fileUrl = (n: number) => `https://cdn.example.test/v/${String(n)}.mp4`;

describe('NetworkStore: comportamento atual (caracterização)', () => {
  it('SPEC-0026:CH-01 (guarda: passa antes da mudança) 1 manifesto e 60 file: fica o manifesto e os 49 file mais recentes; forget remove vd:net e vd:netrev da aba', async () => {
    const port = memoryPort();
    const store = newStore(port);
    await store.add(1, candidate(1, MANIFEST, { kind: 'hls', mimeType: HLS_TYPE }));
    for (let n = 0; n < 60; n++) {
      await store.add(1, candidate(1, fileUrl(n)));
    }

    const urls = (await store.forTab(1)).map((c) => c.mediaUrl);

    expect(urls).toHaveLength(MAX_PER_TAB);
    expect(urls).toContain(MANIFEST);
    const expectedFiles = Array.from({ length: 49 }, (_, i) => fileUrl(59 - i));
    expect(urls.filter((url) => url !== MANIFEST)).toEqual(expectedFiles);
    expect(urls).not.toContain(fileUrl(10));
    expect(port.data.has('vd:net:1')).toBe(true);
    expect(port.data.has('vd:netrev:1')).toBe(true);

    await store.forget(1);

    expect(port.data.has('vd:net:1')).toBe(false);
    expect(port.data.has('vd:netrev:1')).toBe(false);
    expect(await store.forTab(1)).toEqual([]);
    expect(await store.revision(1)).toBe(0);
  });
});

/** Erro que o Chrome lança quando `storage.session` passa da cota (sem URL na mensagem). */
const quotaError = () => new Error('Session storage quota bytes exceeded. Values were not stored.');

interface Write {
  keys: string[];
}

/**
 * Porta em memória com `setMany` atômico (todas as chaves ou nenhuma), registro de cada gravação e regra de
 * rejeição configurável (`reject(keys)` true = a chamada inteira falha sem mudar nada).
 */
function recordingPort(openTabs: number[] = []) {
  const base = memoryPort();
  const writes: Write[] = [];
  const state = { reject: (_keys: string[]): boolean => false };
  const write = (items: Record<string, unknown>): Promise<void> => {
    const keys = Object.keys(items).sort();
    if (state.reject(keys)) {
      return Promise.reject(quotaError());
    }
    writes.push({ keys });
    for (const [key, value] of Object.entries(items)) {
      base.data.set(key, structuredClone(value));
    }
    return Promise.resolve();
  };
  const port: SessionStoragePort & { data: Map<string, unknown> } = {
    ...base,
    set: (key, value) => write({ [key]: value }),
    setMany: (items) => write(items),
    openTabIds: () => Promise.resolve([...openTabs]),
  };
  return { port, writes, state };
}

const urlsOf = (list: VideoCandidate[]) => list.map((c) => c.mediaUrl);

describe('NetworkStore: lista e revisão gravadas juntas', () => {
  it('SPEC-0026:UT-02 add de um candidato novo grava vd:net:<aba> e vd:netrev:<aba> numa única chamada', async () => {
    const { port, writes } = recordingPort([1]);
    const store = newStore(port);
    await store.add(1, candidate(1, fileUrl(1)));
    writes.length = 0;

    await store.add(1, candidate(1, fileUrl(2)));

    expect(writes.map((w) => w.keys)).toEqual([['vd:net:1', 'vd:netrev:1']]);
    expect(urlsOf(await store.forTab(1))).toEqual([fileUrl(2), fileUrl(1)]);
    expect(await store.revision(1)).toBe(2);
  });

  it('SPEC-0026:UT-02 porta que rejeita a gravação com a revisão (atômica): nem a lista nem a revisão mudam', async () => {
    const { port, state } = recordingPort([1]);
    const store = newStore(port);
    await store.add(1, candidate(1, fileUrl(1)));
    const listBefore = urlsOf(await store.forTab(1));
    const revisionBefore = await store.revision(1);
    // Como a cota estourando no segundo `set` de hoje: toda chamada que leva a revisão falha inteira.
    state.reject = (keys) => keys.includes('vd:netrev:1');

    await store.add(1, candidate(1, fileUrl(2))).catch(() => undefined);

    expect(urlsOf(await store.forTab(1))).toEqual(listBefore);
    expect(await store.revision(1)).toBe(revisionBefore);
  });

  it('SPEC-0026:UT-02 (guarda: passa antes da mudança) porta que rejeita toda gravação: nem a lista nem a revisão mudam', async () => {
    const { port, state } = recordingPort([1]);
    const store = newStore(port);
    await store.add(1, candidate(1, fileUrl(1)));
    const listBefore = urlsOf(await store.forTab(1));
    const revisionBefore = await store.revision(1);
    state.reject = () => true;

    await store.add(1, candidate(1, fileUrl(2))).catch(() => undefined);

    expect(urlsOf(await store.forTab(1))).toEqual(listBefore);
    expect(await store.revision(1)).toBe(revisionBefore);
  });
});

/** D5 aplicada até `limit`: saem primeiro os `file` mais antigos (a lista vem do mais novo ao mais velho). */
function evictTo(list: VideoCandidate[], limit: number): string[] {
  const kept = [...list];
  while (kept.length > limit) {
    const oldestFile = kept.findLastIndex((c) => c.kind === 'file');
    kept.splice(oldestFile < 0 ? kept.length - 1 : oldestFile, 1);
  }
  return urlsOf(kept);
}

const MANIFEST_B = 'https://cdn.example.test/hls/b/master.m3u8';

/** Aba 1 cheia (2 manifestos + 48 file) e abas fechadas 7 e 8 com lista e revisão; `vd:jobs` de outro módulo. */
async function crowdedPort() {
  const recording = recordingPort([1]);
  const store = newStore(recording.port);
  await store.add(1, candidate(1, MANIFEST, { kind: 'hls', mimeType: HLS_TYPE }));
  for (let n = 0; n < 24; n++) {
    await store.add(1, candidate(1, fileUrl(n)));
  }
  await store.add(1, candidate(1, MANIFEST_B, { kind: 'hls', mimeType: HLS_TYPE }));
  for (let n = 24; n < 48; n++) {
    await store.add(1, candidate(1, fileUrl(n)));
  }
  await store.add(7, candidate(7, fileUrl(700)));
  await store.add(8, candidate(8, fileUrl(800)));
  recording.port.data.set('vd:jobs', []);
  return { ...recording, store };
}

describe('NetworkStore: reação ao erro de cota', () => {
  it('SPEC-0026:UT-03 primeiro set rejeita por cota: apaga as chaves das abas fechadas, corta a aba para 25 (manifestos ficam) e grava na segunda tentativa', async () => {
    const { port, state, store } = await crowdedPort();
    const before = await store.forTab(1);
    expect(before).toHaveLength(MAX_PER_TAB);
    const revisionBefore = await store.revision(1);
    let failures = 1;
    state.reject = () => failures-- > 0;
    const fresh = candidate(1, fileUrl(999));

    await expect(store.add(1, fresh)).resolves.toBeUndefined();

    const keys = [...port.data.keys()];
    expect(keys).not.toContain('vd:net:7');
    expect(keys).not.toContain('vd:netrev:7');
    expect(keys).not.toContain('vd:net:8');
    expect(keys).not.toContain('vd:netrev:8');
    expect(keys).toContain('vd:jobs');
    const after = urlsOf(await store.forTab(1));
    expect(after).toHaveLength(MAX_PER_TAB / 2);
    expect(after).toEqual(evictTo([fresh, ...before], MAX_PER_TAB / 2));
    expect(after[0]).toBe(fileUrl(999));
    expect(after).toContain(MANIFEST);
    expect(after).toContain(MANIFEST_B);
    expect(await store.revision(1)).toBe(revisionBefore + 1);
  });

  it('SPEC-0026:UT-03 segundo set também rejeita: o diagnóstico tem network.store_failed com retried: true, o contador sobe e nenhuma URL aparece', async () => {
    const { port, state } = await crowdedPort();
    state.reject = () => true;
    const diagnostics = createDiagnostics();
    const service = createService({
      extensionId: SELF,
      providers: [generic],
      scripting: { collectVideos: vi.fn() },
      downloads: { download: vi.fn().mockResolvedValue(1) },
      tabs: { getUrl: () => Promise.resolve('https://site.example.test/aula') },
      permissions: {
        contains: () => Promise.resolve(false),
        request: () => Promise.resolve(false),
      },
      diagnostics,
      network: new NetworkStore(port),
    });

    const stored = await service.onNetworkResponse(
      response({
        url: 'https://cdn.example.test/hls/novo/master.m3u8?token=segredo',
        tabId: 1,
        contentType: HLS_TYPE,
        contentLength: 700,
      }),
    );

    expect(stored).toEqual([]);
    const entries: LogEntry[] = diagnostics.snapshot();
    const failed = entries.filter((e) => e.event === 'network.store_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ tabId: 1, retried: true });
    expect(typeof failed[0]?.['reason']).toBe('string');
    const text = JSON.stringify(failed);
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toContain('cdn.example.test');
    expect(text).not.toContain('token');
    const counters = entries.find((e) => e.event === 'counters');
    expect((counters?.['network'] as Record<string, unknown> | undefined)?.['store_failed']).toBe(
      1,
    );
  });
});

/** Serviço real sobre `port`, com o diagnóstico real. */
function serviceOver(port: SessionStoragePort) {
  const diagnostics = createDiagnostics();
  const service = createService({
    extensionId: SELF,
    providers: [generic],
    scripting: { collectVideos: vi.fn() },
    downloads: { download: vi.fn().mockResolvedValue(1) },
    tabs: { getUrl: () => Promise.resolve('https://site.example.test/aula') },
    permissions: {
      contains: () => Promise.resolve(false),
      request: () => Promise.resolve(false),
    },
    diagnostics,
    network: new NetworkStore(port),
  });
  return { service, diagnostics };
}

const storeFailedCount = (entries: LogEntry[]): unknown =>
  (
    entries.find((e) => e.event === 'counters')?.['network'] as Record<string, unknown> | undefined
  )?.['store_failed'];

const RESOLVED: HlsInfo = {
  type: 'media',
  variants: [],
  encrypted: false,
  live: false,
  fmp4: true,
};

describe('NetworkStore: nova tentativa sempre com a revisão (Emenda 2)', () => {
  it('SPEC-0026:UT-04 URL já na lista e primeiro set rejeitado por cota: a nova tentativa grava a lista cortada e a revisão incrementada no mesmo setMany', async () => {
    const { port, state, store, writes } = await crowdedPort();
    const revisionBefore = await store.revision(1);
    let failures = 1;
    state.reject = () => failures-- > 0;
    writes.length = 0;

    await expect(store.add(1, candidate(1, fileUrl(47)))).resolves.toBeUndefined();

    expect(writes.map((w) => w.keys)).toEqual([['vd:net:1', 'vd:netrev:1']]);
    expect(await store.revision(1)).toBe(revisionBefore + 1);
    const after = urlsOf(await store.forTab(1));
    expect(after).toHaveLength(MAX_PER_TAB / 2);
    expect(after[0]).toBe(fileUrl(47));
    expect([...port.data.keys()]).not.toContain('vd:net:7');
  });

  it('SPEC-0026:UT-04 update de um candidato com hls resolvido sob erro de cota: limpa órfãos, corta, tenta de novo (com a revisão) e mantém o candidato atualizado', async () => {
    const { port, state, store, writes } = await crowdedPort();
    const revisionBefore = await store.revision(1);
    const manifest = (await store.forTab(1)).find((c) => c.mediaUrl === MANIFEST);
    expect(manifest).toBeDefined();
    let failures = 1;
    state.reject = () => failures-- > 0;
    writes.length = 0;

    const updated: VideoCandidate = { ...(manifest as VideoCandidate), hls: RESOLVED };

    await expect(store.update(1, updated)).resolves.toBeUndefined();

    const keys = [...port.data.keys()];
    expect(keys).not.toContain('vd:net:7');
    expect(keys).not.toContain('vd:netrev:7');
    expect(keys).not.toContain('vd:net:8');
    expect(keys).not.toContain('vd:netrev:8');
    const after = await store.forTab(1);
    expect(after).toHaveLength(MAX_PER_TAB / 2);
    expect(after.find((c) => c.mediaUrl === MANIFEST)?.hls).toEqual(RESOLVED);
    expect(after.some((c) => c.mediaUrl === MANIFEST_B)).toBe(true);
    expect(writes.map((w) => w.keys)).toEqual([['vd:net:1', 'vd:netrev:1']]);
    expect(await store.revision(1)).toBe(revisionBefore + 1);
  });
});

/** Porta só com `set` (sem `setMany`), registrando a ordem das chaves gravadas. */
function plainPort() {
  const base = memoryPort();
  const order: string[] = [];
  const state = { reject: (_key: string): boolean => false };
  const port: SessionStoragePort & { data: Map<string, unknown> } = {
    ...base,
    set: (key, value) => {
      if (state.reject(key)) {
        return Promise.reject(quotaError());
      }
      order.push(key);
      return base.set(key, value);
    },
    openTabIds: () => Promise.resolve([1]),
  };
  return { port, order, state };
}

describe('NetworkStore sem setMany e contador de falhas (Emenda 2)', () => {
  it('SPEC-0026:UT-05 sem setMany, add grava a revisão antes da lista', async () => {
    const { port, order } = plainPort();
    const store = newStore(port);

    await store.add(1, candidate(1, fileUrl(1)));

    expect(order).toEqual(['vd:netrev:1', 'vd:net:1']);
  });

  it('SPEC-0026:UT-05 sem setMany e só a escrita da lista falhando: a revisão já subiu (nunca lista nova com revisão velha)', async () => {
    const { port, state } = plainPort();
    const store = newStore(port);
    await store.add(1, candidate(1, fileUrl(1)));
    const listBefore = urlsOf(await store.forTab(1));
    const revisionBefore = await store.revision(1);
    state.reject = (key) => key === 'vd:net:1';

    await store.add(1, candidate(1, fileUrl(2))).catch(() => undefined);

    expect(urlsOf(await store.forTab(1))).toEqual(listBefore);
    expect(await store.revision(1)).toBeGreaterThan(revisionBefore);
  });

  it('SPEC-0026:UT-05 erro de leitura do storage: o diagnóstico registra network.store_failed sem retried e o contador não sobe', async () => {
    const base = memoryPort();
    const port: SessionStoragePort = {
      ...base,
      get: () => Promise.reject(new Error('storage read failed')),
    };
    const { service, diagnostics } = serviceOver(port);

    const stored = await service.onNetworkResponse(
      response({
        url: 'https://cdn.example.test/hls/master.m3u8',
        tabId: 1,
        contentType: HLS_TYPE,
        contentLength: 700,
      }),
    );

    expect(stored).toEqual([]);
    const entries = diagnostics.snapshot();
    const failed = entries.filter((e) => e.event === 'network.store_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.['retried']).toBeUndefined();
    expect(storeFailedCount(entries)).toBeUndefined();
  });

  it('SPEC-0026:UT-05 (guarda: passa antes desta emenda) falha depois da nova tentativa: o contador sobe uma vez por gravação perdida', async () => {
    const { port, state } = await crowdedPort();
    state.reject = () => true;
    const { service, diagnostics } = serviceOver(port);

    await service.onNetworkResponse(
      response({
        url: 'https://cdn.example.test/hls/outro/master.m3u8',
        tabId: 1,
        contentType: HLS_TYPE,
        contentLength: 700,
      }),
    );

    expect(storeFailedCount(diagnostics.snapshot())).toBe(1);
  });
});
