/**
 * SPEC-0027:UT-04 — o core não tem código de site do YouTube (ADR-0001, ADR-0011).
 *
 * Contrato usado (SPEC-0027 §4/§6.1):
 *  - nenhum arquivo de `src/core/**` contém o texto `googlevideo` (a regra mora em src/youtube/stream-key.ts);
 *  - `.dependency-cruiser.cjs` tem a regra `no-core-to-youtube`: um import de `src/core` para `src/youtube`
 *    faz `pnpm arch` sair com código != 0 citando o nome da regra.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ROOT, run } from '../tooling/helpers';

const TMP_DIR = join(ROOT, 'src/core/__arch_tmp_spec0027__');

afterEach(() => {
  rmSync(TMP_DIR, { recursive: true, force: true });
});

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

describe('SPEC-0027:UT-04 core sem código do YouTube', () => {
  it('SPEC-0027:UT-04 nenhum arquivo-fonte de src/core contém googlevideo', () => {
    const offenders = filesUnder(join(ROOT, 'src/core'))
      .filter((file) => readFileSync(file, 'utf8').includes('googlevideo'))
      .map((file) => relative(ROOT, file));

    expect(offenders).toEqual([]);
  });

  it('SPEC-0027:UT-04 um import de src/core para src/youtube faz pnpm arch falhar citando no-core-to-youtube', () => {
    const bad = join(TMP_DIR, 'bad.ts');
    mkdirSync(dirname(bad), { recursive: true });
    writeFileSync(
      bad,
      "import { streamKey } from '../../youtube/stream-key';\nexport const key = streamKey;\n",
    );

    const r = run('pnpm', ['arch'], 180_000);

    expect(r.code, r.out).not.toBe(0);
    expect(r.out).toContain('no-core-to-youtube');
  });
});
