/**
 * Contrato usado (SPEC-0005:IT-04, CT-01). Estes testes compartilham `.wxt/` e o diretório de
 * saída; por isso ficam no MESMO arquivo (execução serial) e fazem builds reais.
 *
 *  - SPEC-0027:IT-01: no mesmo build, `public` sem `googlevideo` nem `VD_YOUTUBE_LOCAL_ONLY`; `local` com o marcador
 *  - SPEC-0025:IT-01: no mesmo build, icons/action.default_icon/default_title nos dois flavors e os PNGs citados
 *  - SPEC-0010:IT-04: no mesmo build, permissões exatas (+ webRequest) e política de host da SPEC-0009
 *  - IT-04: `pnpm build` -> .output/chrome-mv3-{public,local}/manifest.json
 *  - SPEC-0009:IT-05 (ADR-0012): no mesmo build, local tem host_permissions http(s) (http + https, qualquer host)
 *    e nenhuma optional_host_permissions; public tem optional_host_permissions iguais e nenhuma
 *    host_permissions; ambos com exatamente as permissões da SPEC-0005
 *  - CT-01: wxt build com PROVIDERS_EXTRA_DIR=tests/fixtures/providers (provider `skeleton-local-only`,
 *    flavors:['local']) e saída em CT_OUT_DIR (tests/integration/support/wxt.contract.config.ts):
 *      * o bundle public não contém 'skeleton-local-only'; o local contém;
 *      * `validateProviderManifest` (src/core/contracts) rejeita flavors vazio/desconhecido.
 *    Cada diretório de PROVIDERS_EXTRA_DIR tem `provider.json` + `index.ts` (default export = Provider),
 *    como src/providers/<id>/.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { validateProviderManifest } from '../../src/core/contracts';

const ROOT = resolve(import.meta.dirname, '../..');
const EXTRA_DIR = join(ROOT, 'tests/fixtures/providers');
const MARKER = 'skeleton-local-only';
const MODE = { public: 'public', local: 'flavor-local' } as const;
const flavors = ['public', 'local'] as const;
/** SPEC-0016: a única permissão a mais do flavor local; as asserções antigas comparam as permissões sem ela. */
const DNR_PERMISSION = 'declarativeNetRequestWithHostAccess';
const withoutDnr = (permissions: unknown): string[] =>
  ((permissions as string[] | undefined) ?? []).filter((p) => p !== DNR_PERMISSION);

function sh(cmd: string, args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 540_000,
    env: { ...process.env, ...env },
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}

function readManifest(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
}

function allFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? allFiles(path) : [path];
  });
}

function bundleText(dir: string): string {
  return allFiles(dir)
    .filter((f) => /\.(js|mjs|html|json)$/.test(f))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
}

/** Um único `pnpm build` real por arquivo (os describes compartilham `.output/`). */
let built = false;
function build(): void {
  if (!built) {
    const r = sh('pnpm', ['build']);
    expect(r.code, r.out).toBe(0);
    built = true;
  }
}

describe('manifesto dos builds reais', () => {
  it('SPEC-0005:IT-04 o manifest de public não tem host_permissions e nenhum flavor tem <all_urls> nem CSP customizada', () => {
    build();
    expect(
      readManifest(join(ROOT, '.output', 'chrome-mv3-public'))['host_permissions'],
    ).toBeUndefined();
    for (const flavor of flavors) {
      const dir = join(ROOT, '.output', `chrome-mv3-${flavor}`);
      const manifest = readManifest(dir);
      expect(manifest['content_security_policy'], flavor).toBeUndefined();
      expect(JSON.stringify(manifest), flavor).not.toContain('<all_urls>');
    }
  }, 600_000);

  it('SPEC-0005:IT-04 o manifest de public e local pede só activeTab, scripting, downloads, storage e webRequest', () => {
    build();
    for (const flavor of flavors) {
      const manifest = readManifest(join(ROOT, '.output', `chrome-mv3-${flavor}`));
      const permissions =
        flavor === 'local'
          ? withoutDnr(manifest['permissions'])
          : ((manifest['permissions'] as string[] | undefined) ?? []);
      expect([...permissions].sort(), flavor).toEqual(
        // SPEC-0012 (ADR-0012): `offscreen` entra com a spec que o usa.
        ['activeTab', 'downloads', 'offscreen', 'scripting', 'storage', 'webRequest'],
      );
    }
  }, 600_000);
});

