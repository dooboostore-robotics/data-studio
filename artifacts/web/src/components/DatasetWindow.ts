// <dataset-window>: the reviewed pictures → a train / val / test dataset. Says 'said' { text, kind }
import { elementDefine, emitCustomEvent, eventClickDelegateLight, onConnectedBodyLight, query, replaceChildren } from '@dooboostore/simple-web-component';
import { get, post } from '../utils/api.ts';
import type { Kind } from '../utils/box_edit.ts';
import { el } from '../utils/el.ts';
import { tr } from '../utils/i18n.ts';
import { t, tText, type Said } from './shared.ts';

interface Row { name: string; path: string; done: number; labeled: number }
interface Made { out: string; counts: Record<'train' | 'val' | 'test', number>; classes: Record<string, number>; command?: string }

export interface DatasetWindow extends HTMLElement { open(root: string, session?: string): Promise<void> }

export default (w: Window & typeof globalThis) => {
  const tagName = 'dataset-window';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class DatasetWindowImpl extends w.HTMLElement implements DatasetWindow {
    @query('dialog') private dialog!: HTMLDialogElement;
    @query('#exportName') private name!: HTMLInputElement;
    @query('#exportAuto') private drafts!: HTMLInputElement;
    @query('#exportResult') private result!: HTMLElement;
    @query('#exportGo') private goButton!: HTMLButtonElement;
    @query('#exportCopy') private copyButton!: HTMLButtonElement;
    private root = '';
    private command = '';

    @onConnectedBodyLight
    render() {
      return `
        <dialog id="exportDlg">
          <h3>${t('data-studio.common.export_dataset')}</h3>
          <div class="meta">${t('data-studio.dataset_window.exports_reviewed_green_images_to', '<code><span class="out-root">…</span>/&lt;name&gt;/{train,val,test}</code>')}</div>
          <div id="exportSessions"></div>
          <label><input id="exportAuto" type="checkbox"> ${t('data-studio.dataset_window.include_unreviewed_auto_copied_as')} <span class="meta">${t('data-studio.dataset_window.unchecked_labels_get_mixed_in')}</span></label>
          <label>${t('data-studio.common.name')} <input id="exportName" type="text" size="14"></label>
          <div id="exportResult" class="meta"></div>
          <div class="row"><button type="button" id="exportGo" class="primary">${t('data-studio.common.export')}</button> <button type="button" id="exportCopy" hidden>${t('data-studio.dataset_window.copy_training_command')}</button> <button type="button" id="exportClose">${t('data-studio.common.close')}</button></div>
        </dialog>`;
    }

    async open(root: string, session?: string) {
      this.root = root;
      const { sessions, next, out_root } = await get<{ sessions: Row[]; next: string; out_root: string }>('/api/export-info', { root });
      this.choose(sessions, session);
      this.name.value = next;
      this.querySelectorAll('.out-root').forEach((node) => { node.textContent = out_root; });
      this.result.textContent = tr('data-studio.dataset_window.output', `${out_root}/<name>`);
      this.copyButton.hidden = true;
      this.dialog.showModal();
    }

    @replaceChildren('#exportSessions')
    private choose(sessions: Row[], open?: string) {
      return sessions.map(({ name, path, done, labeled }) => el('label', {},
        el('input', { type: 'checkbox', value: path, checked: done > 0 && (!open || path === open), disabled: labeled === 0 }), ` ${tr('data-studio.dataset_window.reviewed_labeled', name, done, labeled)}`));
    }

    @eventClickDelegateLight('#exportGo')
    async onGo() {
      const sessions = [...this.querySelectorAll<HTMLInputElement>('#exportSessions input:checked')].map(({ value }) => value);
      if (!sessions.length) { this.result.textContent = tr('data-studio.dataset_window.pick_at_least_one_session'); return; }
      this.goButton.disabled = true;
      try {
        const { out, counts, classes, command = '' } = await post<Made>('/api/export', { root: this.root, sessions, name: this.name.value.trim(), include_auto: this.drafts.checked });
        const perClass = Object.entries(classes).sort((a, b) => b[1] - a[1]).map(([name, n]) => `\n  ${name} ${n}`).join('');
        this.command = command; // '' when the server has none
        this.result.textContent = [tr('data-studio.common.done', out), tr('data-studio.dataset_window.train_val_test_images', counts.train, counts.val, counts.test), tr('data-studio.dataset_window.boxes_per_class') + perClass, ...(command ? ['', tr('data-studio.dataset_window.training_terminal'), command] : [])].join('\n');
        this.copyButton.hidden = !command;
      } catch (error) { this.result.textContent = tr('data-studio.common.failed', (error as Error).message); }
      finally { this.goButton.disabled = false; }
    }

    @eventClickDelegateLight('#exportCopy')
    async onCopy() {
      try {
        await w.navigator.clipboard.writeText(this.command);
        this.say(tText('data-studio.dataset_window.copied_the_training_command'), 'good');
      } catch { this.say(tText('data-studio.dataset_window.copy_failed_select_it_and'), ''); }
    }

    @emitCustomEvent('said')
    private say(text: Said, kind: Kind) { return { text, kind }; }

    @eventClickDelegateLight('#exportClose')
    onClose() { this.dialog.close(); }
  }

  return tagName;
};
