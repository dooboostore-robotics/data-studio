// <data-studio>: the editor page, for recordings (/editor). Holds what is open and what was cut; the parts only show it and say what the person did.
import { elementDefine, event, eventClickDelegateLight, eventWindow, matchedElement, onConnectedAfter, onConnectedBodyLight, query, subscribeSwcAppMessageBehaviorConnectedDone, type SwcAppInterface } from '@dooboostore/simple-web-component';
import { LANG_CHANGED } from '../StudioAppBody.ts';
import { get, inTheLanguage, link, post, Refused, type Recording, type RecordingRow } from '../utils/api.ts';
import type { CameraView } from '../components/CameraView.ts';
import { fits, isCommand, isGripper, isJoint, isMeasured, isVelocity, lastAt, ofTheRobot, resize, split, suggest, trim, type Episode, type Line } from '../utils/cuts.ts';
import type { ExportWindow } from '../components/ExportWindow.ts';
import { el } from '../utils/el.ts';
import type { PickList } from '@dooboostore/simple-web-component-library/PickList';
import type { TimeLine, TimeLineChange, TimeLineRect, TimeLineSpan } from '@dooboostore/simple-web-component-library/TimeLine';
import type { PiecePanel } from '../components/PiecePanel.ts';
import { GlobalStyle } from '../styles/GlobalStyle.ts';
import { clock } from '../utils/clock.ts';
import { tr } from '../utils/i18n.ts';
import { put, show, t as inAll, tText, type Said } from '../components/shared.ts';

const COLORS = ['#6aa9ff', '#f0b440', '#54d18c', '#ff7ac0'];
const SPEEDS = [0.25, 0.5, 1, 2, 4];

