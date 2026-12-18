import { describe, it, expect } from 'vitest';
import { menuFor } from '../components/Layout';
import { timesOf } from '../pages/MyTimetable';

const can = (list: string[]) => (p: string) => list.includes(p);

describe('the menu shows each person only what they may use', () => {
  it('a student sees their timetable, and nothing about setup or generation', () => {
    const labels = menuFor('STUDENT', can(['timetable.view_published'])).map(i => i.label);
    expect(labels).toContain('My timetable');
    expect(labels).not.toContain('Generate timetable');
    expect(labels).not.toContain('Academic setup');
    expect(labels).not.toContain('Users and roles');
  });

  it('a faculty member sees their timetable and their teaching subjects', () => {
    const labels = menuFor('FACULTY', can(['preferences.submit', 'timetable.view_published'])).map(i => i.label);
    expect(labels).toContain('My timetable');
    expect(labels).toContain('My teaching subjects');
    expect(labels).not.toContain('Subject approvals');
    expect(labels).not.toContain('Allocation');
    expect(labels).not.toContain('Availability');
  });

  it('an administrator sees generation, allocation and readiness, but not user management', () => {
    const labels = menuFor('COORDINATOR', can(['academic.read', 'timetable.generate', 'assignments.manage', 'preferences.review', 'reports.generate'])).map(i => i.label);
    expect(labels).toEqual(expect.arrayContaining(['Generate timetable', 'Allocation', 'Readiness', 'Subject approvals', 'Reports']));
    expect(labels).not.toContain('Users and roles');
    expect(labels).not.toContain('Import sheets');
  });

  it('a coordinator sees setup, imports, approvals and users, but not generation', () => {
    const labels = menuFor('ADMIN', can(['academic.read', 'academic.write', 'users.manage', 'roles.manage', 'rooms.manage', 'faculty.manage', 'timetable.approve', 'timetable.publish', 'reports.generate'])).map(i => i.label);
    expect(labels).toEqual(expect.arrayContaining(['Academic setup', 'Rooms', 'Faculty', 'Import sheets', 'Approve and publish', 'Users and roles']));
    expect(labels).not.toContain('Generate timetable');
  });

  it('never shows a faculty member the separate dashboard link or any planning page', () => {
    const items = menuFor('FACULTY', can(['preferences.submit', 'timetable.view_published', 'academic.read']));
    expect(items.map(i => i.to)).toEqual(['/', '/timetable', '/preferences']);
  });
});

describe('timetable times', () => {
  it('lists each distinct class time once, in order', () => {
    const s = (start: string, end: string) => ({ day_name: 'MON', start_time: start, end_time: end, subject_code: 'X', subject_name: 'X',
      component: 'THEORY', teacher: 'T', room: 'R', division: 'A', batch: null });
    expect(timesOf([s('10:00', '11:00'), s('08:00', '09:00'), s('10:00', '11:00')])).toEqual(['08:00-09:00', '10:00-11:00']);
  });
});
