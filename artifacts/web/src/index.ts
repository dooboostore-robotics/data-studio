import 'reflect-metadata';
import '@ungap/custom-elements';  // Safari has no is="". Bundled, not from a CDN: a computer next to a robot may have no internet
import { serviceFactories } from './services/index.ts';
import { pageFactories } from './pages/index.ts';
import { componentFactories } from './components/index.ts';
import defineStudioAppBody, { type StudioAppBody } from './StudioAppBody.ts';

const w = window;

const container = Symbol('container');
serviceFactories.forEach((service) => service(container));

await defineStudioAppBody(w);

const appElement = w.document.body as unknown as StudioAppBody;
if (typeof appElement.connect === 'function') {
  await appElement.connect({
    routeType: 'path',
    container,
    window: w,
    // in this order: the language, then the components, then the pages that use them as soon as they are connected
    onStartedLazyDefineComponent: [() => appElement.chooseLanguage(), ...componentFactories, ...pageFactories],
  });
} else {
  console.error('[Root] Failed to initialize SWC App: appElement.connect is not a function.');
}
