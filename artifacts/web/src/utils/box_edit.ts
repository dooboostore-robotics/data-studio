// The boxes of the picture that is open, which one is picked, and what a person may do with them. Every change can be undone
import { boxLongAxis, clearFaceFrame, clone, ensureManualFrame, hasManualFace, initFaceFrame, isOccluded, normAxis, resetFaceFrame, rotateFaceFrame, syncAxisFromTop, type Box } from './boxes.ts';
import { tText, type Said } from '../components/shared.ts';

export type Kind = '' | 'good' | 'error';

/** What the parts of the labeler ask of the page (pages/LabelerPage.ts) */
export interface LabelerPage {
  readonly edit: BoxEdit;
  readonly classes: string[];
  /** of a box that is drawn now */
  readonly newClass: string;
  readonly busy: boolean;
  /** the switches of <label-settings> */
  readonly shows: { faces: boolean; outlines: boolean; dropped: boolean; autoDirection: boolean };
  say(text: Said, kind?: Kind): void;
  /** changed by hand: it is saved, while dragging when the button is let go */
  touched(): void;
  /** draws the picture, and the list of boxes when they may have changed */
  show(list?: boolean): void;
}

export class BoxEdit {
  boxes: Box[] = [];
  /** drafts that the word lists left out */
  dropped: Box[] = [];
  selected = -1;
  private before: Box[][] = [];

  constructor(private page: LabelerPage) {}

  get box(): Box | undefined { return this.boxes[this.selected]; }

  /** another picture: nothing to undo */
  open(boxes: Box[] | undefined) {
    this.before = [];
    this.dropped = [];
    this.replace(boxes);
  }
  replace(boxes: Box[] | undefined) {
    this.boxes = clone(boxes);
    this.selected = -1;
  }

  keep() {
    this.before.push(clone(this.boxes));
    if (this.before.length > 50) this.before.shift();
  }
  undo() {
    const before = this.before.pop();
    if (!before) return this.page.say(tText('data-studio.box_edit.nothing_to_undo'));
    this.boxes = before;
    this.selected = -1;
    this.done();
  }
  private done(text?: Said, kind?: Kind) {
    this.page.touched();
    this.page.show();
    if (text) this.page.say(text, kind);
  }

  add(box: Box) {
    this.boxes.push(box);
    this.direct([box]);
    this.selected = this.boxes.length - 1;
  }
  /** default faces for new boxes, when that is switched on */
  direct(boxes: Box[]) { if (this.page.shows.autoDirection) boxes.forEach(initFaceFrame); }

  remove() {
    if (this.selected < 0) return;
    this.keep();
    this.boxes.splice(this.selected, 1);
    this.selected = -1;
    this.done(tText('data-studio.box_edit.box_deleted_enter_saves_as'));
  }

  setClass(variant: string) {
    if (!this.box) return;
    this.keep();
    this.box.variant = variant;
    this.box.source_label = '';
    this.page.touched();
  }

  setOccluded(occluded: boolean) {
    if (!this.box || isOccluded(this.box) === occluded) return;
    this.keep();
    this.box.visible_ratio = occluded ? 0.2 : 1.0;
    this.done();
  }

  setLying(lying: boolean) {
    const { box } = this;
    if (!box) return;
    this.keep();
    box.lying = lying;
    box.axis_deg = lying ? box.axis_deg ?? boxLongAxis(box) : null;
    if (lying) {
      box.axis_len_px ??= Math.round(Math.max(box.bbox[2] - box.bbox[0], box.bbox[3] - box.bbox[1]) * 10) / 10; // the first time: the long side of the box
      syncAxisFromTop(box);
    }
    this.done(lying ? tText('data-studio.box_edit.lying_long_axis_drag_the', box.axis_deg) : tText('data-studio.box_edit.standing_no_direction'));
  }

  rotate(degrees: number) {
    const { box } = this;
    if (!box) return;
    this.keep();
    box.lying = true;
    if (hasManualFace(box)) {
      rotateFaceFrame(box, degrees);
      syncAxisFromTop(box);
    } else box.axis_deg = normAxis((box.axis_deg ?? boxLongAxis(box)) + degrees);
    this.done();
  }

  /** still lying, at an unknown angle */
  clearAxis() {
    if (this.box?.axis_deg == null) return;
    this.keep();
    this.box.axis_deg = null;
    this.done(tText('data-studio.box_edit.angle_cleared_lying_direction_unknown'));
  }

  toggleFaces() {
    const { box } = this;
    if (!box) return;
    this.keep();
    const manual = hasManualFace(box);
    if (manual) clearFaceFrame(box); else ensureManualFrame(box);
    this.done(manual ? tText('data-studio.box_edit.manual_faces_off_back_to') : tText('data-studio.box_edit.manual_faces_on_drag_the'));
  }

  directAll() {
    if (!this.boxes.length) return this.page.say(tText('data-studio.box_edit.no_boxes'));
    this.keep();
    this.boxes.forEach(resetFaceFrame);
    this.done(tText('data-studio.box_edit.directions_set_drag_the_6'));
  }

  /** a draft that was left out becomes a box */
  adopt(index: number) {
    const [draft] = this.dropped.splice(index, 1);
    this.keep();
    this.add({ variant: draft.variant, bbox: draft.bbox, visible: true, visible_ratio: 1.0, ...(typeof draft.score === 'number' ? { score: draft.score } : {}) });
    this.done();
  }
}
