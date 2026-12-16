import { dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Flavor, ProviderManifest } from '../../core/contracts';

export interface ProviderEntry extends ProviderManifest {
  /** Caminho do módulo do provider (default export = Provider) usado no `import`. */
  modulePath: string;
}

const GENERIC_ID = 'generic';

/** Diretório dos contratos do core (`src/core/contracts`), a partir deste módulo. */
const CONTRACTS_DIR = fileURLToPath(new URL('../../core/contracts', import.meta.url));

/**
 * Providers do flavor, na ordem do registro; `generic` por último.
 * `public`: só os providers que declaram `public`. `local` é o superconjunto (providers extras
 * além dos públicos), então inclui todos — o que nunca pode vazar é `local` para o build `public`.
 */
function selectProviders(entries: ProviderEntry[], flavor: Flavor): ProviderEntry[] {
  const included = entries.filter((entry) => flavor === 'local' || entry.flavors.includes(flavor));
  return [
    ...included.filter((entry) => entry.id !== GENERIC_ID),
    ...included.filter((entry) => entry.id === GENERIC_ID),
  ];
}

/** Gera o código de `virtual:providers` (JS) com os providers do flavor. */
export function generateRegistrySource(entries: ProviderEntry[], flavor: Flavor): string {
  const ordered = selectProviders(entries, flavor);
  const imports = ordered.map(
    (entry, index) => `import provider${String(index)} from ${JSON.stringify(entry.modulePath)};`,
  );
  const names = ordered.map((_entry, index) => `provider${String(index)}`);
  return [...imports, `export const providers = [${names.join(', ')}];`, ''].join('\n');
}

/** Especificador relativo de `target` a partir de `fromDir`, com `/` e sem a extensão `.ts`. */
function relativeSpecifier(fromDir: string, target: string): string {
  const path = relative(fromDir, target).split(sep).join('/').replace(/\.ts$/, '');
  return path.startsWith('.') ? path : `./${path}`;
}

/**
 * Gera `.wxt/providers-registry.ts` (SPEC-0031): os mesmos providers de `generateRegistrySource`,
 * tipados como `Provider[]`, para o `tsc` checar o registro de cada flavor. Só para o typecheck:
 * nenhum código importa esse arquivo (o build usa `virtual:providers`).
 */
export function generateTypedRegistrySource(
  entries: ProviderEntry[],
  flavor: Flavor,
  outFile: string,
): string {
  const fromDir = dirname(outFile);
  const ordered = selectProviders(entries, flavor);
  const imports = ordered.map(
    (entry, index) =>
      `import provider${String(index)} from ${JSON.stringify(relativeSpecifier(fromDir, entry.modulePath))};`,
  );
  const names = ordered.map((_entry, index) => `provider${String(index)}`);
  return [
    `import type { Provider } from ${JSON.stringify(relativeSpecifier(fromDir, CONTRACTS_DIR))};`,
    ...imports,
    `export const providers: Provider[] = [${names.join(', ')}];`,
    '',
  ].join('\n');
}
