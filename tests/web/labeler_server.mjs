// A made-up labeling server: the answers of src/data_studio/labeling/server.py, without Python, Pillow and models. says.posts = what the page sent
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';

export const NASTY = '<img src=x onerror="window.hit=1">{{= window.hit = 2 }}';
const crc = (data) => { let c = ~0; for (const byte of data) { c ^= byte; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4); head.writeUInt32BE(data.length); tail.writeUInt32BE(crc(body)); return Buffer.concat([head, body, tail]); };
/** a picture with a gradient, so moving and zooming is seen */
const png = (width, height) => {
  const head = Buffer.alloc(13), rows = Buffer.alloc((width * 3 + 1) * height);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set([(x * 255) / width, (y * 255) / height, (x ^ y) & 255], y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
};
const PICTURE = png(320, 200);
const box = (variant, bbox, more = {}) => ({ category: variant.split('/')[0], variant, bbox, visible: true, visible_ratio: 1, score: null, lying: false, axis_deg: null, ...more });
const CLASSES = ['can/cola', 'can/cider', 'bottle', 'cup/mug', 'box', 'bag', 'paper', 'glass', 'tray', 'obstacle/gripper', NASTY];

/** pages(path) → { type, body, headers } or nothing */
export async function labelerServer(pages) {
  const says = { posts: [], fail: '' };
  const image = (phase, camera, name, more = {}) => ({ key: `${phase}/${camera}/${name}`, phase, camera, name, ...more });
  const sessions = {
    s1: {
      images: [image('01_a', 'rs_color', '0001.jpg', { depth: '01_a/depth/0001.png' }), image('01_a', 'rs_color', '0002.jpg'), image('01_a', 'rs_color', '0003.jpg'), image('02_b', 'rs_color', '0001.jpg'), image('01_a', 'top', '0001.jpg')],
      labels: {
        '01_a/rs_color/0001.jpg': { source: 'labeler', objects: [box('can/cola', [20, 20, 90, 80], { score: 0.91 })] },
        '01_a/rs_color/0002.jpg': { source: 'auto', objects: [
          box('can/cola', [30, 40, 120, 100], { score: 0.35, lying: true, axis_deg: 10, axis_len_px: 80 }),
          box('bottle', [160, 30, 200, 150], { polygon: [[165, 35], [195, 35], [198, 140], [162, 148]] }),
          box('cup/mug', [220, 60, 280, 120], { visible_ratio: 0.2, faces: { faces: { front: { dx: 20, dy: 5, visible: true }, back: { dx: -20, dy: -5, visible: false }, left: { dx: 0, dy: 15, visible: true }, right: { dx: 0, dy: -15, visible: true }, top: { visible: true }, bottom: { visible: false } } } }),
        ] },
      },
      phases: [{ dir: '01_a', title: 'forward' }, { dir: '02_b', title: '' }], cameras: ['rs_color', 'top'],
    },
    s2: { images: [image('01_a', '', 'x.jpg')], labels: {}, phases: [{ dir: '01_a', title: NASTY }], cameras: [''] },
  };
  const count = (labels, source) => Object.values(labels).filter((l) => !source || l.source === source).length;
  const drafted = () => ({ objects: [box('can/cola', [10, 10, 60, 60], { score: 0.8 }), box('box', [100, 50, 180, 120], { score: 0.33 })], dropped: [{ ...box('bag', [200, 100, 260, 160], { score: 0.5 }), source_label: 'sack' }], elapsed_ms: 12, device: 'cpu', backend: 'http' });
  const answers = {
    '/api/health': () => ({ root: '/data', prompt: 'can. bottle.', model: 'dino-tiny', include: '', exclude: 'person', import_from: '/raw', add_static_boxes: true, static_boxes: [{ label: 'obstacle/gripper', box: [0.5, 0.5, 1, 1], match: '/rs_color/' }],
      backends: { 'grounding-dino': { loaded: false }, yolo: { loaded: true, model: 'yolo11n.pt' }, sam: { configured: true, available: 'sam2' }, http: { url: 'http://x', models: ['v1', 'v2'] } } }),
    '/api/sessions': () => ({ sessions: Object.entries(sessions).map(([name, s]) => ({ name: name === 's2' ? NASTY : name, path: name, images: s.images.length, labels: count(s.labels) })) }),
    '/api/session': (_, query) => ({ name: query.get('path'), path: query.get('path'), classes: CLASSES, ...sessions[query.get('path')] }),
    '/api/label': ({ session, image: key, objects, reviewed, edited }) => ({ label: (sessions[session].labels[key] = { image: key, objects, source: reviewed ? 'labeler' : 'auto', ...(edited ? { edited: true } : {}) }) }),
    '/api/autolabel': drafted,
    '/api/refine': ({ bbox }) => ({ kind: 'sam2', elapsed_ms: 7, score: 0.77, bbox: bbox.map((v) => Math.round(v)), polygon: [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]]], lying: true, axis_deg: 30, elongation: 1.8 }),
    '/api/review': ({ images }) => ({ changed: images.length }),
    '/api/restore': ({ session, all, images }) => ({ restored: all ? 2 : images.length, source: '/raw/s1', labels: sessions[session].labels }),
    '/api/export-info': () => ({ out_root: '/data/sets', next: 'v3', sessions: Object.entries(sessions).map(([name, s]) => ({ name: name === 's2' ? NASTY : name, path: name, done: count(s.labels, 'labeler'), labeled: count(s.labels) })) }),
    '/api/export': ({ name }) => ({ out: `/data/sets/${name}`, counts: { train: 3, val: 1, test: 0 }, classes: { bottle: 1, 'can/cola': 4 }, command: `train ${name}` }),
    '/api/importable': () => ({ root: '/raw', sessions: [{ name: 's1', path: '/raw/s1', images: 5, labels: 2 }, { name: 'new', path: '/raw/new', images: 1, labels: 0 }] }),
    '/api/import': ({ name }) => { sessions[name] = { ...sessions.s1, labels: {} }; return { name, path: name }; },
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://x'), json = (body, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(body)); };
    if (url.pathname === '/api/image') { response.writeHead(200, { 'Content-Type': 'image/png' }); return response.end(PICTURE); }
    if (answers[url.pathname]) {
      let text = '';
      for await (const part of request) text += part;
      const body = text ? JSON.parse(text) : null;
      if (body) says.posts.push([url.pathname, body]);
      if (says.fail === url.pathname) return json({ ok: false, error: `no: ${NASTY}` }, 500);
      return json({ ok: true, ...structuredClone(answers[url.pathname](body, url.searchParams)) });
    }
    const page = pages(url.pathname);
    if (!page) { response.writeHead(404); return response.end(); }
    response.writeHead(200, { 'Content-Type': page.type, ...page.headers });
    response.end(page.body);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { says, origin: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } };
}
