/**
 * SPEC-0027:IT-03 — `pnpm typecheck` checa os dois flavors.
 *
 * Contrato usado (SPEC-0027 §6):
 *  - "typecheck": "pnpm typecheck:public && pnpm typecheck:local";
 *  - "typecheck:local": "FLAVOR=local wxt prepare --mode flavor-local && tsc --noEmit && FLAVOR=public wxt prepare"
 *    (o pnpm ecoa o comando, então a saída cita `flavor-local`);
 *  - `virtual:stream-key` tem tipo `StreamKeyFn | undefined` (export `streamKey`): usá-lo como função opcional
 *    passa; atribuí-lo a `number` reprova o typecheck citando o arquivo.
 */
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ROOT, run } from './helpers';

const okFile = join(ROOT, 'src', '__tmp_spec0027_stream_key_ok__.ts');
const badFile = join(ROOT, 'src', '__tmp_spec0027_stream_key_bad__.ts');

afterEach(() => {
  rmSync(okFile, { force: true });
  rmSync(badFile, { force: true });
});

describe('SPEC-0027:IT-03 typecheck nos dois flavors', () => {
  it(
    'SPEC-0027:IT-03 pnpm typecheck roda public e local (a saída cita flavor-local), aceita virtual:stream-key bem usado e reprova virtual:stream-key atribuído a number',
    () => {
      try {
        writeFileSync(
          okFile,
          "import { streamKey } from 'virtual:stream-key';\n" +
            "export const key: string | undefined = streamKey?.('https://example.test/');\n",
        );
        const ok = run('pnpm', ['typecheck'], 300_000);
        expect(ok.code, ok.out).toBe(0);
        expect(ok.out, 'typecheck deveria checar o flavor local').toContain('flavor-local');
      } finally {
        rmSync(okFile, { force: true });
      }

      try {
        writeFileSync(
          badFile,
          "import { streamKey } from 'virtual:stream-key';\nexport const key: number = streamKey;\n",
        );
        const bad = run('pnpm', ['typecheck'], 300_000);
        expect(bad.code, `typecheck deveria falhar: streamKey atribuído a number\n${bad.out}`).not.toBe(
          0,
        );
        expect(bad.out).toContain('__tmp_spec0027_stream_key_bad__.ts');
      } finally {
        rmSync(badFile, { force: true });
      }
    },
    900_000,
  );
});
