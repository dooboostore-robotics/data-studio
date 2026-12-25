// SWC is compiled from the sources of the packages checkout next to data-studio: nothing is built or installed in it.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(dirname(fileURLToPath(import.meta.url)), '../../artifacts/web');
const esbuild = createRequire(join(here, 'package.json'))('esbuild');  // the one of the build
const packages = resolve(here, '../../../dooboostore-develop/packages');

const fromSource = {
  name: 'dooboostore-from-source',
  setup(build) {
    build.onResolve({ filter: /^@dooboostore\// }, ({ path }) => {
      const [, name, ...rest] = path.split('/');
      const base = join(packages, '@dooboostore', name, 'src', ...rest);
      const file = [`${base}.ts`, join(base, 'index.ts')].find(existsSync);
      return file ? { path: file } : { errors: [{ text: `no source for ${path} in ${packages}` }] };
    });
    // the packages checkout has no node_modules: its only outside import comes from ours
    build.onResolve({ filter: /^reflect-metadata$/ }, () => ({ path: join(here, 'node_modules/reflect-metadata/Reflect.js') }));
  },
};

export const bundle = (entry, outfile) => esbuild.build({
  absWorkingDir: here,
  entryPoints: [entry],
  outfile,
  bundle: true, format: 'esm', target: 'es2022', minify: true, legalComments: 'none',
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false } },
  plugins: [fromSource],
  logLevel: 'error',
});
