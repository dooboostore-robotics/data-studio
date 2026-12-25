// <side-handle for="css" side="left|right" keep="name">: the edge of a side panel. Drag it: the panel gets wider or narrower, and this browser keeps that. Says 'sized'
import { elementDefine, emitCustomEvent, eventPointerdown, onConnectedAfter } from '@dooboostore/simple-web-component';
import { clamp } from '../utils/boxes.ts';
import { keep, kept } from '../utils/storage.ts';

const LEAST = 140;  // px

export default (w: Window & typeof globalThis) => {
  const tagName = 'side-handle';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class SideHandleImpl extends w.HTMLElement {
    private get panel() { return w.document.querySelector<HTMLElement>(this.getAttribute('for')!)!; }

    @onConnectedAfter
    ready() {
      const width = Number(kept(this.getAttribute('keep')!));
      if (width >= LEAST) this.panel.style.width = `${width}px`;
    }

    @eventPointerdown
    onDown(down: PointerEvent) {
      down.preventDefault();
      this.setPointerCapture(down.pointerId);
      this.classList.add('on');
      const { panel } = this, left = this.getAttribute('side') === 'left', letGo = new AbortController();
      this.addEventListener('pointermove', ({ clientX }) => {
        const width = clamp(left ? clientX : w.innerWidth - clientX, LEAST, Math.floor(w.innerWidth * 0.5));
        panel.style.width = `${width}px`;
        keep(this.getAttribute('keep')!, String(Math.round(width)));
        this.sized();
      }, { signal: letGo.signal });
      this.addEventListener('lostpointercapture', () => { this.classList.remove('on'); letGo.abort(); }, { signal: letGo.signal });
    }

    @emitCustomEvent('sized')
    sized() { return {}; }
  }

  return tagName;
};
