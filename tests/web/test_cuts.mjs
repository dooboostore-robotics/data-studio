// The rules of cutting, without a browser (Node runs the TypeScript as it is).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fits, resize, split, suggest, trim } from '../../artifacts/web/src/utils/cuts.ts';

const t = Array.from({ length: 201 }, (_, i) => i / 10); // 20 s
const line = (topic, field, value) => ({ topic, field, t, v: t.map(value) });
const piece = (start, end) => ({ start, end, result: null, reviewed: false, task: '', cut_by: 'person' });

test('trim takes off the still head and tail, and leaves a piece without movement alone', () => {
  const lines = [line('joint_states', 'joint1', (s) => (s < 5 ? 0 : s > 12 ? 1.4 : (s - 5) * 0.2))];
  const { start, end } = trim(piece(1, 18), lines);
  assert.ok(start > 3.5 && start <= 5.2, `start ${start}`);
  assert.ok(end >= 11.8 && end < 13.5, `end ${end}`);
  const still = piece(13, 18), after = trim(still, lines);
  assert.deepEqual([after.start, after.end], [13, 18]);
});

test('pieces never overlap and never turn around', () => {
  const pieces = [piece(1, 5), piece(6, 9)];
  assert.equal(fits(pieces, 0, 1, 6), true);
  assert.equal(fits(pieces, 0, 1, 6.5), false);
  assert.equal(resize(pieces, 0, 1, 7), pieces, 'not over the next one');
  assert.equal(resize(pieces, 0, 5, 5), pieces);
  assert.deepEqual(split(pieces, 3, 0, 20).map((p) => [p.start, p.end]), [[1, 3], [3, 5], [6, 9]]);
});

test('a gripper that starts closed is not a pick', () => {
  const lines = [line('arm_joint_command', 'gripper_left_joint', (s) => (s < 2 || (s > 8 && s < 12) ? 0 : 0.01))];
  assert.equal(suggest(lines, 0, 20).length, 1);
});
