import test from 'node:test';
import assert from 'node:assert/strict';
import { planComponent } from '../src/curriculum/rules.js';

// Curriculum table (Semester V) vs the actual B-division timetable, counted by hand from the scan.
const CASES = [
  { code: '25ECSC304', name: 'CNS',  L: 3, T: 0, P: 1, theory_in_timetable: 3, lab_hours_in_timetable: 2 },
  { code: '25ECSC312', name: 'WMN',  L: 3, T: 0, P: 1, theory_in_timetable: 3, lab_hours_in_timetable: 2 },
  { code: '26ECSC313', name: 'MCES', L: 3, T: 0, P: 1, theory_in_timetable: 3, lab_hours_in_timetable: 2 },
  { code: '26ECSC309', name: 'DL',   L: 4, T: 0, P: 0, theory_in_timetable: 4, lab_hours_in_timetable: 0 },
];

test('L is the weekly theory session count directly; a practical credit of 1 is a 2-hour block (L-T-P is not a credit formula here)', () => {
  for (const c of CASES) {
    // Theory: L sessions of 60 minutes.
    const theory = planComponent({ component_type: 'THEORY', weekly_hours: c.L, session_minutes: 60, batch_mode: 'NONE', batches_per_division: 1, required_room_type_id: null });
    assert.equal(theory.total_sessions_per_division, c.theory_in_timetable, `${c.name}: theory sessions`);
    if (c.P > 0) {
      // Lab: P credits -> 2*P contact hours, taken as one block (session_minutes = the whole block).
      const labHours = 2 * c.P;
      const lab = planComponent({ component_type: 'LAB', weekly_hours: labHours, session_minutes: labHours * 60, batch_mode: 'NONE', batches_per_division: 1, required_room_type_id: 1 });
      assert.equal(lab.sessions_per_week_per_batch, 1, `${c.name}: one lab block a week`);
      assert.equal(labHours, c.lab_hours_in_timetable, `${c.name}: lab hours`);
    }
  }
});

test('Deep Learning Lab (a separate subject, P=1.5) is a 3-hour block, matching the one 3-slot run on Tuesday', () => {
  const lab = planComponent({ component_type: 'LAB', weekly_hours: 3, session_minutes: 180, batch_mode: 'NONE', batches_per_division: 1, required_room_type_id: 1 });
  assert.equal(lab.total_sessions_per_division, 1);
  assert.deepEqual(lab.messages, []);
});

test('ATAR is printed as 0-0-0 but still has one contact hour and one real class: the component gate catches this, it is not guessed from L-T-P', () => {
  const noComponents = planComponent({ component_type: 'THEORY', weekly_hours: 0, session_minutes: 60, batch_mode: 'NONE', batches_per_division: 1, required_room_type_id: null });
  assert.ok(noComponents.messages.some(m => m.code === 'HOURS_MISSING'), 'zero hours is flagged, not silently accepted');
});
