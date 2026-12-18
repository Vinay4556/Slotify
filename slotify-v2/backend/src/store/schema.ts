/**
 * Schema declarations. Each table is declared once here. Storage checks, reference
 * checks and (later) API validation are generated from these declarations.
 *
 * Types: string | int | number | bool | date (YYYY-MM-DD) | time (HH:MM[:SS]) | enum | json
 * Dated tables carry effective_from / effective_to (inclusive, null = open).
 */

export type FieldType = 'string' | 'int' | 'number' | 'bool' | 'date' | 'time' | 'enum' | 'json';

export interface FieldDef {
  type: FieldType;
  required?: boolean;
  nullable?: boolean;
  /** For enum fields. */
  values?: readonly string[];
  /** Max length for strings. */
  max?: number;
  /** Referenced table (must exist as a record id in that table). */
  ref?: string;
  /** Default written when the field is omitted on insert. */
  default?: unknown;
  /** Reject duplicates of this field value within the table. */
  unique?: boolean;
}

export interface TableDef {
  /** Primary key field name. Auto-assigned integer when `idType` is 'auto'. */
  pk: string;
  idType: 'auto' | 'key';
  fields: Record<string, FieldDef>;
  /** Table holds dated records that must not overlap per owner (checked by the service layer). */
  dated?: boolean;
  /** Human label for messages. */
  label: string;
}

export const STORE_FORMAT_VERSION = 1;

