// <data-labeler>: the labeler page, for pictures (/labeler). Holds the session, the open picture and what is saved; the parts only show it and say what the person did
import { elementDefine, event, eventChangeDelegateLight, eventClickDelegateLight, eventKeydownDelegateLight, eventWindow, matchedElement, onConnectedAfter, onConnectedBodyLight, query, subscribeSwcAppMessageBehaviorConnectedDone } from '@dooboostore/simple-web-component';
import { LANG_CHANGED } from '../StudioAppBody.ts';
import type { BoxList } from '../components/BoxList.ts';
import type { DatasetWindow } from '../components/DatasetWindow.ts';
import { cameraName, type Frame, type FrameList, type Phase } from '../components/FrameList.ts';
import type { ImportWindow, Session } from '../components/ImportWindow.ts';
import type { LabelCanvas, MenuAt } from '../components/LabelCanvas.ts';
import type { Health, LabelSettings } from '../components/LabelSettings.ts';
import type { PopupMenu } from '../components/PopupMenu.ts';
import { GlobalStyle } from '../styles/GlobalStyle.ts';
import { get, link, post } from '../utils/api.ts';
import { BoxEdit, type Kind, type LabelerPage } from '../utils/box_edit.ts';
import { categoryOf, clamp, colorFor, statusOf, toSave, type BBox, type Box, type Label } from '../utils/boxes.ts';
import { textIn, tr } from '../utils/i18n.ts';
import { inEach, put, show, t, tText, type Said } from '../components/shared.ts';
import { keep, kept } from '../utils/storage.ts';

interface OpenSession { name: string; path: string; images?: Frame[]; phases?: Phase[]; cameras?: string[]; classes?: string[]; labels?: Record<string, Label> }
interface Drafted { objects: Box[]; dropped?: Box[]; elapsed_ms: number; device: string; backend: string }
interface Refined { kind: string; elapsed_ms: number; bbox: BBox; score?: number; lying?: boolean; axis_deg?: number | null; elongation?: number; polygon?: Box['polygon'] }

