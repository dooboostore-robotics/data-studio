// The built page in a real browser, against a server that answers with made-up recordings: node --test tests/web/*.mjs
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { bundle } from './bundle.mjs';
import { open, sleep } from './browser.mjs';

const BUILT = join(import.meta.dirname, '../../artifacts/web/dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
// the page must live with the policy of the real server
const POLICY = readFileSync(join(import.meta.dirname, '../../src/data_studio/page.py'), 'utf8').match(/^POLICY = "(.*)"$/m)[1];
const NASTY = '{{= window.hit = 1 }}<img src=x onerror="window.hit=2">@window.hit=3@.mcap';
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const saved = {};
let answer409 = false, server, origin, folder;

const t = Array.from({ length: 401 }, (_, i) => 100 + i / 10); // 40 s, 10 Hz
const pictures = t.filter((x) => x > 100.3 && x < 140);  // the first one comes a little after the start
const line = (topic, field, value) => ({ topic, field, t, v: t.map((x) => value(x - 100)) });
const closed = (s) => (s > 8 && s < 12) || (s > 24 && s < 30);
const recording = (name) => ({
  start: 100, end: 140, block: 5, cameras: [NASTY], strip: { [NASTY]: pictures.filter((_, i) => i % 10 === 0) },
  lines: [line('joint_states', 'joint1', (s) => Math.sin(s)), line('joint_states', 'gripper_left_joint', (s) => (closed(s) ? 0 : 0.01)), line('arm_joint_command', 'gripper_left_joint', (s) => (closed(s) ? -0.01 : 0.01))],
  episodes: saved[name] ?? (name === NASTY ? [{ start: 100, end: 120, result: null, reviewed: false, task: NASTY, cut_by: NASTY }] : []),
  revision: saved[name] ? 'r1' : name === NASTY ? 'r0' : '',
});

before(async () => {
  folder = mkdtempSync(join(tmpdir(), 'data-studio-test-'));
  await bundle(join(import.meta.dirname, 'schedule.ts'), join(folder, 'schedule.js'));
  server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://x'), name = url.searchParams.get('name');
    const json = (body, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(body)); };
    if (url.pathname === '/api/recordings') return json({ recordings: ['plain.mcap', NASTY].map((n) => ({ name: n, bytes: 1, seconds: 40, episodes: saved[n]?.length ?? 0, reviewed: 0 })) });
    if (url.pathname === '/api/recording') return json(recording(name));
    if (url.pathname === '/api/block') { const from = Number(url.searchParams.get('block')) * 5; return json({ [NASTY]: pictures.filter((x) => x >= from && x < from + 5) }); }
    if (url.pathname === '/api/picture' || url.pathname === '/api/small') { response.writeHead(200, { 'Content-Type': 'image/png' }); return response.end(PICTURE); }
    if (url.pathname === '/api/episodes') {
      let body = '';
      for await (const part of request) body += part;
      if (answer409) { answer409 = false; return json({ error: 'changed in another window' }, 409); }
      const { name: which, episodes } = JSON.parse(body);
      saved[which] = episodes;
      return json({ revision: 'r1' });
    }
    if (url.pathname === '/schedule') { response.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': POLICY }); return response.end('<!doctype html><link rel="icon" href="data:,"><body></body><script type="module" src="schedule.js"></script>'); }
    const file = join(url.pathname === '/schedule.js' ? folder : BUILT, url.pathname === '/' ? 'editor.html' : url.pathname);
    if (!existsSync(file)) { response.writeHead(404); return response.end(); }
    response.writeHead(200, { 'Content-Type': TYPES[extname(file)], 'Content-Security-Policy': POLICY });
    response.end(readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); server.closeAllConnections(); rmSync(folder, { recursive: true, force: true }); });

const PIECES = "JSON.stringify(document.querySelector('time-line').spans.filter((s) => !s.fixed).map((s) => [Math.round((s.start - 100) * 10) / 10, Math.round((s.end - 100) * 10) / 10, s.state]))";
const HEAD = "Math.round((document.querySelector('time-line').value - 100) * 100) / 100";
const CANVAS = "JSON.stringify((({ x, y, width }) => [x, y, width])(document.querySelector('time-line').shadowRoot.querySelector('canvas').getBoundingClientRect()))";

test('cutting, judging, undo and saving by hand', async () => {
  const page = await open(`${origin}/?lang=en&name=plain.mcap&t=5`);
  try {
    await sleep(1200);
    const pieces = async () => JSON.parse(await page.evaluate(PIECES));
    assert.equal((await pieces()).length, 2, 'one piece for every time the gripper closed');
    assert.equal(await page.evaluate(HEAD), 5, 'the place in the address');
    await page.key('ArrowRight');
    assert.equal(await page.evaluate(HEAD), 5.1, 'one picture');
    await page.key('ArrowRight', { shift: true });
    assert.equal(await page.evaluate(HEAD), 10.1, 'five seconds');
    const before = await pieces();
    await page.key('b');
    assert.equal((await pieces()).length, 3);
    await page.key('n');
    assert.equal((await pieces())[1][2], 'failure');
    await page.key('z', { ctrl: true });
    await page.key('z', { ctrl: true });
    assert.deepEqual(await pieces(), before);
    await page.key('z', { ctrl: true, shift: true });
    assert.equal((await pieces()).length, 3);

    // a press on the words of a button, which are elements of their own, is a press on the button
    for (const [result, state] of [['success', 'success'], ['failure', 'failure']]) {
      await page.mouse(JSON.parse(await page.evaluate(`JSON.stringify((({ x, y, width, height }) => [x + width / 2, y + height / 2])([...document.querySelectorAll('[data-result=${result}] *')].find((n) => n.getClientRects().length).getBoundingClientRect()))`)));
      assert.ok((await pieces()).some((one) => one[2] === state), result);
      await page.key('z', { ctrl: true });
    }

    // the end of the picked piece, pulled over its neighbour: stays; pulled back: moves
    await page.key('z', { ctrl: true });
    const [x, y, width] = JSON.parse(await page.evaluate(CANVAS)), at = (s) => x + (s / 40) * width;
    await page.mouse([at(5), y + 100]);
    const end = (await pieces())[0][1];
    await page.mouse([at(end) - 1, y + 40], [at(39), y + 40]);
    assert.equal((await pieces())[0][1], end);
    await page.mouse([at(end) - 1, y + 40], [at(9), y + 40]);
    assert.ok(Math.abs((await pieces())[0][1] - 9) < 0.1);
    await sleep(900);
    assert.equal(saved['plain.mcap'].length, 2);

    // start here, end here, drop
    await page.mouse([at(3), y + 100]);
    const range = async () => (await pieces())[0].slice(0, 2);
    const near = (got, want) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) < 0.15), `${got} is not ${want}`);
    const kept = await pieces();
    await page.key('i');
    near(await range(), [3, 9]);
    await page.mouse([at(6), y + 100]);
    await page.key('o');
    near(await range(), [3, 6]);
    await page.mouse([at(4), y + 100]);
    await page.key('Delete');
    assert.equal((await pieces()).length, 1);
    for (let i = 0; i < 3; i++) await page.key('z', { ctrl: true });
    assert.deepEqual(await pieces(), kept);

    // typing: what is saved and drawn meanwhile does not touch it, and it goes to the piece it was typed for
    await page.key('Enter');
    await page.mouse([at(5), y + 100]);
    await page.evaluate("document.querySelector('piece-panel input').focus()");
    await page.type('pick up ');
    await sleep(900); // the save and the new list of recordings
    assert.equal(await page.evaluate("document.activeElement === document.querySelector('piece-panel input')"), true);
    await page.type('the can');
    await page.mouse([at(26), y + 100]);
    await sleep(700);
    assert.deepEqual(saved['plain.mcap'].map((e) => e.task), ['pick up the can', '']);

    answer409 = true;
    await page.key('b');
    await sleep(900);
    assert.match(await page.evaluate("document.querySelector('#said').textContent"), /another window/);
    assert.equal((await pieces()).length, 2, 'the saved version');
    assert.deepEqual(page.troubles.filter((text) => !text.includes('409')), []);
    assert.match(await page.evaluate("try { new Function('return 1')() } catch (e) { e.message }"), /Content Security Policy|unsafe-eval/, 'no text can become a program');
  } finally { await page.close(); }
});

