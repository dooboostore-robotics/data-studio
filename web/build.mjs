// web/src → src/data_studio/web/studio/ (committed, so people who only run data-studio need no Node).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle, packages } from './bundle.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, '../src/data_studio/web/studio'));
await bundle('src/studio.ts', join(out, 'studio.js'));

// studio.js carries their code, so their licences go with it
writeFileSync(join(out, 'studio.js.LICENSE.txt'), [
  ['@dooboostore/core, core-web, simple-web-component, simple-web-component-library', join(packages, 'LICENSE.md')], ['reflect-metadata', join(here, 'node_modules/reflect-metadata/LICENSE')],
].map(([name, file]) => `${name}\n\n${readFileSync(file, 'utf8').trim()}\n`).join('\n---\n\n'));

// tests/test_studio_web.py works these out again without Node
const sha = (...parts) => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest('hex');
const sources = readdirSync(join(here, 'src'), { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.ts')).sort();
const git = (...args) => execFileSync('git', ['-C', packages, ...args], { encoding: 'utf8' }).trim();
writeFileSync(join(out, 'build.json'), JSON.stringify({
  packages: git('rev-parse', 'HEAD') + (git('status', '--porcelain') ? '+changes' : ''),
  source: sha(...sources.flatMap((f) => [f + '\n', readFileSync(join(here, 'src', f))])),
  bundle: sha(readFileSync(join(out, 'studio.js'))),
}, null, 2) + '\n');
