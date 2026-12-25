// Labels of one picture: boxes in the pixels of the picture, with a direction (long axis), faces and an outline. Plain functions on plain data
export type BBox = [x0: number, y0: number, x1: number, y1: number];
export type Point = [x: number, y: number];
/** a face seen from the center of the box. No dx: along the line of sight */
export interface Face { dx?: number; dy?: number; visible: boolean }
export type FaceAxis = 'front' | 'left' | 'top';

export interface Box {
  variant: string;
  bbox: BBox;
  category?: string;
  visible?: boolean;
  /** below 0.3: not used for training */
  visible_ratio?: number | null;
  score?: number | null;
  source_label?: string;
  lying?: boolean;
  /** the long axis on the picture, from +x, downwards positive, (-90, 90]. null: standing or unknown */
  axis_deg?: number | null;
  axis_len_px?: number | null;
  polygon?: Point[];
  /** what the server worked out from a 3D pose */
  faces?: { faces?: Record<string, Face> } | null;
  /** set by hand, before faces: from the center to that face. back, right and bottom are the opposite ones */
  face_vec?: Record<FaceAxis, Point>;
  face_hidden?: string[];
  /** old labels: only angles */
  face_front_deg?: number | null;
  face_top_deg?: number | null;
}
export interface Label { objects: Box[]; source: string; edited?: boolean }
export type Status = 'none' | 'auto' | 'done';

export const FACE_COLORS: Record<string, string> = { front: '#ff5a4f', back: '#4da3ff', left: '#5fd37a', right: '#ffd166', top: '#ff6bd6', bottom: '#39d7d0' };
export const FACE_AXIS: Record<string, [axis: FaceAxis, sign: 1 | -1]> = { front: ['front', 1], back: ['front', -1], left: ['left', 1], right: ['left', -1], top: ['top', 1], bottom: ['top', -1] };
const FACE_AXES: FaceAxis[] = ['front', 'left', 'top'];

/** none, auto (drafted or copied, nobody looked) or done (reviewed by a person) */
export const statusOf = (label: Label | undefined): Status => (!label ? 'none' : label.source === 'auto' ? 'auto' : 'done');
export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
export const clone = (boxes: Box[] | undefined): Box[] => structuredClone(boxes ?? []);
export const r1 = (v: number) => Math.round(v * 10) / 10;
export const area = ([x0, y0, x1, y1]: BBox) => (x1 - x0) * (y1 - y0);
export const categoryOf = (variant: string) => String(variant || '').split('/')[0];
export const shortVariant = (variant: string) => String(variant || '').split('/').at(-1)!;
export const wordsOf = (text: string) => text.split(/[,;]/).map((word) => word.trim()).filter(Boolean);
export const haystackOf = (box: Box) => [box.variant, categoryOf(box.variant), box.source_label || ''].join(' ').toLowerCase();
export const isOccluded = (box: Box) => box.visible_ratio != null && box.visible_ratio < 0.3;

