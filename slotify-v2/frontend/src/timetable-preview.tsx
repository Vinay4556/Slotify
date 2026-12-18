import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles.css';
import OfficialTimetable, { DepartmentSlot, OfficialSession } from './components/OfficialTimetable';

const periods = [
  ['08:00', '09:00'], ['09:00', '10:00'], ['10:30', '11:30'], ['11:30', '12:30'],
  ['13:30', '14:30'], ['14:30', '15:30'], ['15:30', '16:30'], ['16:30', '17:30'],
];
const weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const slots: DepartmentSlot[] = weekdays.flatMap(day => [
  ...periods.map(([start_time, end_time]) => ({ day_name: day, start_time, end_time, slot_type: 'TEACHING' as const })),
  { day_name: day, start_time: '10:00', end_time: '10:30', slot_type: 'BREAK', label: 'Morning break' },
  { day_name: day, start_time: '12:30', end_time: '13:30', slot_type: 'LUNCH', label: 'Lunch' },
]);

const sampleSessions: OfficialSession[] = [
  { id: 1, session_key: 'preview-1', section_id: 501, batch_id: null, subject_id: 1, component: 'THEORY', faculty_id: 1, day_name: 'MON', start_time: '08:00', end_time: '09:00', room_id: 1 },
  { id: 2, session_key: 'preview-2', section_id: 501, batch_id: null, subject_id: 2, component: 'THEORY', faculty_id: 2, day_name: 'MON', start_time: '09:00', end_time: '10:00', room_id: 1 },
  { id: 3, session_key: 'preview-3', section_id: 501, batch_id: null, subject_id: 3, component: 'THEORY', faculty_id: 3, day_name: 'MON', start_time: '10:30', end_time: '11:30', room_id: 1 },
  { id: 4, session_key: 'preview-4', section_id: 501, batch_id: null, subject_id: 4, component: 'THEORY', faculty_id: 4, day_name: 'MON', start_time: '11:30', end_time: '12:30', room_id: 1 },
  { id: 5, session_key: 'preview-5', section_id: 501, batch_id: null, subject_id: 5, component: 'LAB', faculty_id: 5, day_name: 'MON', start_time: '13:30', end_time: '16:30', room_id: 2 },
  { id: 6, session_key: 'preview-6', section_id: 501, batch_id: null, subject_id: 6, component: 'LAB', faculty_id: 6, day_name: 'TUE', start_time: '08:00', end_time: '10:00', room_id: 2 },
  { id: 8, session_key: 'preview-8', section_id: 501, batch_id: null, subject_id: 2, component: 'THEORY', faculty_id: 2, day_name: 'WED', start_time: '09:00', end_time: '10:00', room_id: 1 },
  { id: 9, session_key: 'preview-9', section_id: 501, batch_id: null, subject_id: 1, component: 'THEORY', faculty_id: 1, day_name: 'WED', start_time: '10:30', end_time: '11:30', room_id: 1 },
  { id: 10, session_key: 'preview-10', section_id: 501, batch_id: null, subject_id: 4, component: 'THEORY', faculty_id: 4, day_name: 'THU', start_time: '08:00', end_time: '09:00', room_id: 1 },
  { id: 11, session_key: 'preview-11', section_id: 501, batch_id: null, subject_id: 3, component: 'THEORY', faculty_id: 3, day_name: 'THU', start_time: '09:00', end_time: '10:00', room_id: 1 },
  { id: 12, session_key: 'preview-12', section_id: 501, batch_id: null, subject_id: 5, component: 'LAB', faculty_id: 5, day_name: 'FRI', start_time: '08:00', end_time: '11:00', room_id: 2 },
  { id: 13, session_key: 'preview-13', section_id: 501, batch_id: null, subject_id: 7, component: 'PROJECT', faculty_id: 8, day_name: 'SAT', start_time: '09:00', end_time: '11:00', room_id: 1 },
];

const props: React.ComponentProps<typeof OfficialTimetable> = {
  sessions: sampleSessions,
  sections: [{ id: 501, section_name: 'B', semester_id: 5, term_id: 7 }],
  semesters: [{ id: 5, semester_no: 5, scheme_id: 4 }],
  schemes: [{ id: 4, program_id: 3 }],
  programs: [{ id: 3, dept_id: 2, program_name: 'Computer Science and Engineering', degree_label: 'B.E.' }],
  departments: [{ id: 2, code: 'CSE', name: 'Computer Science and Engineering' }],
  subjects: [
    { id: 1, course_code: '25ECSC309', course_name: 'Deep Learning' },
    { id: 2, course_code: '25ECSC304', course_name: 'Cryptography and Network Security' },
    { id: 3, course_code: '26ECSC312', course_name: 'Wireless and Mobile Networks' },
    { id: 4, course_code: '26ECSC313', course_name: 'Microcontroller and Embedded Systems' },
    { id: 5, course_code: '26ECS346', course_name: 'AI Assisted Software Development Lab' },
    { id: 6, course_code: '26ECSE347', course_name: 'Cyber Security Lab' },
    { id: 7, course_code: '25ECSW301', course_name: 'Mini Project' },
  ],
  faculty: [
    { id: 1, name: 'Tabassum J' }, { id: 2, name: 'Neha Nimbalkar' }, { id: 3, name: 'Madhurani S' },
    { id: 4, name: 'Amey Muchandi' }, { id: 5, name: 'Dr. Santosh Pattar' }, { id: 6, name: 'Sushmita P' },
    { id: 7, name: 'Ashwini B' }, { id: 8, name: 'Sushmita P' },
  ],
  rooms: [{ id: 1, room_code: 'MB204' }, { id: 2, room_code: 'Project Lab' }, { id: 3, room_code: 'Lab 2' }],
  term: { parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31', year_id: 1 },
  termId: 7,
  years: [{ id: 1, label: '2026–27' }],
  policy: {
    day_start: '08:00', latest_end: '17:30', period_minutes: 60, working_days: weekdays,
    unavailable_windows: [{ day_name: 'MON', start: '12:30', end: '13:30', label: 'Lunch', kind: 'LUNCH' }],
  },
  slots,
  gridWarnings: [],
  policyError: '',
  metadataError: '',
  unplacedCount: 0,
  editable: false,
  onEdit: () => undefined,
};

function TimetablePreview() {
  return <main className="main">
    <p className="msg info" style={{ maxWidth: 1100, margin: '0 auto 12px' }}>
      DEMO PREVIEW — example data to show the print layout only. This is not a generated timetable or saved academic data.
    </p>
    <div style={{ maxWidth: 1400, margin: '0 auto' }}><OfficialTimetable {...props} /></div>
  </main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><TimetablePreview /></React.StrictMode>);
