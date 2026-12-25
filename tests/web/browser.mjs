// Our own headless Chrome over its debugging port: no test library to install. CHROME=<path> when it is not google-chrome.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CODES = { Space: [' ', 32], Tab: ['Tab', 9], Escape: ['Escape', 27], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], BracketLeft: ['[', 219], BracketRight: [']', 221], Enter: ['Enter', 13], Delete: ['Delete', 46], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39] };
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** {evaluate, key, mouse, picture, troubles, close} on a page */
export async function open(url, [width, height] = [1600, 840]) {
  const profile = mkdtempSync(join(tmpdir(), 'data-studio-chrome-'));
  const chrome = spawn(process.env.CHROME ?? 'google-chrome', ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank']);
  const address = await new Promise((ok, no) => {
    let text = '';
    chrome.on('error', no);
    chrome.stderr.on('data', (data) => { const found = (text += data).match(/ws:\S+/); if (found) ok(new URL(found[0])); });
  });
  const page = (await (await fetch(`http://${address.host}/json`)).json()).find((t) => t.type === 'page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok) => { socket.onopen = ok; });
  const waiting = new Map(), troubles = [];
  let id = 0;
  socket.onmessage = ({ data }) => {
    const { id: which, method, params, result } = JSON.parse(data);
    waiting.get(which)?.(result);
    waiting.delete(which);
    if (method === 'Runtime.exceptionThrown') troubles.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === 'Log.entryAdded' && params.entry.level === 'error') troubles.push(params.entry.text); // the policy, a missing file
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') troubles.push(params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((ok) => { waiting.set(++id, ok); socket.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 800 });
  await send('Page.navigate', { url });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, allowUnsafeEvalBlockedByCSP: false });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return {
    evaluate, troubles,
    /** 'b', 'Enter', 'ArrowRight' … with ctrl / shift held */
    async key(name, { ctrl = false, shift = false } = {}) {
      const [key, code] = CODES[name] ?? [name, name.toUpperCase().charCodeAt(0)];
      const event = { key, code: CODES[name] ? name : `Key${name.toUpperCase()}`, windowsVirtualKeyCode: code, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0) };
      await send('Input.dispatchKeyEvent', { ...event, type: 'keyDown', ...(key.length === 1 && !ctrl ? { text: key } : {}) });
      await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
      await sleep(60);
    },
    /** 'touchStart' | 'touchMove' | 'touchEnd' with the fingers that are down */
    touch: (type, ...points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) }),
    type: (text) => send('Input.insertText', { text }),
    /** press at the first point, move along the others, let go */
    async mouse(...points) { await this.press({}, ...points); },
    /** the same with another button, or with shift (8), ctrl (2) or alt (1) held */
    async press({ button = 'left', modifiers = 0 }, ...points) {
      const at = (type, [x, y], held = true) => send('Input.dispatchMouseEvent', { type, x, y, button: held ? button : 'none', buttons: held ? { left: 1, right: 2, middle: 4 }[button] : 0, clickCount: 1, modifiers });
      await at('mouseMoved', points[0], false);
      await at('mousePressed', points[0]);
      for (const point of points.slice(1)) await at('mouseMoved', point);
      await at('mouseReleased', points.at(-1));
      await sleep(60);
    },
    wheel: ([x, y], deltaY) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY }),
    picture: async (path) => writeFileSync(path, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')),
    async close() {
      socket.close();
      chrome.kill();
      await new Promise((ok) => chrome.on('exit', ok));
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