describe('permissões de host por flavor (ADR-0012)', () => {
  const HOST_PATTERNS = ['http://*/*', 'https://*/*'];
  // Inclui `offscreen` (SPEC-0012, ADR-0012).
  const SPEC_0005_PERMISSIONS = [
    'activeTab',
    'downloads',
    'offscreen',
    'scripting',
    'storage',
    'webRequest',
  ];
  const manifestOf = (flavor: (typeof flavors)[number]) =>
    readManifest(join(ROOT, '.output', `chrome-mv3-${flavor}`));
  const sorted = (value: unknown) => [...((value as string[] | undefined) ?? [])].sort();

  it('SPEC-0009:IT-05 o manifest local tem host_permissions http(s) e nenhuma optional_host_permissions', () => {
    build();
    const manifest = manifestOf('local');

    expect(sorted(manifest['host_permissions'])).toEqual(HOST_PATTERNS);
    expect(manifest['optional_host_permissions']).toBeUndefined();
  }, 600_000);

  it('SPEC-0009:IT-05 o manifest public tem optional_host_permissions http(s) e nenhuma host_permissions', () => {
    build();
    const manifest = manifestOf('public');

    expect(sorted(manifest['optional_host_permissions'])).toEqual(HOST_PATTERNS);
    expect(manifest['host_permissions']).toBeUndefined();
  }, 600_000);

  it('SPEC-0009:IT-05 os dois flavors mantêm as permissões da SPEC-0005 (mais webRequest da SPEC-0010) e nenhuma outra', () => {
    build();
    for (const flavor of flavors) {
      const permissions = manifestOf(flavor)['permissions'];
      expect(sorted(flavor === 'local' ? withoutDnr(permissions) : permissions), flavor).toEqual(
        SPEC_0005_PERMISSIONS,
      );
    }
  }, 600_000);
});

describe('permissões da detecção por rede (SPEC-0010)', () => {
  const HOST_PATTERNS = ['http://*/*', 'https://*/*'];
  const manifestOf = (flavor: (typeof flavors)[number]) =>
    readManifest(join(ROOT, '.output', `chrome-mv3-${flavor}`));
  const sorted = (value: unknown) => [...((value as string[] | undefined) ?? [])].sort();

  it('SPEC-0010:IT-04 os dois manifestos têm exatamente activeTab, scripting, downloads, storage e webRequest', () => {
    build();
    for (const flavor of flavors) {
      const permissions = manifestOf(flavor)['permissions'];
      expect(sorted(flavor === 'local' ? withoutDnr(permissions) : permissions), flavor).toEqual([
        'activeTab',
        'downloads',
        'offscreen', // SPEC-0012 (ADR-0012)
        'scripting',
        'storage',
        'webRequest',
      ]);
    }
  }, 600_000);

  it('SPEC-0010:IT-04 (guarda: passa antes da mudança) a política de host da SPEC-0009 permanece (local: host_permissions; public: opcionais), sem <all_urls> nem CSP', () => {
    build();
    const local = manifestOf('local');
    const pub = manifestOf('public');

    expect(sorted(local['host_permissions'])).toEqual(HOST_PATTERNS);
    expect(local['optional_host_permissions']).toBeUndefined();
    expect(sorted(pub['optional_host_permissions'])).toEqual(HOST_PATTERNS);
    expect(pub['host_permissions']).toBeUndefined();
    for (const flavor of flavors) {
      const manifest = manifestOf(flavor);
      expect(manifest['content_security_policy'], flavor).toBeUndefined();
      expect(JSON.stringify(manifest), flavor).not.toContain('<all_urls>');
    }
  }, 600_000);
});

