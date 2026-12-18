/**
 * Excel timetable export with formula injection protection.
 * Generates a workbook with class timetable, faculty schedule, and instructions.
 */
import * as XLSX from 'xlsx';

export interface TimetableSession {
  day_name: string;
  start_time: string;
  end_time: string;
  subject_code: string;
  section_name: string;
  faculty_name: string;
  room_code: string;
  component: string;
  batch_name: string | null;
}

export interface FacultySchedule {
  faculty_name: string;
  total_hours: number;
  sessions_count: number;
  days: string[];
}

export interface TimetableExportData {
  sessions: TimetableSession[];
  faculty_schedule: FacultySchedule[];
  term_name: string;
  department_name: string;
  version_status: string;
}

/**
 * Sanitize a cell value to prevent Excel formula injection.
 * Prefixes dangerous characters with a single quote to force text interpretation.
 */
export function sanitizeExcelCell(value: unknown): string {
  if (value == null) return '';
  
  const str = String(value);
  
  // Empty strings are safe
  if (str.length === 0) return '';
  
  // Check if starts with formula trigger characters
  const firstChar = str.charAt(0);
  const formulaTriggers = ['=', '+', '@', '\t', '\r'];
  
  if (formulaTriggers.includes(firstChar)) {
    // Prefix with single quote to force text interpretation
    return `'${str}`;
  }
  
  // Handle minus: only escape if NOT a valid negative number
  if (firstChar === '-') {
    // Check if it's a valid negative number (- followed by digits)
    if (!/^-\d/.test(str)) {
      return `'${str}`;  // Escape -formula but allow -123
    }
  }
  
  // Check for potential CSV injection via pipe character combined with formula
  if (str.includes('|') && (str.startsWith('=') || str.startsWith('@'))) {
    return `'${str}`;
  }
  
  return str;
}

/**
 * Generate Excel workbook with three sheets: Class Timetable, Faculty Schedule, Instructions.
 */
export function generateTimetableWorkbook(data: TimetableExportData): Buffer {
  const wb = XLSX.utils.book_new();
  
  // Sheet 1: Class Timetable
  const timetableRows = data.sessions.map(s => [
    s.day_name,                          // Day (enum - safe)
    s.start_time,                        // Start (HH:MM format - safe)
    s.end_time,                          // End (HH:MM format - safe)
    sanitizeExcelCell(s.subject_code),   // Subject (user-provided)
    sanitizeExcelCell(s.section_name),   // Section (user-provided)
    sanitizeExcelCell(s.faculty_name),   // Faculty (user-provided)
    sanitizeExcelCell(s.room_code),      // Room (user-provided)
    s.component,                         // Component (enum - safe)
    sanitizeExcelCell(s.batch_name),     // Batch (user-provided, nullable)
  ]);
  
  const timetableSheet = XLSX.utils.aoa_to_sheet([
    ['Day', 'Start Time', 'End Time', 'Subject Code', 'Section', 'Faculty', 'Room', 'Component', 'Batch'],
    ...timetableRows,
  ]);
  
  // Set column widths for readability
  timetableSheet['!cols'] = [
    { wch: 10 },  // Day
    { wch: 10 },  // Start Time
    { wch: 10 },  // End Time
    { wch: 15 },  // Subject Code
    { wch: 25 },  // Section
    { wch: 25 },  // Faculty
    { wch: 12 },  // Room
    { wch: 12 },  // Component
    { wch: 15 },  // Batch
  ];
  
  XLSX.utils.book_append_sheet(wb, timetableSheet, 'Class Timetable');
  
  // Sheet 2: Faculty Schedule
  const facultyRows = data.faculty_schedule.map(f => [
    sanitizeExcelCell(f.faculty_name),   // Faculty name (user-provided)
    f.sessions_count,                    // Session count (number - safe)
    f.total_hours.toFixed(2),            // Total hours (number - safe)
    f.days.join(', '),                   // Days list (enum values - safe)
  ]);
  
  const facultySheet = XLSX.utils.aoa_to_sheet([
    ['Faculty Name', 'Sessions', 'Weekly Hours', 'Teaching Days'],
    ...facultyRows,
  ]);
  
  facultySheet['!cols'] = [
    { wch: 25 },  // Faculty Name
    { wch: 10 },  // Sessions
    { wch: 12 },  // Weekly Hours
    { wch: 30 },  // Teaching Days
  ];
  
  XLSX.utils.book_append_sheet(wb, facultySheet, 'Faculty Schedule');
  
  // Sheet 3: Instructions
  const instructions = [
    ['Timetable Export Information'],
    [''],
    ['Term:', sanitizeExcelCell(data.term_name)],
    ['Department:', sanitizeExcelCell(data.department_name)],
    ['Version Status:', data.version_status],
    ['Export Date:', new Date().toISOString().slice(0, 10)],
    [''],
    ['Sheet Descriptions:'],
    [''],
    ['Class Timetable:', 'Complete schedule of all classes with day, time, subject, section, faculty, room, and component.'],
    ['Faculty Schedule:', 'Summary of weekly teaching hours and session counts per faculty member.'],
    [''],
    ['Notes:'],
    ['- All times are in 24-hour HH:MM format'],
    ['- Components: THEORY, LAB, TUTORIAL, PROJECT, OTHER'],
    ['- Days: MON, TUE, WED, THU, FRI, SAT'],
    ['- Batch column is populated only for lab sessions'],
    [''],
    ['For questions contact your department timetable coordinator.'],
  ];
  
  const instructionsSheet = XLSX.utils.aoa_to_sheet(instructions);
  
  instructionsSheet['!cols'] = [
    { wch: 20 },  // Label column
    { wch: 80 },  // Value column
  ];
  
  XLSX.utils.book_append_sheet(wb, instructionsSheet, 'Instructions');
  
  // Generate buffer
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
