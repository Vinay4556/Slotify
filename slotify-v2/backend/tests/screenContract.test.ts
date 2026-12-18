/**
 * The screens read particular fields from the server's answers. This test calls each such endpoint on a real
 * server with real data, and checks those fields exist with the expected kind of value.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support/timetableWorld.js';

const hm = /^\d{2}:\d{2}$/;
const has = (o: any, keys: string[], where: string) => { for (const k of keys) assert.ok(o != null && k in o, `${where}: missing ${k}`); };

test('the answers the screens rely on have the fields the screens read', async () => {
  const w = await world();
  try {
    // Academic setup
    const dept = (await w.admin.get('/api/academic/departments')).body.data[0];
    const policy = (await w.admin.get(`/api/academic/departments/${dept.id}/time-policy`)).body.data;
    has(policy, ['day_start', 'latest_end', 'period_minutes', 'working_days', 'unavailable_windows'], 'department policy');
    const year2 = (await w.admin.post('/api/academic/years', { label: '2027-28', start_date: '2027-07-01', end_date: '2028-06-30' })).body.data;
    const term2 = (await w.admin.post('/api/academic/terms', { year_id: year2.id, parity: 'ODD', start_date: '2027-07-01', end_date: '2027-12-31' })).body.data;
    assert.equal((await w.admin.get(`/api/academic/term-policy/${term2.id}`)).status, 404, 'term policy route is removed');
    const slots = (await w.admin.get(`/api/academic/departments/${dept.id}/terms/${w.term.id}/slots`)).body.data;
    has(slots[0], ['id', 'start_time', 'end_time', 'slot_type'], 'slot');

    // Users and roles
    const roles = (await w.admin.get('/api/admin/roles')).body.data;
    has(roles, ['grants', 'catalogue', 'roles'], 'roles');
    assert.ok(Array.isArray(roles.catalogue) && Array.isArray(roles.roles) && Array.isArray(roles.grants.COORDINATOR));
    const users = (await w.admin.get('/api/admin/users')).body.data;
    has(users[0], ['id', 'username', 'display_name', 'role', 'department_id', 'is_active'], 'user');
    const made = (await w.admin.post('/api/admin/users', { username: 'contract.user', display_name: 'Contract User', role: 'FACULTY', department_id: dept.id })).body.data;
    has(made, ['user', 'temporaryPassword'], 'new user');
    const reset = (await w.admin.post(`/api/admin/users/${made.user.id}/reset-password`)).body.data;
    has(reset, ['temporary_password'], 'password reset');

    // Faculty
    const avail = (await w.admin.get(`/api/faculty/profiles/${w.fac[0].id}/availability?term_id=${w.term.id}`)).body.data;
    has(avail, ['entries'], 'availability');
    has(avail.entries[0], ['id', 'day_name', 'start_time', 'end_time', 'status', 'source', 'reason'], 'availability entry');
    const load = (await w.admin.get(`/api/faculty/profiles/${w.fac[0].id}/workload?year_id=${w.year.id}`)).body.data;
    has(load, ['duty_hours', 'teaching_pending', 'result'], 'workload');
    has(load.result, ['verdict', 'limit', 'tolerance'], 'workload result');
    const roomAvail = (await w.admin.get(`/api/rooms/rooms/${w.room.id}/availability?term_id=${w.term.id}`)).body.data;
    has(roomAvail[0], ['day_name', 'start_time', 'end_time', 'status'], 'room availability');

    // Allocation and preferences
    const plan = (await w.coordC.get(`/api/allocation/terms/${w.term.id}/plan`)).body.data;
    has(plan[0], ['audience_id', 'subject_code', 'subject_name', 'component', 'division', 'batch', 'required_role', 'assigned', 'blockers'], 'plan row');
    has(plan[0].assigned[0], ['assignment_id', 'faculty', 'role', 'status', 'source', 'weekly_hours'], 'plan assignment');
    const rules = (await w.coordC.get(`/api/preferences/terms/${w.term.id}/rules`)).body.data;
    has(rules, ['max_faculty_per_subject', 'max_picks_per_faculty', 'set'], 'preference rules');
    assert.ok(Array.isArray((await w.coordC.get(`/api/preferences/terms/${w.term.id}/submissions`)).body.data));
    const offChecks = (await w.admin.get(`/api/curriculum/terms/${w.term.id}/offering-checks`)).body.data;
    assert.ok(Array.isArray(offChecks));

    // Timetable: generation, versions, sessions (times must be HH:MM, as the edit form sends them back), compare, published view
    const gen = (await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true })).body.data;
    has(gen, ['saved', 'version_id', 'version_no', 'requested', 'placed', 'unplaced', 'budget_reached', 'quality'], 'generation');
    has(gen.quality, ['q1_violations', 'q2_violations'], 'quality');
    const versions = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/versions`)).body.data;
    has(versions[0], ['id', 'version_no', 'status', 'placed_count', 'unplaced_count', 'created_at'], 'version');
    const sessions = (await w.coordC.get(`/api/timetable/versions/${gen.version_id}/sessions`)).body.data;
    has(sessions[0], ['id', 'session_key', 'section_id', 'batch_id', 'subject_id', 'component', 'faculty_id', 'day_name', 'start_time', 'end_time', 'room_id'], 'session');
    assert.match(sessions[0].start_time, hm, 'session start is HH:MM, the form sends it back as is');
    assert.match(sessions[0].end_time, hm);
    const edited = (await w.coordC.post(`/api/timetable/versions/${gen.version_id}/edits`, { op: 'REMOVE', session_key: sessions[0].session_key, reason: 'Contract check' })).body.data;
    const cmp = (await w.coordC.get(`/api/timetable/compare?a=${gen.version_id}&b=${edited.version_id}`)).body.data;
    has(cmp, ['moved', 'added', 'removed', 'unchanged'], 'comparison');
    await w.coordC.post(`/api/timetable/versions/${gen.version_id}/submit`, {});
    await w.admin.post(`/api/timetable/versions/${gen.version_id}/review`, { decision: 'APPROVE' });
    const published = await w.admin.post(`/api/timetable/versions/${gen.version_id}/publish`, { effective_from: '2026-08-01' });
    assert.equal(published.status, 200, JSON.stringify(published.body));
    const pub = published.body.data;
    has(pub, ['notified'], 'publication');
    const view = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/published?date=2026-08-10`)).body.data;
    has(view, ['version_id', 'effective_from', 'sessions'], 'published view');
    has(view.sessions[0], ['day_name', 'start_time', 'end_time', 'subject_code', 'subject_name', 'component', 'teacher', 'room', 'division', 'batch'], 'published session');
    assert.match(view.sessions[0].start_time, hm);
    const notes = (await w.admin.get('/api/notifications')).body.data;
    assert.ok(Array.isArray(notes));
  } finally {
    await w.close();
  }
});
