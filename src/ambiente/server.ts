// Serve l'app costruita (file statici) e inoltra le chiamate all'API locale.
// Tutto il traffico passa da qui: nella fase "utente cattivo" qui si rallenta o si taglia la rete.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { createGzip } from 'node:zlib';

const TIPI: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

export interface OpzioniServer {
  porta: number;
  cartella: string;
  api?: { prefisso: string; porta: number };
}

export async function avviaServer({ porta, cartella, api }: OpzioniServer) {
  const server = http.createServer(async (richiesta, risposta) => {
    try {
      const percorso = decodeURIComponent(new URL(richiesta.url ?? '/', 'http://locale').pathname);
      if (api && percorso.startsWith(api.prefisso)) {
        const inoltro = http.request(
          { host: '127.0.0.1', port: api.porta, path: richiesta.url, method: richiesta.method, headers: richiesta.headers },
          (r) => { risposta.writeHead(r.statusCode ?? 502, r.headers); r.pipe(risposta); },
        );
        inoltro.on('error', () => { if (!risposta.headersSent) risposta.writeHead(502); risposta.end(); });
        richiesta.pipe(inoltro);
        return;
      }
      let file = join(cartella, normalize(percorso));
      if (file !== cartella && !file.startsWith(cartella + sep)) file = cartella;
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) {
        // Applicazione a pagina singola: un percorso senza estensione apre la pagina principale
        if (extname(file) && file !== cartella) { risposta.writeHead(404); risposta.end(); return; }
        file = join(cartella, 'index.html');
      }
      const tipo = TIPI[extname(file)] ?? 'application/octet-stream';
      // Compressione come su un server vero, altrimenti il peso scaricato risulterebbe gonfiato
      const comprime = /^text\/|javascript|json|svg/.test(tipo) && /\bgzip\b/.test(String(richiesta.headers['accept-encoding'] ?? ''));
      risposta.writeHead(200, { 'content-type': tipo, 'cache-control': 'no-cache', ...(comprime ? { 'content-encoding': 'gzip' } : {}) });
      const flusso = createReadStream(file);
      if (comprime) flusso.pipe(createGzip()).pipe(risposta);
      else flusso.pipe(risposta);
    } catch {
      if (!risposta.headersSent) risposta.writeHead(500);
      risposta.end();
    }
  });
  await new Promise<void>((pronto, errore) => {
    server.once('error', errore);
    server.listen(porta, '127.0.0.1', pronto);
  });
  return {
    ferma: () => new Promise<void>((fatto) => { server.closeAllConnections(); server.close(() => fatto()); }),
  };
}
