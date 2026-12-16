import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';
import {
  providersPlugin,
  typedRegistryEntry,
  writeRegistryModule,
} from './src/providers/build/plugin';
import {
  aes128Plugin,
  writeAes128PolicyModule,
  writeAes128DecryptModule,
} from './scripts/build/aes128-plugin';
import { streamKeyPlugin, writeStreamKeyModule } from './scripts/build/stream-key-plugin';

export type Flavor = 'public' | 'local';

export interface BuildManifest {
  manifest_version: 3;
  default_locale: 'pt_BR';
  name: string;
  [key: string]: unknown;
}

const HOST_PATTERNS = ['http://*/*', 'https://*/*'];
const LOCAL_SUFFIX = ' (local)';
const ICON_SIZES = [16, 32, 48, 128] as const;

/** `{ 16: 'icon/<prefixo>-16.png', ... }`: os PNGs de `public/icon/` (os mesmos do indicador, SPEC-0022). */
function iconSet(prefix: string): Record<string, string> {
  return Object.fromEntries(
    ICON_SIZES.map((size) => [String(size), `icon/${prefix}-${String(size)}.png`]),
  );
}

/** SPEC-0025 (I1, I5): ícone padrão cinza e tooltip traduzido (no build local já termina em " (local)"). */
const ACTION = {
  default_title: '__MSG_extName__',
  default_popup: 'popup.html',
  default_icon: iconSet('icon-idle'),
};

export function resolveFlavor(mode: string): Flavor {
  if (mode === 'public' || mode === 'local') {
    return mode;
  }
  throw new Error(`FLAVOR inválido: "${mode}" (use FLAVOR=public|local ou --mode public)`);
}

export function buildManifest(flavor: Flavor): BuildManifest {
  return {
    manifest_version: 3,
    // runtime.getContexts (offscreen, SPEC-0012) exige Chrome 116+.
    minimum_chrome_version: '116',
    default_locale: 'pt_BR',
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    // SPEC-0025 (I1): ícone da extensão (conjunto ativo) e estado padrão da toolbar (cinza).
    icons: iconSet('icon'),
    action: { ...ACTION },
    // Permissões mínimas (ADR-0007) sem CSP customizada; `webRequest` só observa (SPEC-0010) e vê
    // apenas os hosts de cada flavor (ADR-0012); `offscreen` (SPEC-0012) hospeda a montagem do HLS.
    // `declarativeNetRequestWithHostAccess` (SPEC-0016) só no local: contexto de requisição da página.
    permissions: [
      'activeTab',
      'scripting',
      'downloads',
      'storage',
      'webRequest',
      'offscreen',
      ...(flavor === 'local' ? ['declarativeNetRequestWithHostAccess'] : []),
    ],
    // local: acesso amplo; public: opcional, pedido por site com gesto do usuário (popup).
    ...(flavor === 'local'
      ? { host_permissions: [...HOST_PATTERNS] }
      : { optional_host_permissions: [...HOST_PATTERNS] }),
    // O sufixo " (local)" é aplicado em _locales (hook build:done).
  };
}

/** Acrescenta " (local)" ao extName de cada locale da saída do build local. */
export function suffixLocalNames(outDir: string): void {
  const localesDir = join(outDir, '_locales');
  if (!existsSync(localesDir)) {
    return;
  }
  for (const locale of readdirSync(localesDir)) {
    const file = join(localesDir, locale, 'messages.json');
    if (!existsSync(file)) {
      continue;
    }
    const messages = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { message: string }>;
    const extName = messages['extName'];
    if (extName && !extName.message.endsWith(LOCAL_SUFFIX)) {
      extName.message += LOCAL_SUFFIX;
      writeFileSync(file, `${JSON.stringify(messages, null, 2)}\n`);
    }
  }
}

/** Modos do WXT que identificam um flavor (o Vite proíbe o modo "local"; usa-se `flavor-local`). */
const MODE_FLAVORS: Readonly<Record<string, Flavor>> = {
  public: 'public',
  'flavor-local': 'local',
};

/** O flavor da variável FLAVOR, validado; `undefined` quando ela não está definida. */
function envFlavor(): Flavor | undefined {
  const env = process.env['FLAVOR'];
  return env === undefined ? undefined : resolveFlavor(env);
}

/**
 * O Vite proíbe o modo "local" (conflita com .env.local), então o flavor vem da variável FLAVOR
 * (definida pelos scripts do package.json); sem ela, o próprio modo do WXT é o flavor. Se FLAVOR e
 * um modo conhecido divergem, o build falha (SPEC-0007): nome e saída não podem contradizer o modo.
 */
export function flavorFromEnv(mode: string): Flavor {
  const flavor = envFlavor();
  if (flavor === undefined) {
    return resolveFlavor(mode);
  }
  const modeFlavor = MODE_FLAVORS[mode];
  if (modeFlavor !== undefined && modeFlavor !== flavor) {
    throw new Error(`FLAVOR inválido: FLAVOR=${flavor} diverge do modo "${mode}" (${modeFlavor})`);
  }
  return flavor;
}

const ROOT = fileURLToPath(new URL('.', import.meta.url));

interface BundleItem {
  type: string;
  fileName?: string;
  code?: string;
  moduleIds?: string[];
  dynamicImports?: string[];
}

