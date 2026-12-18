// Önizleme sunucusu: npm run preview -> http://localhost:4178
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const card = /^\/cards\/(en|tr)\/[\w-]+\.svg$/.test(path);
  if (path !== '/' && !card) return res.writeHead(404).end();
  try {
    const body = await readFile(new URL(card ? '.' + path : './preview.html', import.meta.url));
    res.writeHead(200, { 'content-type': card ? 'image/svg+xml' : 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end('Run "npm run render" first.');
  }
}).listen(4178, 'localhost', () => console.log('http://localhost:4178'));
