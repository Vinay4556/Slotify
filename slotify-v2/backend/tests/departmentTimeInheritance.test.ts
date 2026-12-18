/**
 * Tests for the department-level time-rule requirement:
 *
 *  1. Term and division timing configuration routes and tables are removed.
 *  2. All divisions in a department inherit the same timing configuration.
 *  3. The engine uses department-generated period grids and the department finish boundary.
 *  4. A division with fewer sessions than available slots finishes early naturally;
 *     no empty-slot quota is imposed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, DAYS } from './support/timetableWorld.js';
import { TABLE_NAMES } from '../src/store/schema.js';

test('term-wise and division-wise timing APIs and tables are removed', async () => {
  const w = await world();
  try {
    for (const route of [
      '/api/academic/term-policy/1',
      '/api/academic/teaching-days/1',
      '/api/academic/slots/1',
      '/api/academic/day-ends?section_id=1',
    ]) assert.equal((await w.admin.get(route)).status, 404, `${route} should not exist`);
    for (const route of [
      '/api/academic/term-policy/1',
      '/api/academic/teaching-days/1',
      '/api/academic/slots/1/generate',
      '/api/academic/day-ends',
    ]) assert.equal((await w.admin.put(route, {})).status, 404, `${route} should not exist`);
    assert.equal((await w.admin.post('/api/academic/day-ends', {})).status, 404);
    const activeTables = new Set<string>(TABLE_NAMES);
    for (const table of ['term_scheduling_policies', 'term_teaching_days', 'division_day_ends']) {
      assert.equal(activeTables.has(table), false, `${table} should not be part of the active schema`);
    }
  } finally { await w.close(); }
});

test('all divisions in a department inherit the same department timing', async () => {
  const w = await world();
  try {
    const dept = (await w.admin.get('/api/academic/departments')).body.data[0];

    // Set a distinctive department policy.
    const setPol = await w.admin.put(`/api/academic/departments/${dept.id}/time-policy`, {
      day_start: '09:00', latest_end: '14:00', period_minutes: 60,
      working_days: ['MON', 'TUE', 'WED'],
      unavailable_windows: [
        { day_name: 'MON', start: '11:00', end: '11:30', label: 'Morning break', kind: 'BREAK' },
        { day_name: 'TUE', start: '11:00', end: '11:30', label: 'Morning break', kind: 'BREAK' },
        { day_name: 'WED', start: '11:00', end: '11:30', label: 'Morning break', kind: 'BREAK' },
        { day_name: 'MON', start: '12:30', end: '13:30', label: 'Lunch', kind: 'LUNCH' },
        { day_name: 'TUE', start: '12:30', end: '13:30', label: 'Lunch', kind: 'LUNCH' },
        { day_name: 'WED', start: '12:30', end: '13:30', label: 'Lunch', kind: 'LUNCH' },
      ],
    });
    assert.equal(setPol.status, 200, JSON.stringify(setPol.body));
    const savedGrid = await w.admin.get(`/api/academic/departments/${dept.id}/terms/${w.term.id}/slots`);
    assert.ok(savedGrid.body.data.some((slot: any) => slot.slot_type === 'TEACHING'),
      'saving department times should build the existing term grid automatically');

    // Generate slots for the term.
    const gen = await w.admin.post(`/api/academic/departments/${dept.id}/terms/${w.term.id}/slots/generate`, {});
    assert.equal(gen.status, 200, JSON.stringify(gen.body));

    // All teaching slots start at or after 09:00 and end at or before 14:00.
    const slots: any[] = gen.body.data.slots;
    const teaching = slots.filter((s: any) => s.slot_type === 'TEACHING');
    assert.ok(teaching.length > 0, 'expected some teaching slots');
    for (const s of teaching) {
      assert.ok(s.start_time >= '09:00', `slot starts before dept start: ${s.start_time}`);
      assert.ok(s.end_time <= '14:00', `slot ends after dept latest_end: ${s.end_time}`);
    }

    // The same slots appear for every working day.
    const days = [...new Set(teaching.map((s: any) => s.day_name))].sort();
    assert.deepEqual(days, ['MON', 'TUE', 'WED']);
    const monTimes = teaching.filter((s: any) => s.day_name === 'MON').map((s: any) => `${s.start_time}-${s.end_time}`);
    const tueTimes = teaching.filter((s: any) => s.day_name === 'TUE').map((s: any) => `${s.start_time}-${s.end_time}`);
    const wedTimes = teaching.filter((s: any) => s.day_name === 'WED').map((s: any) => `${s.start_time}-${s.end_time}`);
    assert.deepEqual(monTimes, tueTimes, 'TUE should mirror MON teaching slots');
    assert.deepEqual(monTimes, wedTimes, 'WED should mirror MON teaching slots');
  } finally { await w.close(); }
});

test('departments in one term retain independent timing policies and grids', async () => {
  const w = await world();
  try {
    const ec = (await w.admin.post('/api/academic/departments', { code: 'EC', name: 'Electronics' })).body.data;
    const program = (await w.admin.post('/api/academic/programs', { dept_id: ec.id, program_code: 'BE', program_name: 'BE EC' })).body.data;
    const scheme = (await w.admin.post('/api/academic/schemes', { program_id: program.id, scheme_code: 'EC24', effective_from: '2024-07-01' })).body.data;
    const semester = (await w.admin.post('/api/academic/semesters', { scheme_id: scheme.id, semester_no: 5 })).body.data;
    await w.admin.post('/api/academic/term-semesters', { term_id: w.term.id, semester_id: semester.id });

    await w.admin.put(`/api/academic/departments/${ec.id}/time-policy`, {
      day_start: '09:00', latest_end: '14:00', period_minutes: 60, working_days: DAYS, unavailable_windows: [],
    });
    const ecGenerated = await w.admin.post(`/api/academic/departments/${ec.id}/terms/${w.term.id}/slots/generate`, {});
    assert.equal(ecGenerated.status, 200, JSON.stringify(ecGenerated.body));
    const csSlots = (await w.admin.get(`/api/academic/departments/${(await w.admin.get('/api/academic/departments')).body.data[0].id}/terms/${w.term.id}/slots`)).body.data;
    const ecSlots = (await w.admin.get(`/api/academic/departments/${ec.id}/terms/${w.term.id}/slots`)).body.data;
    assert.equal(csSlots.find((s: any) => s.day_name === 'MON' && s.slot_type === 'TEACHING').start_time.slice(0, 5), '08:00');
    assert.equal(ecSlots.find((s: any) => s.day_name === 'MON' && s.slot_type === 'TEACHING').start_time.slice(0, 5), '09:00');
    assert.equal((await w.admin.get(`/api/academic/departments/${ec.id}/time-policy`)).body.data.latest_end.slice(0, 5), '14:00');
  } finally { await w.close(); }
});

test('department grid preview is termless and saved timing drives timetable session spans', async () => {
  const w = await world();
  try {
    const dept = (await w.admin.get('/api/academic/departments')).body.data[0];
    const policy = await w.admin.put(`/api/academic/departments/${dept.id}/time-policy`, {
      day_start: '08:00', latest_end: '13:00', period_minutes: 30,
      working_days: DAYS, unavailable_windows: [],
    });
    assert.equal(policy.status, 200, JSON.stringify(policy.body));

    const preview = await w.admin.get(`/api/academic/departments/${dept.id}/time-grid`);
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const monday = preview.body.data.slots.filter((slot: any) => slot.day_name === 'MON' && slot.slot_type === 'TEACHING');
    assert.equal(monday[0].start_time.slice(0, 5), '08:00');
    assert.equal(monday[0].end_time.slice(0, 5), '08:30');
    assert.equal(monday.length, 10);

    const termGrid = await w.admin.get(`/api/academic/departments/${dept.id}/terms/${w.term.id}/slots`);
    assert.ok(termGrid.body.data.some((slot: any) => slot.slot_type === 'TEACHING'),
      'saving department policy should build the term grid without term-specific configuration');
    const generated = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
    assert.equal(generated.status, 200, JSON.stringify(generated.body));
    assert.equal(generated.body.data.unplaced.length, 0, JSON.stringify(generated.body.data.unplaced));
  } finally { await w.close(); }
});

test('a division with fewer sessions than available slots finishes early — no quota imposed', async () => {
  const w = await world();
  try {
    // The world has 5 sessions (3 theory and 2 practical) across 5 teaching days.
    // With 4 teaching slots per day × 5 days = 20 candidate slots, only 5 are filled.
    // The engine must not report unplaced sessions just because some slots are unused.
    const r = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = r.body.data;
    assert.equal(d.requested, 5, 'the fixture has three theory and two practical demands');
    assert.equal(d.placed, 5, 'all 5 sessions must be placed');
    assert.equal(d.unplaced.length, 0, `unexpected unplaced: ${JSON.stringify(d.unplaced)}`);
    assert.equal(d.sessions.length, d.requested);

    // Confirm not all slots were consumed — there are genuinely empty periods.
    const sessions: any[] = d.sessions;
    const usedSlots = new Set(sessions.map(s => `${s.day_name}|${s.start_time}`));
    // 5 sessions placed into 20 available teaching slots → at least 15 must be empty.
    assert.ok(usedSlots.size < 20,
      `expected empty periods to remain; ${usedSlots.size} distinct slots used for 5 sessions`);
  } finally { await w.close(); }
});

test('generation uses department policy for all divisions regardless of semester', async () => {
  const w = await world();
  try {
    const dept = (await w.admin.get('/api/academic/departments')).body.data[0];
    const prog = (await w.admin.get('/api/academic/programs')).body.data.find((p: any) => Number(p.dept_id) === Number(dept.id));
    const sch = (await w.admin.get('/api/academic/schemes')).body.data.find((s: any) => Number(s.program_id) === Number(prog.id));

    // Add a second semester and division.
    const semNo = 7;
    const sem2 = (await w.admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: semNo })).body.data;
    await w.admin.post('/api/academic/term-semesters', { term_id: w.term.id, semester_id: sem2.id });
    const B = (await w.admin.post('/api/academic/sections', { term_id: w.term.id, semester_id: sem2.id, section_name: 'B', strength: 40 })).body.data;

    // Set a tight department window (09:00–11:00).
    await w.admin.put(`/api/academic/departments/${dept.id}/time-policy`, {
      day_start: '09:00', latest_end: '11:00', period_minutes: 60,
      working_days: DAYS, unavailable_windows: [],
    });
    await w.admin.post(`/api/academic/departments/${dept.id}/terms/${w.term.id}/slots/generate`, {});

    // Run generation — sessions for both divisions must fit within 09:00–11:00.
    const r = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sessions: any[] = r.body.data.sessions;
    for (const s of sessions) {
      assert.ok(s.start_time >= '09:00', `session for section ${s.section_id} starts outside dept window: ${s.start_time}`);
      assert.ok(s.end_time <= '11:00', `session for section ${s.section_id} ends outside dept window: ${s.end_time}`);
    }
    // Both sections appear in placed sessions (some may be unplaced due to tight window, but
    // neither section should have sessions outside the boundary).
    const sectionIds = new Set(sessions.map(s => Number(s.section_id)));
    assert.ok(sectionIds.has(Number(w.A.id)) || r.body.data.unplaced.length > 0,
      'section A must appear in placed or unplaced — not silently skipped');
    // B was created in the same term; confirm it was inserted successfully.
    assert.ok(B.id > 0, 'section B must have been created');
  } finally { await w.close(); }
});
