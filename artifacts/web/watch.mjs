// ./build.sh --watch: builds dist again whenever a file in src, assets or ../../configs/lang changes. A running data-studio serves it at once: reload the page
import { spawnSync } from 'node:child_process';
import { watch } from 'node:fs';
import { join } from 'node:path';

const here = import.meta.dirname;
const build = () => {
  const { status } = spawnSync(process.execPath, [join(here, 'build.mjs')], { stdio: 'inherit' });
  console.log(new Date().toLocaleTimeString(), status === 0 ? 'built' : 'not built, dist stays as it was');
};
let timer;
for (const folder of ['src', 'assets', '../../configs/lang']) watch(join(here, folder), { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(build, 100); });  // an editor saves in several steps
build();
