// <popup-menu>: a list of choices at the mouse. Closed by a choice, Escape or a press anywhere else
import { elementDefine, eventMousedownDocument, onConnectedBodyLight, query, replaceChildren } from '@dooboostore/simple-web-component';
import { el } from '../utils/el.ts';

export interface Choice { label: string; color?: string; current?: boolean; action: () => void }
export interface PopupMenu extends HTMLElement { open(at: MouseEvent, choices: Choice[]): void; close(): void }

export default (w: Window & typeof globalThis) => {
  const tagName = 'popup-menu';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class PopupMenuImpl extends w.HTMLElement implements PopupMenu {
    @query('#ctxMenu') private menu!: HTMLElement;

    @onConnectedBodyLight
    render() { return '<div id="ctxMenu" hidden></div>'; }

    open(at: MouseEvent, choices: Choice[]) {
      this.fill(choices);
      const { menu } = this;
      menu.hidden = false;
      menu.style.left = `${Math.min(at.clientX, w.innerWidth - menu.offsetWidth - 4)}px`;
      menu.style.top = `${Math.max(4, Math.min(at.clientY, w.innerHeight - menu.offsetHeight - 4))}px`;
    }

    @replaceChildren('#ctxMenu')
    private fill(choices: Choice[]) {
      return choices.map(({ label, color, current, action }) => {
        const swatch = el('span', { className: 'sw' });
        swatch.style.background = color ?? 'transparent';
        return el('div', { className: current ? 'cur' : '', onclick: () => { this.close(); action(); } }, swatch, label);
      });
    }

    close() { this.menu.hidden = true; }

    @eventMousedownDocument
    onPress(e: Event) { if (!this.contains(e.target as Node)) this.close(); }
  }

  return tagName;
};
