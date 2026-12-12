import { v4 as uuidv4 } from 'uuid'
import { bumpRosterRevision, getDb } from './database'
import type {
  AcademicData,
  AcademicSection,
  Batch,
  Program,
  Subject
} from '../../shared/types/phase2'

function text(value: unknown): string {
  return value == null ? '' : String(value)
}

function nowIso(): string {
  return new Date().toISOString()
}

function rowToBatch(row: Record<string, unknown>): Batch {
  return {
    id: text(row.id),
    batchCode: text(row.batch_code),
    title: text(row.title),
    createdAt: text(row.created_at)
  }
}

function rowToProgram(row: Record<string, unknown>): Program {
  return {
    id: text(row.id),
    batchId: text(row.batch_id),
    programCode: text(row.program_code),
    programName: text(row.program_name),
    createdAt: text(row.created_at)
  }
}

function rowToSection(row: Record<string, unknown>): AcademicSection {
  return {
    id: text(row.id),
    programId: text(row.program_id),
    sectionName: text(row.section_name),
    classLabel: text(row.class_label),
    createdAt: text(row.created_at)
  }
}

function rowToSubject(row: Record<string, unknown>): Subject {
  return {
    id: text(row.id),
    batchId: text(row.batch_id),
    programId: text(row.program_id),
    courseCode: text(row.course_code),
    courseName: text(row.course_name),
    createdAt: text(row.created_at)
  }
}

export function getAcademicData(): AcademicData {
  const db = getDb()
  const batches = db
    .prepare('SELECT * FROM batches ORDER BY batch_code COLLATE NOCASE')
    .all()
    .map(rowToBatch)
  const programs = db
    .prepare(
      'SELECT * FROM programs ORDER BY program_name COLLATE NOCASE, program_code COLLATE NOCASE'
    )
    .all()
    .map(rowToProgram)
  const sections = db
    .prepare('SELECT * FROM sections ORDER BY class_label COLLATE NOCASE')
    .all()
    .map(rowToSection)
  const subjects = db
    .prepare('SELECT * FROM subjects ORDER BY course_code COLLATE NOCASE')
    .all()
    .map(rowToSubject)
  return { batches, programs, sections, subjects }
}

function slotConfigs(): Array<{ slotId: string; configJson: string }> {
  return getDb()
    .prepare('SELECT id AS slotId, slot_config_json AS configJson FROM exam_slots')
    .all()
    .map((row) => ({ slotId: text(row.slotId), configJson: text(row.configJson) }))
}

function slotUsesSections(sectionIds: Set<string>): boolean {
  if (sectionIds.size === 0) return false
  for (const slot of slotConfigs()) {
    try {
      const config = JSON.parse(slot.configJson) as {
        classes?: Array<{ sectionId?: string; subjectId?: string }>
      }
      for (const cls of config.classes ?? []) {
        if (cls.sectionId && sectionIds.has(cls.sectionId)) return true
      }
    } catch {
      // Ignore malformed config rows.
    }
  }
  return false
}

function slotUsesSubject(subjectId: string): boolean {
  for (const slot of slotConfigs()) {
    try {
      const config = JSON.parse(slot.configJson) as { classes?: Array<{ subjectId?: string }> }
      if ((config.classes ?? []).some((cls) => cls.subjectId === subjectId)) return true
    } catch {
      // Ignore malformed config rows.
    }
  }
  return false
}

export function saveBatch(input: { id?: string; batchCode: string; title: string }): AcademicData {
  const db = getDb()
  const batchCode = input.batchCode.trim()
  if (!batchCode) throw new Error('Batch code is required.')
  if (input.id) {
    db.prepare('UPDATE batches SET batch_code = ?, title = ? WHERE id = ?').run(
      batchCode,
      input.title.trim(),
      input.id
    )
  } else {
    db.prepare('INSERT INTO batches (id, batch_code, title, created_at) VALUES (?, ?, ?, ?)').run(
      uuidv4(),
      batchCode,
      input.title.trim(),
      nowIso()
    )
  }
  bumpRosterRevision()
  return getAcademicData()
}

