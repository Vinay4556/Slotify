import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD, Client } from './helpers.js';
import { combine, fromMessages, RuleResult } from '../src/readiness/combine.js';

const r = (status: RuleResult['status'], id = 'X'): RuleResult => ({ rule_id: id, title: id, status, messages: [] });

test('a blocker stops readiness; a warning does not; a rule not built yet stops readiness', () => {
  assert.equal(combine([r('PASSED'), r('WARNING')]).ready, true);
  assert.equal(combine([r('PASSED'), r('BLOCKER')]).ready, false);
  assert.equal(combine([r('PASSED'), r('NOT_CHECKED')]).ready, false, 'an unchecked rule is never a pass');
});

test('an error message becomes a blocker; a warning becomes a warning; nothing found is a pass', () => {
  assert.equal(fromMessages('A', 'a', [{ severity: 'ERROR', message: 'x' }]).status, 'BLOCKER');
  assert.equal(fromMessages('A', 'a', [{ severity: 'WARNING', message: 'x' }]).status, 'WARNING');
  assert.equal(fromMessages('A', 'a', [{ severity: 'INFO', message: 'x' }]).status, 'PASSED');
  assert.equal(fromMessages('A', 'a', []).status, 'PASSED');
});

async function world() {
  const app = await freshApp('ready');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  const A = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 60 })).body.data;
  const subj = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'CS501', course_name: 'Compilers' })).body.data;
  const line = (await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: subj.id })).body.data;
  const comp = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
  const off = (await admin.post('/api/curriculum/offerings', { term_id: term.id, component_id: comp.id })).body.data;
  await admin.post('/api/curriculum/audiences', { offering_id: off.id, section_id: A.id });
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  return { ...app, admin, coordC, term, sem, A, line, subj, cs };
}

test('a term with missing setup is not ready, and each area says what is missing', async () => {
  const w = await world();
  const rep = (await w.admin.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.equal(rep.ready, false);
  const byId = Object.fromEntries(rep.rules.map((x: any) => [x.rule_id, x]));
  assert.equal(byId['TERM-STRUCTURE'].status, 'BLOCKER');
  assert.ok(byId['TERM-STRUCTURE'].messages.some((m: string) => /time policy|teaching days|slots/i.test(m)) || byId['TERM-STRUCTURE'].messages.length > 0);
  assert.equal(byId['CURR-GATE'].status, 'BLOCKER', 'the unverified line is blocked');
  assert.match(byId['CURR-GATE'].messages[0], /CS501/);
  assert.equal(byId['ALLOCATION'].status, 'BLOCKER', 'the division has no teacher');
  await w.close();
});

test('the rules the timetable needs are reported as not checked, never as passed', async () => {
  const w = await world();
  const rep = (await w.admin.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  const h1 = rep.rules.find((x: any) => x.rule_id === 'H1');
  assert.equal(h1.status, 'NOT_CHECKED');
  assert.ok(rep.summary.not_checked.some((x: any) => x.rule_id === 'H2'));
  assert.equal(rep.ready, false, 'with unchecked rules the term is never ready');
  await w.close();
});

test('verifying the curriculum clears only that gate; readiness still waits for the timetable rules', async () => {
  const w = await world();
  await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
  const rep = (await w.admin.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  const gate = rep.rules.find((x: any) => x.rule_id === 'CURR-GATE');
  assert.notEqual(gate.status, 'BLOCKER', 'the curriculum gate is now clear');
  assert.equal(rep.ready, false, 'the timetable rules are not built yet');
  await w.close();
});

test('only the coordinator or administrator sees the report', async () => {
  const w = await world();
  const fac = await w.admin.post('/api/admin/users', { username: 'fac.x', display_name: 'Fac Test', role: 'FACULTY', department_id: w.cs.id });
  const fc = await signIn(w.base, 'fac.x', fac.body.data.temporaryPassword);
  assert.equal((await fc.get(`/api/readiness/terms/${w.term.id}`)).status, 403);
  assert.equal((await w.coordC.get(`/api/readiness/terms/${w.term.id}`)).status, 200);
  assert.equal((await new Client(w.base).get(`/api/readiness/terms/${w.term.id}`)).status, 401);
  await w.close();
});
