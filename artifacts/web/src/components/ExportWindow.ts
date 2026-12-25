// <export-window>: the pieces that were judged → a dataset
import { elementDefine, eventClickDelegateLight, eventSubmitDelegateLight, onConnectedBodyLight, query, replaceChildren, subscribeSwcAppMessageBehaviorConnectedDone } from '@dooboostore/simple-web-component';
import { LANG_CHANGED } from '../StudioAppBody.ts';
import { get, inTheLanguage, post, type ExportState, type RecordingRow } from '../utils/api.ts';
import { el } from '../utils/el.ts';
import { tr } from '../utils/i18n.ts';
import { put, show, t } from './shared.ts';

export interface ExportWindow extends HTMLElement { open(name: string, cameras: string[], rows: RecordingRow[]): Promise<void> }

export default (w: Window & typeof globalThis) => {
  const tagName = 'export-window';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class ExportWindowImpl extends w.HTMLElement implements ExportWindow {
    @query('dialog') private dialog!: HTMLDialogElement;
    @query('form') private form!: HTMLFormElement;
    @query('.said') private said!: HTMLElement;
    @query('[type=submit]') private go!: HTMLButtonElement;
    private name = '';
    private rows: RecordingRow[] = [];

    @onConnectedBodyLight
    render() {
      return `
        <dialog><form>
          <h2>${t('data-studio.common.export')}</h2>
          <p>${t('data-studio.export_window.imitation_learning_lerobot_v3_0')}</p>
          <label>${t('data-studio.common.name')}<input name="name" pattern="[A-Za-z0-9._\\-]{1,40}" required></label>
          <label>${t('data-studio.common.recordings')}<select name="which"><option value="all"></option><option value="this"></option></select></label>
          <fieldset><legend>${t('data-studio.export_window.cameras')}</legend><div class="to-choose"></div></fieldset>
          <label>${t('data-studio.export_window.picture_size')}<select name="size"><option>320x240</option><option>640x360</option><option>640x480</option></select></label>
          <label>${t('data-studio.export_window.pictures_per_second')}<input name="fps" type="number" min="1" max="60" value="10" required></label>
          <label>${t('data-studio.export_window.task_for_pieces_without_one')}<input name="task" maxlength="500"></label>
          <label class="check"><input type="checkbox" name="failures">${t('data-studio.export_window.also_failures')}</label>
          <label class="check"><input type="checkbox" name="unseen">${t('data-studio.export_window.also_pieces_nobody_has_seen')}</label>
          <p class="muted">${t('data-studio.export_window.actions_are_the_commands_that')}<br>${t('data-studio.export_window.object_detection_data_is_exported')}</p>
          <p class="said" role="status"></p>
          <footer><button type="button" class="close">${t('data-studio.common.close')}</button><button type="submit" class="primary">${t('data-studio.common.export')}</button></footer>
        </form></dialog>`;
    }

    @subscribeSwcAppMessageBehaviorConnectedDone(LANG_CHANGED)
    renderLang() {
      put(this, 'textContent', { '[value=all]': tr('data-studio.export_window.all_recordings'), '[value=this]': tr('data-studio.export_window.this_recording') });
    }

    async open(name: string, cameras: string[], rows: RecordingRow[]) {
      this.name = name;
      this.rows = rows;
      this.choose(cameras);
      this.said.textContent = '';
      this.dialog.showModal();
      const state = await get<ExportState>('/api/episodes/export');
      (this.form.elements.namedItem('name') as HTMLInputElement).value = state.next;
      this.follow(state.running ? state : { ...state, done: false, error: undefined });
    }

    @replaceChildren('.to-choose')
    private choose(cameras: string[]) {
      return cameras.map((topic, i) => el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'camera', value: topic, defaultChecked: i === 0 }), topic));
    }

    private follow(state: ExportState) {
      this.go.disabled = state.running || !state.ready;
      if (!state.ready) this.said.textContent = tr('data-studio.export_window.exports_are_off_start_data');
      else if (state.running) { this.said.textContent = `${tr('data-studio.export_window.exporting')} ${state.line ?? ''}`; this.later(); }
      else if (state.error) show(this.said, inTheLanguage(state.error));
      else if (state.done) this.said.textContent = tr('data-studio.common.done', `${state.out} (${state.line})`);
    }

    private later() { setTimeout(async () => this.follow(await get<ExportState>('/api/episodes/export')), 700); }

    @eventSubmitDelegateLight('form', { preventDefault: true })
    async onSubmit() {
      const data = new FormData(this.form), [width, height] = String(data.get('size')).split('x').map(Number);
      const recordings = data.get('which') === 'this' ? [this.name] : this.rows.filter((row) => row.episodes).map((row) => row.name);
      this.go.disabled = true;
      try {
        const plan = await post<{ episodes: Record<string, number> }>('/api/episodes/export', {
          recordings, name: data.get('name'), cameras: data.getAll('camera'), width, height, fps: Number(data.get('fps')), task: data.get('task'),
          failures: data.has('failures'), unseen: data.has('unseen'),
        });
        const counts = Object.entries(plan.episodes);
        this.said.textContent = tr('data-studio.export_window.pieces_from_recordings', counts.reduce((sum, [, n]) => sum + n, 0), recordings.length, counts.map(([split, n]) => `${split} ${n}`).join(' · '));
        this.later();
      } catch (error) {
        show(this.said, inTheLanguage((error as Error).message));
        this.go.disabled = false;
      }
    }

    @eventClickDelegateLight('.close')
    onClose() { this.dialog.close(); }
  }

  return tagName;
};
