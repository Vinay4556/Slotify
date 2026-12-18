import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

/** CS odd cycle: semesters 3, 5, 7; two subjects each (3 h theory, one division). Three faculty with logins. */
async function world() {
  const app = await freshApp('elig');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sems: Record<number, any> = {};
  const subj: Record<string, any> = {};
  const aud: Record<string, any> = {};
  for (const n of [3, 5, 7]) {
    const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: n })).body.data;
    sems[n] = sem;
    await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
    const A = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 60 })).body.data;
    for (const tag of ['A', 'B']) {
      const s = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: `S${n}${tag}`, course_name: `Sub ${n}${tag}` })).body.data;
      const line = (await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: s.id })).body.data;
      const comp = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
      await admin.patch(`/api/curriculum/lines/${line.id}`, { verification: 'VERIFIED' });
      const off = (await admin.post('/api/curriculum/offerings', { term_id: term.id, component_id: comp.id })).body.data;
      aud[`S${n}${tag}`] = (await admin.post('/api/curriculum/audiences', { offering_id: off.id, section_id: A.id })).body.data;
      subj[`S${n}${tag}`] = s;
    }
  }
  const coordU = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coordU.temporaryPassword);
  const fac: any[] = [];
  for (let i = 1; i <= 3; i++) {
    const u = (await admin.post('/api/admin/users', { username: `fac${i}`, display_name: `Fac ${i}`, role: 'FACULTY', department_id: cs.id })).body.data;
    const p = (await admin.post('/api/faculty/profiles', { dept_id: cs.id, name: `Faculty ${i}` })).body.data;
    await admin.put(`/api/faculty/profiles/${p.id}/login`, { user_id: u.user.id });
    fac.push({ profile: p, client: await signIn(app.base, `fac${i}`, u.temporaryPassword) });
  }
  const ref = (code: string) => ({ subject_id: subj[code].id, semester_id: sems[Number(code[1])].id });
  return { ...app, admin, coordC, cs, term, sems, subj, aud, fac, ref };
}

const submitForm = (w: any, i: number, current: string[], future: string[] = []) => w.fac[i].client.post(`/api/preferences/terms/${w.term.id}/submit`,
  { current_subjects: current.map(w.ref), future_subjects: future.map(w.ref), confirmed: true });
const approveAll = (w: any, i: number) => w.coordC.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.fac[i].profile.id, decision: 'ACCEPT' });
const preview = (w: any) => w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [3, 5, 7].map(n => w.sems[n].id) });

test('the planner uses only approved eligibility: selections pending review and future interests are never assigned', async () => {
  const w = await world();
  try {
    assert.equal((await submitForm(w, 0, ['S3A', 'S3B', 'S5A', 'S5B', 'S7A'], ['S7B'])).status, 200);
    assert.equal((await submitForm(w, 1, ['S3A'])).status, 200); // left pending
    await approveAll(w, 0);
    const p = await preview(w);
    assert.equal(p.status, 200, JSON.stringify(p.body));
    const result = p.body.data.result;
    assert.ok(result.assignments.every((a: any) => a.faculty_id === w.fac[0].profile.id), 'only the approved faculty member is used');
    assert.equal(new Set(result.assignments.map((a: any) => a.subject_id)).size, 3, 'three distinct subjects at most, across all semesters');
    assert.equal(p.body.data.optimizer_status, 'PARTIAL');
    const report = result.report;
    assert.equal(report.required_hours, 18);
    assert.equal(report.allocated_hours, 9);
    assert.equal(report.uncovered_hours, 9);
    const s7b = report.unassigned.find((u: any) => u.subject_code === 'S7B');
    assert.ok(s7b, 'a future-interest subject stays uncovered');
    assert.equal(s7b.code, 'NO_ELIGIBLE_FACULTY');
    assert.ok(report.unassigned.some((u: any) => u.reason_codes.includes('SUBJECT_LIMIT')));
    const f2 = report.faculty.find((f: any) => f.faculty_id === w.fac[1].profile.id);
    assert.match(f2.not_assigned_reasons[0], /waiting for coordinator approval/);
    const f3 = report.faculty.find((f: any) => f.faculty_id === w.fac[2].profile.id);
    assert.match(f3.not_assigned_reasons[0], /form not submitted/);
    assert.equal(report.faculty_at_subject_limit, 1);
  } finally { await w.close(); }
});

test('a partial preview is applied only with explicit confirmation; nothing is fabricated', async () => {
  const w = await world();
  try {
    await submitForm(w, 0, ['S3A', 'S3B', 'S5A', 'S5B']);
    await approveAll(w, 0);
    const p = (await preview(w)).body.data;
    const refused = await w.coordC.post(`/api/allocation/previews/${p.id}/apply`, {});
    assert.equal(refused.body.error.code, 'PARTIAL_CONFIRMATION_REQUIRED');
    const validation = (await w.coordC.get(`/api/allocation/previews/${p.id}/validation`)).body.data;
    assert.equal(validation.apply_requires_accept_partial, true);
    const applied = await w.coordC.post(`/api/allocation/previews/${p.id}/apply`, { accept_partial: true });
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.equal(applied.body.data.assignment_ids.length, 3);
    const rows = await w.store.list('faculty_assignments');
    assert.ok(rows.every(r => r.source === 'ELIGIBILITY'));
    const summary = (await w.coordC.get(`/api/allocation/terms/${w.term.id}/workload-summary`)).body.data;
    const f1 = summary.faculty.find((f: any) => f.faculty_id === w.fac[0].profile.id);
    assert.equal(f1.subject_count, 3);
    assert.equal(f1.at_subject_limit, true);
    assert.equal(f1.teaching_hours, 9);
  } finally { await w.close(); }
});

