// The built labeler page in a real browser, against a made-up server (labeler_server.mjs): node --test tests/web/*.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { open, sleep } from './browser.mjs';
import { labelerServer, NASTY } from './labeler_server.mjs';

const BUILT = join(import.meta.dirname, '../../artifacts/web/dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const POLICY = readFileSync(join(import.meta.dirname, '../../src/data_studio/page.py'), 'utf8').match(/^POLICY = "(.*)"$/m)[1];
let server;
before(async () => {
  server = await labelerServer((path) => {
    const file = join(BUILT, path === '/' ? 'labeler.html' : path);
    return existsSync(file) ? { type: TYPES[extname(file)] ?? 'text/plain', body: readFileSync(file), headers: { 'Content-Security-Policy': POLICY } } : null;
  });
});
after(() => server.close());

test('draw, move, class, undo, review; what is sent is what is seen', async () => {
  const page = await open(`${server.origin}/?lang=en`, [1600, 900]);
  try {
    await sleep(1200);
    await page.evaluate('window.confirm = () => true; 1');
    const [left, top, k] = await page.evaluate("(() => { const { x, y, width } = document.querySelector('#canvas').getBoundingClientRect(); return [x, y, width / 320]; })()");
    const at = (x, y) => [left + x * k, top + y * k], rows = () => page.evaluate("document.querySelectorAll('.boxRow').length");
    const sent = (path) => server.says.posts.filter(([to]) => to === path).map(([, body]) => body);
    const before = await rows();
    await page.mouse(at(230, 10), at(250, 30), at(300, 60));
    await sleep(300);
    assert.equal(await rows(), before + 1, 'a new box');
    const drawn = sent('/api/label')[0].objects.at(-1);
    assert.ok([230, 10, 300, 60].every((v, i) => Math.abs(drawn.bbox[i] - v) < 1.5), `drawn at ${drawn.bbox}`);
    assert.equal(sent('/api/label')[0].reviewed, false, 'a change by hand is not a review');
    await page.key('z', { ctrl: true });  // the outline of SAM
    await page.key('z', { ctrl: true });  // the box
    await sleep(200);
    assert.equal(await rows(), before, 'undone');
    server.says.posts.length = 0;
    await page.key('Enter');
    await sleep(300);
    assert.equal(sent('/api/label')[0].reviewed, true, 'Enter is a review');
  } finally { await page.close(); }
});

test('Korean, and names from outside are only ever text', async () => {
  const page = await open(`${server.origin}/?lang=ko`, [1600, 900]);
  try {
    await sleep(1200);
    assert.equal(await page.evaluate("document.querySelector('#exportBtn').innerText"), '데이터셋 내보내기');
    assert.ok((await page.evaluate("document.querySelector('#classSel').textContent")).includes(NASTY));
    server.says.fail = '/api/label';
    await page.evaluate("document.querySelector('#saveBtn').click()");
    await sleep(300);
    server.says.fail = '';
    assert.ok((await page.evaluate("document.querySelector('#status').innerText")).includes(NASTY), 'the error is said, as text');
    assert.equal(await page.evaluate('window.hit ?? 0'), 0);
    await page.evaluate("(() => { window.same = true; const s = document.querySelector('#language'); s.value = 'en'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await sleep(200);
    assert.deepEqual(await page.evaluate("[document.querySelector('#exportBtn').innerText, document.querySelector('#undoBtn').title, document.querySelector('#viewSel').options[0].text, location.search, window.same]"), ['Export dataset', 'Undo (Ctrl+Z)', 'All', '?lang=en', true]);
  } finally { await page.close(); }
});
