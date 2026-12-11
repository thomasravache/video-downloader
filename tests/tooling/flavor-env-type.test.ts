import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ROOT, run } from './helpers';

const okFile = join(ROOT, 'src', '__tmp_spec0007_flavor_ok__.ts');
const badFile = join(ROOT, 'src', '__tmp_spec0007_flavor_bad__.ts');

afterEach(() => {
  rmSync(okFile, { force: true });
  rmSync(badFile, { force: true });
});

describe('tipo de import.meta.env.FLAVOR', () => {
  it(
    "SPEC-0007:IT-01 pnpm typecheck aceita FLAVOR como 'public' | 'local' e rejeita como number",
    () => {
      try {
        writeFileSync(
          okFile,
          "export const flavor: 'public' | 'local' = import.meta.env.FLAVOR;\n",
        );
        const ok = run('pnpm', ['typecheck'], 240_000);
        expect(ok.code, ok.out).toBe(0);
      } finally {
        rmSync(okFile, { force: true });
      }

      try {
        writeFileSync(badFile, 'export const flavor: number = import.meta.env.FLAVOR;\n');
        const bad = run('pnpm', ['typecheck'], 240_000);
        expect(bad.code, `typecheck deveria falhar: FLAVOR atribuído a number\n${bad.out}`).not.toBe(0);
        expect(bad.out).toContain('__tmp_spec0007_flavor_bad__.ts');
      } finally {
        rmSync(badFile, { force: true });
      }
    },
    600_000,
  );
});
