/**
 * Servidor HLS local com revalidação condicional (SPEC-0026:E2E-01). Só harness.
 *
 * Loopback, porta efêmera. Serve:
 *  - `/pages/revalidate.html`: página sem cache (`Cache-Control: no-store`, sem ETag), para que a recarga
 *    sempre troque o documento (200) e apague a lista de rede da aba (D7 da SPEC-0024); a página busca
 *    `/hls/playlist.m3u8` por `fetch` e marca `document.body.dataset.fetched = 'done'`;
 *  - `/hls/playlist.m3u8` (e2e/fixtures/hls/playlist.m3u8) com `ETag` fixo e `Cache-Control: no-cache`: o
 *    navegador guarda no cache e revalida a cada uso; com `If-None-Match` igual ao ETag a resposta é
 *    `304 Not Modified` (sem corpo nem Content-Type).
 * `requests` registra cada requisição (caminho, se veio condicional e o status respondido).
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { resolve } from 'node:path';

const HOST = '127.0.0.1';
const PLAYLIST = readFileSync(resolve(import.meta.dirname, '../fixtures/hls/playlist.m3u8'));
const ETAG = '"spec-0026-playlist-v1"';

const PAGE = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <title>Player HLS revalidado</title>
  </head>
  <body>
    <h1>Página que busca uma playlist .m3u8 revalidada pelo cache</h1>
    <script>
      fetch('/hls/playlist.m3u8')
        .then((response) => response.text())
        .then(() => {
          document.body.dataset.fetched = 'done';
        })
        .catch(() => {
          document.body.dataset.fetched = 'error';
        });
    </script>
  </body>
</html>
`;

export interface RevalidatingRequest {
  path: string;
  conditional: boolean;
  status: number;
}

export interface RevalidatingHlsServer {
  /** 'http://127.0.0.1:<porta>/' */
  url: string;
  requests: RevalidatingRequest[];
  close(): Promise<void>;
}

export async function startRevalidatingHlsServer(): Promise<RevalidatingHlsServer> {
  const requests: RevalidatingRequest[] = [];
  const sockets = new Set<import('node:net').Socket>();
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', `http://${HOST}`).pathname;
    const conditional = req.headers['if-none-match'] !== undefined;
    const record = (status: number) => {
      requests.push({ path, conditional, status });
    };
    if (path === '/pages/revalidate.html') {
      record(200);
      res
        .writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        })
        .end(PAGE);
      return;
    }
    if (path === '/hls/playlist.m3u8') {
      if (req.headers['if-none-match'] === ETAG) {
        record(304);
        res.writeHead(304, { etag: ETAG, 'cache-control': 'no-cache' }).end();
        return;
      }
      record(200);
      res
        .writeHead(200, {
          'content-type': 'application/vnd.apple.mpegurl',
          'content-length': PLAYLIST.length,
          etag: ETAG,
          'cache-control': 'no-cache',
        })
        .end(PLAYLIST);
      return;
    }
    record(404);
    res.writeHead(404).end('not found');
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, HOST, done);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('servidor de revalidação sem porta');
  }
  return {
    url: `http://${HOST}:${String(address.port)}/`,
    requests,
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        server.close(() => {
          done();
        });
      }),
  };
}
