// <piece-panel>: what is known about the picked piece. Says 'judge' { result } and 'task' { task }.
import { elementDefine, emitCustomEvent, eventChangeDelegateLight, eventClickDelegateLight, onConnectedBodyLight, query } from '@dooboostore/simple-web-component';
import type { Episode } from './cuts.ts';
import { clock, tr } from './text.ts';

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
      const fact = (name: string, label: string) => `<dt>${tr(label)}</dt><dd data-fact="${name}"></dd>`;
      return `
        <h2></h2>
        <div class="body">
          <div class="judge" role="group">
            <button type="button" data-result="success">${tr('Success')}</button>
            <button type="button" data-result="failure">${tr('Failure')}</button>
            <button type="button" data-result="">${tr('Not seen')}</button>
          </div>
          <label>${tr('Task')}<input maxlength="500" autocomplete="off" placeholder="${tr('e.g. pick up the can')}"></label>
          <dl>${fact('start', 'Start')}${fact('end', 'End')}${fact('length', 'Length')}${fact('cut_by', 'Cut by')}</dl>
        </div>`;
    }

    show(episode: Episode | undefined, index: number, from: number) {
      this.classList.toggle('empty', !episode);
      this.heading.textContent = episode ? tr('Piece {0}', index + 1) : tr('No piece here');
      if (!episode) return;
      const result = episode.reviewed ? episode.result ?? '' : '';
      this.querySelectorAll<HTMLElement>('[data-result]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.result === result)));
      this.task.value = episode.task;
      const facts: Record<string, string> = {
        start: clock(episode.start - from), end: clock(episode.end - from), length: tr('{0} s', (episode.end - episode.start).toFixed(1)), cut_by: tr(episode.cut_by),
      };
      this.querySelectorAll<HTMLElement>('[data-fact]').forEach((node) => { node.textContent = facts[node.dataset.fact!]; });
    }

    finish() { if (w.document.activeElement === this.task) this.task.blur(); }

    @eventClickDelegateLight('[data-result]')
    @emitCustomEvent('judge')
    onJudge(event: Event) { return { result: (event.target as HTMLElement).dataset.result || null }; }

    @eventChangeDelegateLight('input')
    @emitCustomEvent('task')
    onTask() { return { task: this.task.value }; }
  }

  return tagName;
};
