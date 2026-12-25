// <label-canvas>: the picture with its boxes. The mouse draws, moves, resizes and turns them; wheel = zoom, right or middle button = move the picture.
// Changes go through page.edit. Says 'picked', 'released' { drawn } after a drag (drawn: there is a new box) and 'menu' { event, box, draft }: the right button, on a box or on a draft that was left out (-1: on none)
import { elementDefine, emitCustomEvent, event, eventWindow, onConnectedBodyLight, query } from '@dooboostore/simple-web-component';
import type { LabelerPage } from '../utils/box_edit.ts';
import { area, clamp, colorFor, ensureManualFrame, FACE_AXIS, FACE_COLORS, faceVecs, fitPolygon, hasManualFace, isOccluded, normAxis, r1, shortVariant, syncAxisFromTop, toggleFaceHidden, type BBox, type Box, type Face, type Point } from '../utils/boxes.ts';
import { tr } from '../utils/i18n.ts';
import { show, t, tText, type Said } from './shared.ts';

const FONT = "-apple-system, 'Apple SD Gothic Neo', sans-serif", AXIS_COLOR = '#ff6bd6', PICKED = '#ffd166';

type Drag =
  | { mode: 'pan'; x: number; y: number; panX: number; panY: number; moved: boolean }
  | { mode: 'new'; start: Point; current: Point }
  | { mode: 'move' | 'resize'; start: Point; handle: number; original: BBox; polygon?: Point[] }
  | { mode: 'vertex'; vertex: number }
  | { mode: 'face'; which: string }
  | { mode: 'rotate' };

export interface MenuAt { event: MouseEvent; box: number; draft: number }
export interface LabelCanvas extends HTMLElement {
  page: LabelerPage;
  readonly dragging: boolean;
  /** size of the open picture */
  readonly size: string;
  /** no picture: this text */
  empty(text: Said): void;
  /** the view is whole again; the picture before is seen until this one is there. False: another one was opened meanwhile */
  open(url: string): Promise<boolean>;
  draw(): void;
  /** after the place for it changed */
  fit(): void;
  whole(): void;
  /** the picked box, by pixels of the picture */
  nudge(x: number, y: number): void;
  /** Space held: the left button moves the picture */
  grab(on: boolean): void;
}

