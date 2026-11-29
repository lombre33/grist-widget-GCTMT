// Les pages du dépôt servies pour les essais réels : avec leur politique de sécurité, à laquelle on ajoute seulement l'origine du Grist d'essai (http://localhost),
// car les pages publiées n'ouvrent que https: pour leurs appels sortants. (Réécrire la page dans le navigateur la ferait passer pour publique : Chromium refuserait localhost.)
import http from 'node:http';
import { readFileSync } from 'node:fs';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

export async function serveFiles({ port, gristOrigin }) {
  const server = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    if (path.includes('..')) { res.writeHead(400).end(); return; }
    let body; try { body = readFileSync(path); } catch { res.writeHead(404).end(); return; }
    const ext = path.slice(path.lastIndexOf('.'));
    if (ext === '.html') body = body.toString('utf8').replace("connect-src 'self' https:;", `connect-src 'self' https: ${gristOrigin};`);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' }).end(body);
  });
  await new Promise(r => server.listen(port, r));
  return { url: `http://localhost:${port}`, close: () => server.close() };
}
