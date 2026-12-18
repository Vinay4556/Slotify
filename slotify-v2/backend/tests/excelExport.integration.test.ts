/**
 * Integration test for Excel export route authorization.
 * Tests that the route applies correct permissions and tenant restrictions.
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/index.js';
import { getVersionExportData } from '../src/timetable/service.js';
import type { PublicUser } from '../src/identity/service.js';

describe('Excel Export Integration', () => {
  it('getVersionExportData throws notFound for invalid version ID', async () => {
    // This test verifies error handling without requiring full database setup
    const mockStore = {
      get: async (table: string, id: number) => null,
      list: async () => [],
      transaction: async (fn: any) => fn(mockStore),
    } as unknown as Store;

    const mockUser: PublicUser = {
      id: 1,
      username: 'test',
      role: 'COORDINATOR',
      department_id: 1,
      display_name: 'Test User',
      is_active: true,
      must_change_password: false,
    };

    try {
      await getVersionExportData(mockStore, mockUser, 99999);
      assert.fail('Should have thrown notFound error');
    } catch (err: any) {
      assert.equal(err.status, 404);
    }
  });

  it('getVersionExportData throws forbidden for STUDENT role', async () => {
    const mockStore = {
      get: async (table: string, id: number) => {
        if (table === 'timetable_versions' && id === 1) {
          return { id: 1, term_id: 1, dept_id: 1, status: 'DRAFT' };
        }
        return null;
      },
      list: async () => [],
      transaction: async (fn: any) => fn(mockStore),
    } as unknown as Store;

    const mockUser: PublicUser = {
      id: 1,
      username: 'student',
      role: 'STUDENT',
      department_id: 1,
      display_name: 'Student User',
      is_active: true,
      must_change_password: false,
    };

    try {
      await getVersionExportData(mockStore, mockUser, 1);
      assert.fail('Should have thrown forbidden error');
    } catch (err: any) {
      assert.equal(err.status, 403);
      assert.ok(err.message.includes('not visible'));
    }
  });

  it('getVersionExportData throws forbidden for FACULTY role', async () => {
    const mockStore = {
      get: async (table: string, id: number) => {
        if (table === 'timetable_versions' && id === 1) {
          return { id: 1, term_id: 1, dept_id: 1, status: 'DRAFT' };
        }
        return null;
      },
      list: async () => [],
      transaction: async (fn: any) => fn(mockStore),
    } as unknown as Store;

    const mockUser: PublicUser = {
      id: 1,
      username: 'faculty',
      role: 'FACULTY',
      department_id: 1,
      display_name: 'Faculty User',
      is_active: true,
      must_change_password: false,
    };

    try {
      await getVersionExportData(mockStore, mockUser, 1);
      assert.fail('Should have thrown forbidden error');
    } catch (err: any) {
      assert.equal(err.status, 403);
      assert.ok(err.message.includes('not visible'));
    }
  });

  it('getVersionExportData returns empty data structure for valid but empty version', async () => {
    const mockStore = {
      get: async (table: string, id: number) => {
        if (table === 'timetable_versions' && id === 1) {
          return { id: 1, term_id: 1, dept_id: 1, status: 'DRAFT' };
        }
        if (table === 'semesters') return null;
        return null;
      },
      list: async (table: string) => {
        // Return empty arrays for all tables
        return [];
      },
      transaction: async (fn: any) => fn(mockStore),
    } as unknown as Store;

    const mockUser: PublicUser = {
      id: 1,
      username: 'coordinator',
      role: 'COORDINATOR',
      department_id: 1,
      display_name: 'Coordinator User',
      is_active: true,
      must_change_password: false,
    };

    const result = await getVersionExportData(mockStore, mockUser, 1);

    assert.ok(result);
    assert.ok(Array.isArray(result.sessions));
    assert.equal(result.sessions.length, 0);
    assert.ok(Array.isArray(result.faculty_schedule));
    assert.equal(result.faculty_schedule.length, 0);
    assert.equal(result.term_name, 'Unknown Term');
    assert.equal(result.department_name, 'Unknown Department');
    assert.equal(result.version_status, 'DRAFT');
  });

  it('getVersionExportData calculates faculty hours correctly from sessions', async () => {
    const mockStore = {
      get: async (table: string, id: number) => {
        if (table === 'timetable_versions' && id === 1) {
          return { id: 1, term_id: 1, dept_id: 1, status: 'DRAFT' };
        }
        if (table === 'semesters') return null;
        return null;
      },
      list: async (table: string) => {
        if (table === 'timetable_sessions') {
          return [
            {
              version_id: 1,
              section_id: 1,
              subject_id: 1,
              faculty_id: 10,
              room_id: 1,
              day_name: 'MON',
              start_time: '09:00:00',
              end_time: '10:00:00',
              component: 'THEORY',
              batch_id: null,
            },
            {
              version_id: 1,
              section_id: 1,
              subject_id: 1,
              faculty_id: 10,
              room_id: 1,
              day_name: 'TUE',
              start_time: '10:00:00',
              end_time: '11:30:00',
              component: 'THEORY',
              batch_id: null,
            },
          ];
        }
        if (table === 'sections') {
          return [{ id: 1, section_name: 'Section A', semester_id: 1 }];
        }
        if (table === 'faculty_profiles') {
          return [{ id: 10, name: 'Dr. Smith' }];
        }
        if (table === 'rooms') {
          return [{ id: 1, room_code: 'R101' }];
        }
        if (table === 'subjects') {
          return [{ id: 1, course_code: 'CS301' }];
        }
        if (table === 'batches') return [];
        if (table === 'terms') return [{ id: 1, term_name: 'Odd 2024-25' }];
        if (table === 'departments') return [{ id: 1, dept_name: 'Computer Science' }];
        if (table === 'curriculum_schemes') return [];
        if (table === 'programs') return [];
        return [];
      },
      transaction: async (fn: any) => fn(mockStore),
    } as unknown as Store;

    const mockUser: PublicUser = {
      id: 1,
      username: 'coordinator',
      role: 'ADMIN',
      department_id: null,
      display_name: 'Admin User',
      is_active: true,
      must_change_password: false,
    };

    const result = await getVersionExportData(mockStore, mockUser, 1);

    assert.equal(result.sessions.length, 2);
    assert.equal(result.faculty_schedule.length, 1);
    
    const facultyStats = result.faculty_schedule[0];
    assert.equal(facultyStats.faculty_name, 'Dr. Smith');
    assert.equal(facultyStats.sessions_count, 2);
    // 1 hour + 1.5 hours = 2.5 hours
    assert.equal(facultyStats.total_hours, 2.5);
    assert.deepEqual(facultyStats.days, ['MON', 'TUE']);
  });
});