export default (w: Window & typeof globalThis) => {
  const tagName = 'label-canvas';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class LabelCanvasImpl extends w.HTMLElement implements LabelCanvas {
    page!: LabelerPage;
    @query('canvas') private canvas!: HTMLCanvasElement;
    @query('#empty') private note!: HTMLElement;
    private url = '';
    private picture?: HTMLImageElement;
    private width = 0;
    private height = 0;
    private scale = 1;
    private zoom = 1;
    private panX = 0;
    private panY = 0;
    private drag: Drag | null = null;
    private hover: Point | null = null;
    private space = false;
    private noMenu = false;

    @onConnectedBodyLight
    render() { return `<div id="canvasWrap"><canvas id="canvas"></canvas><div id="empty">${t('data-studio.common.select_a_session')}</div></div>`; }

    get dragging() { return !!this.drag; }
    get size() { return `${this.width}×${this.height}`; }

    empty(text: Said) {
      this.url = '';
      this.picture = undefined;
      this.note.hidden = false;
      show(this.note, text);
      this.draw();
    }

    open(url: string) {
      this.url = url;
      this.zoom = 1;
      this.panX = this.panY = 0;
      this.note.hidden = true;
      return new Promise<boolean>((ok, no) => {
        const picture = new w.Image();
        picture.onload = () => {
          if (this.url !== url) return ok(false);
          this.picture = picture;
          this.width = picture.naturalWidth;
          this.height = picture.naturalHeight;
          this.resize();
          ok(true);
        };
        picture.onerror = () => no(new Error(tr('data-studio.label_canvas.failed_to_load_the_image')));
        picture.src = url;
      });
    }

    private resize() {
      const place = this.querySelector('#canvasWrap')!.getBoundingClientRect(), { canvas } = this;
      const scale = Math.min(Math.max(160, place.width - 20) / this.width, Math.max(160, place.height - 20) / this.height), sharp = w.devicePixelRatio || 1;
      this.scale = scale > 0 ? scale : 1;
      const width = Math.max(1, Math.round(this.width * this.scale)), height = Math.max(1, Math.round(this.height * this.scale));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * sharp);
      canvas.height = Math.round(height * sharp);
      canvas.getContext('2d')!.setTransform(sharp, 0, 0, sharp, 0, 0);
    }

    @eventWindow('resize')
    fit() {
      if (!this.picture) return;
      this.resize();
      this.page.show();
    }

    whole() {
      this.zoom = 1;
      this.panX = this.panY = 0;
      this.draw();
    }

    nudge(x: number, y: number) {
      const { edit } = this.page, { box } = edit;
      if (!box) return;
      const [x0, y0, x1, y1] = box.bbox;
      edit.keep();
      box.bbox = this.inside([x0 + x, y0 + y, x1 + x, y1 + y]);
      this.page.touched();
      this.page.show();
    }

    grab(on: boolean) {
      this.space = on;
      this.canvas.style.cursor = on ? 'grab' : '';
    }

    // ── places: screen = pixels of the canvas, picture = pixels of the picture ──
    private get k() { return this.scale * this.zoom; }
    private onScreen([x, y]: Point): Point { return [(x - this.panX) * this.k, (y - this.panY) * this.k]; }
    private boxOnScreen([x0, y0, x1, y1]: BBox): BBox { return [...this.onScreen([x0, y0]), ...this.onScreen([x1, y1])]; }
    private place(e: MouseEvent): Point { const { left, top } = this.canvas.getBoundingClientRect(); return [e.clientX - left, e.clientY - top]; }
    private onPicture([x, y]: Point): Point { return [clamp(x / this.k + this.panX, 0, this.width), clamp(y / this.k + this.panY, 0, this.height)]; }
    private inside([x0, y0, x1, y1]: BBox): BBox {
      const [a, c] = [x0, x1].map((x) => clamp(x, 0, this.width)), [b, d] = [y0, y1].map((y) => clamp(y, 0, this.height));
      return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
    }

    private handleAt([x, y]: Point): number {
      const [x0, y0, x1, y1] = this.boxOnScreen(this.page.edit.box!.bbox);
      return [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].findIndex(([hx, hy]) => Math.abs(x - hx) <= 8 && Math.abs(y - hy) <= 8);
    }
    private vertexAt([x, y]: Point): number {
      const { polygon } = this.page.edit.box!;
      return polygon && this.page.shows.outlines ? polygon.map((p) => this.onScreen(p)).findIndex(([px, py]) => Math.hypot(x - px, y - py) <= 6) : -1;
    }
    /** the last drawn one is on top */
    private boxAt([x, y]: Point, boxes: Box[]): number {
      return boxes.findLastIndex(({ bbox }) => { const [x0, y0, x1, y1] = this.boxOnScreen(bbox); return x >= x0 && x <= x1 && y >= y0 && y <= y1; });
    }

    /** the ends of the long axis. The handle keeps off the corners */
    private axisOf(box: Box) {
      if (box.axis_deg == null || (this.page.shows.faces && hasManualFace(box))) return null; // with faces set by hand, top and bottom are the long axis
      const [x0, y0, x1, y1] = this.boxOnScreen(box.bbox);
      const r = Math.max(18, (box.axis_len_px != null ? box.axis_len_px * this.k : 0.7 * Math.hypot(x1 - x0, y1 - y0)) / 2), a = box.axis_deg * Math.PI / 180;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, dx = r * Math.cos(a), dy = r * Math.sin(a);
      return { cx, cy, x: cx + dx, y: cy + dy, bx: cx - dx, by: cy - dy };
    }

    /** where the face handles are. A face along the line of sight is a badge above or below the box */
    private facesOf(box: Box) {
      const faces = faceVecs(box);
      if (!faces) return null;
      const [x0, y0, x1, y1] = this.boxOnScreen(box.bbox), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const placed = Object.entries(faces).map(([name, { dx, dy, visible }]: [string, Face]) => {
        if (dx == null || dy == null) return { name, visible, badge: true, x: cx, y: ['bottom', 'back', 'right'].includes(name) ? y1 + 17 : y0 - 13 };
        return { name, visible, badge: false, x: cx + dx * this.k, y: cy + dy * this.k };
      });
      return { cx, cy, placed };
    }
    private faceAt([x, y]: Point): string | null {
      if (!this.page.shows.faces) return null;
      let best: string | null = null, least = 9;
      for (const face of this.facesOf(this.page.edit.box!)?.placed ?? []) {
        const distance = Math.hypot(x - face.x, y - face.y);
        if (distance <= least) { best = face.name; least = distance; }
      }
      return best;
    }

    // ── mouse ──
    @event('#canvas', 'wheel', { passive: false })
    onWheel(e: WheelEvent) {
      if (!this.picture) return;
      e.preventDefault();
      const [x, y] = this.place(e), px = x / this.k + this.panX, py = y / this.k + this.panY;
      this.zoom = clamp(this.zoom * (e.deltaY < 0 ? 1.25 : 0.8), 1, 8);
      this.pan(px - x / this.k, py - y / this.k); // the point under the mouse stays there
      this.page.say(this.zoom > 1 ? tText('data-studio.label_canvas.zoom_right_middle_button_or', this.zoom.toFixed(1)) : tText('data-studio.common.original_size'));
    }
    private pan(x: number, y: number) {
      this.panX = clamp(x, 0, this.width - this.width / this.zoom);
      this.panY = clamp(y, 0, this.height - this.height / this.zoom);
      this.draw();
    }

    @event('#canvas', 'mousedown')
    onDown(e: MouseEvent) {
      if (!this.picture) return;
      const { page } = this, { edit } = page;
      if (e.button || this.space) { // the right button without a move opens the menu
        e.preventDefault();
        this.drag = { mode: 'pan', x: e.clientX, y: e.clientY, panX: this.panX, panY: this.panY, moved: e.button !== 2 };
        return;
      }
      if (page.busy) return;
      e.preventDefault(); // also keeps the focus where it is: take it off a list, so that Delete and the digits work
      if (w.document.activeElement !== w.document.body) (w.document.activeElement as HTMLElement | null)?.blur();
      const at = this.place(e), start = this.onPicture(at);
      if (edit.box && this.grip(e, edit.box, at, start)) return;
      edit.selected = this.boxAt(at, edit.boxes);
      if (edit.box) {
        edit.keep();
        this.drag = { mode: 'move', handle: -1, start, original: [...edit.box.bbox], polygon: edit.box.polygon };
        this.picked();
      } else this.drag = { mode: 'new', start, current: start };
      page.show();
    }

    /** the handles of the picked box: end of the long axis, faces, corners, points of the outline */
    private grip(e: MouseEvent, box: Box, at: Point, start: Point): boolean {
      const { page } = this, { edit } = page, axis = this.axisOf(box);
      if (axis && Math.hypot(at[0] - axis.x, at[1] - axis.y) <= 9) {
        edit.keep();
        this.drag = { mode: 'rotate' };
        return true;
      }
      const face = this.faceAt(at);
      if (face) {
        edit.keep();
        if (e.shiftKey) {
          const hidden = toggleFaceHidden(box, face);
          page.touched();
          page.show();
          page.say(hidden ? tText('data-studio.label_canvas.hidden_face_dashed_shift_click', face) : tText('data-studio.label_canvas.visible_face_solid_shift_click', face));
        } else {
          ensureManualFrame(box);
          this.drag = { mode: 'face', which: face };
        }
        return true;
      }
      const handle = this.handleAt(at);
      if (handle >= 0) {
        edit.keep();
        this.drag = { mode: 'resize', handle, start, original: [...box.bbox], polygon: box.polygon };
        return true;
      }
      const vertex = this.vertexAt(at);
      if (vertex < 0) return false;
      edit.keep();
      if (e.altKey || e.shiftKey) {
        if (box.polygon!.length > 3) box.polygon!.splice(vertex, 1);
        page.touched();
        page.show();
        page.say(tText('data-studio.label_canvas.outline_points', box.polygon!.length));
      } else this.drag = { mode: 'vertex', vertex };
      return true;
    }

    @event('#canvas', 'mousemove')
    onMove(e: MouseEvent) {
      if (!this.picture) return;
      const { page, drag } = this, at = this.place(e), [x, y] = (this.hover = this.onPicture(at));
      if (!drag) return this.draw();
      if (drag.mode === 'pan') {
        drag.moved ||= Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3;
        return this.pan(drag.panX - (e.clientX - drag.x) / this.k, drag.panY - (e.clientY - drag.y) / this.k);
      }
      if (drag.mode === 'new') {
        drag.current = [x, y];
        return this.draw();
      }
      const box = page.edit.box!;
      if (drag.mode === 'move') {
        const [x0, y0, x1, y1] = drag.original, dx = x - drag.start[0], dy = y - drag.start[1];
        box.bbox = this.inside([x0 + dx, y0 + dy, x1 + dx, y1 + dy]);
        if (drag.polygon) box.polygon = fitPolygon(drag.polygon, drag.original, [box.bbox[0], box.bbox[1], box.bbox[0] + x1 - x0, box.bbox[1] + y1 - y0]);
      } else if (drag.mode === 'resize') {
        const [x0, y0, x1, y1] = drag.original, left = drag.handle % 2 === 0, top = drag.handle < 2;
        box.bbox = this.inside([left ? x : x0, top ? y : y0, left ? x1 : x, top ? y1 : y]);
        if (drag.polygon) box.polygon = fitPolygon(drag.polygon, drag.original, box.bbox);
      } else if (drag.mode === 'vertex') box.polygon![drag.vertex] = [r1(x), r1(y)];
      page.touched();
      if (drag.mode === 'face') this.turnFace(box as Box & { face_vec: Record<string, Point> }, drag.which, at);
      else if (drag.mode === 'rotate') this.turnAxis(box, at);
      else this.draw();
    }

    private turnFace(box: Box & { face_vec: Record<string, Point> }, which: string, [x, y]: Point) {
      const [x0, y0, x1, y1] = this.boxOnScreen(box.bbox), [axis, sign] = FACE_AXIS[which];
      const dx = (x - (x0 + x1) / 2) / this.k, dy = (y - (y0 + y1) / 2) / this.k;
      box.face_vec[axis] = [r1(sign * dx), r1(sign * dy)]; // the opposite face is kept turned around
      if (axis === 'top') syncAxisFromTop(box);
      this.page.show();
      this.page.say(`${which} ${Math.round(Math.atan2(dy, dx) * 180 / Math.PI)}° · ${Math.round(Math.hypot(dx, dy))}px`);
    }

    private turnAxis(box: Box, [x, y]: Point) {
      const { cx, cy } = this.axisOf(box)!;
      box.axis_deg = normAxis(Math.atan2(y - cy, x - cx) * 180 / Math.PI);
      box.axis_len_px = Math.round(Math.max(8, 2 * Math.hypot(x - cx, y - cy) / this.k) * 10) / 10;
      box.lying = true;
      this.page.show();
      this.page.say(tText('data-studio.label_canvas.long_axis_length_px', box.axis_deg, Math.round(box.axis_len_px)));
    }

    @event('#canvas', 'mouseup')
    onUp() { this.finish(); }
    @event('#canvas', 'mouseleave')
    onLeave() {
      this.hover = null;
      if (this.drag) this.finish(); else this.draw();
    }
    @event('#canvas', 'auxclick')
    onAuxClick(e: MouseEvent) { e.preventDefault(); }

    private finish() {
      const { drag, page } = this;
      if (!drag) return;
      this.drag = null;
      if (drag.mode === 'pan') this.noMenu = drag.moved;
      const bbox = drag.mode === 'new' ? this.inside([...drag.start, ...drag.current]) : null;
      const drawn = !!bbox && bbox[2] - bbox[0] >= 4 && bbox[3] - bbox[1] >= 4;
      if (drawn) {
        page.edit.keep();
        page.edit.add({ variant: page.newClass, bbox: bbox!, visible: true, visible_ratio: 1.0, score: null });
      }
      this.released(drawn);
      page.show();
    }

    @emitCustomEvent('released')
    released(drawn: boolean) { return { drawn }; }
    @emitCustomEvent('picked')
    picked() { return {}; }
    @emitCustomEvent('menu')
    private menu(detail: MenuAt) { return detail; }

    @event('#canvas', 'contextmenu')
    onMenu(e: MouseEvent) {
      e.preventDefault();
      if (this.noMenu) { this.noMenu = false; return; } // the picture was moved with the right button
      if (!this.picture || this.page.busy) return;
      this.drag = null;
      const at = this.place(e), { boxes, dropped } = this.page.edit;
      let box = this.boxAt(at, boxes);
      const draft = this.page.shows.dropped ? this.boxAt(at, dropped) : -1;
      if (box >= 0 && draft >= 0 && area(dropped[draft].bbox) < area(boxes[box].bbox)) box = -1; // the smaller one, or a draft inside a large box could not be reached
      this.menu({ event: e, box, draft });
    }

    // ── drawing ──
    draw() {
      const { canvas, picture, page } = this, ctx = canvas.getContext('2d')!, width = canvas.clientWidth || 1, height = canvas.clientHeight || 1;
      ctx.clearRect(0, 0, width, height);
      if (!picture) return;
      ctx.drawImage(picture, -this.panX * this.k, -this.panY * this.k, this.width * this.k, this.height * this.k);
      if (page.shows.dropped) for (const draft of page.edit.dropped) this.drawDropped(ctx, draft);
      page.edit.boxes.forEach((box, index) => this.drawBox(ctx, box, index, index === page.edit.selected));
      if (this.hover && !this.drag) { // crosshair
        const [x, y] = this.onScreen(this.hover);
        ctx.strokeStyle = 'rgba(255,255,255,.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (this.drag?.mode === 'new') {
        const [x0, y0] = this.onScreen(this.drag.start), [x1, y1] = this.onScreen(this.drag.current);
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
        ctx.setLineDash([]);
      }
    }

    private frame(ctx: CanvasRenderingContext2D, [x0, y0, x1, y1]: BBox, dash: number[] = []) {
      ctx.setLineDash(dash);
      ctx.strokeRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
      ctx.setLineDash([]);
    }

    private drawDropped(ctx: CanvasRenderingContext2D, draft: Box) {
      const at = this.boxOnScreen(draft.bbox), [x0, , , y1] = at;
      ctx.font = `11px ${FONT}`;
      ctx.strokeStyle = 'rgba(170,180,195,.75)';
      ctx.lineWidth = 1;
      this.frame(ctx, at, [4, 3]);
      const text = `${draft.source_label || shortVariant(draft.variant)} → ${draft.variant}` + (typeof draft.score === 'number' ? ` ${draft.score.toFixed(2)}` : '');
      ctx.fillStyle = 'rgba(5,8,12,.6)';
      ctx.fillRect(x0, y1 - 13, ctx.measureText(text).width + 6, 13);
      ctx.fillStyle = 'rgba(190,198,210,.9)';
      ctx.fillText(text, x0 + 3, y1 - 3);
    }

    private drawBox(ctx: CanvasRenderingContext2D, box: Box, index: number, selected: boolean) {
      const { shows } = this.page, at = this.boxOnScreen(box.bbox), [x0, y0, x1, y1] = at, color = selected ? PICKED : colorFor(box.variant);
      ctx.lineWidth = selected ? 2.5 : 1.6;
      ctx.strokeStyle = ctx.fillStyle = color;
      if (shows.outlines && box.polygon) { // the outline is what matters
        ctx.globalAlpha = selected ? 0.6 : 0.3;
        ctx.lineWidth = 1;
        this.frame(ctx, at, [4, 3]);
        ctx.globalAlpha = 1;
        this.drawOutline(ctx, box.polygon, color, selected);
      } else {
        ctx.globalAlpha = selected ? 0.18 : 0.1;
        ctx.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        ctx.globalAlpha = 1;
        this.frame(ctx, at);
      }
      if (isOccluded(box)) this.frame(ctx, at, [3, 3]);
      const axis = this.axisOf(box);
      if (axis) {
        ctx.strokeStyle = AXIS_COLOR;
        ctx.lineWidth = selected ? 2.5 : 1.8;
        ctx.beginPath(); ctx.moveTo(axis.bx, axis.by); ctx.lineTo(axis.x, axis.y); ctx.stroke();
        if (selected) { ctx.fillStyle = AXIS_COLOR; ctx.beginPath(); ctx.arc(axis.x, axis.y, 5, 0, 2 * Math.PI); ctx.fill(); }
      }
      if (shows.faces) this.drawFaces(ctx, box, selected);
      const score = typeof box.score === 'number' ? ` ${box.score.toFixed(2)}${box.score < 0.4 ? ' ?' : ''}` : '', label = `${index + 1}. ${shortVariant(box.variant)}${score}${box.lying ? ` ∠${axisText(box)}` : ''}`;
      ctx.font = `12px ${FONT}`;
      const y = Math.max(12, y0 - 4);
      ctx.fillStyle = 'rgba(5,8,12,.78)';
      ctx.fillRect(x0, y - 12, ctx.measureText(label).width + 8, 15);
      ctx.fillStyle = color;
      ctx.fillText(label, x0 + 4, y);
      if (selected) {
        ctx.fillStyle = PICKED;
        for (const [hx, hy] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) ctx.fillRect(hx - 4, hy - 4, 8, 8);
      }
    }

    private drawOutline(ctx: CanvasRenderingContext2D, polygon: Point[], color: string, selected: boolean) {
      const points = polygon.map((p) => this.onScreen(p));
      ctx.beginPath();
      for (const [x, y] of points) ctx.lineTo(x, y);
      ctx.closePath();
      ctx.globalAlpha = selected ? 0.5 : 0.38;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = selected ? 2.2 : 1.6;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      if (selected) for (const [x, y] of points) ctx.fillRect(x - 3, y - 3, 6, 6);
    }

    private drawFaces(ctx: CanvasRenderingContext2D, box: Box, selected: boolean) {
      const faces = this.facesOf(box);
      if (!faces) return;
      const { cx, cy } = faces, dot = (x: number, y: number, r: number) => { ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); };
      ctx.font = `bold 9px ${FONT}`;
      for (const { name, visible, badge, x, y } of faces.placed) {
        const color = FACE_COLORS[name] ?? '#ffffff';
        ctx.globalAlpha = visible ? (selected ? 1 : 0.5) : 0.25;
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.lineWidth = selected ? 1.8 : 1.1;
        ctx.setLineDash(visible ? [] : [3, 3]);
        if (!badge) { ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke(); }
        ctx.setLineDash([]);
        dot(x, y, selected ? 4.5 : 3.5);
        ctx.fill();
        if (selected) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2; dot(x, y, 7); ctx.stroke(); }
        ctx.globalAlpha = visible ? 0.95 : 0.45;
        ctx.fillStyle = 'rgba(5,8,12,.85)';
        ctx.fillRect(x + 3, y - 14, ctx.measureText(name).width + 4, 12);
        ctx.fillStyle = color;
        ctx.fillText(name, x + 5, y - 4);
      }
      ctx.globalAlpha = 1;
    }
  }

  return tagName;
};

export const axisText = (box: Box) => (!box.lying ? tr('data-studio.label_canvas.stand') : box.axis_deg != null ? `${Math.round(box.axis_deg)}°` : tr('data-studio.label_canvas.lying'));
