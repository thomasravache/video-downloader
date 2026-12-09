/**
 * Contrato usado (SPEC-0026:CH-01), src/core/network.ts:
 *   new NetworkStore(port, now?) { add, forTab (mais recentes primeiro), forget, revision }
 *   chaves 'vd:net:<tabId>' (lista) e 'vd:netrev:<tabId>' (revisão); teto MAX_PER_TAB = 50;
 *   eviction D5 (SPEC-0024): saem primeiro os `file` mais antigos, manifestos só quando não sobra `file`.
 */
import { describe, expect, it } from 'vitest';
import { MAX_PER_TAB } from '../../src/core/network';
import { HLS_TYPE, candidate, memoryPort, newStore } from './support/detect-service';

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
