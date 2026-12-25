// <label-settings>: how drafts are made and what the picture shows. This browser keeps most of it. Says 'shown' (draw again); its buttons carry data-do, the page does it
import { elementDefine, emitCustomEvent, eventChangeDelegateLight, eventInputDelegateLight, onConnectedBodyLight, subscribeSwcAppMessageBehaviorConnectedDone } from '@dooboostore/simple-web-component';
import { LANG_CHANGED } from '../StudioAppBody.ts';
import { categoryOf, haystackOf, wordsOf, type Box } from '../utils/boxes.ts';
import { tr } from '../utils/i18n.ts';
import { put, t } from './shared.ts';
import { keep, kept } from '../utils/storage.ts';

/** /api/health: what this server can do */
export interface Health {
  root: string; prompt?: string; model?: string; include?: string; exclude?: string; import_from?: string | null; add_static_boxes?: boolean;
  static_boxes?: { label: string; box: number[]; match?: string }[];
  backends?: Record<string, { loaded?: boolean; device?: string; model?: string; configured?: boolean; available?: string; url?: string; models?: string[] }>;
}

export interface LabelSettings extends HTMLElement {
  open(health: Health): void;
  readonly shows: { faces: boolean; outlines: boolean; dropped: boolean; autoDirection: boolean };
  /** what the server needs to know for a draft */
  readonly wishes: Record<string, unknown>;
  /** the object of this box is not wanted in drafts */
  leaveOut(word: string): void;
  /** drafts like this one are wanted: the word that was added, and those that were taken off the other list */
  want(draft: Box): { added: string; removed: string[] };
}

// input → the name it is kept under
const SWITCHES: Record<string, string> = { showDropped: 'labeler.showDropped', showPoly: 'labeler.showPoly', nested: 'labeler.nested', staticBoxes: 'labeler.staticBoxes.v1' };
const WORDS: Record<string, string> = { include: 'labeler.include.v4', exclude: 'labeler.exclude.v5' };
const BACKEND = 'labeler.backend.v1';

