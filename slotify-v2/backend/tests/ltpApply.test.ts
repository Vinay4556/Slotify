import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64');

async function semesterV() {
  const app = await freshApp('ltp');
  const a = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await a.post('/api/academic/departments', { code: 'CS', name: 'Computer Science' })).body.data;
  const prog = (await a.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'B.E. CS' })).body.data;
  const sch = (await a.post('/api/academic/schemes', { program_id: prog.id, scheme_code: '2024-28', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await a.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  const file = await fs.readFile(path.join(here, '..', '..', 'docs', 'sheet-formats', 'curriculum_SemV_example.csv'));
  const up = (await a.post('/api/import/curriculum/uploads', { filename: 'semV.csv', semester_id: sem.id, printed_notation: 'CREDIT_UNITS', content_base64: b64(file) })).body.data;
  await a.post(`/api/import/curriculum/uploads/${up.id}/apply`, { create_new: true, change_ids: [] });
  return { ...app, a, sem, cs };
}

test('the real Semester V sheet: hours are suggested from the printed L-T-P and match the published timetable', async () => {
  const w = await semesterV();
  try {
    const list = (await w.a.get(`/api/curriculum/semesters/${w.sem.id}/suggested-components`)).body.data;
    const by = (code: string) => list.find((x: any) => x.course_code === code);
    // Nothing is saved yet.
    assert.ok(list.every((x: any) => x.has_components === false));
    assert.deepEqual(by('25ECSC304').suggested.map((c: any) => [c.component_type, c.weekly_hours, c.session_minutes]),
      [['THEORY', 3, 60], ['LAB', 2, 120]], 'CNS 3-0-1: three 1-hour classes and one 2-hour lab');
    assert.deepEqual(by('26ECSC309').suggested.map((c: any) => [c.component_type, c.weekly_hours]), [['THEORY', 4]], 'Deep Learning 4-0-0');
    assert.deepEqual(by('26ECP309').suggested.map((c: any) => [c.component_type, c.weekly_hours, c.session_minutes]), [['LAB', 3, 180]], 'Deep Learning Lab 0-0-1.5');
    // ATAR is printed 0-0-0 and is not guessed; the administrator is told to enter it.
    assert.deepEqual(by('23EHSA303').suggested, []);
    assert.match(by('23EHSA303').notes[0], /may still have a class/);

    // Apply the readable ones.
    const ids = list.filter((x: any) => x.suggested.length > 0).map((x: any) => x.curriculum_line_id);
    const applied = await w.a.post('/api/curriculum/suggested-components/apply', { semester_id: w.sem.id, curriculum_line_ids: ids });
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.equal(applied.body.data.subjects, ids.length);
    assert.match(applied.body.data.note, /room type/);

    // The saved parts give the sessions the printed timetable shows.
    const cnsLine = by('25ECSC304').curriculum_line_id;
    const comps = (await w.a.get(`/api/curriculum/lines/${cnsLine}/components`)).body.data;
    const theory = comps.find((c: any) => c.component_type === 'THEORY');
    const lab = comps.find((c: any) => c.component_type === 'LAB');
    assert.equal(Number(theory.weekly_hours) * 60 / Number(theory.session_minutes), 3, 'three theory sessions a week');
    assert.equal(Number(lab.weekly_hours) * 60 / Number(lab.session_minutes), 1, 'one lab block a week');
    assert.equal(lab.must_be_consecutive, true, 'the lab is one block');

    // A subject with parts is not quietly overwritten.
    const again = await w.a.post('/api/curriculum/suggested-components/apply', { semester_id: w.sem.id, curriculum_line_ids: [cnsLine] });
    assert.equal(again.body.error.code, 'ALREADY_HAS_PARTS');
    const replaced = await w.a.post('/api/curriculum/suggested-components/apply', { semester_id: w.sem.id, curriculum_line_ids: [cnsLine], replace: true });
    assert.equal(replaced.body.data.parts_replaced, 2);

    // A subject whose figure cannot be read is refused, not invented.
    const atar = by('23EHSA303').curriculum_line_id;
    const refused = await w.a.post('/api/curriculum/suggested-components/apply', { semester_id: w.sem.id, curriculum_line_ids: [atar] });
    assert.equal(refused.body.error.code, 'NOTHING_TO_SUGGEST');
  } finally {
    await w.close();
  }
});

test('applying hours returns the subject to unverified, so the timetable cannot use it until it is checked', async () => {
  const w = await semesterV();
  try {
    const list = (await w.a.get(`/api/curriculum/semesters/${w.sem.id}/suggested-components`)).body.data;
    const line = list.find((x: any) => x.course_code === '26ECSC309');
    await w.a.patch(`/api/curriculum/lines/${line.curriculum_line_id}`, { verification: 'VERIFIED' });
    await w.a.post('/api/curriculum/suggested-components/apply', { semester_id: w.sem.id, curriculum_line_ids: [line.curriculum_line_id] });
    const usable = (await w.a.get(`/api/curriculum/lines/${line.curriculum_line_id}/usable`)).body.data;
    assert.equal(usable.usable, false);
    assert.ok(usable.reasons.some((r: string) => /not verified/.test(r)));
  } finally {
    await w.close();
  }
});

test('a department whose practicals differ can use its own rule', async () => {
  const w = await semesterV();
  try {
    const list = (await w.a.get(`/api/curriculum/semesters/${w.sem.id}/suggested-components`)).body.data;
    const cns = list.find((x: any) => x.course_code === '25ECSC304');
    await w.a.post('/api/curriculum/suggested-components/apply', { semester_id: w.sem.id, curriculum_line_ids: [cns.curriculum_line_id],
      rule: { practical_hours_per_credit: 1, class_minutes: 60, practical_as_one_block: true } });
    const comps = (await w.a.get(`/api/curriculum/lines/${cns.curriculum_line_id}/components`)).body.data;
    assert.equal(Number(comps.find((c: any) => c.component_type === 'LAB').weekly_hours), 1);
  } finally {
    await w.close();
  }
});
