// <frame-list>: the pictures of a session behind three filters (camera, step, view). Says 'filter' { move } (move: go to the first one) and 'pick' { index }
import { elementDefine, emitCustomEvent, eventChangeDelegateLight, eventClickDelegateLight, onConnectedBodyLight, query, replaceChildren, subscribeSwcAppMessageBehaviorConnectedDone } from '@dooboostore/simple-web-component';
import { LANG_CHANGED } from '../StudioAppBody.ts';
import type { Status } from '../utils/boxes.ts';
import { el } from '../utils/el.ts';
import { tr } from '../utils/i18n.ts';
import { put, show, t, tText } from './shared.ts';

/** a picture of a session. camera '' = no camera folder */
export interface Frame { key: string; camera: string; phase: string; name: string; depth?: string }
export interface Phase { dir: string; title?: string }

export const cameraName = (camera: string) => camera || 'images';

export interface FrameList extends HTMLElement {
  readonly camera: string;
  readonly phase: string;
  readonly view: string;
  /** another session: its steps and cameras. The camera stays when this one has it too */
  choices(phases: Phase[], cameras: string[]): void;
  show(frames: Frame[], statusOf: (key: string) => Status, current: number): void;
}

export default (w: Window & typeof globalThis) => {
  const tagName = 'frame-list';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class FrameListImpl extends w.HTMLElement implements FrameList {
    @query('#cameraSel') private cameras!: HTMLSelectElement;
    @query('#phaseSel') private phases!: HTMLSelectElement;
    @query('#viewSel') private views!: HTMLSelectElement;
    @query('#counts') private counts!: HTMLElement;

    @onConnectedBodyLight
    render() {
      return `
        <div class="filters">
          <label>${t('data-studio.common.camera')} <select id="cameraSel"></select></label>
          <label>${t('data-studio.frame_list.step')} <select id="phaseSel"><option value=""></option></select></label>
          <label>${t('data-studio.frame_list.view')} <select id="viewSel"><option value=""></option><option value="none"></option><option value="auto"></option><option value="done"></option></select></label>
        </div>
        <div id="counts">—</div>
        <div id="frameList"></div>`;
    }

    @subscribeSwcAppMessageBehaviorConnectedDone(LANG_CHANGED)
    renderLang() {
      put(this, 'textContent', {
        '#phaseSel [value=""]': tr('data-studio.frame_list.all'), '#viewSel [value=""]': tr('data-studio.frame_list.all'), '#viewSel [value=none]': tr('data-studio.frame_list.unlabeled'),
        '#viewSel [value=auto]': tr('data-studio.frame_list.unreviewed_auto_copied'), '#viewSel [value=done]': tr('data-studio.frame_list.reviewed'),
      });
    }

    get camera() { return this.cameras.value; }
    get phase() { return this.phases.value; }
    get view() { return this.views.value; }

    choices(phases: Phase[], cameras: string[]) {
      const before = this.cameras.options.length ? this.camera : null;
      this.phases.replaceChildren(new w.Option(tr('data-studio.frame_list.all'), ''), ...phases.map(({ dir, title }) => new w.Option(title || dir, dir)));
      this.cameras.replaceChildren(...cameras.map((camera) => new w.Option(cameraName(camera), camera)));
      if (before !== null && cameras.includes(before)) this.cameras.value = before;
    }

    @replaceChildren('#frameList')
    show(frames: Frame[], statusOf: (key: string) => Status, current: number) {
      const count = (status: Status) => frames.filter(({ key }) => statusOf(key) === status).length;
      show(this.counts, tText('data-studio.frame_list.reviewed_unreviewed_none', cameraName(this.camera), count('done'), count('auto'), count('none'), frames.length));
      return frames.map(({ key, name, phase }, index) => {
        const row = el('div', { className: `frame ${statusOf(key)}${index === current ? ' current' : ''}` }, el('span', { className: 'dot' }), el('span', { className: 'name', textContent: name }), el('span', { className: 'phase', textContent: phase }));
        row.dataset.index = String(index);
        return row;
      });
    }

    @eventClickDelegateLight('.frame')
    @emitCustomEvent('pick')
    onPick(e: Event) { return { index: Number((e.target as Element).closest<HTMLElement>('.frame')!.dataset.index) }; }

    @eventChangeDelegateLight('select')
    @emitCustomEvent('filter')
    onFilter(e: Event) { return { move: e.target !== this.views }; }
  }

  return tagName;
};