describe('contrato ProviderManifest / virtual:providers v1', () => {
  const outDirs: string[] = [];
  afterAll(() => {
    for (const dir of outDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function buildWithExtra(flavor: 'public' | 'local'): string {
    const outBase = mkdtempSync(join(tmpdir(), `vd-ct01-${flavor}-`));
    outDirs.push(outBase);
    const r = sh(
      'pnpm',
      [
        'exec',
        'wxt',
        'build',
        '--mode',
        MODE[flavor],
        '-c',
        'tests/integration/support/wxt.contract.config.ts',
      ],
      { FLAVOR: flavor, PROVIDERS_EXTRA_DIR: EXTRA_DIR, CT_OUT_DIR: outBase },
    );
    expect(r.code, r.out).toBe(0);
    const out = join(outBase, `chrome-mv3-${flavor}`);
    expect(existsSync(join(out, 'manifest.json')), r.out).toBe(true);
    return out;
  }

  it('SPEC-0005:CT-01 o bundle public não contém o provider-fixture flavors:[local] e o local contém', () => {
    const publicText = bundleText(buildWithExtra('public'));
    const localText = bundleText(buildWithExtra('local'));

    expect(publicText).not.toContain(MARKER);
    expect(localText).toContain(MARKER);
    expect(publicText).toContain('generic');
  }, 1_200_000);

  it('SPEC-0005:CT-01 o schema de provider.json aceita flavors válidos', () => {
    expect(validateProviderManifest({ id: 'generic', flavors: ['public', 'local'] })).toEqual({
      ok: true,
      value: { id: 'generic', flavors: ['public', 'local'] },
    });
    expect(validateProviderManifest({ id: 'site', flavors: ['local'] }).ok).toBe(true);
  });

  it('SPEC-0005:CT-01 o schema de provider.json rejeita flavors vazio ou com valor desconhecido', () => {
    expect(validateProviderManifest({ id: 'x', flavors: [] }).ok).toBe(false);
    expect(validateProviderManifest({ id: 'x', flavors: ['beta'] }).ok).toBe(false);
    expect(validateProviderManifest({ id: 'x', flavors: ['public', 'beta'] }).ok).toBe(false);
    expect(validateProviderManifest({ id: 'x' }).ok).toBe(false);
    expect(validateProviderManifest({ flavors: ['public'] }).ok).toBe(false);
    expect(validateProviderManifest(null).ok).toBe(false);
  });
});

describe('offscreen document do download HLS (SPEC-0012, ADR-0013)', () => {
  it('SPEC-0012:IT-02 os dois builds trazem offscreen.html e a permissão offscreen', () => {
    build();
    for (const flavor of flavors) {
      const dir = join(ROOT, '.output', `chrome-mv3-${flavor}`);
      expect(existsSync(join(dir, 'offscreen.html')), `${flavor}: offscreen.html`).toBe(true);
      expect(readManifest(dir)['permissions'] as string[], flavor).toContain('offscreen');
    }
  }, 600_000);

  it('SPEC-0012:IT-02 o mux.js entra só no bundle do offscreen (nem popup nem background)', () => {
    build();
    for (const flavor of flavors) {
      const dir = join(ROOT, '.output', `chrome-mv3-${flavor}`);
      // Assinatura estável do mux.js: o módulo expõe o `Transmuxer` de MP4.
      const withMux = allFiles(dir)
        .filter((f) => f.endsWith('.js'))
        .filter((f) => /Transmuxer/.test(readFileSync(f, 'utf8')))
        .map((f) => f.slice(dir.length + 1));
      expect(withMux.length, `${flavor}: algum bundle contém o mux.js`).toBeGreaterThan(0);
      expect(withMux, `${flavor}: fora do background`).not.toContain('background.js');
      expect(
        withMux.filter((f) => /popup/.test(f)),
        `${flavor}: fora do popup`,
      ).toEqual([]);
    }
  }, 600_000);
});

describe('permissão do contexto de requisição por flavor (SPEC-0016, ADR-0012)', () => {
  const manifestOf = (flavor: (typeof flavors)[number]) =>
    readManifest(join(ROOT, '.output', `chrome-mv3-${flavor}`));
  const sorted = (value: unknown) => [...((value as string[] | undefined) ?? [])].sort();
  const PUBLIC_PERMISSIONS = [
    'activeTab',
    'downloads',
    'offscreen',
    'scripting',
    'storage',
    'webRequest',
  ];

  it('SPEC-0016:IT-06 só o manifest local tem declarativeNetRequestWithHostAccess', () => {
    build();

    expect(sorted(manifestOf('local')['permissions'])).toContain(DNR_PERMISSION);
    expect(sorted(manifestOf('public')['permissions'])).not.toContain(DNR_PERMISSION);
    for (const flavor of flavors) {
      expect(JSON.stringify(manifestOf(flavor)), flavor).not.toContain('"declarativeNetRequest"');
      expect(JSON.stringify(manifestOf(flavor)), flavor).not.toContain(
        '"declarativeNetRequestFeedback"',
      );
    }
  }, 600_000);

  it('SPEC-0016:IT-06 a lista de permissões do public não muda e a do local é a mesma mais só essa permissão', () => {
    build();

    expect(sorted(manifestOf('public')['permissions'])).toEqual(PUBLIC_PERMISSIONS);
    expect(sorted(manifestOf('local')['permissions'])).toEqual(
      [...PUBLIC_PERMISSIONS, DNR_PERMISSION].sort(),
    );
  }, 600_000);
});

describe('ícones e tooltip da toolbar no manifesto gerado (SPEC-0025)', () => {
  const ACTIVE = {
    '16': 'icon/icon-16.png',
    '32': 'icon/icon-32.png',
    '48': 'icon/icon-48.png',
    '128': 'icon/icon-128.png',
  };
  const IDLE = {
    '16': 'icon/icon-idle-16.png',
    '32': 'icon/icon-idle-32.png',
    '48': 'icon/icon-idle-48.png',
    '128': 'icon/icon-idle-128.png',
  };

  it('SPEC-0025:IT-01 os dois manifestos têm icons, action.default_icon e default_title = __MSG_extName__; todo PNG citado existe na saída; o extName do local termina em " (local)"', () => {
    build();

    for (const flavor of flavors) {
      const dir = join(ROOT, '.output', `chrome-mv3-${flavor}`);
      const manifest = readManifest(dir);
      const action = manifest['action'] as Record<string, unknown> | undefined;

      expect(manifest['icons'], `${flavor}: icons`).toEqual(ACTIVE);
      expect(action?.['default_icon'], `${flavor}: action.default_icon`).toEqual(IDLE);
      expect(action?.['default_title'], `${flavor}: action.default_title`).toBe('__MSG_extName__');
      expect(action?.['default_popup'], `${flavor}: action.default_popup`).toBe('popup.html');
      const cited = [
        ...Object.values((manifest['icons'] as Record<string, string> | undefined) ?? {}),
        ...Object.values((action?.['default_icon'] as Record<string, string> | undefined) ?? {}),
      ];
      for (const path of cited) {
        expect(existsSync(join(dir, path)), `${flavor}: ${path}`).toBe(true);
      }
    }

    const localesDir = join(ROOT, '.output', 'chrome-mv3-local', '_locales');
    const locales = readdirSync(localesDir);
    expect(locales.length).toBeGreaterThan(0);
    for (const locale of locales) {
      const messages = JSON.parse(
        readFileSync(join(localesDir, locale, 'messages.json'), 'utf8'),
      ) as Record<string, { message: string }>;
      expect(messages['extName']?.message, locale).toMatch(/ \(local\)$/);
    }
  }, 600_000);
});

describe('regra do YouTube só no bundle local (SPEC-0027, ADR-0011)', () => {
  const YOUTUBE_MARKER = 'VD_YOUTUBE_LOCAL_ONLY';
  /** Arquivos (relativos à saída) cujo texto contém `needle`. */
  const filesWith = (dir: string, needle: string): string[] =>
    allFiles(dir)
      .filter((f) => readFileSync(f, 'latin1').includes(needle))
      .map((f) => f.slice(dir.length + 1));

  it('SPEC-0027:IT-01 nenhum arquivo de chrome-mv3-public contém googlevideo nem VD_YOUTUBE_LOCAL_ONLY; o chrome-mv3-local contém o marcador', () => {
    build();
    const publicDir = join(ROOT, '.output', 'chrome-mv3-public');
    const localDir = join(ROOT, '.output', 'chrome-mv3-local');

    expect(filesWith(publicDir, 'googlevideo'), 'public: googlevideo').toEqual([]);
    expect(filesWith(publicDir, YOUTUBE_MARKER), `public: ${YOUTUBE_MARKER}`).toEqual([]);
    expect(filesWith(localDir, YOUTUBE_MARKER).length, `local: ${YOUTUBE_MARKER}`).toBeGreaterThan(
      0,
    );
  }, 600_000);
});
