/**
 * Plugin de build para o módulo virtual `virtual:stream-key` (SPEC-0027, ADR-0011): no flavor `public` é
 * um stub (`streamKey = undefined`, sem código de site); no `local`, re-exporta a regra do YouTube de
 * `src/youtube/stream-key.ts`. Mesmo padrão de `aes128-plugin.ts` (SPEC-0017).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Flavor } from '../../src/core/contracts';

export const STREAM_KEY_VIRTUAL_ID = 'virtual:stream-key';
const RESOLVED_STREAM_KEY_ID = `\0${STREAM_KEY_VIRTUAL_ID}`;

export function getPublicStreamKeyStub(): string {
  return 'export const streamKey = undefined;\n';
}

export function getLocalStreamKeySource(root: string): string {
  const file = join(root, 'src/youtube/stream-key.ts');
  return `export { streamKey } from ${JSON.stringify(file)};\n`;
}

function streamKeySource(options: { flavor: Flavor; root: string }): string {
  return options.flavor === 'local'
    ? getLocalStreamKeySource(options.root)
    : getPublicStreamKeyStub();
}

export function streamKeyPlugin(options: { flavor: Flavor; root: string }) {
  return {
    name: 'video-downloader:stream-key',
    resolveId(id: string): string | undefined {
      return id === STREAM_KEY_VIRTUAL_ID ? RESOLVED_STREAM_KEY_ID : undefined;
    },
    load(id: string): string | undefined {
      return id === RESOLVED_STREAM_KEY_ID ? streamKeySource(options) : undefined;
    },
  };
}

/** Arquivo em disco com o módulo do flavor, para o alias do Vitest (que não aplica os plugins do Vite). */
export function writeStreamKeyModule(options: { root: string; flavor: Flavor }): string {
  const dir = join(options.root, 'node_modules/.cache/video-downloader');
  const file = join(dir, `stream-key.${options.flavor}.js`);
  const source = streamKeySource(options);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file) || readFileSync(file, 'utf8') !== source) {
    writeFileSync(file, source);
  }
  return file;
}