export default (w: Window & typeof globalThis) => {
  const tagName = 'data-studio';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class DataStudio extends w.HTMLElement {
    @query('pick-list') private list!: PickList;
    @query('camera-view') private view!: CameraView;
    @query('time-line') private line!: TimeLine;
    @query('piece-panel') private panel!: PiecePanel;
    @query('export-window') private exportWindow!: ExportWindow;
    @query('#clock') private clockText!: HTMLElement;
    @query('#values') private values!: HTMLElement;
    @query('#said') private said!: HTMLElement;
    @query('#play') private playButton!: HTMLButtonElement;
    @query('#speed') private speedButton!: HTMLButtonElement;
    @query('#edit') private editButton!: HTMLButtonElement;

    private rows: RecordingRow[] = [];
    private name = '';
    private recording?: Recording;
    private lines: Line[] = [];
    private strip: HTMLImageElement[] = [];
    private numbers: [HTMLElement, Line][] = [];
    private episodes: Episode[] = [];
    private undone: Episode[][] = [];
    private done: Episode[][] = [];
    private t = 0;
    private playing = false;
    private speed = 1;
    private last = 0;
    private frame = 0;
    private revision = '';
    private dirty = false;
    private saving = false;
    private timer = 0;
    /** what is chosen lives in the address: ?name=<recording>&t=<seconds>&lang=ko (the piece is the one at t). Never a secret */
    private get router() { return (w.document.body as unknown as SwcAppInterface).router!; }

    @onConnectedBodyLight
    render() {
      const action = (name: string, text: string, keys: string) => `<button type="button" data-do="${name}">${text} <kbd>${keys}</kbd></button>`;
      return `
        <style>${GlobalStyle}</style>
        <header>
          <a class="home" href="/">data-<span>studio</span></a>
          <span id="said" role="status"></span>
          <language-select></language-select>
          <button type="button" data-do="export" disabled>${inAll('data-studio.common.export')}</button>
        </header>
        <main>
          <nav><details open><summary>${inAll('data-studio.common.recordings')}</summary><pick-list></pick-list></details></nav>
          <section class="stage"><camera-view></camera-view><div id="values"></div></section>
          <aside><piece-panel></piece-panel></aside>
        </main>
        <footer>
          <div class="bar">
            <button type="button" data-do="previous">⏮</button>
            <button type="button" data-do="play" id="play" class="primary"></button>
            <button type="button" data-do="next">⏭</button>
            <output id="clock"></output>
            <button type="button" data-do="speed" id="speed"></button>
            <span class="space"></span>
            <button type="button" data-do="edit" id="edit" aria-expanded="false" aria-controls="cutting">${inAll('data-studio.editor_page.edit')}</button>
            <div id="cutting">${action('cut', inAll('data-studio.editor_page.cut_here'), 'B')}${action('start', inAll('data-studio.editor_page.start_here'), 'I')}${action('end', inAll('data-studio.editor_page.end_here'), 'O')}${action('trim', inAll('data-studio.editor_page.trim_standing_still'), 'T')}${action('drop', inAll('data-studio.editor_page.drop'), 'Del')}${action('undo', inAll('data-studio.editor_page.undo'), 'Ctrl+Z')}</div>
            <button type="button" data-do="closer">＋</button>
            <button type="button" data-do="wider">－</button>
          </div>
          <time-line step="0.1"></time-line>
        </footer>
        <export-window></export-window>`;
    }

    @subscribeSwcAppMessageBehaviorConnectedDone(LANG_CHANGED)
    renderLang() {
      put(this, 'ariaLabel', {
        '[data-do=previous]': tr('data-studio.editor_page.previous_piece'), '[data-do=next]': tr('data-studio.editor_page.next_piece'), '#speed': tr('data-studio.editor_page.speed'), '[data-do=closer]': tr('data-studio.editor_page.closer'), '[data-do=wider]': tr('data-studio.editor_page.wider'), 'time-line': tr('data-studio.editor_page.time'),
      });
      this.line.states = {
        success: { label: tr('data-studio.common.success'), color: '#1f6b43' }, failure: { label: tr('data-studio.common.failure'), color: '#7d2b31' }, unseen: { label: tr('data-studio.common.not_seen'), color: '#323c4d' },
      };
      this.showList();
      if (!this.recording) return;
      this.showNumbers();
      this.showLine();
      this.showPanel();
      this.goto(this.t);
    }

    @onConnectedAfter
    async ready() {
      this.classList.add('closed');
      this.showButtons();
      this.view.addEventListener('trouble', (e) => this.say(inTheLanguage((e as CustomEvent<Error>).detail.message), true));
      this.line.formatTick = (v, step = 0.1) => clock(v - (this.recording?.start ?? 0), step < 1 ? 1 : 0);
      this.line.tickSteps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
      this.line.renderSpan = (ctx, span, rect) => this.draw(ctx, span, rect);
      this.line.canChange = ({ id, start, end }) => fits(this.episodes, Number(id), start, end);
      this.say(tText('data-studio.editor_page.opening_the_recording'));
      try {
        await this.refreshList();
        const address = this.router.getSearchParams(), asked = address.get('name'), name = this.rows.some((r) => r.name === asked) ? asked : this.rows[0]?.name;
        if (name) await this.open(name, Number(address.get('t')) || 0);
        else this.say(tText('data-studio.editor_page.no_recordings_in_the_folder'));
      } catch (error) { this.say(inTheLanguage((error as Error).message), true); }
    }

    private async refreshList() {
      this.rows = (await get<{ recordings: RecordingRow[] }>('/api/recordings')).recordings;
      this.showList();
    }

    private showList() {
      this.list.items = this.rows.map((row) => ({
        id: row.name, label: row.name.replace(/\.mcap$/, ''),
        note: row.error ?? [clock(row.seconds ?? 0, 0), row.episodes ? tr('data-studio.editor_page.pieces_seen', row.episodes, row.reviewed) : tr('data-studio.editor_page.not_cut')].join(' · '),
      }));
    }

    private say(text: Said, trouble = false) { show(this.said, text); this.said.classList.toggle('trouble', trouble); }

    // ── opening ──
    @event('pick-list', 'pick')
    async onPick(e: CustomEvent<{ id: string }>) {
      this.panel.finish();
      if (e.detail.id === this.name || (this.dirty && !(await this.save()))) return;
      try { await this.open(e.detail.id, 0); } catch (error) { this.say(inTheLanguage((error as Error).message), true); }
    }

    private async open(name: string, seconds: number) {
      this.stop();
      this.list.value = this.name = name;
      this.say(tText('data-studio.editor_page.opening_the_recording'));
      const recording = await get<Recording>('/api/recording', { name });
      if (this.name !== name) return; // another one was picked meanwhile
      this.recording = recording;
      this.revision = recording.revision;
      this.lines = ofTheRobot(recording.lines);
      this.episodes = recording.revision ? recording.episodes : suggest(this.lines, recording.start, recording.end);
      this.done = [];
      this.undone = [];
      this.dirty = false;
      this.classList.remove('closed');
      this.querySelector<HTMLButtonElement>('[data-do=export]')!.disabled = false;
      if (w.matchMedia('(max-width: 820px)').matches) this.querySelector('details')!.open = false;
      this.view.open(name, recording);
      this.loadStrip();
      this.showNumbers();
      this.line.max = Math.max(recording.end, this.line.max); // min never passes max on the way
      this.line.min = recording.start;
      this.line.max = recording.end;
      this.showLine();
      this.say(tText('data-studio.editor_page.the_recording_is_not_changed'));
      this.goto(recording.start + seconds);
      this.showPanel();
    }

    // ── the head: this runs for every picture while playing, so it only sets texts and values ──
    private goto(t: number) {
      const { recording } = this;
      if (!recording) return;
      this.panel.finish(); // a text still being typed belongs to the piece we leave
      this.t = Math.min(recording.end, Math.max(recording.start, t));
      this.line.value = this.t;
      this.clockText.textContent = `${clock(this.t - recording.start)} / ${clock(recording.end - recording.start)}`;
      if (this.line.selected !== String(this.index())) { this.line.selected = String(this.index()); this.showPanel(); }
      for (const [node, line] of this.numbers) node.textContent = this.valueAt(line);
      if (this.playing) return;
      this.router.replaceUpsertSearchParam({ name: [this.name], t: [(this.t - recording.start).toFixed(2)] });
      this.drawView();
    }

    private drawView() {
      w.cancelAnimationFrame(this.frame);
      if (!this.view.show(this.t, false)) this.frame = w.requestAnimationFrame(() => this.drawView());
    }

    private tick = (now: number) => {
      if (!this.playing || !this.recording) return;
      this.frame = w.requestAnimationFrame(this.tick);
      const passed = Math.min(0.1, (now - this.last) / 1000) * this.speed;
      this.last = now;
      if (!this.view.show(this.t, true)) return; // wait for the pictures
      this.goto(this.t + passed);
      if (this.t >= this.recording.end) this.stop();
    };

    private play() {
      if (this.t >= this.recording!.end) this.goto(this.recording!.start);
      w.cancelAnimationFrame(this.frame);
      this.playing = true;
      this.last = w.performance.now();
      this.frame = w.requestAnimationFrame(this.tick);
      this.showButtons();
    }

    private stop() {
      if (!this.playing) return;
      this.playing = false;
      this.showButtons();
      this.goto(this.t);
    }

    private showButtons() {
      this.playButton.replaceChildren(...(this.playing ? ['⏸ ', ...tText('data-studio.editor_page.pause')] : ['▶ ', ...tText('data-studio.editor_page.play')]));
      this.speedButton.textContent = `${this.speed}×`;
    }

    @event('time-line', 'input')
    onHead(e: CustomEvent<{ value: number }>) { this.stop(); this.goto(e.detail.value); }

    // ── pieces ──
    /** the piece at the head, or -1 */
    private index() { return this.episodes.findIndex((e) => this.t >= e.start - 1e-6 && this.t < e.end - 1e-6); }

    private change(next: Episode[]) {
      if (next === this.episodes || !this.recording) return;
      this.done.push(this.episodes);
      this.undone = [];
      this.set(next);
    }

    private set(next: Episode[]) {
      this.episodes = next;
      this.showLine();
      this.line.selected = String(this.index());
      this.showPanel();
      this.dirty = true;
      this.say(tText('data-studio.editor_page.saving'));
      w.clearTimeout(this.timer);
      this.timer = w.setTimeout(() => this.save(), 400);
    }

    private back(from: Episode[][], to: Episode[][]) {
      const before = from.pop();
      if (!before) return;
      to.push(this.episodes);
      this.set(before);
    }

    private async save(): Promise<boolean> {
      w.clearTimeout(this.timer);
      if (this.saving) { await new Promise((ok) => w.setTimeout(ok, 100)); return this.dirty ? this.save() : true; }
      const { name, episodes } = this;
      this.saving = true;
      this.dirty = false;
      try {
        const { revision } = await post<{ revision: string }>('/api/episodes', { name, episodes, revision: this.revision }, true);
        if (this.name !== name) return true; // another recording is open by now
        this.revision = revision;
        if (!this.dirty) this.say(tText('data-studio.editor_page.saved'));
        void this.refreshList();
        return true;
      } catch (error) {
        if (error instanceof Refused && error.status === 409) {
          await this.open(name, this.t - this.recording!.start);
          this.say(tText('data-studio.editor_page.changed_in_another_window_showing'), true);
        } else { this.dirty = true; this.say(tText('data-studio.editor_page.not_saved', (error as Error).message), true); }
        return false;
      } finally { this.saving = false; }
    }

    @eventWindow('pagehide')
    onLeave() { if (this.dirty) void post('/api/episodes', { name: this.name, episodes: this.episodes, revision: this.revision }, true); }

    @event('time-line', 'span-change')
    onResize(e: CustomEvent<TimeLineChange>) { this.change(resize(this.episodes, Number(e.detail.id), e.detail.start, e.detail.end)); }

    @event('piece-panel', 'judge')
    onJudge(e: CustomEvent<{ result: Episode['result'] }>) { this.edit({ result: e.detail.result, reviewed: e.detail.result !== null }); }

    @event('piece-panel', 'focusin')
    onTyping(e: FocusEvent) { if ((e.target as Element).matches('input')) this.stop(); }

    @event('piece-panel', 'task')
    onTask(e: CustomEvent<{ task: string }>) { this.edit({ task: e.detail.task }); }

    private edit(values: Partial<Episode>) {
      const at = this.index();
      if (at >= 0) this.change(this.episodes.map((e, i) => (i === at ? { ...e, ...values } : e)));
    }

    private judge(result: 'success' | 'failure') { this.edit({ result, reviewed: true }); this.jump(1); }

    /** to the start of the next (1) or of this / the previous (-1) piece */
    private jump(direction: number) {
      const starts = this.episodes.map((e) => e.start);
      const to = direction > 0 ? starts.find((s) => s > this.t + 1e-6) : starts.findLast((s) => s < this.t - 0.5);
      if (to !== undefined) this.goto(to);
    }

    @eventClickDelegateLight('[data-do]')
    onDo(@matchedElement button: HTMLElement) { this.do(button.dataset.do!); }

    private do(name: string) {
      const { recording, episodes, t } = this;
      if (!recording) return;
      const at = this.index(), piece = episodes[at];
      const faster = (by: number) => { this.speed = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, SPEEDS.indexOf(this.speed) + by))]; this.showButtons(); };
      const actions: Record<string, () => void> = {
        play: () => (this.playing ? this.stop() : this.play()),
        speed: () => (this.speed === SPEEDS.at(-1) ? faster(-SPEEDS.length) : faster(1)),
        faster: () => faster(1),
        slower: () => faster(-1),
        previous: () => this.jump(-1),
        next: () => this.jump(1),
        cut: () => this.change(split(episodes, t, recording.start, recording.end)),
        start: () => { const i = piece ? at : episodes.findIndex((p) => p.start > t); if (i >= 0) this.change(resize(episodes, i, t, episodes[i].end)); },
        end: () => { const i = piece ? at : episodes.findLastIndex((p) => p.end <= t); if (i >= 0) this.change(resize(episodes, i, episodes[i].start, t)); },
        trim: () => { const next = piece && trim(piece, this.lines); if (next !== piece) this.change(episodes.map((p) => (p === piece ? next : p))); },
        drop: () => { if (piece) this.change(episodes.filter((p) => p !== piece)); },
        undo: () => this.back(this.done, this.undone),
        redo: () => this.back(this.undone, this.done),
        edit: () => this.editButton.setAttribute('aria-expanded', String(this.editButton.getAttribute('aria-expanded') === 'false')),
        closer: () => this.line.zoom(2),
        wider: () => this.line.zoom(0.5),
        export: () => void this.export(),
      };
      actions[name]?.();
    }

    private async export() {
      this.stop();
      if (this.dirty && !(await this.save())) return;
      await this.refreshList();
      await this.exportWindow.open(this.name, this.recording!.cameras, this.rows);
    }

    @eventWindow('keydown', { capture: true })
    onKey(e: KeyboardEvent) {
      const target = e.composedPath()[0] as HTMLElement;
      if (e.key === 'Enter' && this.panel.contains(target) && !e.isComposing) this.panel.finish();
      if (!this.recording || target.matches?.('input, select, textarea') || this.querySelector('dialog[open]')) return;
      const key = e.key.length === 1 ? e.code.replace(/^Key/, '').toLowerCase() : e.key; // the key itself, also with the Korean keyboard on
      const known: Record<string, () => void> = e.ctrlKey || e.metaKey
        ? { z: () => this.do(e.shiftKey ? 'redo' : 'undo'), y: () => this.do('redo') }
        : {
          space: () => this.do('play'), b: () => this.do('cut'), i: () => this.do('start'), o: () => this.do('end'), t: () => this.do('trim'),
          Delete: () => this.do('drop'), Backspace: () => this.do('drop'), Enter: () => this.judge('success'), n: () => this.judge('failure'),
          ArrowUp: () => this.do('faster'), ArrowDown: () => this.do('slower'),
          ArrowLeft: () => void this.step(-1, e.shiftKey), ArrowRight: () => void this.step(1, e.shiftKey),
        };
      const onButton = target.matches?.('button, summary') && target.matches(':focus-visible'); // reached with Tab: Enter and Space press it
      if (!known[key] || (onButton && (key === 'Enter' || key === 'space'))) return;
      e.preventDefault();
      e.stopPropagation();
      known[key]();
    }

    private async step(direction: number, far: boolean) {
      this.stop();
      if (far) return this.goto(this.t + 5 * direction);
      const from = this.t, to = await this.view.next(from, direction);
      if (this.t === from) this.goto(to ?? from + direction * 0.1); // no picture there: a tenth of a second
    }

    // ── showing ──
    private showPanel() { const at = this.index(); this.panel.show(this.episodes[at], at, this.recording!.start); }

    private showNumbers() {
      const place = (l: Line) => (isJoint(l) && isMeasured(l) ? 1 : isGripper(l) && isMeasured(l) ? 2 : isGripper(l) && isCommand(l) ? 3 : isVelocity(l) ? 4 : 0);
      const label = (l: Line) => (isJoint(l) ? l.field : isGripper(l) ? `${tr('data-studio.editor_page.gripper')} · ${isCommand(l) ? tr('data-studio.editor_page.command') : tr('data-studio.editor_page.measured')}` : `${tr('data-studio.editor_page.wheels')} · ${l.field === 'linear.x' ? tr('data-studio.editor_page.forward') : tr('data-studio.editor_page.turn')}`);
      this.numbers = this.lines.filter(place).sort((a, b) => place(a) - place(b)).map((line) => [el('b'), line]);
      this.values.replaceChildren(...this.numbers.map(([node, line]) => el('div', {}, el('span', { textContent: label(line) }), node)));
    }

    private valueAt(line: Line) {
      const at = lastAt(line.t, this.t);
      if (at < 0) return '–';
      const v = Math.abs(line.v[at]) < 0.00005 ? 0 : line.v[at]; // no -0.00
      return isGripper(line) ? `${(v * 1000).toFixed(1)} mm` : `${v.toFixed(2)} ${isJoint(line) ? 'rad' : line.field === 'linear.x' ? 'm/s' : 'rad/s'}`;
    }

    /** the camera of the strip */
    private get camera() { const { cameras, strip } = this.recording!; return cameras.find((topic) => strip[topic]?.length); }

    private loadStrip() {
      const { camera, name } = this, { cameras, strip } = this.recording!;
      this.strip = (camera ? strip[camera] : []).map((_, index) => {
        const image = new w.Image();
        image.onload = () => this.line.redraw();
        image.src = link('/api/small', { name, camera: cameras.indexOf(camera!), index });
        return image;
      });
    }

    private showLine() {
      const { start, end } = this.recording!, { camera } = this;
      const has = (test: (l: Line) => boolean) => this.lines.some(test);
      const drawn = [
        ...(camera ? [{ id: 'camera', label: tr('data-studio.common.camera'), note: camera, height: 64 }] : []),
        ...(has(isJoint) ? [{ id: 'joints', label: tr('data-studio.editor_page.joints'), note: 'joint1–4 (rad)', height: 60 }] : []),
        ...(has(isGripper) ? [{ id: 'gripper', label: tr('data-studio.editor_page.gripper'), note: tr('data-studio.editor_page.dashed_command'), height: 44 }] : []),
        ...(has(isVelocity) ? [{ id: 'wheels', label: tr('data-studio.editor_page.wheels'), note: 'm/s · rad/s', height: 36 }] : []),
      ];
      this.line.tracks = [{ id: 'pieces', label: tr('data-studio.editor_page.pieces'), note: tr('data-studio.editor_page.episodes'), height: 42 }, ...drawn];
      this.line.spans = [
        ...this.episodes.map((e, i) => ({ id: String(i), track: 'pieces', start: e.start, end: e.end, label: `${i + 1} ${e.task}`.trim(), state: (e.reviewed && e.result) || 'unseen' })),
        ...drawn.map(({ id }) => ({ id, track: id, start, end, fixed: true })),
      ];
    }

    private draw(ctx: CanvasRenderingContext2D, span: TimeLineSpan, rect: TimeLineRect): boolean {
      if (span.track === 'pieces') return false;
      if (span.track === 'camera') this.drawStrip(ctx, rect);
      else {
        const shown = { joints: (l: Line) => isJoint(l) && isMeasured(l), gripper: (l: Line) => isGripper(l) && (isMeasured(l) || isCommand(l)), wheels: isVelocity }[span.track]!;
        this.drawLines(ctx, rect, this.lines.filter(shown));
      }
      return true;
    }

    private drawStrip(ctx: CanvasRenderingContext2D, rect: TimeLineRect) {
      const { start, end, strip } = this.recording!;
      const times = strip[this.camera!], shape = this.strip.find((i) => i.naturalWidth);
      if (!shape) return;
      const width = (rect.height * shape.naturalWidth) / shape.naturalHeight, right = Math.min(rect.x + rect.width, ctx.canvas.clientWidth);
      for (let x = rect.x + Math.max(0, Math.floor(-rect.x / width)) * width; x < right; x += width) {
        const image = this.strip[Math.max(0, lastAt(times, start + ((x + width / 2 - rect.x) / rect.width) * (end - start)))];
        if (image?.naturalWidth) ctx.drawImage(image, x, rect.y, width - 1, rect.height);
      }
    }

    private drawLines(ctx: CanvasRenderingContext2D, rect: TimeLineRect, lines: Line[]) {
      const { start, end } = this.recording!;
      let low = Infinity, high = -Infinity;
      for (const l of lines) for (const v of l.v) { low = Math.min(low, v); high = Math.max(high, v); }
      if (high - low < 1e-6) { low -= 1; high += 1; }
      lines.forEach((l, i) => {
        const command = isCommand(l);
        ctx.strokeStyle = command ? '#aab6c8' : isGripper(l) ? '#f0b440' : COLORS[i % COLORS.length];
        ctx.setLineDash(command ? [3, 3] : []);
        ctx.beginPath();
        l.t.forEach((t, k) => ctx.lineTo(rect.x + ((t - start) / (end - start)) * rect.width, rect.y + 3 + (1 - (l.v[k] - low) / (high - low)) * (rect.height - 6)));
        ctx.stroke();
      });
      ctx.setLineDash([]);
    }
  }

  return tagName;
};
