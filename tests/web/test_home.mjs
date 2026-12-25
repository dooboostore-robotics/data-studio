// The front door in a real browser: node --test tests/web/*.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { test } from 'node:test';
import { open, sleep } from './browser.mjs';

const BUILT = join(import.meta.dirname, '../../artifacts/web/dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

test('a button for each page; the one without a folder says how to start it', async () => {
  const server = createServer(({ url }, response) => {
    const path = new URL(url, 'http://x').pathname, file = join(BUILT, path === '/' ? 'index.html' : path);
    if (path === '/api/pages') { response.writeHead(200, { 'Content-Type': 'application/json' }); return response.end('{"pages":["labeler"]}'); }
    if (!existsSync(file)) { response.writeHead(404); return response.end(); }
    response.writeHead(200, { 'Content-Type': TYPES[extname(file)] });
    response.end(readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const page = await open(`http://127.0.0.1:${server.address().port}/?lang=ko`, [1200, 700]);
  try {
    await sleep(1000);
    const doors = () => page.evaluate("[...document.querySelectorAll('nav a')].map((a) => [a.querySelector('strong').innerText, a.getAttribute('href'), a.querySelector('.off').hidden])");
    assert.deepEqual(await doors(), [['라벨링', '/labeler', true], ['모방학습', null, false]]);
  } finally { await page.close(); server.close(); server.closeAllConnections(); }
});
