import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROOT } from './helpers';

// Troca o executável `playwright` (resolvido pelo PATH) por um que só registra os argumentos.
let dir: string;
let argsFile: string;

function runE2e(args: string[]) {
  const r = spawnSync(process.execPath, [join(ROOT, 'e2e/support/run.ts'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, PATH: `${dir}${delimiter}${process.env['PATH'] ?? ''}`, FAKE_PW_ARGS: argsFile },
  });
  const recorded = existsSync(argsFile)
    ? (JSON.parse(readFileSync(argsFile, 'utf8')) as string[])
    : undefined;
  return { code: r.status, out: `${r.stdout ?? ''}\n${r.stderr ?? ''}`, recorded };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spec-0030-'));
  argsFile = join(dir, 'args.json');
  const fake = join(dir, 'playwright');
  writeFileSync(
    fake,
    `#!${process.execPath}\nrequire('node:fs').writeFileSync(process.env.FAKE_PW_ARGS, JSON.stringify(process.argv.slice(2)));\n`,
  );
  chmodSync(fake, 0o755);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('e2e/support/run.ts', () => {
  it('SPEC-0030:UT-01 --flavor vira --project=<flavor> como um argumento só, antes do arquivo', () => {
    const one = runE2e(['e2e/x.spec.ts', '--flavor', 'public']);
    expect(one.code, one.out).toBe(0);
    expect(one.recorded).toEqual(['test', '--project=public', 'e2e/x.spec.ts']);
  });

  it('SPEC-0030:UT-01 vários --flavor viram um --project=<flavor> cada', () => {
    const two = runE2e(['--flavor', 'public', '--flavor', 'local']);
    expect(two.code, two.out).toBe(0);
    expect(two.recorded).toContain('--project=public');
    expect(two.recorded).toContain('--project=local');
  });

  it('SPEC-0030:UT-01 sem --flavor não passa --project', () => {
    const r = runE2e(['e2e/x.spec.ts']);
    expect(r.code, r.out).toBe(0);
    expect(r.recorded).toEqual(['test', 'e2e/x.spec.ts']);
    expect(r.recorded?.some((a) => a.startsWith('--project'))).toBe(false);
  });

  it('SPEC-0030:UT-01 --flavor inválido sai com código 2', () => {
    const r = runE2e(['--flavor', 'foo']);
    expect(r.code, r.out).toBe(2);
    expect(r.recorded).toBeUndefined();
  });
});