const ON_LOAD = 'labeler.onLoad.v1', LAST_SESSION = 'labeler.session.v1';
/** not while a model is working */
const NOT_WHILE_BUSY = ['prev', 'next', 'autoBtn', 'autoAllBtn', 'excludeSelected', 'doneBtn', 'reviewAllBtn', 'copyPrevBtn'];
const NUDGE: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export default (w: Window & typeof globalThis) => {
  const tagName = 'data-labeler';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class DataLabeler extends w.HTMLElement implements LabelerPage {
    @query('frame-list') private list!: FrameList;
    @query('label-canvas') private canvas!: LabelCanvas;
    @query('label-settings') private settings!: LabelSettings;
    @query('box-list') private rows!: BoxList;
    @query('popup-menu') private menu!: PopupMenu;
    @query('import-window') private importWindow!: ImportWindow;
    @query('dataset-window') private datasetWindow!: DatasetWindow;
    @query('#root') private root!: HTMLInputElement;
    @query('#sessionSel') private sessionChoice!: HTMLSelectElement;
    @query('#classSel') private classChoice!: HTMLSelectElement;
    @query('#onLoadSel') private onLoad!: HTMLSelectElement;
    @query('#status') private status!: HTMLElement;

    readonly edit: BoxEdit = new BoxEdit(this);
    classes: string[] = [];
    busy = false;
    private health?: Health;
    private hasSam = false;
    private sessions: Session[] = [];
    private session?: OpenSession;
    private images: Frame[] = [];
    private labels: Record<string, Label> = {};
    /** the pictures behind the filters */
    private frames: Frame[] = [];
    private frame?: Frame;
    /** not saved yet */
    private dirty = false;
    /** by hand: drafting everything again keeps off it */
    private edited = false;
    private version = 0;
    /** saves go one after the other */
    private saving: Promise<unknown> = Promise.resolve();
    private drafting = false;
    private stopDrafting = false;

    @onConnectedBodyLight
    render() {
      const button = (id: string, name: string, text: string, more = '') => `<button type="button" id="${id}" data-do="${name}" ${more}>${text}</button>`;
      return `
        <style>${GlobalStyle}</style>
        <header>
          <div class="brand"><a class="home" href="/">data-studio <b>labeler</b></a> <span class="pill" id="modelPill">${t('data-studio.labeler_page.checking_models')}</span></div>
          <label class="meta">${t('data-studio.labeler_page.root')} <input id="root" type="text"></label>
          ${button('refreshRoot', 'refresh', t('data-studio.labeler_page.refresh'))}
          ${button('importBtn', 'import', t('data-studio.common.import'), 'hidden')}
          ${button('exportBtn', 'export', t('data-studio.common.export_dataset'))}
          <select id="sessionSel"></select>
          <span id="sessionMeta" class="meta">${t('data-studio.common.select_a_session')}</span>
          <language-select></language-select>
        </header>
        <div id="app">
          <aside><frame-list></frame-list></aside>
          <side-handle class="rz" id="rzL" for="aside" side="left" keep="labeler.w.left"></side-handle>
          <main>
            <div id="toolbar">
              ${button('prev', 'previous', '◀')}
              <span id="frameLabel">—</span>
              ${button('next', 'next', '▶')}
              <span class="sep"></span>
              <label class="meta">${t('data-studio.labeler_page.class')} <select id="classSel"></select></label>
              ${button('autoBtn', 'auto', t('data-studio.labeler_page.auto_label_a'), 'class="primary"')}
              ${button('autoAllBtn', 'autoAll', t('data-studio.labeler_page.auto_all_unlabeled_unreviewed_shift'))}
              ${button('stopBtn', 'stop', t('data-studio.labeler_page.stop'), 'class="danger" hidden')}
              ${button('saveBtn', 'save', t('data-studio.labeler_page.save'))}
              ${button('deleteBtn', 'delete', t('data-studio.labeler_page.delete_box'))}
              ${button('copyPrevBtn', 'copy', t('data-studio.labeler_page.copy_previous'))}
              ${button('undoBtn', 'undo', '↶')}
              ${button('reviewAllBtn', 'reviewAll', t('data-studio.labeler_page.review_all'))}
              ${button('doneBtn', 'review', t('data-studio.labeler_page.review_next'), 'class="primary"')}
              <label class="meta">${t('data-studio.labeler_page.new_image')} <select id="onLoadSel"><option value="auto"></option><option value="copy"></option><option value=""></option></select></label>
            </div>
            <label-settings></label-settings>
            <label-canvas></label-canvas>
            <div id="depthWrap" hidden><span class="caption">${t('data-studio.labeler_page.depth')}</span><img id="depthImg"></div>
          </main>
          <side-handle class="rz" id="rzR" for="#boxPanel" side="right" keep="labeler.w.right"></side-handle>
          <box-list id="boxPanel"></box-list>
        </div>
        <div id="status">${t('data-studio.labeler_page.ready')}</div>
        <popup-menu></popup-menu>
        <import-window></import-window>
        <dataset-window></dataset-window>`;
    }

    @subscribeSwcAppMessageBehaviorConnectedDone(LANG_CHANGED)
    renderLang() {
      put(this, 'title', {
        '#importBtn': tr('data-studio.labeler_page.copy_a_source_session_into'),
        '#exportBtn': tr('data-studio.labeler_page.export_reviewed_labels_as_a'),
        '#prev': tr('data-studio.labeler_page.previous'),
        '#next': tr('data-studio.labeler_page.next'),
        '#autoBtn': tr('data-studio.labeler_page.auto_label_the_current_image'),
        '#autoAllBtn': tr('data-studio.labeler_page.auto_label_every_unlabeled_and'),
        '#saveBtn': tr('data-studio.labeler_page.save_the_current_image_s'),
        '#deleteBtn': tr('data-studio.labeler_page.delete_the_selected_box_delete'),
        '#copyPrevBtn': tr('data-studio.labeler_page.copy_labels_from_the_previous'),
        '#undoBtn': tr('data-studio.labeler_page.undo_ctrl_z'),
        '#reviewAllBtn': tr('data-studio.labeler_page.mark_every_labeled_unreviewed_image'),
        '#doneBtn': tr('data-studio.labeler_page.save_as_reviewed_and_go'),
        '#rzL': tr('data-studio.labeler_page.drag_to_resize_the_left'),
        '#rzR': tr('data-studio.labeler_page.drag_to_resize_the_right'),
        'label:has(#onLoadSel)': tr('data-studio.labeler_page.when_opening_an_image_that'),
      });
      put(this, 'textContent', {
        '#onLoadSel [value="auto"]': tr('data-studio.labeler_page.auto_label'),
        '#onLoadSel [value="copy"]': tr('data-studio.labeler_page.copy_previous_else_auto'),
        '#onLoadSel [value=""]': tr('data-studio.labeler_page.leave_as_is'),
      });
      put(this, 'alt', { '#depthImg': tr('data-studio.labeler_page.depth_preview') });
      this.nameSessions();
      if (this.health) this.showModels();
      if (!this.session) return;
      this.showFrames();
      this.show();
    }

    private find<T extends HTMLElement>(id: string) { return this.querySelector<T>(`#${id}`)!; }

    say(text: Said, kind: Kind = '') {
      show(this.status, text);
      this.status.className = kind;
    }
    private fail = (error: unknown) => this.say(error instanceof Error ? error.message : String(error), 'error');
    /** what goes wrong is said at the bottom */
    private async try(work: () => unknown) { try { await work(); } catch (error) { this.fail(error); } }

    @event('import-window', 'said')
    onImportSaid(e: CustomEvent<{ text: Said; kind: Kind }>) { this.onSaid(e); }
    @event('dataset-window', 'said')
    onSaid({ detail }: CustomEvent<{ text: Said; kind: Kind }>) { this.say(detail.text, detail.kind); }

    // ── what the parts ask ──
    get shows() { return this.settings.shows; }
    get newClass() { return this.classChoice.value || this.classes[0]; }

    show(list = true) {
      if (list) this.rows.show();
      this.canvas.draw();
    }

    touched() {
      this.dirty = this.edited = true;
      this.version += 1;
      if (!this.canvas.dragging) this.saveSoon();
    }

    // ── opening ──
    @onConnectedAfter
    ready() {
      this.canvas.page = this.rows.page = this;
      void this.try(async () => {
        const health = (this.health = await get<Health>('/api/health'));
        this.root.value = health.root;
        this.settings.open(health);
        this.onLoad.value = kept(ON_LOAD, 'auto');
        this.find('importBtn').hidden = !health.import_from;
        this.hasSam = !!health.backends?.sam?.configured;
        this.find<HTMLButtonElement>('refineBtn').disabled = !this.hasSam;
        this.showModels();
        await this.loadSessions();
      });
    }

    private showModels() {
      const backends = this.health!.backends ?? {}, { 'grounding-dino': dino = {}, yolo = {}, sam = {} } = backends, pill = this.find('modelPill');
      show(pill, inEach((lang) => {
        const idle = textIn(lang, 'data-studio.labeler_page.idle'), noSam = textIn(lang, sam.available ? 'data-studio.labeler_page.no_checkpoint' : 'data-studio.common.none');
        return `DINO ${dino.loaded ? dino.device : idle} · YOLO ${yolo.loaded ? yolo.model : idle} · SAM ${sam.configured ? sam.available : noSam}`;
      }));
      pill.title = JSON.stringify(backends, null, 2);
      this.find('refineBtn').title = this.hasSam ? tr('data-studio.labeler_page.refine_the_selected_box_with', sam.available) : sam.available ? tr('data-studio.labeler_page.no_sam_checkpoint_set_sam2') : tr('data-studio.labeler_page.sam2_sam_is_not_installed');
    }

    private async loadSessions() {
      this.sessions = (await get<{ sessions?: Session[] }>('/api/sessions', { root: this.root.value.trim() })).sessions ?? [];
      this.sessionChoice.replaceChildren(...this.sessions.map((s) => new w.Option('', s.path)));
      this.nameSessions();
      if (!this.sessions.length) {
        this.say(this.health?.import_from ? tText('data-studio.labeler_page.no_sessions_under_this_root') : tText('data-studio.labeler_page.no_sessions_under_this_root_2'), 'error');
        show(this.find('sessionMeta'), tText('data-studio.labeler_page.no_sessions'));
        return;
      }
      const last = kept(LAST_SESSION);
      await this.openSession(this.sessions.some(({ path }) => path === last) ? last : this.sessions[0].path);
    }

    private async openSession(path: string) {
      this.sessionChoice.value = path;
      keep(LAST_SESSION, path);
      this.say(tText('data-studio.labeler_page.loading_session'));
      const session = (this.session = await get<OpenSession>('/api/session', { path }));
      this.images = session.images ?? [];
      this.labels = session.labels ?? {};
      this.classes = session.classes ?? [];
      this.frame = undefined;
      this.dirty = false;
      this.edit.open([]);
      this.showLabelCount();
      this.classChoice.replaceChildren(...this.classes.map((name, i) => new w.Option(i < 10 ? `${(i + 1) % 10}  ${name}` : name, name)));
      this.list.choices(session.phases ?? [], session.cameras ?? []);
      this.filter();
      this.say(tText('data-studio.labeler_page.ready'));
      if (!this.frames.length) return this.canvas.empty(tText('data-studio.labeler_page.no_images_for_this_camera'));
      await this.openFrame(this.frames[Math.max(0, this.frames.findIndex(({ key }) => this.statusOf(key) !== 'done'))]);
    }

    /** above the picture and in the list of sessions */
    private showLabelCount() {
      const { name, path } = this.session!, images = this.images.length, labels = Object.keys(this.labels).length, row = this.sessions.find((s) => s.path === path);
      if (row) Object.assign(row, { images, labels });
      show(this.find('sessionMeta'), tText('data-studio.labeler_page.images_labels', name, images, labels));
      this.nameSessions();
    }
    private nameSessions() {
      this.sessions.forEach(({ name, images, labels }, i) => { this.sessionChoice.options[i].textContent = tr('data-studio.labeler_page.images_labels', name, images, labels); });
    }

    private statusOf = (key: string) => statusOf(this.labels[key]);

    private filter() {
      const { camera, phase, view } = this.list;
      this.frames = this.images.filter((image) => image.camera === camera && (!phase || image.phase === phase) && (!view || this.statusOf(image.key) === view));
      this.showFrames();
    }
    private showFrames() { this.list.show(this.frames, this.statusOf, this.frames.findIndex(({ key }) => key === this.frame?.key)); }

    @event('frame-list', 'filter')
    onFilter({ detail }: CustomEvent<{ move: boolean }>) {
      if (!this.session) return;
      this.filter();
      if (detail.move && this.frames.length) void this.openFrame(this.frames[0]);
    }
    @event('frame-list', 'pick')
    onPick({ detail }: CustomEvent<{ index: number }>) {
      if (this.busy && !this.drafting) this.say(tText('data-studio.labeler_page.auto_labeling'));
      else void this.openFrame(this.frames[detail.index]);
    }

    /** drafts: when it has no labels, do what the person chose for new pictures */
    private async openFrame(frame: Frame, drafts = true) {
      if (this.dirty) try { await this.save(true); } catch (error) { return this.fail(error); }
      const label = this.labels[frame.key], name = `${frame.phase} / ${cameraName(frame.camera)} / ${frame.name}`;
      this.frame = frame;
      this.edit.open(label?.objects);
      this.dirty = false;
      this.edited = !!label?.edited;
      this.find('frameLabel').textContent = name;
      this.showFrames();
      this.querySelector('.frame.current')?.scrollIntoView({ block: 'nearest' });
      this.showDepth(frame);
      try { if (!(await this.canvas.open(this.imageUrl(frame.key)))) return; } catch (error) { return this.fail(error); }
      this.find('frameLabel').textContent = `${name} · ${this.canvas.size}`;
      this.show();
      if (!drafts || !this.onLoad.value || this.labels[frame.key] || this.busy) return;
      if (this.onLoad.value === 'copy' && (await this.copyPrevious(true))) return;
      await this.draft();
    }

    private imageUrl(path: string) { return link('/api/image', { session: this.session!.path, path }); }

    private showDepth({ depth }: Frame) {
      const image = this.find<HTMLImageElement>('depthImg');
      if (depth) image.src = this.imageUrl(depth); else image.removeAttribute('src');
      this.find('depthWrap').hidden = !depth;
    }

    private move(step: number) {
      if (!this.frames.length || this.busy) return;
      const at = this.frames.findIndex(({ key }) => key === this.frame?.key);
      void this.openFrame(this.frames[at < 0 ? 0 : clamp(at + step, 0, this.frames.length - 1)]);
    }

    // ── saving ──
    private saveSoon() { this.saving = this.saving.then(() => (this.dirty ? this.save() : null)).catch(this.fail); }

    /** reviewed: a person has looked at it. A change by hand leaves that as it was */
    private async save(silent = false, reviewed = !!this.frame && this.statusOf(this.frame.key) === 'done') {
      const { session, frame, version, edited } = this;  // meanwhile another picture may be opened, or a box changed again
      if (!session || !frame) return;
      const { key } = frame, objects = this.edit.boxes.map(toSave);
      const { label } = await post<{ label: Label }>('/api/label', { session: session.path, image: key, objects, reviewed, edited });
      this.labels[key] = label;
      if (this.frame?.key === key && this.version === version) {
        const { selected } = this.edit;
        this.edit.replace(label.objects); // with what the server added (faces …)
        this.edit.selected = selected;
        this.dirty = false;
      }
      this.showFrames();
      this.showLabelCount();
      if (!silent) this.say(reviewed ? tText('data-studio.labeler_page.saved_reviewed_boxes', objects.length, key) : tText('data-studio.labeler_page.saved_unreviewed_enter_marks_reviewed', objects.length, key), 'good');
    }

    @eventWindow('beforeunload')
    onLeave(e: Event) { if (this.dirty) e.preventDefault(); }

    /** next: the next one that is not reviewed. Else simply the next */
    private async review(next: boolean) {
      if (!this.session || !this.frame || this.busy) return;
      await this.save(false, true);
      if (!next) return this.move(1);
      const at = this.frames.findIndex(({ key }) => key === this.frame!.key), to = this.frames.find(({ key }, i) => i > at && this.statusOf(key) !== 'done');
      if (to) await this.openFrame(to); else this.say(tText('data-studio.labeler_page.this_list_is_fully_reviewed'), 'good');
    }

    private async reviewAll() {
      if (!this.session || this.busy) return;
      const targets = this.frames.filter(({ key }) => this.statusOf(key) === 'auto'), empty = this.frames.filter(({ key }) => !this.labels[key]).length;
      if (!targets.length) return this.say(tText('data-studio.labeler_page.no_unreviewed_images_to_review', empty));
      if (!w.confirm(tr('data-studio.labeler_page.mark_the_unreviewed_images_in', targets.length, empty))) return;
      if (this.dirty) await this.save(true);
      await this.saving;
      const { changed } = await post<{ changed: number }>('/api/review', { session: this.session.path, images: targets.map(({ key }) => key) });
      for (const { key } of targets) if (this.labels[key]) this.labels[key].source = 'labeler';
      this.showFrames();
      this.say(tText('data-studio.labeler_page.reviewed_images_unlabeled_skipped', changed, empty), 'good');
    }

    // ── drafts ──
    private setBusy(busy: boolean, text?: Said) {
      this.busy = busy;
      for (const id of NOT_WHILE_BUSY) this.find<HTMLButtonElement>(id).disabled = busy;
      this.find<HTMLButtonElement>('refineBtn').disabled = busy || !this.hasSam;
      this.find('stopBtn').hidden = !(busy && this.drafting);
      this.find<HTMLButtonElement>('saveBtn').disabled = !this.session;
      if (text) this.say(text);
    }

    private ask(key: string) { return post<Drafted>('/api/autolabel', { session: this.session!.path, image: key, ...this.settings.wishes }); }
    /** boxes nobody has touched, saved at once: a change by hand comes after them */
    private async take(boxes: Box[], dropped: Box[] = []) {
      this.edit.replace(boxes);
      this.edit.direct(this.edit.boxes);
      this.edit.dropped = dropped;
      await this.saveUntouched();
    }
    private async saveUntouched() {
      this.dirty = true;
      this.edited = false;
      this.show();
      await this.save(true, false);
    }

    private async draft() {
      if (!this.session || !this.frame) return;
      if (this.statusOf(this.frame.key) === 'done' && !w.confirm(tr('data-studio.labeler_page.this_image_is_already_reviewed'))) return;
      this.setBusy(true, tText('data-studio.labeler_page.auto_labeling_the_first_run'));
      try {
        const drafted = await this.ask(this.frame.key);
        if (this.edit.boxes.length) this.edit.keep();
        await this.take(drafted.objects, drafted.dropped);
        this.say(tText('data-studio.labeler_page.auto_boxes_ms', drafted.objects.length, drafted.elapsed_ms, drafted.device, drafted.backend), 'good');
      } catch (error) { this.fail(error); }
      finally { this.setBusy(false); }
    }

    private async draftAll() {
      if (!this.session) return;
      if (this.dirty) await this.save(true);
      const { camera, phase } = this.list;
      const targets = this.images.filter((image) => image.camera === camera && (!phase || image.phase === phase) && this.statusOf(image.key) !== 'done' && !this.labels[image.key]?.edited);
      if (!targets.length) return this.say(tText('data-studio.labeler_page.no_unlabeled_unreviewed_untouched_images'));
      const fresh = targets.filter(({ key }) => !this.labels[key]).length;
      if (!w.confirm(tr('data-studio.labeler_page.auto_label_images_unlabeled_unreviewed', targets.length, fresh, targets.length - fresh))) return;
      this.drafting = true;
      this.stopDrafting = false;
      this.setBusy(true, tText('data-studio.labeler_page.auto_label_2', 0, targets.length));
      let done = 0;
      try {
        for (const image of targets) {
          if (this.stopDrafting) break;
          await this.openFrame(image, false);
          const drafted = await this.ask(image.key);
          if (this.frame?.key !== image.key) await this.openFrame(image, false); // another one was clicked meanwhile: this answer is for this one
          await this.take(drafted.objects, drafted.dropped);
          this.say(tText('data-studio.labeler_page.auto_label_3', ++done, targets.length, image.key));
        }
        if (this.stopDrafting) this.say(tText('data-studio.labeler_page.stopped', done, targets.length)); else this.say(tText('data-studio.labeler_page.auto_all_done_images', done), 'good');
      } catch (error) { this.fail(error); }
      finally {
        this.drafting = this.stopDrafting = false;
        this.setBusy(false);
        this.filter();
      }
    }

    /** Pictures of one step are taken with small moves: the labels of the one before are nearly right */
    private async copyPrevious(silent = false): Promise<boolean> {
      const { frame, images } = this;
      if (!this.session || !frame) return false;
      for (let i = images.findIndex(({ key }) => key === frame.key) - 1; images[i]?.phase === frame.phase; i -= 1) {
        const { key, camera, name } = images[i], label = this.labels[key];
        if (!label || camera !== frame.camera) continue;
        if (this.edit.boxes.length) this.edit.keep();
        this.edit.replace(label.objects);
        await this.saveUntouched();
        this.say(tText('data-studio.labeler_page.copied_previous_labels_boxes_check', name, label.objects.length), 'good');
        return true;
      }
      if (!silent) this.say(tText('data-studio.labeler_page.no_labeled_previous_image_in'));
      return false;
    }

    private async refine() {
      const { session, frame } = this;
      if (!session || !frame) return;
      if (!this.edit.box) return this.say(tText('data-studio.labeler_page.select_a_box_to_refine'));
      if (this.dirty) await this.save(true);
      const { box } = this.edit;
      if (!box) return;
      this.setBusy(true, tText('data-studio.labeler_page.refining_the_box_with_sam'));
      try {
        const refined = await post<Refined>('/api/refine', { session: session.path, image: frame.key, bbox: box.bbox });
        this.edit.keep();
        box.bbox = refined.bbox;
        if (typeof refined.score === 'number') box.score = refined.score;
        if (typeof refined.lying === 'boolean') { box.lying = refined.lying; box.axis_deg = refined.axis_deg; } // without a mask the direction stays
        if (refined.polygon) box.polygon = refined.polygon; else delete box.polygon;
        this.edit.direct([box]);
        this.touched();
        this.show();
        this.say(inEach((lang) => [`SAM ${refined.kind}`, `${refined.elapsed_ms}ms`, refined.bbox.map(Math.round).join(','), ...(refined.polygon ? [textIn(lang, 'data-studio.labeler_page.outline_points', refined.polygon.length)] : []),
          ...(typeof refined.lying === 'boolean' ? [`${refined.lying ? textIn(lang, 'data-studio.labeler_page.lying', refined.axis_deg) : textIn(lang, 'data-studio.labeler_page.standing')} (${textIn(lang, 'data-studio.labeler_page.elongation', refined.elongation)})`] : [])].join(' · ')), 'good');
      } finally { this.setBusy(false); }
    }

    private leaveOut() {
      const { box } = this.edit;
      if (!this.session || !this.frame) return;
      if (!box) return this.say(tText('data-studio.labeler_page.select_a_box_to_exclude'));
      const word = String(box.source_label || box.variant || '').trim();
      if (!word) return this.say(tText('data-studio.labeler_page.no_label_to_exclude'));
      this.settings.leaveOut(word);
      this.edit.remove();
      this.say(tText('data-studio.labeler_page.added_to_the_exclude_list', word), 'good');
    }

    /** the labels of the session this one was copied from */
    private async restore(all: boolean) {
      const { session, frame } = this;
      if (!session || (!all && !frame)) return;
      if (!w.confirm(all ? tr('data-studio.labeler_page.restore_every_label_in_this') : tr('data-studio.labeler_page.restore_this_image'))) return;
      this.setBusy(true, tText('data-studio.labeler_page.restoring_original'));
      try {
        const { labels, restored, source } = await post<{ labels?: Record<string, Label>; restored: number; source: string }>('/api/restore', { session: session.path, ...(all ? { all } : { images: [frame!.key] }) });
        if (!all && this.edit.boxes.length) this.edit.keep();
        this.labels = labels ?? {};
        const label = frame && this.labels[frame.key];
        this.edit.replace(label?.objects);
        this.edit.dropped = [];
        this.edited = !!label?.edited;
        this.dirty = false;
        this.showLabelCount();
        this.showFrames();
        this.show();
        this.say(tText('data-studio.labeler_page.restored_original_images', restored, source), 'good');
      } finally { this.setBusy(false); }
    }

    // ── boxes ──
    @event('box-list', 'picked')
    onRowPicked() { this.showClass(); }
    @event('label-canvas', 'picked')
    onBoxPicked() { this.showClass(); }
    private showClass() { if (this.edit.box) this.classChoice.value = this.edit.box.variant; }

    @event('box-list', 'class')
    onRowClass({ detail }: CustomEvent<{ variant: string }>) { this.setClass(detail.variant); }
    /** of the picked box, and of the boxes that are drawn next */
    private setClass(variant: string | undefined) {
      if (!variant) return;
      this.edit.setClass(variant);
      this.classChoice.value = variant;
      this.show();
    }

    @event('label-canvas', 'released')
    onReleased({ detail }: CustomEvent<{ drawn: boolean }>) {
      if (detail.drawn) this.touched(); else if (this.dirty) this.saveSoon();
      if (detail.drawn && this.shows.outlines && this.hasSam) this.saving = this.saving.then(() => this.refine()).catch(this.fail); // the outline of a new box, after it is saved
    }

    @event('label-canvas', 'menu')
    onMenu({ detail: { event: at, box, draft } }: CustomEvent<MenuAt>) {
      if (box >= 0) {
        this.edit.selected = box;
        this.showClass();
        this.show();
        return this.menu.open(at, this.classes.map((name, i) => ({ label: (i < 10 ? `${(i + 1) % 10}  ` : '   ') + name, color: colorFor(name), current: name === this.edit.box!.variant, action: () => this.setClass(name) })));
      }
      if (draft < 0) return this.menu.close();
      const one = this.edit.dropped[draft];
      this.menu.open(at, [
        { label: tr('data-studio.labeler_page.use_this_box', one.variant), color: colorFor(one.variant), action: () => this.edit.adopt(draft) },
        { label: tr('data-studio.labeler_page.add_to_include', categoryOf(one.variant)), color: '#8e9bb0', action: () => this.want(draft) },
      ]);
    }
    private want(draft: number) {
      const { added, removed } = this.settings.want(this.edit.dropped[draft]);
      this.edit.adopt(draft);
      this.say(removed.length ? tText('data-studio.labeler_page.added_to_include_removed_from', added, removed.join(', ')) : tText('data-studio.labeler_page.added_to_include_applies_from', added), 'good');
    }

    @event('label-settings', 'shown')
    onShown() { this.show(); }
    @event('side-handle', 'sized')
    onSized() { this.canvas.fit(); }

    // ── buttons, lists and keys ──
    @eventClickDelegateLight('[data-do]')
    onDo(@matchedElement button: HTMLElement) { this.do(button.dataset.do!); }

    private do(name: string) {
      const root = this.root.value.trim();
      const actions: Record<string, () => unknown> = {
        refresh: () => this.loadSessions(),
        import: () => this.importWindow.open(root, this.sessions.map((s) => s.name)),
        export: async () => {
          if (this.dirty) await this.save(true);
          await this.saving;
          await this.datasetWindow.open(root, this.session?.path);
        },
        previous: () => this.move(-1), next: () => this.move(1),
        auto: () => this.draft(), autoAll: () => this.draftAll(), stop: () => { this.stopDrafting = true; this.say(tText('data-studio.labeler_page.stop_requested')); },
        save: () => this.save(false, true), delete: () => this.edit.remove(), copy: () => this.copyPrevious(), undo: () => this.edit.undo(),
        review: () => this.review(true), reviewOne: () => this.review(false), reviewAll: () => this.reviewAll(),
        exclude: () => this.leaveOut(), directions: () => this.edit.directAll(), refine: () => this.refine(), restore: () => this.restore(false), restoreAll: () => this.restore(true),
      };
      void this.try(actions[name]);
    }

    @event('import-window', 'imported')
    onImported({ detail: { path, name } }: CustomEvent<{ path: string; name: string }>) {
      void this.try(async () => {
        await this.loadSessions();
        await this.openSession(path);
        this.say(tText('data-studio.labeler_page.imported_source_unchanged', name), 'good');
      });
    }

    @eventKeydownDelegateLight('#root')
    onRoot(e: KeyboardEvent) { if (e.key === 'Enter') this.do('refresh'); }
    @eventChangeDelegateLight('#sessionSel')
    onSession() { void this.try(() => this.openSession(this.sessionChoice.value)); }
    @eventChangeDelegateLight('#classSel')
    onClass() { if (this.edit.box) this.setClass(this.classChoice.value); }
    @eventChangeDelegateLight('#onLoadSel')
    onLoadChoice() { keep(ON_LOAD, this.onLoad.value); }

    @eventWindow('keydown')
    onKey(e: KeyboardEvent) {
      if ((e.target as Element).matches?.('input, textarea, select')) return;
      const { edit } = this, plain = !e.ctrlKey && !e.metaKey && !e.altKey, command = e.ctrlKey || e.metaKey;
      const letter = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : '';  // the key itself, also with the Korean keyboard on
      const letters: Record<string, () => void> = {
        n: () => this.move(1), p: () => this.move(-1), c: () => { if (!this.busy) this.do('copy'); }, s: () => this.do('save'), r: () => this.do('refine'),
        a: () => { if (!this.busy) this.do(e.shiftKey ? 'autoAll' : 'auto'); },
        f: () => { this.canvas.whole(); this.say(tText('data-studio.common.original_size')); },
        ...(edit.box ? { l: () => (e.shiftKey ? edit.clearAxis() : edit.setLying(!edit.box!.lying)) } : {}),
      };
      const keys: Record<string, () => void> = {
        ArrowRight: () => this.move(1), ArrowLeft: () => this.move(-1), Enter: () => this.do(e.shiftKey ? 'reviewOne' : 'review'), Delete: () => edit.remove(), Backspace: () => edit.remove(), ' ': () => this.canvas.grab(true),
        ...(edit.boxes.length ? { Tab: () => { edit.selected = (edit.selected + (e.shiftKey ? edit.boxes.length - 1 : 1)) % edit.boxes.length; this.showClass(); this.show(); } } : {}),
      };
      const nudge = e.shiftKey && edit.box ? NUDGE[e.key] : undefined, digit = plain ? /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1] : undefined, turn = edit.box && !command ? { BracketLeft: -5, BracketRight: 5 }[e.code] : undefined;
      const action = nudge ? () => this.canvas.nudge(...nudge)
        : command && letter === 'z' ? () => edit.undo()
        : digit ? () => this.setClass(this.classes[(Number(digit) + 9) % 10])
        : turn ? () => edit.rotate(turn)
        : keys[e.key] ?? (plain ? letters[letter] : undefined);
      if (e.key === 'Escape') { this.menu.close(); edit.selected = -1; this.show(); }
      if (!action) return;
      e.preventDefault();
      action();
    }
    @eventWindow('keyup')
    onKeyUp(e: KeyboardEvent) { if (e.key === ' ') this.canvas.grab(false); }
  }

  return tagName;
};
