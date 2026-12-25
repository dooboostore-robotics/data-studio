// <pick-list>: rows of a label and a note, one of them current. Event: 'pick' { id }. Setting a property says nothing.
import { elementDefine, emitCustomEvent, eventClickDelegateShadow, onConnectedAfter, onConnectedBodyShadow, queryShadow, replaceChildren } from '@dooboostore/simple-web-component';

const tagName = 'pick-list';

export interface PickListItem { id: string; label: string; note?: string }
export interface PickList extends HTMLElement { items: PickListItem[]; value: string | null }
export interface PickListCtor { new (): PickList }

export default (w: Window & typeof globalThis): PickListCtor => {
  const existing = w.customElements.get(tagName);
  if (existing) return existing as unknown as PickListCtor;

  @elementDefine(tagName, { window: w })
  class PickListImpl extends w.HTMLElement implements PickList {
    private _items: PickListItem[] = [];
    private _value: string | null = null;
    @queryShadow('#rows') private box!: HTMLElement;

    get items() { return this._items; }
    set items(v: PickListItem[]) { this._items = v; if (this.box) this.rows(); }
    get value() { return this._value; }
    set value(v: string | null) { this._value = v; if (this.box) this.mark(); }

    @onConnectedBodyShadow
    render() {
      return `
        <style>
          :host { display: block; }
          button { display: block; width: 100%; padding: 8px 10px; border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
          button:hover { background: var(--pick-list-hover, rgba(100, 116, 139, .15)); }
          button[aria-current=true] { background: var(--pick-list-current, rgba(37, 99, 235, .18)); }
          button:focus-visible { outline: 2px solid var(--pick-list-focus, #2563eb); outline-offset: -2px; }
          span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .label { font-weight: 600; }
          .note { color: var(--pick-list-muted, #64748b); font-size: .9em; }
        </style>
        <div id="rows"></div>`;
    }

    @onConnectedAfter
    @replaceChildren('#rows')
    rows() {
      return this._items.map(({ id, label, note }) => {
        const button = w.document.createElement('button');
        button.type = 'button';
        button.dataset.id = id;
        button.title = label;
        button.setAttribute('aria-current', String(id === this._value));
        for (const [name, words] of [['label', label], ['note', note]] as const) {
          const span = w.document.createElement('span');
          span.className = name;
          span.textContent = words ?? '';
          button.append(span);
        }
        return button;
      });
    }

    private mark() { this.box.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.id === this._value))); }

    @eventClickDelegateShadow('button')
    @emitCustomEvent('pick')
    onClick(event: Event) { return { id: (event.target as Element).closest('button')!.dataset.id }; }
  }

  return PickListImpl as unknown as PickListCtor;
};
