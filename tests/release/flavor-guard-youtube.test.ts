/**
 * SPEC-0027:UT-05 — o `flavor-guard` reprova um bundle `public` com a regra do YouTube (ADR-0011).
 *
 * Contrato usado (SPEC-0027 §2/§6.1): `checkFlavorGuard({ distDir, providersDir })` lança um Error que
 * cita o arquivo quando algum arquivo do dist contém `googlevideo` ou o marcador `VD_YOUTUBE_LOCAL_ONLY`
 * (código no padrão `FORBIDDEN_<...>_IN_PUBLIC`, como o `FORBIDDEN_AES128_IN_PUBLIC` da SPEC-0017); um
 * dist sem nenhum dos dois passa.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFlavorGuard } from '../../scripts/release/flavor-guard';
import { tmp, writeTree } from './helpers';

function dist(files: Record<string, string>): string {
  const dir = join(tmp('dist-yt-'), 'chrome-mv3-public');
  writeTree(dir, {
    'manifest.json': '{"manifest_version":3,"name":"VD"}',
    'background.js': 'console.log("public");',
    ...files,
  });
  return dir;
}

function providers(): string {
  const dir = tmp('providers-yt-');
  writeTree(dir, {
    'generic/provider.json': JSON.stringify({ id: 'generic', flavors: ['public', 'local'] }),
  });
  return dir;
}

function guardError(distDir: string): Error | undefined {
  try {
    checkFlavorGuard({ distDir, providersDir: providers() });
    return undefined;
  } catch (error) {
    return error as Error;
  }
}

describe('SPEC-0027:UT-05 flavor-guard e a regra do YouTube', () => {
  it('SPEC-0027:UT-05 dist public com googlevideo é reprovado citando o arquivo', () => {
    const d = dist({
      'chunks/popup-abc123.js': 'const h=u.hostname.endsWith(".googlevideo.com");',
    });

    const error = guardError(d);

    expect(error, 'o guard deveria reprovar').toBeDefined();
    expect(error?.message).toMatch(/FORBIDDEN_\w+_IN_PUBLIC/);
    expect(error?.message).toContain(join(d, 'chunks/popup-abc123.js'));
  });

  it('SPEC-0027:UT-05 dist public com o marcador VD_YOUTUBE_LOCAL_ONLY é reprovado citando o arquivo', () => {
    const d = dist({ 'background.js': 'const tag="VD_YOUTUBE_LOCAL_ONLY";' });

    const error = guardError(d);

    expect(error, 'o guard deveria reprovar').toBeDefined();
    expect(error?.message).toMatch(/FORBIDDEN_\w+_IN_PUBLIC/);
    expect(error?.message).toContain(join(d, 'background.js'));
  });

  it('SPEC-0027:UT-05 dist public sem googlevideo nem o marcador passa', () => {
    const d = dist({ 'chunks/clean.js': 'const host="cdn.example.test";' });

    expect(guardError(d)).toBeUndefined();
  });
});
