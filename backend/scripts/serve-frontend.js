import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, '../../frontend');
const port = Number(process.env.FRONTEND_PORT || 5500);
const backendPort = Number(process.env.BACKEND_PORT || 3000);
const apiBase = String(process.env.API_BASE_URL || `http://127.0.0.1:${backendPort}/api`).trim().replace(/\/+$/, '');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
};

const server = http.createServer(async (req, res) => {
  if (!['GET', 'HEAD'].includes(req.method || '')) {
    res.writeHead(405);
    return res.end();
  }
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  if (pathname === '/runtime-config.js') {
    const payload = `window.__HUCRELAB_CONFIG__ = Object.freeze(${JSON.stringify({
      apiBase,
      backendPort,
      frontendPort: port,
    })});\n`;
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') return res.end();
    return res.end(payload);
  }
  if (pathname === '/') pathname = '/index.html';
  const target = path.resolve(frontendDir, '.' + pathname);
  if (target !== frontendDir && !target.startsWith(frontendDir + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const info = await stat(target);
    if (!info.isFile()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    res.end(await readFile(target));
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`HücreLab AI Frontend: http://127.0.0.1:${port}/index.html`);
});