export default (w: Window & typeof globalThis) => {
  const tagName = 'label-settings';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class LabelSettingsImpl extends w.HTMLElement implements LabelSettings {
    private health?: Health;

    @onConnectedBodyLight
    render() {
      const slider = (id: string, label: string, min: number, max: number, value: number) =>
        `<label>${label} <input id="${id}" type="range" min="${min}" max="${max}" step="0.05" value="${value}"><span id="${id}Val" class="meta">${value.toFixed(2)}</span></label>`;
      const button = (id: string, name: string, text: string) => `<button type="button" id="${id}" data-do="${name}">${text}</button>`;
      return `<div id="autoSettings">
        <label>${t('data-studio.label_settings.model')} <select id="backendSel">
          <option value="grounding-dino">Grounding DINO</option>
          <option value="yolo">YOLO</option>
          <option value="http"></option>
        </select></label>
        <span id="detectorSettings" hidden><label>${t('data-studio.label_settings.server_model')} <select id="detectorModel"></select></label></span>
        <span id="dinoSettings">
          <label>${t('data-studio.label_settings.prompt')} <input id="prompt" type="text"></label>
          ${slider('boxThr', t('data-studio.label_settings.box'), 0.1, 0.8, 0.3)}
          ${slider('textThr', t('data-studio.label_settings.text'), 0.1, 0.8, 0.25)}
        </span>
        <span id="yoloSettings" hidden><label>${t('data-studio.label_settings.yolo_model')} <input id="yoloModel" type="text"></label></span>
        <span id="confSettings" hidden>${slider('yoloConf', t('data-studio.label_settings.confidence'), 0.05, 0.9, 0.3)}</span>
        <label>${t('data-studio.label_settings.include')} <input id="include" type="text"></label>
        <label>${t('data-studio.label_settings.exclude')} <input id="exclude" type="text"></label>
        <label><input id="nested" type="checkbox" checked> ${t('data-studio.label_settings.drop_boxes_inside_boxes')}</label>
        <label id="staticBoxesWrap" hidden><input id="staticBoxes" type="checkbox" checked> ${t('data-studio.label_settings.add_static_boxes')}</label>
        <label><input id="showDropped" type="checkbox" checked> ${t('data-studio.label_settings.show_filtered_grey')}</label>
        <label><input id="showFaces" type="checkbox" checked> ${t('data-studio.label_settings.faces_front_back_left_right')}</label>
        <label><input id="showPoly" type="checkbox" checked> ${t('data-studio.label_settings.outline_polygon')}</label>
        <label><input id="autoDir" type="checkbox" checked> ${t('data-studio.label_settings.auto_direction')}</label>
        ${button('excludeSelected', 'exclude', t('data-studio.label_settings.exclude_selected'))}
        ${button('autoDirBtn', 'directions', t('data-studio.label_settings.set_directions'))}
        ${button('refineBtn', 'refine', t('data-studio.label_settings.refine_with_sam'))}
        ${button('restoreBtn', 'restore', t('data-studio.label_settings.restore_original'))}
        ${button('restoreAllBtn', 'restoreAll', t('data-studio.label_settings.restore_all'))}
        <span class="meta">${t('data-studio.label_settings.auto_labels_are_drafts_drag')}</span>
      </div>`;
    }

    @subscribeSwcAppMessageBehaviorConnectedDone(LANG_CHANGED)
    renderLang() {
      put(this, 'title', {
        'label:has(#showDropped)': tr('data-studio.label_settings.show_detections_dropped_by_the'),
        'label:has(#showFaces)': tr('data-studio.label_settings.faces_hint'),
        'label:has(#showPoly)': tr('data-studio.label_settings.draw_the_visible_outline_polygon'),
        'label:has(#autoDir)': tr('data-studio.label_settings.on_auto_label_new_box'),
        '#excludeSelected': tr('data-studio.label_settings.add_the_selected_box_to'),
        '#autoDirBtn': tr('data-studio.label_settings.fill_default_directions_front_top'),
        '#restoreBtn': tr('data-studio.label_settings.restore_this_image'),
        '#restoreAllBtn': tr('data-studio.label_settings.restore_every_label_in_this'),
      });
      put(this, 'placeholder', {
        '#yoloModel': tr('data-studio.label_settings.yolo11n_pt_or_a_pt'),
        '#include': tr('data-studio.label_settings.e_g_bottle_box'),
        '#exclude': tr('data-studio.label_settings.e_g_person_table'),
      });
      put(this, 'textContent', { '[value=http]': tr('data-studio.label_settings.detection_server_http') });
      if (!this.health) return;
      const fixed = (this.health.static_boxes ?? []).map(({ label, box, match }) => `${label} [${box.join(',')}] ${match ? tr('data-studio.label_settings.on', match) : tr('data-studio.label_settings.on_every_image')}`);
      put(this, 'title', { '#prompt': tr('data-studio.label_settings.model_2', this.health.model), '#staticBoxesWrap': [tr('data-studio.label_settings.add_these_fixed_boxes_to'), ...fixed].join('\n') });
    }

    private input(id: string) { return this.querySelector<HTMLInputElement>(`#${id}`)!; }
    private select(id: string) { return this.querySelector<HTMLSelectElement>(`#${id}`)!; }

    open(health: Health) {
      this.health = health;
      this.renderLang();
      const { yolo = {}, http = {} } = health.backends ?? {}, models = http.models ?? [], backend = this.select('backendSel');
      this.input('prompt').value = health.prompt || '';
      this.input('yoloModel').value = yolo.model || 'yolo11n.pt';
      this.select('detectorModel').replaceChildren(...models.map((name) => new w.Option(name, name)));
      this.select('detectorModel').value = models.at(-1) ?? '';
      const server = backend.querySelector<HTMLOptionElement>('[value=http]')!;
      server.hidden = server.disabled = !http.url;
      const before = kept(BACKEND, 'grounding-dino');
      backend.value = before === 'detector' ? 'http' : before; // the old name
      if (!backend.value || backend.selectedOptions[0].disabled) backend.value = 'grounding-dino';
      this.querySelector<HTMLElement>('#staticBoxesWrap')!.hidden = !health.static_boxes?.length;
      for (const [id, name] of Object.entries(SWITCHES)) this.input(id).checked = kept(name, id === 'staticBoxes' && !health.add_static_boxes ? '0' : '1') === '1';
      this.input('include').value = kept(WORDS.include, health.include);
      this.input('exclude').value = kept(WORDS.exclude, health.exclude);
      this.showBackend();
    }

    @eventChangeDelegateLight('#backendSel')
    showBackend() {
      const { value } = this.select('backendSel');
      for (const [id, shown] of Object.entries({ dinoSettings: value === 'grounding-dino', yoloSettings: value === 'yolo', detectorSettings: value === 'http', confSettings: value !== 'grounding-dino' })) this.querySelector<HTMLElement>(`#${id}`)!.hidden = !shown;
      keep(BACKEND, value);
    }

    @eventInputDelegateLight('input[type=range]')
    onSlide(e: Event) { const { id, value } = e.target as HTMLInputElement; this.querySelector(`#${id}Val`)!.textContent = Number(value).toFixed(2); }

    @eventChangeDelegateLight('input')
    onChange(e: Event) {
      const { id, checked, value } = e.target as HTMLInputElement;
      if (SWITCHES[id]) keep(SWITCHES[id], checked ? '1' : '0');
      if (WORDS[id]) keep(WORDS[id], value);
      if (['showDropped', 'showPoly', 'showFaces'].includes(id)) this.shown();
    }

    @emitCustomEvent('shown')
    shown() { return {}; }

    get shows() {
      const on = (id: string) => this.input(id).checked;
      return { faces: on('showFaces'), outlines: on('showPoly'), dropped: on('showDropped'), autoDirection: on('autoDir') };
    }

    get wishes() {
      const text = (id: string) => this.input(id).value, on = (id: string) => this.input(id).checked;
      return {
        backend: this.select('backendSel').value, prompt: text('prompt'), box_threshold: Number(text('boxThr')), text_threshold: Number(text('textThr')), yolo_model: text('yoloModel'), http_model: this.select('detectorModel').value,
        conf: Number(text('yoloConf')), include: text('include'), exclude: text('exclude'), nested: on('nested'), static_boxes: on('staticBoxes'), polygon: on('showPoly'),
      };
    }

    private setWords(id: 'include' | 'exclude', words: string[]) { keep(WORDS[id], (this.input(id).value = words.join(', '))); }

    leaveOut(word: string) {
      const words = wordsOf(this.input('exclude').value);
      if (!words.some((one) => one.toLowerCase() === word.toLowerCase())) words.push(word);
      this.setWords('exclude', words);
    }

    want(draft: Box) {
      const added = categoryOf(draft.variant), include = wordsOf(this.input('include').value), exclude = wordsOf(this.input('exclude').value), names = haystackOf(draft);
      const isNamed = (word: string) => names.includes(word.toLowerCase());
      if (include.length && !include.some(isNamed)) include.push(added); // an empty list lets everything in
      this.setWords('include', include);
      this.setWords('exclude', exclude.filter((word) => !isNamed(word)));
      return { added, removed: exclude.filter(isNamed) };
    }
  }

  return tagName;
};
