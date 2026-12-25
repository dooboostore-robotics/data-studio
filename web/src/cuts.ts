// Where a recording is cut. Plain functions on plain data: every change gives a new list, so undo is keeping the old one.
export type Result = 'success' | 'failure' | null;
export interface Episode { start: number; end: number; result: Result; reviewed: boolean; task: string; cut_by: string }
export interface Line { topic: string; field: string; t: number[]; v: number[] }

const SHORTEST = 0.2; // seconds
const REST = 0.3; // seconds of standing still left at both ends
const OPENING = 0.7; // seconds the gripper needs to open; shortcut: a fixed time, read it from the measured width when a gripper is slower

export const isMeasured = (line: Line) => line.topic.split('/').pop() === 'joint_states';
export const isCommand = (line: Line) => !!line.topic.split('/').pop()?.includes('command');
export const isGripper = (line: Line) => line.field.includes('gripper_left') || line.field === 'gripper';
export const isJoint = (line: Line) => /^joint\d+$/.test(line.field);
export const isVelocity = (line: Line) => line.field === 'linear.x' || line.field === 'angular.z';

export const fresh = (start: number, end: number, cut_by: string, task = ''): Episode => ({ start, end, result: null, reviewed: false, task, cut_by });

/** Without the second set of joints a recording may carry (leader/joint_states next to joint_states): the shortest name is the robot. */
export function ofTheRobot(lines: Line[]): Line[] {
  const own = lines.filter(isMeasured).map((l) => l.topic).sort((a, b) => a.length - b.length)[0];
  return lines.filter((l) => !isMeasured(l) || l.topic === own);
}

/** index of the last time at or before t, or -1 */
export function lastAt(times: number[], t: number): number {
  let low = 0, high = times.length;
  while (low < high) { const mid = (low + high) >> 1; if (times[mid] <= t) low = mid + 1; else high = mid; }
  return low - 1;
}

/** first and last moment between start and end in which the arm, the gripper or the wheels move */
export function moving(lines: Line[], start: number, end: number): [number, number] | null {
  let first = Infinity, last = -Infinity;
  for (const line of lines) {
    const speed = isVelocity(line);
    if (!speed && !(isMeasured(line) && (isJoint(line) || isGripper(line)))) continue;
    const least = isGripper(line) ? 0.0005 : 0.005; // m · rad · m/s · rad/s
    for (let i = Math.max(0, lastAt(line.t, start)), j = i; i < line.t.length && line.t[i] <= end; i++) {
      while (line.t[i] - line.t[j] > 0.1) j++;
      if (line.t[i] < start || Math.abs(speed ? line.v[i] : line.v[i] - line.v[j]) <= least) continue;
      first = Math.min(first, line.t[speed ? i : j]);
      last = Math.max(last, line.t[i]);
    }
  }
  return first <= last ? [Math.max(start, first), last] : null;
}

export function trim(episode: Episode, lines: Line[]): Episode {
  const range = moving(lines, episode.start, episode.end);
  if (!range) return episode;
  const start = Math.max(episode.start, range[0] - REST), end = Math.min(episode.end, range[1] + REST);
  return end - start < SHORTEST || (start === episode.start && end === episode.end) ? episode : { ...episode, start, end };
}

/** A piece for every time the gripper closes: from the opening before to the opening after. None = one piece, the whole recording. */
export function suggest(lines: Line[], start: number, end: number): Episode[] {
  const line = lines.find((l) => isGripper(l) && isCommand(l)) ?? lines.find(isGripper);
  const [least, most] = (line?.v ?? []).reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
  if (!line || most - least < 0.003) return [fresh(start, end, 'whole')];
  const pieces: Episode[] = [];
  let from = start, closed = line.v[0] < (least + most) / 2, closes = false; // closed from the start is not a closing
  const cut = (to: number) => {
    if (closes && to - from >= SHORTEST) pieces.push(trim(fresh(from, to, 'gripper'), lines));
    from = to;
    closes = false;
  };
  line.v.forEach((v, i) => {
    const now = v < (least + most) / 2;
    if (now && !closed) closes = true;
    if (!now && closed) cut(Math.min(end, line.t[i] + OPENING));
    closed = now;
  });
  cut(end);
  return pieces.length ? pieces : [fresh(start, end, 'whole')];
}

/** Cut at t. Outside every piece: a new piece that fills the gap. */
export function split(episodes: Episode[], t: number, start: number, end: number): Episode[] {
  const at = episodes.findIndex((e) => t > e.start && t < e.end);
  if (at >= 0) {
    const piece = episodes[at];
    if (t - piece.start < SHORTEST || piece.end - t < SHORTEST) return episodes;
    // neither half is what the person judged
    const halves = [fresh(piece.start, t, 'person', piece.task), fresh(t, piece.end, 'person', piece.task)];
    return [...episodes.slice(0, at), ...halves, ...episodes.slice(at + 1)];
  }
  const next = episodes.findIndex((e) => e.start >= t), after = next < 0 ? episodes.length : next;
  const from = after ? episodes[after - 1].end : start, to = after < episodes.length ? episodes[after].start : end;
  return to - from < SHORTEST ? episodes : [...episodes.slice(0, after), fresh(from, to, 'person'), ...episodes.slice(after)];
}

/** May piece i reach from start to end? Not over its neighbours. */
export function fits(episodes: Episode[], i: number, start: number, end: number): boolean {
  return end - start >= SHORTEST && (i === 0 || episodes[i - 1].end <= start) && (i === episodes.length - 1 || end <= episodes[i + 1].start);
}

export function resize(episodes: Episode[], i: number, start: number, end: number): Episode[] {
  if (!episodes[i] || !fits(episodes, i, start, end)) return episodes;
  return episodes.map((e, k) => (k === i ? { ...e, start, end, cut_by: 'person' } : e));
}
