import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support/timetableWorld.js';

const row = {
  semester_no: 5,
  division: 'A',
  day_name: 'MON',
  start_time: '13:30',
  end_time: '17:30',
  subject_code: '26ECSE346',
  subject_name: 'AI Assisted Software Development',
  faculty_names: 'Dr. Santosh Pattar / Ashwini B',
  room_label: 'Project Lab',
  component: 'LAB',
  batch_label: 'Batch 1 (1 to 60)',
};

test('reference timetable import preserves printed details without creating an operational version', async () => {
  const w = await world();
  try {
    const body = {
      term_id: w.term.id,
      dept_id: 1,
      title: 'Semester V reference',
      source_filename: 'reference.json',
      entries: [row, { ...row, start_time: '13:30', end_time: '15:30', subject_code: '25ECSE347',
        subject_name: 'Cyber Security', faculty_names: 'Sushmita P / Soumya M', room_label: 'Cyber Security Lab', batch_label: null }],
    };
    const created = await w.coordC.post('/api/timetable/references', body);
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.data.entry_count, 2);
    assert.deepEqual(created.body.data.entries, body.entries);
    assert.equal((await w.store.list('timetable_versions')).length, 0);

    const listed = await w.coordC.get(`/api/timetable/references?term_id=${w.term.id}&dept_id=1`);
    assert.equal(listed.status, 200);
    assert.equal(listed.body.data.length, 1);
    assert.equal(listed.body.data[0].source_filename, 'reference.json');

    const invalid = await w.coordC.post('/api/timetable/references', { ...body, entries: [{ ...row, division: 'D' }] });
    assert.equal(invalid.status, 422);
    assert.equal(invalid.body.error.code, 'REFERENCE_DIVISION_NOT_FOUND');
    const whitespace = await w.coordC.post('/api/timetable/references', { ...body, title: '   ' });
    assert.equal(whitespace.status, 422);
    assert.equal(whitespace.body.error.code, 'VALIDATION');
    assert.equal((await w.store.list('reference_timetable_imports')).length, 1);
  } finally { await w.close(); }
});
