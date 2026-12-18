/**
 * Tests for Excel timetable export generation with formula injection protection.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx';
import {
  generateTimetableWorkbook,
  sanitizeExcelCell,
  type TimetableExportData,
} from '../src/reports/excel.js';

describe('Excel Generation', () => {
  describe('sanitizeExcelCell', () => {
    it('returns empty string for null or undefined', () => {
      assert.equal(sanitizeExcelCell(null), '');
      assert.equal(sanitizeExcelCell(undefined), '');
    });

    it('returns string as-is for safe values', () => {
      assert.equal(sanitizeExcelCell('CS301'), 'CS301');
      assert.equal(sanitizeExcelCell('Dr. Smith'), 'Dr. Smith');
      assert.equal(sanitizeExcelCell('Room 101'), 'Room 101');
    });

    it('prefixes dangerous formula characters with single quote', () => {
      assert.equal(sanitizeExcelCell('=1+1'), "'=1+1");
      assert.equal(sanitizeExcelCell('+calc'), "'+calc");
      assert.equal(sanitizeExcelCell('-formula'), "'-formula");
      assert.equal(sanitizeExcelCell('@SUM(A1:A10)'), "'@SUM(A1:A10)");
    });

    it('prefixes tab and carriage return characters', () => {
      assert.equal(sanitizeExcelCell('\tmalicious'), "'\tmalicious");
      assert.equal(sanitizeExcelCell('\rmalicious'), "'\rmalicious");
    });

    it('prefixes pipe with formula prefix', () => {
      assert.equal(sanitizeExcelCell('=cmd|calc'), "'=cmd|calc");
      assert.equal(sanitizeExcelCell('@cmd|notepad'), "'@cmd|notepad");
    });

    it('converts numbers to strings', () => {
      assert.equal(sanitizeExcelCell(123), '123');
      assert.equal(sanitizeExcelCell(0), '0');
    });

    it('preserves negative numbers as numeric', () => {
      assert.equal(sanitizeExcelCell('-5'), '-5');
      assert.equal(sanitizeExcelCell('-123.45'), '-123.45');
      assert.equal(sanitizeExcelCell('-formula'), "'-formula");
    });
  });

  describe('generateTimetableWorkbook', () => {
    it('generates workbook with three sheets', () => {
      const data: TimetableExportData = {
        sessions: [
          {
            day_name: 'MON',
            start_time: '09:00',
            end_time: '10:00',
            subject_code: 'CS301',
            section_name: 'Semester 5 Section A',
            faculty_name: 'Dr. Smith',
            room_code: 'R101',
            component: 'THEORY',
            batch_name: null,
          },
        ],
        faculty_schedule: [
          {
            faculty_name: 'Dr. Smith',
            total_hours: 1.0,
            sessions_count: 1,
            days: ['MON'],
          },
        ],
        term_name: 'Odd Semester 2024-25',
        department_name: 'Computer Science',
        version_status: 'DRAFT',
      };

      const buffer = generateTimetableWorkbook(data);
      const wb = XLSX.read(buffer);

      assert.equal(wb.SheetNames.length, 3);
      assert.equal(wb.SheetNames[0], 'Class Timetable');
      assert.equal(wb.SheetNames[1], 'Faculty Schedule');
      assert.equal(wb.SheetNames[2], 'Instructions');
    });

    it('generates correct headers in class timetable sheet', () => {
      const data: TimetableExportData = {
        sessions: [],
        faculty_schedule: [],
        term_name: 'Test Term',
        department_name: 'Test Dept',
        version_status: 'DRAFT',
      };

      const buffer = generateTimetableWorkbook(data);
      const wb = XLSX.read(buffer);
      const sheet = wb.Sheets['Class Timetable'];
      const json = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][];

      assert.equal(json[0][0], 'Day');
      assert.equal(json[0][1], 'Start Time');
      assert.equal(json[0][2], 'End Time');
      assert.equal(json[0][3], 'Subject Code');
      assert.equal(json[0][4], 'Section');
      assert.equal(json[0][5], 'Faculty');
      assert.equal(json[0][6], 'Room');
      assert.equal(json[0][7], 'Component');
      assert.equal(json[0][8], 'Batch');
    });

    it('handles multiple sessions per faculty', () => {
      const data: TimetableExportData = {
        sessions: [
          {
            day_name: 'MON',
            start_time: '09:00',
            end_time: '10:00',
            subject_code: 'CS301',
            section_name: 'Semester 5 Section A',
            faculty_name: 'Dr. Smith',
            room_code: 'R101',
            component: 'THEORY',
            batch_name: null,
          },
          {
            day_name: 'TUE',
            start_time: '10:00',
            end_time: '11:00',
            subject_code: 'CS302',
            section_name: 'Semester 5 Section B',
            faculty_name: 'Dr. Smith',
            room_code: 'R102',
            component: 'LAB',
            batch_name: 'Batch 1',
          },
        ],
        faculty_schedule: [
          {
            faculty_name: 'Dr. Smith',
            total_hours: 2.0,
            sessions_count: 2,
            days: ['MON', 'TUE'],
          },
        ],
        term_name: 'Test Term',
        department_name: 'Test Dept',
        version_status: 'DRAFT',
      };

      const buffer = generateTimetableWorkbook(data);
      const wb = XLSX.read(buffer);
      const timetableSheet = wb.Sheets['Class Timetable'];
      const timetableJson = XLSX.utils.sheet_to_json(timetableSheet) as Array<Record<string, unknown>>;

      assert.equal(timetableJson.length, 2);
      assert.equal(timetableJson[0]['Day'], 'MON');
      assert.equal(timetableJson[1]['Day'], 'TUE');

      const facultySheet = wb.Sheets['Faculty Schedule'];
      const facultyJson = XLSX.utils.sheet_to_json(facultySheet) as Array<Record<string, unknown>>;

      assert.equal(facultyJson.length, 1);
      assert.equal(facultyJson[0]['Faculty Name'], 'Dr. Smith');
      assert.equal(facultyJson[0]['Sessions'], 2);
      assert.equal(facultyJson[0]['Weekly Hours'], '2.00');
    });

    it('escapes formula injection in user-provided fields', () => {
      const data: TimetableExportData = {
        sessions: [
          {
            day_name: 'MON',
            start_time: '09:00',
            end_time: '10:00',
            subject_code: '=1+1',
            section_name: '@SUM(A1:A10)',
            faculty_name: '+malicious',
            room_code: '-formula',
            component: 'THEORY',
            batch_name: '=cmd|calc',
          },
        ],
        faculty_schedule: [
          {
            faculty_name: '+malicious',
            total_hours: 1.0,
            sessions_count: 1,
            days: ['MON'],
          },
        ],
        term_name: '=DANGEROUS',
        department_name: '@BAD',
        version_status: 'DRAFT',
      };

      const buffer = generateTimetableWorkbook(data);
      const wb = XLSX.read(buffer);

      // Verify timetable sheet
      const timetableSheet = wb.Sheets['Class Timetable'];
      const timetableJson = XLSX.utils.sheet_to_json(timetableSheet) as Array<Record<string, unknown>>;

      assert.equal(timetableJson[0]['Subject Code'], "'=1+1");
      assert.equal(timetableJson[0]['Section'], "'@SUM(A1:A10)");
      assert.equal(timetableJson[0]['Faculty'], "'+malicious");
      assert.equal(timetableJson[0]['Room'], "'-formula");
      assert.equal(timetableJson[0]['Batch'], "'=cmd|calc");

      // Verify faculty sheet
      const facultySheet = wb.Sheets['Faculty Schedule'];
      const facultyJson = XLSX.utils.sheet_to_json(facultySheet) as Array<Record<string, unknown>>;

      assert.equal(facultyJson[0]['Faculty Name'], "'+malicious");

      // Verify instructions sheet
      const instructionsSheet = wb.Sheets['Instructions'];
      const instructionsJson = XLSX.utils.sheet_to_json(instructionsSheet, { header: 1 }) as string[][];
      
      // Find term and department rows (row indices: Term is row 2, Department is row 3)
      const termRow = instructionsJson.find(row => row[0] === 'Term:');
      const deptRow = instructionsJson.find(row => row[0] === 'Department:');
      
      assert.ok(termRow);
      assert.equal(termRow[1], "'=DANGEROUS");
      assert.ok(deptRow);
      assert.equal(deptRow[1], "'@BAD");
    });

    it('handles empty timetable', () => {
      const data: TimetableExportData = {
        sessions: [],
        faculty_schedule: [],
        term_name: 'Empty Term',
        department_name: 'Test Dept',
        version_status: 'DRAFT',
      };

      const buffer = generateTimetableWorkbook(data);
      const wb = XLSX.read(buffer);

      const timetableSheet = wb.Sheets['Class Timetable'];
      const timetableJson = XLSX.utils.sheet_to_json(timetableSheet) as Array<Record<string, unknown>>;
      assert.equal(timetableJson.length, 0);

      const facultySheet = wb.Sheets['Faculty Schedule'];
      const facultyJson = XLSX.utils.sheet_to_json(facultySheet) as Array<Record<string, unknown>>;
      assert.equal(facultyJson.length, 0);

      // Instructions sheet should still exist
      assert.ok(wb.Sheets['Instructions']);
    });

    it('handles null batch names correctly', () => {
      const data: TimetableExportData = {
        sessions: [
          {
            day_name: 'MON',
            start_time: '09:00',
            end_time: '10:00',
            subject_code: 'CS301',
            section_name: 'Semester 5 Section A',
            faculty_name: 'Dr. Smith',
            room_code: 'R101',
            component: 'THEORY',
            batch_name: null,
          },
        ],
        faculty_schedule: [],
        term_name: 'Test Term',
        department_name: 'Test Dept',
        version_status: 'DRAFT',
      };

      const buffer = generateTimetableWorkbook(data);
      const wb = XLSX.read(buffer);
      const sheet = wb.Sheets['Class Timetable'];
      const json = XLSX.utils.sheet_to_json(sheet) as Array<Record<string, unknown>>;

      assert.equal(json[0]['Batch'], '');
    });

    it('includes instructions sheet with metadata', () => {
      const data: TimetableExportData = {
        sessions: [],
        faculty_schedule: [],
        term_name: 'Odd Semester 2024-25',
        department_name: 'Computer Science',
        version_status: 'PUBLISHED',
      };

      const buffer = generateTimetableWorkbook(data);
      const wb = XLSX.read(buffer);
      const sheet = wb.Sheets['Instructions'];
      const json = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][];

      // Check title row
      assert.equal(json[0][0], 'Timetable Export Information');

      // Check metadata rows exist
      const termRow = json.find(row => row[0] === 'Term:');
      const deptRow = json.find(row => row[0] === 'Department:');
      const statusRow = json.find(row => row[0] === 'Version Status:');

      assert.ok(termRow);
      assert.equal(termRow[1], 'Odd Semester 2024-25');
      assert.ok(deptRow);
      assert.equal(deptRow[1], 'Computer Science');
      assert.ok(statusRow);
      assert.equal(statusRow[1], 'PUBLISHED');
    });
  });
});
