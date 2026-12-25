// <export-window>: the pieces that were judged → a dataset
import { elementDefine, eventClickDelegateLight, eventSubmitDelegateLight, onConnectedBodyLight, query, replaceChildren } from '@dooboostore/simple-web-component';
import { get, post, type ExportState, type RecordingRow } from './api.ts';
import { el } from './general/el.ts';
import { tr } from './text.ts';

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
          <h2>${tr('Export')}</h2>
          <p>${tr('Imitation learning (LeRobot v3.0)')}</p>
          <label>${tr('Name')}<input name="name" pattern="[A-Za-z0-9._\\-]{1,40}" required></label>
          <label>${tr('Recordings')}<select name="which"><option value="all">${tr('All recordings')}</option><option value="this">${tr('This recording')}</option></select></label>
          <fieldset><legend>${tr('Cameras')}</legend><div class="to-choose"></div></fieldset>
          <label>${tr('Picture size')}<select name="size"><option>320x240</option><option>640x360</option><option>640x480</option></select></label>
          <label>${tr('Pictures per second')}<input name="fps" type="number" min="1" max="60" value="10" required></label>
          <label>${tr('Task for pieces without one')}<input name="task" maxlength="500"></label>
          <label class="check"><input type="checkbox" name="failures">${tr('Also failures')}</label>
          <label class="check"><input type="checkbox" name="unseen">${tr('Also pieces nobody has seen')}</label>
          <p class="muted">${tr('Actions are the commands that were sent.')}<br>${tr('Object detection data is exported from the labeler: data-studio label')}</p>
          <p class="said" role="status"></p>
          <footer><button type="button" class="close">${tr('Close')}</button><button type="submit" class="primary">${tr('Export')}</button></footer>
        </form></dialog>`;
    }

    async open(name: string, cameras: string[], rows: RecordingRow[]) {
      this.name = name;
      this.rows = rows;
      this.choose(cameras);
      this.said.textContent = '';
      this.dialog.showModal();
      const state = await get<ExportState>('/api/export');
      (this.form.elements.namedItem('name') as HTMLInputElement).value = state.next;
      this.follow(state.running ? state : { ...state, done: false, error: undefined });
    }

    @replaceChildren('.to-choose')
    private choose(cameras: string[]) {
      return cameras.map((topic, i) => el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'camera', value: topic, defaultChecked: i === 0 }), topic));
    }

    private follow(state: ExportState) {
      this.go.disabled = state.running || !state.ready;
      if (!state.ready) this.said.textContent = tr('Exports are off: start data-studio with --lerobot-python');
      else if (state.running) { this.said.textContent = `${tr('Exporting …')} ${state.line ?? ''}`; this.later(); }
      else if (state.error) this.said.textContent = tr(state.error);
      else if (state.done) this.said.textContent = tr('Done: {0}', `${state.out} (${state.line})`);
    }

    private later() { setTimeout(async () => this.follow(await get<ExportState>('/api/export')), 700); }

    @eventSubmitDelegateLight('form', { preventDefault: true })
    async onSubmit() {
      const data = new FormData(this.form), [width, height] = String(data.get('size')).split('x').map(Number);
      const recordings = data.get('which') === 'this' ? [this.name] : this.rows.filter((row) => row.episodes).map((row) => row.name);
      this.go.disabled = true;
      try {
        const plan = await post<{ episodes: Record<string, number> }>('/api/export', {
          recordings, name: data.get('name'), cameras: data.getAll('camera'), width, height, fps: Number(data.get('fps')), task: data.get('task'),
          failures: data.has('failures'), unseen: data.has('unseen'),
        });
        const counts = Object.entries(plan.episodes);
        this.said.textContent = tr('{0} pieces from {1} recordings: {2}', counts.reduce((sum, [, n]) => sum + n, 0), recordings.length, counts.map(([split, n]) => `${split} ${n}`).join(' · '));
        this.later();
      } catch (error) {
        this.said.textContent = tr((error as Error).message);
        this.go.disabled = false;
      }
    }

    @eventClickDelegateLight('.close')
    onClose() { this.dialog.close(); }
  }

  return tagName;
};