test('names and texts from outside are only ever text', async () => {
  const page = await open(`${origin}/?lang=en&name=${encodeURIComponent(NASTY)}`);
  try {
    await sleep(1200);
    assert.equal(await page.evaluate("document.querySelector('camera-view canvas').width"), 1, 'the first picture is seen before it has arrived');
    await page.evaluate("document.querySelector('[data-do=export]').click()");
    await sleep(400);
    const shown = await page.evaluate("[document.querySelector('figcaption').textContent, document.querySelector('piece-panel input').value, document.querySelector('[data-fact=cut_by]').textContent, document.querySelector('pick-list').shadowRoot.querySelectorAll('.label')[1].textContent + '.mcap', document.querySelector('.to-choose label').textContent].join('\\n')");
    assert.deepEqual(shown.split('\n'), Array(5).fill(NASTY));
    assert.equal(await page.evaluate('window.hit === undefined'), true);
    assert.equal(await page.evaluate("document.querySelectorAll('img').length + document.querySelector('pick-list').shadowRoot.querySelectorAll('img').length"), 0);
  } finally { await page.close(); }
});

test('the time line shows a day of a person, without knowing', async () => {
  const page = await open(`${origin}/schedule`, [900, 200]);
  try {
    await sleep(700);
    if (process.env.PICTURES) await page.picture(join(process.env.PICTURES, 'schedule.png'));
    const [x, y, width] = JSON.parse(await page.evaluate(CANVAS)), at = (minute) => x + (minute / 1440) * width;
    assert.equal(await page.evaluate("JSON.stringify([document.querySelector('time-line').value, window.said])"), '[540,[]]', 'setting values says nothing');
    await page.mouse([at(750), y + 80]);
    await page.mouse([at(780) - 1, y + 80], [at(840), y + 80]);
    await page.mouse([at(630), y + 40]);
    await page.mouse([at(660) - 1, y + 40], [at(700), y + 40]); // the meeting does not move
    await page.mouse([at(200), y + 80]); // sleep is only drawn
    const said = JSON.parse(await page.evaluate('JSON.stringify(window.said)'));
    assert.deepEqual(said.filter(([type]) => type === 'span-select').map(([, d]) => d.id), ['lunch', 'meeting']);
    const [change, ...more] = said.filter(([type]) => type === 'span-change').map(([, d]) => d);
    assert.equal(more.length, 0);
    assert.ok(change.id === 'lunch' && Math.abs(change.end - 840) < 3 && change.previous.end === 780);
    assert.ok(Math.abs(await page.evaluate("document.querySelector('time-line').spans[1].end") - 840) < 3);
    // value before max, as tags may be written; and a range that grows later
    assert.equal(await page.evaluate(`(async () => {
      const box = document.createElement('div');
      box.innerHTML = '<time-line value="540" max="1440"></time-line><time-line max="1440" value="540"></time-line><time-line></time-line>';
      document.body.append(box);
      const grown = document.createElement('time-line');
      box.append(grown);
      grown.value = 540;
      const small = grown.value;
      grown.max = 1440;
      await new Promise((ok) => setTimeout(ok, 100)); // the parts are drawn after they are connected
      const read = [...box.children].map((l) => [l.value, l.getAttribute('aria-valuemin'), l.getAttribute('aria-valuemax'), l.getAttribute('aria-valuenow')].join());
      box.remove();
      return [small, ...read].join(' ');
    })()`), '100 540,0,1440,540 540,0,1440,540 0,0,100,0 540,0,1440,540');

    // a second finger lets the head go: change is said once, and the pinch says nothing
    await page.evaluate('window.said.length = 0');
    await page.touch('touchStart', [at(400), y + 40]);
    await page.touch('touchMove', [at(500), y + 40]);
    await page.touch('touchStart', [at(500), y + 40], [at(700), y + 40]);
    await page.touch('touchMove', [at(450), y + 40], [at(800), y + 40]);
    await page.touch('touchEnd');
    await sleep(80);
    const touched = JSON.parse(await page.evaluate('JSON.stringify(window.said)'));
    assert.deepEqual(touched.filter(([type]) => type === 'change').length, 1);
    assert.equal(touched.at(-1)[0], 'change');

    // by keyboard: pick by start, move an edge to the head; pick-item tags
    await page.evaluate("window.said.length = 0; const l = document.querySelector('time-line'); l.selected = null; l.value = 0; l.focus()");
    const heard = async () => JSON.parse(await page.evaluate("JSON.stringify(window.said.splice(0).filter(([type]) => type !== 'input'))"));
    await page.key('[');
    assert.deepEqual(await heard(), [], 'nothing is picked');
    await page.key('ArrowDown');
    assert.deepEqual(await heard(), [['span-select', { id: 'meeting' }], ['change', { value: 600 }]]);
    assert.equal(await page.evaluate("document.querySelector('time-line').getAttribute('aria-valuetext')"), '10:00, Meeting');
    await page.key('ArrowRight');
    await page.key('[');
    assert.deepEqual(await heard(), [['change', { value: 615 }]], 'the meeting may not move');
    await page.key('ArrowDown');
    await page.key('ArrowDown');
    await page.key(']');
    assert.deepEqual(await heard(), [['span-select', { id: 'lunch' }], ['change', { value: 720 }]], 'the last one; an end is after its start');
    await page.key('ArrowRight');
    await page.key('[');
    const [, moved] = await heard();
    assert.equal(moved[0], 'span-change');
    assert.deepEqual([moved[1].id, moved[1].start, moved[1].previous.start], ['lunch', 735, 720]);
    await page.key('Home');
    await page.key('ArrowUp');
    assert.deepEqual((await heard()).at(-2), ['span-select', { id: 'meeting' }]);

    assert.equal(await page.evaluate(`(async () => {
      const list = document.createElement('pick-list'), wait = () => new Promise((ok) => setTimeout(ok, 50)), rows = () => list.shadowRoot.querySelectorAll('button').length, seen = [];
      list.innerHTML = '<pick-item id="a" label="A"></pick-item><pick-item id="b" label="B"></pick-item>';
      document.body.append(list);
      await wait(); seen.push(rows());
      list.replaceChildren();
      await wait(); seen.push(rows());
      list.items = [{ id: 'c', label: 'C' }];
      list.title = 'x';
      await wait(); seen.push(rows());
      list.remove();
      return seen.join();
    })()`), '2,0,1');

    // without span tags the spans are a property, and the track tags leave it alone
    await page.evaluate("document.querySelectorAll('time-span').forEach((s) => s.remove())");
    await sleep(50);
    assert.equal(await page.evaluate("document.querySelector('time-line').spans.length"), 0);
    await page.evaluate("document.querySelector('time-line').spans = [{ id: 'a', track: 'work', start: 0, end: 60 }]; document.querySelector('time-line').value = 30; document.querySelector('time-track').setAttribute('label', 'Job')");
    await sleep(50);
    assert.equal(await page.evaluate("document.querySelector('time-line').spans.length"), 1);
    assert.deepEqual(page.troubles, []);
  } finally { await page.close(); }
});
