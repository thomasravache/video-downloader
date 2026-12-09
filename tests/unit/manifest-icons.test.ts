/**
 * Contrato usado (SPEC-0025 §6, "Manifesto gerado"), `buildManifest(flavor)` em wxt.config.ts, nos dois flavors:
 *   icons                 = { 16|32|48|128: 'icon/icon-<n>.png' }        (conjunto ativo = ACTIVE_ICONS)
 *   action.default_icon   = { 16|32|48|128: 'icon/icon-idle-<n>.png' }   (conjunto cinza = IDLE_ICONS)
 *   action.default_title  = '__MSG_extName__'  (o " (local)" vem dos _locales do build local)
 *   Todo caminho citado existe em public/ (o WXT copia public/ para a raiz da saída).
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTIVE_ICONS, IDLE_ICONS } from '../../entrypoints/background/action-indicator';
import { buildManifest } from '../../wxt.config';

const PUBLIC_DIR = resolve(import.meta.dirname, '../../public');
const SIZES = ['16', '32', '48', '128'];
const flavors = ['public', 'local'] as const;

const asStrings = (record: Record<number, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(record));

describe('manifesto: ícones e tooltip (I1, I5)', () => {
  it.each(flavors)(
    'SPEC-0025:UT-01 buildManifest(%s) declara icons com os caminhos ativos 16/32/48/128 e action.default_icon com os cinza, e cada caminho existe em public/',
    (flavor) => {
      const manifest = buildManifest(flavor);
      const icons = manifest['icons'] as Record<string, string> | undefined;
      const action = manifest['action'] as { default_icon?: Record<string, string> } | undefined;

      expect(icons, `${flavor}: icons`).toEqual(asStrings(ACTIVE_ICONS));
      expect(action?.default_icon, `${flavor}: action.default_icon`).toEqual(asStrings(IDLE_ICONS));
      expect(Object.keys(icons ?? {}).sort()).toEqual([...SIZES].sort());
      for (const path of [
        ...Object.values(icons ?? {}),
        ...Object.values(action?.default_icon ?? {}),
      ]) {
        expect(existsSync(join(PUBLIC_DIR, path)), `public/${path}`).toBe(true);
      }
    },
  );

  it.each(flavors)(
    'SPEC-0025:UT-08 buildManifest(%s) tem action.default_title = __MSG_extName__',
    (flavor) => {
      const action = buildManifest(flavor)['action'] as { default_title?: string } | undefined;

      expect(action?.default_title).toBe('__MSG_extName__');
    },
  );
});