/**
 * MPL-2.0 (ADR-0014): o minificador descarta o cabeçalho `/*! ... *\/` da mediabunny (ele fica preso a
 * `import`s que o bundler remove). Este plugin o recoloca no início de todo chunk que contém a biblioteca,
 * lendo o texto do pacote instalado (sem duplicar se já estiver lá). O cabeçalho fica nos chunks com código da
 * mediabunny (o `merge-*.js`, carregado por `import()`) e, por ficar à vista no ponto de uso, também no chunk que
 * os importa (o offscreen); o custo desse segundo cabeçalho é de ~0,5 KB.
 */
export function legalCommentsPlugin(root: string = ROOT) {
  const readHeader = (): string => {
    const file = join(root, 'node_modules/mediabunny/dist/modules/src/index.js');
    const match = /^\s*(\/\*![\s\S]*?\*\/)/.exec(readFileSync(file, 'utf8'));
    if (!match?.[1]) {
      throw new Error('cabeçalho de licença da mediabunny não encontrado');
    }
    return match[1];
  };
  return {
    name: 'preserve-mediabunny-legal',
    apply: 'build' as const,
    generateBundle(_options: unknown, bundle: Record<string, BundleItem>): void {
      const chunks = Object.values(bundle).filter(
        (item) => item.type === 'chunk' && item.code !== undefined,
      );
      const withLibrary = new Set(
        chunks
          .filter((c) => c.moduleIds?.some((id) => id.includes('/node_modules/mediabunny/')))
          .map((c) => c.fileName),
      );
      // Também o chunk que a carrega por `import()` (o offscreen): o aviso fica à vista no ponto de uso.
      const marked = chunks.filter(
        (c) =>
          withLibrary.has(c.fileName) || c.dynamicImports?.some((name) => withLibrary.has(name)),
      );
      if (marked.length === 0) {
        return;
      }
      const header = readHeader();
      for (const chunk of marked) {
        const code = chunk.code ?? '';
        // Idempotente: o texto pode já estar no chunk (o bundler às vezes o mantém); nunca duplica.
        if (!code.includes(header)) {
          chunk.code = `${header}\n${code}`;
        }
      }
    },
  };
}

function registryOptions(flavor: Flavor) {
  const extraDir = process.env['PROVIDERS_EXTRA_DIR'];
  return {
    root: ROOT,
    flavor,
    ...(extraDir !== undefined && extraDir !== '' && { extraDir }),
  };
}

/**
 * `wxt prepare` não aceita `--mode` (só `dev`/`build`/`zip`): `PREPARE_MODE` dá a ele o modo do flavor
 * (`typecheck:local`, SPEC-0027), validado contra FLAVOR como no build. O `--mode` da CLI prevalece.
 */
const PREPARE_MODE = process.env['PREPARE_MODE'];

export default defineConfig({
  manifestVersion: 3,
  ...(PREPARE_MODE !== undefined && PREPARE_MODE !== '' && { mode: PREPARE_MODE }),
  // O Vitest não aplica os plugins do `vite` abaixo: lá `virtual:providers` vira um alias, com o
  // flavor de FLAVOR (padrão public), sem passar por um modo fixo que poderia divergir (SPEC-0007).
  alias:
    process.env['VITEST'] && !process.argv.includes('build')
      ? {
          'virtual:providers': writeRegistryModule(registryOptions(envFlavor() ?? 'public')),
          'virtual:aes128-policy': writeAes128PolicyModule({ root: ROOT, flavor: 'local' }),
          'virtual:aes128-decrypt': writeAes128DecryptModule({ root: ROOT, flavor: 'local' }),
          // SPEC-0027: o stub público; os testes do local importam src/youtube/stream-key.ts direto.
          'virtual:stream-key': writeStreamKeyModule({ root: ROOT, flavor: 'public' }),
        }
      : {},
  outDirTemplate: `{{browser}}-mv{{manifestVersion}}-${envFlavor() ?? '{{mode}}'}`,
  manifest: ({ mode }) => {
    const { manifest_version: _ignored, ...rest } = buildManifest(flavorFromEnv(mode));
    return rest;
  },
  vite: ({ mode }) => ({
    define: {
      'import.meta.env.FLAVOR': JSON.stringify(flavorFromEnv(mode)),
    },
    plugins: [
      providersPlugin(registryOptions(flavorFromEnv(mode))),
      aes128Plugin({ flavor: flavorFromEnv(mode), root: ROOT }),
      streamKeyPlugin({ flavor: flavorFromEnv(mode), root: ROOT }),
      legalCommentsPlugin(),
    ],
  }),
  hooks: {
    // SPEC-0031: `.wxt/providers-registry.ts` com o registro do flavor, tipado, para o `tsc`.
    'prepare:types': (wxt, entries) => {
      entries.push(
        typedRegistryEntry({
          ...registryOptions(flavorFromEnv(wxt.config.mode)),
          wxtDir: wxt.config.wxtDir,
        }),
      );
    },
    // O WXT sobrescreve `action.default_title` com o `<title>` do popup (não traduzido): o `ACTION`
    // volta por cima (SPEC-0025 I5).
    'build:manifestGenerated': (_wxt, manifest) => {
      const current: object = 'action' in manifest ? (manifest.action as object) : {};
      Object.assign(manifest, { action: { ...current, ...ACTION } });
    },
    'build:done': (wxt) => {
      if (flavorFromEnv(wxt.config.mode) === 'local') {
        suffixLocalNames(wxt.config.outDir);
      }
    },
  },
});
