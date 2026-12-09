import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flavorFromEnv } from '../../wxt.config';
import { ROOT } from './helpers';

describe('FLAVOR=local sob o Vitest', () => {
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env['FLAVOR'];
  });

  afterEach(() => {
    if (saved === undefined) {
      delete process.env['FLAVOR'];
    } else {
      process.env['FLAVOR'] = saved;
    }
  });

  it(
    'SPEC-0007:UT-02 com FLAVOR=local no ambiente o Vitest carrega o wxt.config.ts e roda um teste trivial',
    () => {
      // Sem as variáveis do Vitest pai: o filho é um Vitest novo, só com FLAVOR=local.
      const env: NodeJS.ProcessEnv = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith('VITEST')),
      );
      env['FLAVOR'] = 'local';
      const r = spawnSync(
        join(ROOT, 'node_modules', '.bin', 'vitest'),
        ['run', '--project', 'unit', 'tests/tooling/flavor.test.ts'],
        { cwd: ROOT, env, encoding: 'utf8', timeout: 120_000 },
      );
      const out = `${r.stdout}\n${r.stderr}`;
      expect(out).not.toMatch(/FLAVOR inválido/);
      expect(r.status, out).toBe(0);
    },
    180_000,
  );

  it('SPEC-0007:UT-02 FLAVOR=local com modo desconhecido "development" retorna local', () => {
    process.env['FLAVOR'] = 'local';
    expect(flavorFromEnv('development')).toBe('local');
  });
});