test('two eligible faculty share the demand fairly instead of one taking everything', async () => {
  const w = await world();
  try {
    for (const i of [0, 1]) { await submitForm(w, i, ['S3A', 'S3B', 'S5A', 'S5B', 'S7A', 'S7B']); await approveAll(w, i); }
    const p = (await preview(w)).body.data;
    assert.equal(p.optimizer_status, 'OPTIMAL');
    const hours = (fid: number) => p.result.assignments.filter((a: any) => a.faculty_id === fid).reduce((s: number, a: any) => s + a.weekly_hours, 0);
    assert.equal(hours(w.fac[0].profile.id), 9);
    assert.equal(hours(w.fac[1].profile.id), 9);
  } finally { await w.close(); }
});

test('manual assignment enforces the global three-subject limit; an override needs a reason and is audited', async () => {
  const w = await world();
  try {
    await submitForm(w, 0, ['S3A', 'S3B', 'S5A', 'S5B']);
    await approveAll(w, 0);
    for (const code of ['S3A', 'S3B', 'S5A']) {
      const r = await w.coordC.post('/api/allocation/assignments', { audience_id: w.aud[code].id, faculty_id: w.fac[0].profile.id });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    const fourth = await w.coordC.post('/api/allocation/assignments', { audience_id: w.aud.S5B.id, faculty_id: w.fac[0].profile.id });
    assert.equal(fourth.status, 409);
    assert.equal(fourth.body.error.code, 'SUBJECT_LIMIT');
    const forced = await w.coordC.post('/api/allocation/assignments', { audience_id: w.aud.S5B.id, faculty_id: w.fac[0].profile.id,
      subject_limit_override_reason: 'Faculty shortage approved by HOD' });
    assert.equal(forced.status, 200, JSON.stringify(forced.body));
    assert.ok(forced.body.data.warnings.some((x: string) => /Emergency override/.test(x)));
    assert.ok((await w.store.list('audit_log')).some(a => a.action === 'ASSIGNMENT_SUBJECT_LIMIT_OVERRIDE'));
    const rep = (await w.coordC.get(`/api/readiness/terms/${w.term.id}`)).body.data;
    const rule = rep.rules.find((r: any) => r.rule_id === 'FACULTY-ELIGIBILITY');
    assert.ok(rule.messages.some((m: string) => /emergency override/.test(m)));
  } finally { await w.close(); }
});

test('readiness reports pending forms, subjects without approved faculty, and assignments without eligibility', async () => {
  const w = await world();
  try {
    await submitForm(w, 0, ['S3A']);
    const rep = (await w.coordC.get(`/api/readiness/terms/${w.term.id}`)).body.data;
    const rule = rep.rules.find((r: any) => r.rule_id === 'FACULTY-ELIGIBILITY');
    assert.equal(rule.status, 'WARNING');
    assert.ok(rule.messages.some((m: string) => /waiting for coordinator approval: Faculty 1/.test(m)));
    assert.ok(rule.messages.some((m: string) => /not yet submitted/.test(m)));
    assert.ok(rule.messages.some((m: string) => /No faculty member has approved eligibility for: .*S3A/.test(m)));
    // An eligibility-sourced assignment whose eligibility is later withdrawn is a blocker.
    await approveAll(w, 0);
    await w.coordC.post('/api/allocation/assignments', { audience_id: w.aud.S3A.id, faculty_id: w.fac[0].profile.id });
    const row = (await w.store.list('faculty_subject_eligibility'))[0];
    await w.store.transaction(tx => tx.update('faculty_subject_eligibility', row.id, { status: 'REJECTED' }));
    const after = (await w.coordC.get(`/api/readiness/terms/${w.term.id}`)).body.data.rules.find((r: any) => r.rule_id === 'FACULTY-ELIGIBILITY');
    assert.equal(after.status, 'BLOCKER');
    assert.ok(after.messages.some((m: string) => /assigned S3A without approved eligibility/.test(m)));
  } finally { await w.close(); }
});

test('a coordinator cannot remove an approved subject that is already assigned', async () => {
  const w = await world();
  try {
    await submitForm(w, 0, ['S3A', 'S5A']);
    await approveAll(w, 0);
    await w.coordC.post('/api/allocation/assignments', { audience_id: w.aud.S3A.id, faculty_id: w.fac[0].profile.id });
    const r = await w.coordC.post(`/api/preferences/terms/${w.term.id}/eligibility/decisions`, { faculty_id: w.fac[0].profile.id,
      decisions: [{ ...w.ref('S3A'), decision: 'REJECT', remarks: 'Wrong subject' }] });
    assert.equal(r.body.error.code, 'ELIGIBILITY_IN_USE');
    const ok = await w.coordC.post(`/api/preferences/terms/${w.term.id}/eligibility/decisions`, { faculty_id: w.fac[0].profile.id,
      decisions: [{ ...w.ref('S5A'), decision: 'REJECT', remarks: 'Not this cycle' }] });
    assert.equal(ok.status, 200);
  } finally { await w.close(); }
});