export const SCHEMA = {
  users: {
    label: 'User',
    pk: 'id', idType: 'auto',
    fields: {
      username: { type: 'string', required: true, max: 254, unique: true },
      display_name: { type: 'string', required: true, max: 120 },
      role: { type: 'enum', required: true, values: ['ADMIN', 'COORDINATOR', 'FACULTY', 'STUDENT'] },
      /** Null until the account is activated (students set their own password on first sign-in). */
      password_hash: { type: 'string', nullable: true },
      must_change_password: { type: 'bool', default: false },
      is_active: { type: 'bool', default: true },
      department_id: { type: 'int', ref: 'departments', nullable: true },
      failed_logins: { type: 'int', default: 0 },
      locked_until: { type: 'string', nullable: true, max: 40 },
      last_login_at: { type: 'string', nullable: true, max: 40 },
    },
  },
  sessions: {
    label: 'Session',
    pk: 'id', idType: 'auto',
    fields: {
      token_hash: { type: 'string', required: true, max: 128, unique: true },
      user_id: { type: 'int', required: true, ref: 'users' },
      expires_at: { type: 'string', required: true, max: 40 },
      absolute_until: { type: 'string', required: true, max: 40 },
      year_id: { type: 'int', nullable: true, ref: 'academic_years' },
      term_id: { type: 'int', nullable: true, ref: 'terms' },
      department_id: { type: 'int', nullable: true, ref: 'departments' },
      semester_id: { type: 'int', nullable: true, ref: 'semesters' },
      section_id: { type: 'int', nullable: true, ref: 'sections' },
    },
  },
  permission_catalogue: {
    label: 'Permission seeded',
    pk: 'id', idType: 'auto',
    fields: {
      permission: { type: 'string', required: true, max: 80, unique: true },
    },
  },
  role_permissions: {
    label: 'Role permission',
    pk: 'id', idType: 'auto',
    fields: {
      role: { type: 'enum', required: true, values: ['ADMIN', 'COORDINATOR', 'FACULTY', 'STUDENT'] },
      permission: { type: 'string', required: true, max: 80 },
      granted: { type: 'bool', default: true },
    },
  },
  departments: {
    label: 'Department',
    pk: 'id', idType: 'auto',
    fields: {
      code: { type: 'string', required: true, max: 20, unique: true },
      name: { type: 'string', required: true, max: 150 },
      is_active: { type: 'bool', default: true },
    },
  },
  academic_years: {
    label: 'Academic year',
    pk: 'id', idType: 'auto',
    fields: {
      label: { type: 'string', required: true, max: 20, unique: true },
      start_date: { type: 'date', required: true },
      end_date: { type: 'date', required: true },
      is_active: { type: 'bool', default: true },
    },
  },
  terms: {
    label: 'Term',
    pk: 'id', idType: 'auto',
    fields: {
      year_id: { type: 'int', required: true, ref: 'academic_years' },
      parity: { type: 'enum', required: true, values: ['ODD', 'EVEN'] },
      start_date: { type: 'date', required: true },
      end_date: { type: 'date', required: true },
      is_active: { type: 'bool', default: true },
    },
  },
  time_slots: {
    label: 'Time slot',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      start_time: { type: 'time', required: true },
      end_time: { type: 'time', required: true },
      slot_type: { type: 'enum', required: true, values: ['TEACHING', 'BREAK', 'LUNCH'] },
      // Nullable only for compatibility with preserved legacy grid rows; scheduling uses department-scoped slots.
      dept_id: { type: 'int', nullable: true, ref: 'departments' },
      day_name: { type: 'enum', nullable: true, values: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] },
      label: { type: 'string', nullable: true, max: 40 },
    },
  },
  programs: {
    label: 'Programme',
    pk: 'id', idType: 'auto',
    fields: {
      dept_id: { type: 'int', required: true, ref: 'departments' },
      program_code: { type: 'string', required: true, max: 30 },
      program_name: { type: 'string', required: true, max: 150 },
      degree_label: { type: 'string', nullable: true, max: 20 },
      course_level: { type: 'string', nullable: true, max: 10 },
      is_active: { type: 'bool', default: true },
      /** Largest semester number this programme runs. Null = no limit set (up to 12, the model ceiling). */
      max_semesters: { type: 'int', nullable: true },
    },
  },
  curriculum_schemes: {
    label: 'Curriculum scheme',
    pk: 'id', idType: 'auto',
    fields: {
      program_id: { type: 'int', required: true, ref: 'programs' },
      scheme_code: { type: 'string', required: true, max: 30 },
      effective_from: { type: 'date', required: true },
      effective_to: { type: 'date', nullable: true },
      is_active: { type: 'bool', default: true },
      /** How this scheme prints its L-T-P figures. Null until the coordinator records it. Never guessed. */
      notation: { type: 'enum', nullable: true, values: ['CREDIT_UNITS', 'HOURS'] },
    },
  },
  semesters: {
    label: 'Semester',
    pk: 'id', idType: 'auto',
    fields: {
      scheme_id: { type: 'int', required: true, ref: 'curriculum_schemes' },
      semester_no: { type: 'int', required: true },
      parity: { type: 'enum', nullable: true, values: ['ODD', 'EVEN'] },
      is_active: { type: 'bool', default: true },
    },
  },
  term_program_semesters: {
    label: 'Semester in term',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      semester_id: { type: 'int', required: true, ref: 'semesters' },
      planned_division_count: { type: 'int', nullable: true },
      is_active: { type: 'bool', default: true },
    },
  },
  department_term_scheduling_policies: {
    label: 'Department time policy',
    pk: 'dept_id', idType: 'key',
    fields: {
      dept_id: { type: 'int', required: true, ref: 'departments' },
      day_start: { type: 'time', required: true },
      latest_end: { type: 'time', required: true },
      period_minutes: { type: 'int', required: true },
      working_days: { type: 'json', required: true },
      unavailable_windows: { type: 'json', required: true },
      /** Structured breaks (start only; 30 and 60 minutes are fixed). Null on older policies, which keep their windows. */
      morning_break_start: { type: 'time', nullable: true },
      lunch_start: { type: 'time', nullable: true },
    },
  },
  division_categories: {
    label: 'Division category',
    pk: 'id', idType: 'auto',
    fields: {
      category_code: { type: 'string', required: true, max: 30, unique: true },
      category_name: { type: 'string', required: true, max: 80 },
      allotment_note_label: { type: 'string', nullable: true, max: 60 },
      is_active: { type: 'bool', default: true },
    },
  },
  sections: {
    label: 'Division',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      semester_id: { type: 'int', required: true, ref: 'semesters' },
      section_name: { type: 'string', required: true, max: 20 },
      division_category_id: { type: 'int', nullable: true, ref: 'division_categories' },
      strength: { type: 'int', nullable: true },
      is_active: { type: 'bool', default: true },
    },
  },
  batches: {
    label: 'Batch',
    pk: 'id', idType: 'auto',
    fields: {
      section_id: { type: 'int', required: true, ref: 'sections' },
      batch_name: { type: 'string', required: true, max: 20 },
      strength: { type: 'int', nullable: true },
      is_active: { type: 'bool', default: true },
    },
  },
  room_types: {
    label: 'Room type',
    pk: 'id', idType: 'auto',
    fields: {
      type_code: { type: 'string', required: true, max: 30, unique: true },
      type_name: { type: 'string', required: true, max: 80 },
      supports_practical: { type: 'bool', default: false },
      is_active: { type: 'bool', default: true },
    },
  },
  rooms: {
    label: 'Room',
    pk: 'id', idType: 'auto',
    fields: {
      room_code: { type: 'string', required: true, max: 30, unique: true },
      room_name: { type: 'string', nullable: true, max: 120 },
      room_type_id: { type: 'int', required: true, ref: 'room_types' },
      /** Students the room seats. */
      capacity: { type: 'int', nullable: true },
      /** Labs: how many batches can practise at the same time (separate from students). */
      batch_capacity: { type: 'int', nullable: true },
      equipment: { type: 'json', nullable: true },
      location: { type: 'string', nullable: true, max: 150 },
      /** Owning department. Null = shared across departments (Amendment 13 / Q8, to confirm). */
      owner_dept_id: { type: 'int', nullable: true, ref: 'departments' },
      practical_approved: { type: 'bool', default: false },
      is_active: { type: 'bool', default: true },
    },
  },
  room_availability: {
    label: 'Room availability window',
    pk: 'id', idType: 'auto',
    fields: {
      room_id: { type: 'int', required: true, ref: 'rooms' },
      term_id: { type: 'int', required: true, ref: 'terms' },
      day_name: { type: 'enum', required: true, values: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] },
      start_time: { type: 'time', required: true },
      end_time: { type: 'time', required: true },
      status: { type: 'enum', required: true, values: ['AVAILABLE', 'UNAVAILABLE'] },
    },
  },
  room_service_periods: {
    label: 'Room outage',
    pk: 'id', idType: 'auto',
    dated: true,
    fields: {
      room_id: { type: 'int', required: true, ref: 'rooms' },
      status: { type: 'enum', required: true, values: ['OUT_OF_SERVICE', 'UNDER_MAINTENANCE', 'RESERVED'] },
      effective_from: { type: 'date', required: true },
      effective_to: { type: 'date', nullable: true },
      reason: { type: 'string', required: true, max: 255 },
    },
  },
  section_room_assignments: {
    label: 'Division room assignment',
    pk: 'id', idType: 'auto',
    dated: true,
    fields: {
      section_id: { type: 'int', required: true, ref: 'sections' },
      room_id: { type: 'int', required: true, ref: 'rooms' },
      purpose: { type: 'enum', required: true, values: ['HOME_ROOM', 'DEFAULT_LAB'] },
      effective_from: { type: 'date', nullable: true },
      effective_to: { type: 'date', nullable: true },
      reason: { type: 'string', nullable: true, max: 255 },
    },
  },

  import_batches: {
    label: 'Import',
    pk: 'id', idType: 'auto',
    fields: {
      kind: { type: 'enum', required: true, values: ['ROOMS', 'CURRICULUM', 'FACULTY', 'STUDENTS', 'SUBJECTS', 'ELECTIVE_CHOICES'] },
      dept_id: { type: 'int', nullable: true, ref: 'departments' },
      term_id: { type: 'int', nullable: true, ref: 'terms' },
      semester_id: { type: 'int', nullable: true, ref: 'semesters' },
      /** Curriculum uploads only: what the sheet's printed L-T-P figures are. */
      printed_notation: { type: 'enum', nullable: true, values: ['CREDIT_UNITS', 'HOURS'] },
      filename: { type: 'string', required: true, max: 200 },
      uploaded_by: { type: 'int', required: true, ref: 'users' },
      content_sha256: { type: 'string', required: true, max: 64 },
      status: { type: 'enum', required: true, values: ['PREVIEW', 'APPLIED', 'CANCELLED'] },
      sheet_name: { type: 'string', required: true, max: 120 },
      headers: { type: 'json', required: true },
      rows: { type: 'json', required: true },
      mapping: { type: 'json', required: true },
      preview: { type: 'json', required: true },
      applied_at: { type: 'string', nullable: true, max: 40 },
    },
  },
  import_mappings: {
    label: 'Saved column mapping',
    pk: 'id', idType: 'auto',
    fields: {
      kind: { type: 'enum', required: true, values: ['ROOMS', 'CURRICULUM', 'FACULTY', 'STUDENTS', 'SUBJECTS', 'ELECTIVE_CHOICES'] },
      /** The department whose sheet layout this is. Templates never cross departments. */
      dept_id: { type: 'int', nullable: true, ref: 'departments' },
      signature: { type: 'string', required: true, max: 500 },
      mapping: { type: 'json', required: true },
    },
  },

  designations: {
    label: 'Designation',
    pk: 'id', idType: 'auto',
    fields: {
      code: { type: 'string', required: true, max: 30, unique: true },
      name: { type: 'string', required: true, max: 80 },
      is_active: { type: 'bool', default: true },
    },
  },
  faculty_profiles: {
    label: 'Faculty member',
    pk: 'id', idType: 'auto',
    fields: {
      dept_id: { type: 'int', required: true, ref: 'departments' },
      name: { type: 'string', required: true, max: 120 },
      short_name: { type: 'string', nullable: true, max: 60 },
      staff_code: { type: 'string', nullable: true, max: 40, unique: true },
      email: { type: 'string', nullable: true, max: 254, unique: true },
      designation_id: { type: 'int', nullable: true, ref: 'designations' },
      teaching_role: { type: 'enum', nullable: true, values: ['PRIMARY', 'TEACHING_ASSISTANT'] },
      user_id: { type: 'int', nullable: true, ref: 'users', unique: true },
      is_active: { type: 'bool', default: true },
    },
  },
  faculty_service_periods: {
    label: 'Service period',
    pk: 'id', idType: 'auto',
    dated: true,
    fields: {
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      status: { type: 'enum', required: true, values: ['IN_SERVICE', 'ON_LEAVE', 'RELIEVED'] },
      effective_from: { type: 'date', required: true },
      effective_to: { type: 'date', nullable: true },
      reason: { type: 'string', nullable: true, max: 255 },
    },
  },
  faculty_engagements: {
    label: 'Engagement terms',
    pk: 'id', idType: 'auto',
    dated: true,
    fields: {
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      min_weekly_hours: { type: 'number', nullable: true },
      max_weekly_hours: { type: 'number', nullable: true },
      max_teaching_days: { type: 'int', nullable: true },
      /** Guest lecturers: classes must end by this time (per person, Amendment 17). Null = no window. */
      morning_until: { type: 'time', nullable: true },
      effective_from: { type: 'date', nullable: true },
      effective_to: { type: 'date', nullable: true },
      reason: { type: 'string', nullable: true, max: 255 },
    },
  },
  workload_rules: {
    label: 'Workload rule',
    pk: 'id', idType: 'auto',
    fields: {
      designation_id: { type: 'int', required: true, ref: 'designations' },
      year_id: { type: 'int', required: true, ref: 'academic_years' },
      max_weekly_hours: { type: 'number', nullable: true },
      tolerance_hours: { type: 'number', nullable: true },
      status: { type: 'enum', required: true, values: ['VERIFIED', 'UNCONFIRMED'] },
    },
  },
  duty_types: {
    label: 'Duty type',
    pk: 'id', idType: 'auto',
    fields: {
      code: { type: 'string', required: true, max: 40, unique: true },
      name: { type: 'string', required: true, max: 120 },
      is_active: { type: 'bool', default: true },
    },
  },
  faculty_duties: {
    label: 'Duty',
    pk: 'id', idType: 'auto',
    fields: {
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      year_id: { type: 'int', required: true, ref: 'academic_years' },
      duty_type_id: { type: 'int', required: true, ref: 'duty_types' },
      weekly_hours: { type: 'number', required: true },
      note: { type: 'string', nullable: true, max: 255 },
    },
  },
  faculty_availability: {
    label: 'Availability entry',
    pk: 'id', idType: 'auto',
    fields: {
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      term_id: { type: 'int', required: true, ref: 'terms' },
      day_name: { type: 'enum', required: true, values: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] },
      start_time: { type: 'time', required: true },
      end_time: { type: 'time', required: true },
      status: { type: 'enum', required: true, values: ['AVAILABLE', 'UNAVAILABLE'] },
      source: { type: 'enum', required: true, values: ['SUBMITTED', 'ADMIN_CORRECTED'] },
      reason: { type: 'string', nullable: true, max: 255 },
    },
  },

  subjects: {
    label: 'Subject',
    pk: 'id', idType: 'auto',
    fields: {
      dept_id: { type: 'int', required: true, ref: 'departments' },
      course_code: { type: 'string', required: true, max: 30 },
      course_name: { type: 'string', required: true, max: 200 },
      short_name: { type: 'string', nullable: true, max: 30 },
      category: { type: 'string', nullable: true, max: 30 },
      credits: { type: 'number', nullable: true },
      is_active: { type: 'bool', default: true },
    },
  },
  subject_components: {
    label: 'Component of a curriculum line',
    pk: 'id', idType: 'auto',
    fields: {
      curriculum_line_id: { type: 'int', required: true, ref: 'curriculum_lines' },
      component_type: { type: 'enum', required: true, values: ['THEORY', 'TUTORIAL', 'LAB', 'PROJECT', 'OTHER'] },
      weekly_hours: { type: 'number', required: true },
      session_minutes: { type: 'int', required: true },
      must_be_consecutive: { type: 'bool', default: false },
      required_room_type_id: { type: 'int', nullable: true, ref: 'room_types' },
      batch_mode: { type: 'enum', required: true, values: ['NONE', 'FULL_HOURS_EACH', 'HOURS_SPLIT'] },
      batches_per_division: { type: 'int', default: 1 },
    },
  },
  curriculum_lines: {
    label: 'Curriculum line',
    pk: 'id', idType: 'auto',
    fields: {
      semester_id: { type: 'int', required: true, ref: 'semesters' },
      subject_id: { type: 'int', required: true, ref: 'subjects' },
      /** This year's own copy of the identity; changing it never touches the shared subject or other years. */
      course_code: { type: 'string', required: true, max: 30 },
      course_name: { type: 'string', required: true, max: 200 },
      category: { type: 'string', nullable: true, max: 30 },
      credits: { type: 'number', nullable: true },
      serial_no: { type: 'int', nullable: true },
      elective_group: { type: 'string', nullable: true, max: 30 },
      /** Printed L-T-P text, kept for reference only. Never converted into hours. */
      printed_structure: { type: 'string', nullable: true, max: 120 },
      /** Nothing from an upload is used by the timetable until a coordinator verifies it. */
      verification: { type: 'enum', required: true, values: ['UNVERIFIED', 'VERIFIED'] },
      is_active: { type: 'bool', default: true },
    },
  },

  course_offerings: {
    label: 'Offering',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      component_id: { type: 'int', required: true, ref: 'subject_components' },
      status: { type: 'enum', required: true, values: ['ACTIVE', 'CANCELLED'] },
    },
  },
  offering_audiences: {
    label: 'Offering audience',
    pk: 'id', idType: 'auto',
    fields: {
      offering_id: { type: 'int', required: true, ref: 'course_offerings' },
      section_id: { type: 'int', required: true, ref: 'sections' },
      batch_id: { type: 'int', nullable: true, ref: 'batches' },
    },
  },
  elective_options: {
    label: 'Elective option',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      semester_id: { type: 'int', required: true, ref: 'semesters' },
      elective_group: { type: 'string', required: true, max: 30 },
      subject_id: { type: 'int', required: true, ref: 'subjects' },
      /** Seats for this option this term. Null = not entered yet (a blocker, never assumed). */
      seats: { type: 'int', nullable: true },
      is_active: { type: 'bool', default: true },
    },
  },

  student_profiles: {
    label: 'Student',
    pk: 'id', idType: 'auto',
    fields: {
      dept_id: { type: 'int', required: true, ref: 'departments' },
      roll_no: { type: 'string', required: true, max: 40, unique: true },
      name: { type: 'string', required: true, max: 120 },
      semester_id: { type: 'int', nullable: true, ref: 'semesters' },
      section_id: { type: 'int', nullable: true, ref: 'sections' },
      user_id: { type: 'int', nullable: true, ref: 'users', unique: true },
      is_active: { type: 'bool', default: true },
    },
  },

  elective_assignments: {
    label: 'Elective assignment',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      semester_id: { type: 'int', required: true, ref: 'semesters' },
      elective_group: { type: 'string', required: true, max: 30 },
      student_id: { type: 'int', required: true, ref: 'student_profiles' },
      option_id: { type: 'int', required: true, ref: 'elective_options' },
      submitted_at: { type: 'string', required: true, max: 40 },
      batch_id: { type: 'int', nullable: true, ref: 'import_batches' },
    },
  },

  term_preference_rules: {
    label: 'Preference rule for a term',
    pk: 'term_id', idType: 'key',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      max_faculty_per_subject: { type: 'int', required: true },
      max_picks_per_faculty: { type: 'int', required: true },
    },
  },
  faculty_preferences: {
    label: 'Faculty preference',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      rank: { type: 'int', required: true },
      subject_id: { type: 'int', required: true, ref: 'subjects' },
      semester_id: { type: 'int', required: true, ref: 'semesters' },
      status: { type: 'enum', required: true, values: ['SUBMITTED', 'ACCEPTED', 'RETURNED'] },
      remarks: { type: 'string', nullable: true, max: 500 },
      submitted_at: { type: 'string', required: true, max: 40 },
    },
  },
  faculty_preference_submissions: {
    label: 'Faculty preference submission',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      revision: { type: 'int', required: true },
      status: { type: 'enum', required: true, values: ['DRAFT', 'SUBMITTED', 'ACCEPTED', 'RETURNED'] },
      /** Current teaching capability (any number). Each item: { rank, subject_id, semester_id, preferred? }. */
      picks: { type: 'json', required: true },
      submitted_at: { type: 'string', nullable: true, max: 40 },
      reviewed_at: { type: 'string', nullable: true, max: 40 },
      reviewed_by: { type: 'int', nullable: true, ref: 'users' },
      feedback: { type: 'string', nullable: true, max: 500 },
      /** 2 = subject information form (current capability + future interest). Null on earlier ranked-preference rows. */
      form_version: { type: 'int', nullable: true },
      /** Future interest only: never current eligibility. Each item: { subject_id, semester_id }. */
      future_picks: { type: 'json', nullable: true },
      /** The faculty member confirmed that the current-capability subjects are subjects they can teach. */
      confirmed_capability: { type: 'bool', nullable: true },
    },
  },

  /** Coordinator-opened period in which faculty submit the subject information form for a department and term. */
  faculty_form_periods: {
    label: 'Faculty subject form period',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      dept_id: { type: 'int', required: true, ref: 'departments' },
      status: { type: 'enum', required: true, values: ['OPEN', 'CLOSED'] },
      opened_by: { type: 'int', nullable: true, ref: 'users' },
      opened_at: { type: 'string', nullable: true, max: 40 },
      closed_by: { type: 'int', nullable: true, ref: 'users' },
      closed_at: { type: 'string', nullable: true, max: 40 },
      note: { type: 'string', nullable: true, max: 500 },
    },
  },

  /**
   * Approved current teaching eligibility for one faculty member, subject and semester in one term (allocation
   * cycle). Only APPROVED rows let the allocator assign the subject. A faculty member's selection alone is PENDING.
   */
  faculty_subject_eligibility: {
    label: 'Faculty subject eligibility',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      dept_id: { type: 'int', required: true, ref: 'departments' },
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      subject_id: { type: 'int', required: true, ref: 'subjects' },
      semester_id: { type: 'int', required: true, ref: 'semesters' },
      status: { type: 'enum', required: true, values: ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'] },
      source: { type: 'enum', required: true, values: ['FACULTY_FORM', 'COORDINATOR_FROM_FUTURE_INTEREST'] },
      submission_id: { type: 'int', nullable: true, ref: 'faculty_preference_submissions' },
      submission_revision: { type: 'int', nullable: true },
      reviewed_by: { type: 'int', nullable: true, ref: 'users' },
      reviewed_at: { type: 'string', nullable: true, max: 40 },
      remarks: { type: 'string', nullable: true, max: 500 },
    },
  },

  allocation_previews: {
    label: 'Automatic allocation preview', pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      department_id: { type: 'int', required: true, ref: 'departments' },
      created_by: { type: 'int', required: true, ref: 'users' },
      status: { type: 'enum', required: true, values: ['PREVIEW', 'APPLIED', 'STALE'] },
      semester_ids: { type: 'json', required: true }, search_budget: { type: 'int', required: true },
      /** PARTIAL: the search finished, but some demand cannot be covered within the hard limits (reported, never faked). */
      optimizer_status: { type: 'enum', required: true, values: ['OPTIMAL', 'BUDGET_EXHAUSTED', 'INFEASIBLE', 'PARTIAL'] },
      optimal: { type: 'bool', required: true }, input_fingerprint: { type: 'string', required: true, max: 64 },
      result_hash: { type: 'string', required: true, max: 64 }, settings: { type: 'json', required: true }, result: { type: 'json', required: true },
      applied_by: { type: 'int', nullable: true, ref: 'users' }, applied_at: { type: 'string', nullable: true, max: 40 },
      applied_assignment_ids: { type: 'json', nullable: true },
    },
  },

  faculty_assignments: {
    label: 'Teaching assignment',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      audience_id: { type: 'int', required: true, ref: 'offering_audiences' },
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      role: { type: 'enum', required: true, values: ['LECTURER', 'TUTOR', 'LAB_LEAD', 'LAB_ASSISTANT'] },
      weekly_hours: { type: 'number', required: true },
      /** ELIGIBILITY: backed by approved faculty-subject eligibility. PREFERENCE: earlier rows (accepted preference). */
      source: { type: 'enum', required: true, values: ['PREFERENCE', 'OVERRIDE', 'ELIGIBILITY'] },
      override_reason: { type: 'string', nullable: true, max: 255 },
      /** Explicit, audited coordinator/administrator reason for exceeding the three-distinct-subject limit. */
      subject_limit_override_reason: { type: 'string', nullable: true, max: 255 },
      status: { type: 'enum', required: true, values: ['DRAFT', 'FINAL', 'SUPERSEDED'] },
      effective_from: { type: 'date', nullable: true },
      effective_to: { type: 'date', nullable: true },
      replaces_id: { type: 'int', nullable: true, ref: 'faculty_assignments' },
      change_reason: { type: 'string', nullable: true, max: 255 },
      allocation_preview_id: { type: 'int', nullable: true, ref: 'allocation_previews' },
      is_locked: { type: 'bool', default: false },
      locked_by: { type: 'int', nullable: true, ref: 'users' },
      locked_at: { type: 'string', nullable: true, max: 40 },
      lock_reason: { type: 'string', nullable: true, max: 255 },
    },
  },

  timetable_versions: {
    label: 'Timetable version',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      /** Null on historical term-wide versions; populated on new independent department versions. */
      dept_id: { type: 'int', nullable: true, ref: 'departments' },
      version_no: { type: 'int', required: true },
      status: { type: 'enum', required: true, values: ['DRAFT', 'SUBMITTED', 'APPROVED', 'PUBLISHED'] },
      created_by: { type: 'int', required: true, ref: 'users' },
      submitted_by: { type: 'int', nullable: true, ref: 'users' },
      approved_by: { type: 'int', nullable: true, ref: 'users' },
      published_by: { type: 'int', nullable: true, ref: 'users' },
      published_at: { type: 'string', nullable: true, max: 40 },
      /** The date from which a published version applies (w.e.f.). */
      effective_from: { type: 'date', nullable: true },
      publish_override_reason: { type: 'string', nullable: true, max: 500 },
      publish_override_count: { type: 'int', nullable: true },
      publish_override_rules: { type: 'json', nullable: true },
      review_remarks: { type: 'string', nullable: true, max: 500 },
      steps_used: { type: 'int', required: true },
      budget_reached: { type: 'bool', required: true },
      placed_count: { type: 'int', required: true },
      unplaced_count: { type: 'int', required: true },
      cancelled_count: { type: 'int', required: false },
      quality: { type: 'json', required: true },
      /** The version this one was derived from by a change (null for a generated version). */
      parent_id: { type: 'int', nullable: true, ref: 'timetable_versions' },
      /** The changes that produced this version from its parent. */
      edit_log: { type: 'json', nullable: true },
    },
  },
  timetable_sessions: {
    label: 'Timetable session',
    pk: 'id', idType: 'auto',
    fields: {
      version_id: { type: 'int', required: true, ref: 'timetable_versions' },
      term_id: { type: 'int', required: true, ref: 'terms' },
      session_key: { type: 'string', required: true, max: 120 },
      section_id: { type: 'int', required: true, ref: 'sections' },
      batch_id: { type: 'int', nullable: true, ref: 'batches' },
      subject_id: { type: 'int', required: true, ref: 'subjects' },
      component: { type: 'enum', required: true, values: ['THEORY', 'TUTORIAL', 'LAB', 'PROJECT', 'OTHER'] },
      faculty_id: { type: 'int', required: true, ref: 'faculty_profiles' },
      day_name: { type: 'enum', required: true, values: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] },
      start_time: { type: 'time', required: true },
      end_time: { type: 'time', required: true },
      room_id: { type: 'int', required: true, ref: 'rooms' },
    },
  },
  reference_timetable_imports: {
    label: 'Reference timetable import',
    pk: 'id', idType: 'auto',
    fields: {
      term_id: { type: 'int', required: true, ref: 'terms' },
      dept_id: { type: 'int', required: true, ref: 'departments' },
      title: { type: 'string', required: true, max: 160 },
      source_filename: { type: 'string', required: true, max: 200 },
      entry_count: { type: 'int', required: true },
      entries: { type: 'json', required: true },
      created_by: { type: 'int', required: true, ref: 'users' },
    },
  },

  notifications: {
    label: 'Notification',
    pk: 'id', idType: 'auto',
    fields: {
      user_id: { type: 'int', required: true, ref: 'users' },
      kind: { type: 'string', required: true, max: 60 },
      message: { type: 'string', required: true, max: 500 },
      read: { type: 'bool', default: false },
    },
  },

  /** Append-only. Written in the same transaction as the change it records. */
  audit_log: {
    label: 'Audit entry',
    pk: 'id', idType: 'auto',
    fields: {
      actor_id: { type: 'int', nullable: true, ref: 'users' },
      action: { type: 'string', required: true, max: 80 },
      table_name: { type: 'string', required: true, max: 60 },
      record_id: { type: 'string', required: true, max: 60 },
      summary: { type: 'json', nullable: true },
    },
  },
} as const satisfies Record<string, TableDef>;

export type TableName = keyof typeof SCHEMA;
export const TABLE_NAMES = Object.keys(SCHEMA) as TableName[];

/**
 * Tables in foreign-key-safe creation order: every table comes after all tables its fields
 * reference. The order is derived from the schema's ref graph (topological sort, stable by
 * declaration order), so the schema stays the single source of truth — there is no
 * hand-maintained second list to keep in step. Self-references (a table pointing at rows of
 * its own kind) do not block creation.
 */
export function tableCreationOrder(): TableName[] {
  const order: TableName[] = [];
  const pending = new Set<TableName>(TABLE_NAMES);
  while (pending.size > 0) {
    const ready = TABLE_NAMES.filter(name => {
      if (!pending.has(name)) return false;
      const def = SCHEMA[name] as TableDef;
      return !Object.values(def.fields).some(fd => fd.ref && fd.ref !== name && pending.has(fd.ref as TableName));
    });
    if (ready.length === 0) {
      throw new Error(`schema reference cycle among: ${[...pending].join(', ')}`);
    }
    for (const name of ready) {
      order.push(name);
      pending.delete(name);
    }
  }
  return order;
}
