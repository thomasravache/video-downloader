/**
 * Contrato usado (SPEC-0031 §3.1):
 *   src/providers/build/generate.ts -> generateTypedRegistrySource(entries, flavor, outFile): string
 *     Fonte TypeScript de `.wxt/providers-registry.ts`: `import type { Provider }` dos contratos do core,
 *     um `import` default por provider do flavor (mesma seleção e ordem de generateRegistrySource:
 *     `public` = só os que declaram public; `local` = todos; `generic` por último), caminhos relativos
 *     ao diretório de `outFile` e sem a extensão `.ts`, e `export const providers: Provider[] = [...]`.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateTypedRegistrySource } from '../../src/providers/build/generate';
import { ROOT } from '../tooling/helpers';

type Flavor = 'public' | 'local';

const providerPath = (id: string) => join(ROOT, 'src', 'providers', id, 'index.ts');

const entries = [
  { id: 'generic', flavors: ['public', 'local'] as Flavor[], modulePath: providerPath('generic') },
  { id: 'site-local', flavors: ['local'] as Flavor[], modulePath: providerPath('site-local') },
  { id: 'site-public', flavors: ['public'] as Flavor[], modulePath: providerPath('site-public') },
];

const outFile = join(ROOT, '.wxt', 'providers-registry.ts');

/** Caminhos dos `import` default, na ordem em que aparecem no array `providers`. */
function registeredPaths(source: string): string[] {
  const defaults = new Map<string, string>();
  for (const match of source.matchAll(/import\s+(\w+)\s+from\s+['"]([^'"]+)['"]/g)) {
    defaults.set(match[1] ?? '', match[2] ?? '');
  }
  const list = /export\s+const\s+providers\s*:\s*Provider\[\]\s*=\s*\[([^\]]*)\]/.exec(source);
  expect(list, `falta export const providers: Provider[] = [...]\n${source}`).not.toBeNull();
  const names = (list?.[1] ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return names.map((name) => {
    const path = defaults.get(name);
    expect(path, `${name} não é um import default\n${source}`).toBeDefined();
    return path ?? '';
  });
}

describe('generateTypedRegistrySource', () => {
  it('SPEC-0031:UT-01 flavor public importa só os providers com public, generic por último, caminhos relativos sem .ts', () => {
    const source = generateTypedRegistrySource(entries, 'public', outFile);

    expect(registeredPaths(source)).toEqual([
      '../src/providers/site-public/index',
      '../src/providers/generic/index',
    ]);
    expect(source).not.toContain('site-local');
  });

  it('SPEC-0031:UT-01 flavor local importa todos, generic por último', () => {
    const source = generateTypedRegistrySource(entries, 'local', outFile);

    expect(registeredPaths(source)).toEqual([
      '../src/providers/site-local/index',
      '../src/providers/site-public/index',
      '../src/providers/generic/index',
    ]);
  });

  it('SPEC-0031:UT-01 importa o tipo Provider dos contratos do core por caminho relativo e tipa o export', () => {
    const source = generateTypedRegistrySource(entries, 'public', outFile);

    expect(source).toMatch(
      /import\s+type\s*\{\s*Provider\s*\}\s*from\s*['"]\.\.\/src\/core\/contracts(\/index)?['"]/,
    );
    expect(source).toMatch(/export\s+const\s+providers\s*:\s*Provider\[\]\s*=/);
    expect(source).not.toMatch(/from\s+['"][^'"]+\.ts['"]/);
    expect(source).not.toContain(ROOT);
  });

  it('SPEC-0031:UT-01 os caminhos são relativos ao diretório de outFile', () => {
    const nested = join(
      ROOT,
      'node_modules',
      '.cache',
      'video-downloader',
      'providers-registry.ts',
    );
    const source = generateTypedRegistrySource(entries, 'public', nested);

    expect(registeredPaths(source)).toEqual([
      '../../../src/providers/site-public/index',
      '../../../src/providers/generic/index',
    ]);
    expect(source).toMatch(/from\s*['"]\.\.\/\.\.\/\.\.\/src\/core\/contracts(\/index)?['"]/);
  });
});
