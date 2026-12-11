import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flavorFromEnv } from '../../wxt.config';

describe('flavorFromEnv: FLAVOR e modo do WXT', () => {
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

  it.each([
    ['public', 'flavor-local'],
    ['local', 'public'],
  ])('SPEC-0007:UT-01 FLAVOR=%s com modo %s diverge e lança "FLAVOR inválido"', (env, mode) => {
    process.env['FLAVOR'] = env;
    expect(() => flavorFromEnv(mode)).toThrowError(/FLAVOR inválido/);
  });

  it.each([
    ['public', 'public', 'public'],
    ['local', 'flavor-local', 'local'],
  ] as const)(
    'SPEC-0007:UT-01 FLAVOR=%s com modo %s coerente retorna o flavor %s',
    (env, mode, expected) => {
      process.env['FLAVOR'] = env;
      expect(flavorFromEnv(mode)).toBe(expected);
    },
  );

  it('SPEC-0007:UT-01 sem FLAVOR, só o modo public retorna o flavor public', () => {
    delete process.env['FLAVOR'];
    expect(flavorFromEnv('public')).toBe('public');
  });
});