export function deleteBatch(id: string): AcademicData {
  const db = getDb()
  const students = db.prepare('SELECT COUNT(*) AS n FROM students WHERE batch_id = ?').get(id) as {
    n: number
  }
  if (students.n > 0) throw new Error('Batch has students. Delete students first.')
  const sections = db
    .prepare(
      `SELECT s.id FROM sections s
       JOIN programs p ON p.id = s.program_id
       WHERE p.batch_id = ?`
    )
    .all(id)
    .map((row) => text(row.id))
  if (slotUsesSections(new Set(sections))) {
    throw new Error('Batch is used by a date sheet slot.')
  }
  db.prepare('DELETE FROM batches WHERE id = ?').run(id)
  bumpRosterRevision()
  return getAcademicData()
}

export function saveProgram(input: {
  id?: string
  batchId: string
  programCode: string
  programName: string
}): AcademicData {
  const db = getDb()
  if (!input.batchId) throw new Error('Batch is required.')
  const programCode = input.programCode.trim()
  const programName = input.programName.trim()
  if (!programCode || !programName) throw new Error('Program code and name are required.')
  if (input.id) {
    db.prepare(
      'UPDATE programs SET batch_id = ?, program_code = ?, program_name = ? WHERE id = ?'
    ).run(input.batchId, programCode, programName, input.id)
  } else {
    db.prepare(
      'INSERT INTO programs (id, batch_id, program_code, program_name, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(uuidv4(), input.batchId, programCode, programName, nowIso())
  }
  bumpRosterRevision()
  return getAcademicData()
}

export function deleteProgram(id: string): AcademicData {
  const db = getDb()
  const students = db
    .prepare('SELECT COUNT(*) AS n FROM students WHERE program_id = ?')
    .get(id) as { n: number }
  if (students.n > 0) throw new Error('Program has students. Delete students first.')
  const sections = db
    .prepare('SELECT id FROM sections WHERE program_id = ?')
    .all(id)
    .map((row) => text(row.id))
  if (slotUsesSections(new Set(sections))) {
    throw new Error('Program is used by a date sheet slot.')
  }
  db.prepare('DELETE FROM programs WHERE id = ?').run(id)
  bumpRosterRevision()
  return getAcademicData()
}

export function saveSection(input: {
  id?: string
  programId: string
  sectionName: string
  classLabel: string
}): AcademicData {
  const db = getDb()
  if (!input.programId) throw new Error('Program is required.')
  const sectionName = input.sectionName.trim()
  const classLabel = input.classLabel.trim() || sectionName
  if (!sectionName || !classLabel) throw new Error('Section name and class label are required.')
  if (input.id) {
    db.prepare(
      'UPDATE sections SET program_id = ?, section_name = ?, class_label = ? WHERE id = ?'
    ).run(input.programId, sectionName, classLabel, input.id)
  } else {
    db.prepare(
      'INSERT INTO sections (id, program_id, section_name, class_label, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(uuidv4(), input.programId, sectionName, classLabel, nowIso())
  }
  bumpRosterRevision()
  return getAcademicData()
}

export function deleteSection(id: string): AcademicData {
  const db = getDb()
  const students = db
    .prepare('SELECT COUNT(*) AS n FROM students WHERE section_id = ?')
    .get(id) as { n: number }
  if (students.n > 0) throw new Error('Section has students. Delete students first.')
  if (slotUsesSections(new Set([id]))) {
    throw new Error('Section is used by a date sheet slot.')
  }
  db.prepare('DELETE FROM sections WHERE id = ?').run(id)
  bumpRosterRevision()
  return getAcademicData()
}

export function saveSubject(input: {
  id?: string
  batchId: string
  programId: string
  courseCode: string
  courseName: string
}): AcademicData {
  const db = getDb()
  if (!input.batchId || !input.programId) throw new Error('Batch and program are required.')
  const courseCode = input.courseCode.trim()
  const courseName = input.courseName.trim()
  if (!courseCode || !courseName) throw new Error('Course code and name are required.')
  if (input.id) {
    db.prepare(
      'UPDATE subjects SET batch_id = ?, program_id = ?, course_code = ?, course_name = ? WHERE id = ?'
    ).run(input.batchId, input.programId, courseCode, courseName, input.id)
  } else {
    db.prepare(
      'INSERT INTO subjects (id, batch_id, program_id, course_code, course_name, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(uuidv4(), input.batchId, input.programId, courseCode, courseName, nowIso())
  }
  bumpRosterRevision()
  return getAcademicData()
}

export function deleteSubject(id: string): AcademicData {
  if (slotUsesSubject(id)) throw new Error('Subject is used by a date sheet slot.')
  getDb().prepare('DELETE FROM subjects WHERE id = ?').run(id)
  bumpRosterRevision()
  return getAcademicData()
}
