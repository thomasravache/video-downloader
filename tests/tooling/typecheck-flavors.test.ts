/**
 * SPEC-0027:IT-03 e SPEC-0031:IT-01 — `pnpm typecheck` checa os dois flavors.
 *
 * Contrato usado (SPEC-0027 §6, Emenda 2; SPEC-0031 §3):
 *  - "typecheck": "pnpm typecheck:public && pnpm typecheck:local";
 *  - "typecheck:public": "FLAVOR=public wxt prepare && tsc --noEmit";
 *  - "typecheck:local": "FLAVOR=local PREPARE_MODE=flavor-local wxt prepare && tsc --noEmit && FLAVOR=public wxt prepare"
 *    (o flavor local vem do env `PREPARE_MODE=flavor-local`, não de `--mode`);
 *  - o `wxt prepare` grava `.wxt/providers-registry.ts` com os providers do FLAVOR tipados como `Provider[]`,
 *    e o `tsc` o checa: um provider só `local` cujo default export não é `Provider` reprova só o flavor local.
 *    É esse efeito, e não o eco do pnpm, que prova que o local rodou; por isso tudo roda com `pnpm -s`;
 *  - `virtual:stream-key` tem tipo `StreamKeyFn | undefined` (export `streamKey`): usá-lo como função opcional
 *    passa; atribuí-lo a `number` reprova o typecheck citando o arquivo.
 *
 * O `finally` remove o provider temporário e refaz `FLAVOR=public wxt prepare`, deixando o `.wxt` no flavor public.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ROOT, run } from './helpers';

const okFile = join(ROOT, 'src', '__tmp_spec0027_stream_key_ok__.ts');
const badFile = join(ROOT, 'src', '__tmp_spec0027_stream_key_bad__.ts');
const tmpProviderId = 'tmp-spec0031-not-a-provider';
const tmpProviderDir = join(ROOT, 'src', 'providers', tmpProviderId);

/** Provider só `local` cujo default export é um número: compila sozinho, mas não é um `Provider`. */
function writeLocalOnlyBadProvider(): void {
  mkdirSync(tmpProviderDir, { recursive: true });
  writeFileSync(
    join(tmpProviderDir, 'provider.json'),
    `${JSON.stringify({ id: tmpProviderId, flavors: ['local'] })}\n`,
  );
  writeFileSync(
    join(tmpProviderDir, 'index.ts'),
    'const notAProvider: number = 42;\nexport default notAProvider;\n',
  );
}

/** Remove o provider temporário e deixa o `.wxt` no flavor public. */
function restorePublicPrepare(): void {
  rmSync(tmpProviderDir, { recursive: true, force: true });
  const r = run('sh', ['-c', 'FLAVOR=public pnpm -s exec wxt prepare'], 300_000);
  expect(r.code, `FLAVOR=public wxt prepare falhou na limpeza\n${r.out}`).toBe(0);
}

afterEach(() => {
  rmSync(okFile, { force: true });
  rmSync(badFile, { force: true });
  rmSync(tmpProviderDir, { recursive: true, force: true });
});

describe('typecheck nos dois flavors', () => {
  it(
    'SPEC-0031:IT-01 provider temporário só local com default export que não é Provider: pnpm -s typecheck:local falha citando providers-registry e pnpm -s typecheck:public passa',
    () => {
      try {
        writeLocalOnlyBadProvider();

        const local = run('pnpm', ['-s', 'typecheck:local'], 300_000);
        expect(local.code, `typecheck:local deveria falhar\n${local.out}`).not.toBe(0);
        expect(local.out).toContain('providers-registry');

        const pub = run('pnpm', ['-s', 'typecheck:public'], 300_000);
        expect(pub.code, `typecheck:public deveria passar\n${pub.out}`).toBe(0);
      } finally {
        restorePublicPrepare();
      }
    },
    900_000,
  );

  it(
    'SPEC-0027:IT-03 pnpm -s typecheck checa public e local (provider só local inválido reprova), aceita virtual:stream-key bem usado e reprova virtual:stream-key atribuído a number',
    () => {
      try {
        writeFileSync(
          okFile,
          "import { streamKey } from 'virtual:stream-key';\n" +
            "export const key: string | undefined = streamKey?.('https://example.test/');\n",
        );
        const ok = run('pnpm', ['-s', 'typecheck'], 300_000);
        expect(ok.code, ok.out).toBe(0);

        writeLocalOnlyBadProvider();
        const local = run('pnpm', ['-s', 'typecheck'], 300_000);
        expect(local.code, `typecheck deveria checar o flavor local\n${local.out}`).not.toBe(0);
        expect(local.out).toContain('providers-registry');
      } finally {
        rmSync(okFile, { force: true });
        restorePublicPrepare();
      }

      try {
        writeFileSync(
          badFile,
          "import { streamKey } from 'virtual:stream-key';\nexport const key: number = streamKey;\n",
        );
        const bad = run('pnpm', ['-s', 'typecheck'], 300_000);
        expect(bad.code, `typecheck deveria falhar: streamKey atribuído a number\n${bad.out}`).not.toBe(
          0,
        );
        expect(bad.out).toContain('__tmp_spec0027_stream_key_bad__.ts');
      } finally {
        rmSync(badFile, { force: true });
        restorePublicPrepare();
      }
    },
    900_000,
  );
});