export function colorFor(variant: string): string {
  let hash = 0;
  for (const character of String(variant)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 85% 62%)`;
}

/** moving or resizing a box carries its outline along */
export function fitPolygon(polygon: Point[], from: BBox, to: BBox): Point[] {
  const sx = (to[2] - to[0]) / Math.max(1e-6, from[2] - from[0]), sy = (to[3] - to[1]) / Math.max(1e-6, from[3] - from[1]);
  return polygon.map(([x, y]) => [r1(to[0] + (x - from[0]) * sx), r1(to[1] + (y - from[1]) * sy)]);
}

// ── long axis ──
export function normAxis(deg: number): number {
  const a = ((deg % 180) + 180) % 180;
  return Math.round((a > 90 ? a - 180 : a) * 10) / 10;
}
/** the angle to start with when a box is laid down by hand */
export const boxLongAxis = ({ bbox }: Box) => (bbox[2] - bbox[0] >= bbox[3] - bbox[1] ? 0 : 90);

/** a lying object: the long axis is top to bottom */
export function syncAxisFromTop(box: Box) {
  if (!box.lying || !box.face_vec) return;
  const [dx, dy] = box.face_vec.top;
  if (Math.hypot(dx, dy) < 1) return;
  box.axis_deg = normAxis(Math.atan2(dy, dx) * 180 / Math.PI);
  box.axis_len_px = r1(2 * Math.hypot(dx, dy));
}

// ── faces. The length of a vector shows perspective: shorter = nearer to the line of sight ──
function migrateFace(box: Box) {
  if (box.face_vec || box.face_front_deg == null) return;
  const s = 0.4 * Math.min(Math.abs(box.bbox[2] - box.bbox[0]), Math.abs(box.bbox[3] - box.bbox[1]));
  const front = box.face_front_deg * Math.PI / 180, top = (box.face_top_deg ?? box.face_front_deg + 90) * Math.PI / 180;
  const to = (angle: number): Point => [r1(s * Math.cos(angle)), r1(s * Math.sin(angle))];
  box.face_vec = { front: to(front), left: to(front + Math.PI / 2), top: to(top) };
  delete box.face_front_deg;
  delete box.face_top_deg;
}

export function hasManualFace(box: Box | undefined): box is Box & { face_vec: Record<FaceAxis, Point> } {
  if (box) migrateFace(box);
  return !!box?.face_vec;
}

export function faceVecs(box: Box): Record<string, Face> | null {
  if (!hasManualFace(box)) return box.faces?.faces ?? null;
  const hidden = new Set(box.face_hidden);
  return Object.fromEntries(Object.entries(FACE_AXIS).map(([name, [axis, sign]]) => {
    const [dx, dy] = box.face_vec[axis], visible = !hidden.has(name);
    return [name, Math.hypot(dx, dy) < 1 ? { visible } : { dx: sign * dx, dy: sign * dy, visible }];
  }));
}

/** top along the long axis (up when standing), left and front 120° apart, so it looks 3D */
function defaultFaceVec(box: Box): Record<FaceAxis, Point> {
  const w = Math.abs(box.bbox[2] - box.bbox[0]), h = Math.abs(box.bbox[3] - box.bbox[1]);
  const a = (box.axis_deg ?? (box.lying ? boxLongAxis(box) : -90)) * Math.PI / 180;
  const long = box.axis_len_px != null && box.lying ? box.axis_len_px / 2 : 0.45 * (box.lying ? Math.max(w, h) : h), short = 0.35 * Math.min(w, h);
  const v = (length: number, angle: number): Point => [r1(length * Math.cos(angle)), r1(length * Math.sin(angle))];
  return { top: v(long, a), left: v(short, a + 2 * Math.PI / 3), front: v(short, a - 2 * Math.PI / 3) };
}

/** the faces that are shown now become the ones set by hand */
export function ensureManualFrame(box: Box) {
  if (hasManualFace(box)) return;
  const auto = box.faces?.faces, vec = defaultFaceVec(box);
  box.face_hidden = auto ? Object.keys(auto).filter((name) => auto[name].visible === false) : [];
  if (auto) for (const axis of FACE_AXES) vec[axis] = auto[axis]?.dx != null ? [r1(auto[axis].dx!), r1(auto[axis].dy!)] : [0, 0]; // along the line of sight: seen when it is pulled out of its badge
  box.face_vec = vec;
}

/** true: hidden now */
export function toggleFaceHidden(box: Box, name: string): boolean {
  ensureManualFrame(box);
  const hidden = new Set(box.face_hidden);
  if (!hidden.delete(name)) hidden.add(name);
  box.face_hidden = [...hidden];
  return hidden.has(name);
}

/** the default faces, unless there are better ones */
export function initFaceFrame(box: Box) {
  if (!hasManualFace(box) && !box.faces?.faces) box.face_vec = defaultFaceVec(box);
}
export function resetFaceFrame(box: Box) {
  if (box.faces?.faces) return; // from the 3D pose: more accurate
  clearFaceFrame(box);
  initFaceFrame(box);
}
export function clearFaceFrame(box: Box) {
  migrateFace(box);
  delete box.face_vec;
  delete box.face_hidden;
}
export function rotateFaceFrame(box: Box & { face_vec: Record<FaceAxis, Point> }, degrees: number) {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  for (const axis of FACE_AXES) {
    const [dx, dy] = box.face_vec[axis];
    box.face_vec[axis] = [r1(dx * c - dy * s), r1(dx * s + dy * c)];
  }
}

/** what is saved */
export const toSave = (box: Box) => ({
  category: categoryOf(box.variant),
  variant: box.variant,
  bbox: box.bbox,
  visible: box.visible !== false,
  visible_ratio: box.visible_ratio ?? 1.0,
  ...(typeof box.score === 'number' ? { score: box.score } : {}),
  lying: !!box.lying,
  axis_deg: box.axis_deg ?? null,
  ...(hasManualFace(box) ? { face_vec: box.face_vec, face_hidden: box.face_hidden ?? [] } : {}),
  ...(box.axis_len_px != null ? { axis_len_px: box.axis_len_px } : {}),
  ...(box.polygon ? { polygon: box.polygon } : {}),
});
