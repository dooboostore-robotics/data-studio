// <piece-panel>: what is known about the picked piece. Says 'judge' { result } and 'task' { task }.
import { elementDefine, emitCustomEvent, eventChangeDelegateLight, eventClickDelegateLight, matchedElement, onConnectedBodyLight, query, subscribeSwcAppMessageBehaviorConnectedDone } from '@dooboostore/simple-web-component';
import { LANG_CHANGED } from '../StudioAppBody.ts';
import type { Episode } from '../utils/cuts.ts';
import { clock } from '../utils/clock.ts';
import { tr } from '../utils/i18n.ts';
import { put, t } from './shared.ts';

export interface PiecePanel extends HTMLElement {
  show(episode: Episode | undefined, index: number, from: number): void;
  /** says what was typed so far, as if the person had left the field */
  finish(): void;
}

export default (w: Window & typeof globalThis) => {
  const tagName = 'piece-panel';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class PiecePanelImpl extends w.HTMLElement implements PiecePanel {
    @query('h2') private heading!: HTMLElement;
    @query('input') private task!: HTMLInputElement;

    @onConnectedBodyLight
    render() {
      const fact = (name: string, label: string) => `<dt>${label}</dt><dd data-fact="${name}"></dd>`;
      return `
        <h2></h2>
        <div class="body">
          <div class="judge" role="group">
            <button type="button" data-result="success">${t('data-studio.common.success')}</button>
            <button type="button" data-result="failure">${t('data-studio.common.failure')}</button>
            <button type="button" data-result="">${t('data-studio.common.not_seen')}</button>
          </div>
          <label>${t('data-studio.piece_panel.task')}<input maxlength="500" autocomplete="off"></label>
          <dl>${fact('start', t('data-studio.piece_panel.start'))}${fact('end', t('data-studio.piece_panel.end'))}${fact('length', t('data-studio.piece_panel.length'))}${fact('cut_by', t('data-studio.piece_panel.cut_by'))}</dl>
        </div>`;
    }

    @subscribeSwcAppMessageBehaviorConnectedDone(LANG_CHANGED)
    renderLang() { put(this, 'placeholder', { input: tr('data-studio.piece_panel.e_g_pick_up_the') }); }

    show(episode: Episode | undefined, index: number, from: number) {
      this.classList.toggle('empty', !episode);
      this.heading.textContent = episode ? tr('data-studio.piece_panel.piece', index + 1) : tr('data-studio.piece_panel.no_piece_here');
      if (!episode) return;
      const result = episode.reviewed ? episode.result ?? '' : '';
      this.querySelectorAll<HTMLElement>('[data-result]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.result === result)));
      this.task.value = episode.task;
      const cutBy: Record<string, string> = { gripper: tr('data-studio.piece_panel.gripper'), person: tr('data-studio.piece_panel.person'), whole: tr('data-studio.piece_panel.whole') };
      const facts: Record<string, string> = {
        start: clock(episode.start - from), end: clock(episode.end - from), length: tr('data-studio.piece_panel.s', (episode.end - episode.start).toFixed(1)), cut_by: cutBy[episode.cut_by] ?? episode.cut_by,
      };
      this.querySelectorAll<HTMLElement>('[data-fact]').forEach((node) => { node.textContent = facts[node.dataset.fact!]; });
    }

    finish() { if (w.document.activeElement === this.task) this.task.blur(); }

    @eventClickDelegateLight('[data-result]')
    @emitCustomEvent('judge')
    onJudge(@matchedElement button: HTMLElement) { return { result: button.dataset.result || null }; }

    @eventChangeDelegateLight('input')
    @emitCustomEvent('task')
    onTask() { return { task: this.task.value }; }
  }

  return tagName;
};
