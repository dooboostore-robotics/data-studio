// <import-window>: copies a session from the folder of sources into the working root. Says 'imported' { path, name } and 'said' { text, kind }
import { elementDefine, emitCustomEvent, eventChangeDelegateLight, eventClickDelegateLight, onConnectedBodyLight, query } from '@dooboostore/simple-web-component';
import { get, post } from '../utils/api.ts';
import type { Kind } from '../utils/box_edit.ts';
import { tr } from '../utils/i18n.ts';
import { t, tText, type Said } from './shared.ts';

export interface Session { name: string; path: string; images: number; labels: number }
export interface ImportWindow extends HTMLElement { open(root: string, taken: string[]): Promise<void> }

export default (w: Window & typeof globalThis) => {
  const tagName = 'import-window';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class ImportWindowImpl extends w.HTMLElement implements ImportWindow {
    @query('dialog') private dialog!: HTMLDialogElement;
    @query('#importSrc') private source!: HTMLSelectElement;
    @query('#importName') private name!: HTMLInputElement;
    @query('#importResult') private result!: HTMLElement;
    @query('#importGo') private goButton!: HTMLButtonElement;
    private root = '';
    private sessions: Session[] = [];

    @onConnectedBodyLight
    render() {
      return `
        <dialog id="importDlg">
          <h3>${t('data-studio.import_window.import_a_session')}</h3>
          <div class="meta">${t('data-studio.import_window.copies_a_source_session_folder', '<code>&lt;name&gt;</code>')}</div>
          <label>${t('data-studio.import_window.source')} <select id="importSrc" style="width:100%"></select></label>
          <label>${t('data-studio.common.name')} <input id="importName" type="text" size="30"></label>
          <div id="importResult" class="meta"></div>
          <div class="row"><button type="button" id="importGo" class="primary">${t('data-studio.common.import')}</button> <button type="button" id="importClose">${t('data-studio.common.close')}</button></div>
        </dialog>`;
    }

    async open(root: string, taken: string[]) {
      this.root = root;
      const from = await get<{ root: string; sessions: Session[] }>('/api/importable', { root });
      this.sessions = from.sessions;
      this.source.replaceChildren(...from.sessions.map(({ name, path, images, labels }) => new w.Option(tr('data-studio.import_window.images_labels', name, images, labels) + (taken.includes(name) ? ` · ${tr('data-studio.import_window.already_imported')}` : ''), path)));
      this.result.textContent = from.sessions.length ? '' : tr('data-studio.import_window.no_sessions_in', from.root);
      this.goButton.disabled = !from.sessions.length;
      this.onSource();
      this.dialog.showModal();
    }

    @eventChangeDelegateLight('#importSrc')
    onSource() { this.name.value = this.sessions[this.source.selectedIndex]?.name ?? ''; }

    @eventClickDelegateLight('#importGo')
    async onGo() {
      this.goButton.disabled = true;
      try {
        const made = await post<{ path: string; name: string }>('/api/import', { root: this.root, source: this.source.value, name: this.name.value.trim() });
        this.dialog.close();
        this.imported(made.path, made.name);
      } catch (error) {
        const { message } = error as Error;
        this.result.textContent = tr('data-studio.common.failed', message);
        this.say(tText('data-studio.import_window.import_failed', message), 'error'); // the small text in the window is easy to miss
      } finally { this.goButton.disabled = false; }
    }

    @emitCustomEvent('imported')
    private imported(path: string, name: string) { return { path, name }; }
    @emitCustomEvent('said')
    private say(text: Said, kind: Kind) { return { text, kind }; }

    @eventClickDelegateLight('#importClose')
    onClose() { this.dialog.close(); }
  }

  return tagName;
};
