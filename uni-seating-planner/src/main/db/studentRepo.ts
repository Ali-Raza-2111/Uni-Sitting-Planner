import { v4 as uuidv4 } from 'uuid'
import { bumpRosterRevision, getDb } from './database'
import { getAcademicData } from './academicRepo'
import { resolveClassSection } from '../../shared/utils/classMatch'
import { addDropSubjectMatches } from '../../shared/utils/phase2'
import type {
  AddDropImportInput,
  AddDropRecord,
  DbStudent,
  StudentImportInput,
  StudentImportResult
} from '../../shared/types/phase2'

function text(value: unknown): string {
  return value == null ? '' : String(value)
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0)
}

function nowIso(): string {
  return new Date().toISOString()
}

function rowToStudent(row: Record<string, unknown>): DbStudent {
  return {
    id: text(row.id),
    regNo: text(row.reg_no),
    name: text(row.name),
    batchId: text(row.batch_id),
    programId: text(row.program_id),
    sectionId: text(row.section_id),
    classLabel: text(row.class_label),
    batchCode: text(row.batch_code),
    programName: text(row.program_name),
    createdAt: text(row.created_at)
  }
}

export function listStudents(): DbStudent[] {
  return getDb()
    .prepare(
      `SELECT st.*, sec.class_label AS class_label, b.batch_code AS batch_code,
              p.program_name AS program_name
       FROM students st
       JOIN sections sec ON sec.id = st.section_id
       JOIN batches b ON b.id = st.batch_id
       JOIN programs p ON p.id = st.program_id
       ORDER BY st.reg_no COLLATE NOCASE`
    )
    .all()
    .map(rowToStudent)
}

export function importStudents(input: StudentImportInput): StudentImportResult {
  const db = getDb()
  if (!input.sectionId) throw new Error('Section is required.')
  const section = db
    .prepare('SELECT id, program_id FROM sections WHERE id = ?')
    .get(input.sectionId) as { id: string; program_id: string } | undefined
  if (!section) throw new Error('Section not found.')

  const exists = db.prepare('SELECT 1 AS ok FROM students WHERE reg_no = ? COLLATE NOCASE')
  const insert = db.prepare(
    `INSERT INTO students (id, reg_no, name, batch_id, program_id, section_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )

  let imported = 0
  let skipped = 0
  db.exec('BEGIN')
  try {
    for (const row of input.rows) {
      const regNo = String(row.regNo ?? '').trim()
      const name = String(row.name ?? '').trim()
      if (!regNo) {
        skipped++
        continue
      }
      if (exists.get(regNo)) {
        skipped++
        continue
      }
      insert.run(
        uuidv4(),
        regNo,
        name || 'Student',
        input.batchId,
        input.programId || section.program_id,
        input.sectionId,
        nowIso()
      )
      imported++
    }
    if (imported > 0) bumpRosterRevision(db)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { imported, skipped, total: input.rows.length }
}

export function deleteStudent(id: string): { ok: boolean } {
  const db = getDb()
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM students WHERE id = ?').run(id)
    bumpRosterRevision(db)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true }
}

function rowToAddDrop(row: Record<string, unknown>): AddDropRecord {
  return {
    id: text(row.id),
    regNo: text(row.reg_no),
    studentName: text(row.student_name),
    courseCode: text(row.course_code),
    subjectName: text(row.subject_name),
    targetClassLabel: text(row.target_class_label),
    actionType: text(row.action_type) === 'DROP' ? 'DROP' : 'ADD',
    sourceBatchHint: text(row.source_batch_hint),
    isRepeat: num(row.is_repeat) === 1,
    createdAt: text(row.created_at),
    seq: num(row.seq),
    mappedSectionId: row.mapped_section_id == null ? null : text(row.mapped_section_id),
    mappedClassLabel: row.mapped_class_label == null ? null : text(row.mapped_class_label)
  }
}

export function listAddDrop(): AddDropRecord[] {
  return getDb()
    .prepare(
      `SELECT r.*, s.class_label AS mapped_class_label
       FROM add_drop_records r
       LEFT JOIN sections s ON s.id = r.mapped_section_id
       ORDER BY r.created_at DESC, r.seq DESC, r.reg_no COLLATE NOCASE`
    )
    .all()
    .map(rowToAddDrop)
}

export function importAddDrop(input: AddDropImportInput): StudentImportResult {
  const db = getDb()
  const academic = getAcademicData()
  const knownRegs = new Set(
    (db.prepare('SELECT reg_no FROM students').all() as Array<{ reg_no?: unknown }>).map((row) =>
      String(row.reg_no ?? '')
        .trim()
        .toLowerCase()
    )
  )
  const subjectsByProgram = new Map<string, Array<{ courseCode: string; subjectName: string }>>()
  for (const subject of academic.subjects) {
    const list = subjectsByProgram.get(subject.programId) ?? []
    list.push({ courseCode: subject.courseCode, subjectName: subject.courseName })
    subjectsByProgram.set(subject.programId, list)
  }

  const exists = db.prepare(
    `SELECT 1 AS ok FROM add_drop_records
     WHERE lower(reg_no) = lower(?)
       AND lower(course_code) = lower(?)
       AND lower(subject_name) = lower(?)
       AND lower(target_class_label) = lower(?)
       AND action_type = ?`
  )
  const insert = db.prepare(
    `INSERT INTO add_drop_records
      (id, reg_no, student_name, course_code, subject_name, target_class_label,
       action_type, source_batch_hint, is_repeat, mapped_section_id, seq, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )

  let imported = 0
  let skipped = 0
  let warningCount = 0
  const warnings: string[] = []
  const warn = (message: string): void => {
    warningCount++
    if (warnings.length < 200) warnings.push(message)
  }

  db.exec('BEGIN')
  try {
    for (const record of input.records) {
      const regNo = String(record.regNo ?? '').trim()
      const targetClassLabel = String(record.targetClassLabel ?? '').trim()
      const actionType = record.actionType === 'DROP' ? 'DROP' : 'ADD'
      if (!regNo || !targetClassLabel) {
        skipped++
        continue
      }
      const courseCode = String(record.courseCode ?? '').trim()
      const subjectName = String(record.subjectName ?? '').trim()
      if (exists.get(regNo, courseCode, subjectName, targetClassLabel, actionType)) {
        skipped++
        continue
      }
      const section = resolveClassSection(targetClassLabel, academic.sections, academic.programs)
      if (!knownRegs.has(regNo.toLowerCase())) {
        warn(`${regNo}: student is not in the master list.`)
      }
      if (!section) {
        warn(`${regNo}: class "${targetClassLabel}" is not mapped.`)
      } else if (!courseCode && !subjectName) {
        warn(`${regNo}: no subject specified.`)
      } else {
        const subjects = subjectsByProgram.get(section.programId) ?? []
        const matches = subjects.filter((subject) => addDropSubjectMatches(record, subject))
        if (matches.length === 0) {
          warn(`${regNo}: subject not found in ${section.classLabel}.`)
        } else if (matches.length > 1) {
          warn(`${regNo}: subject matches ${matches.length} papers in ${section.classLabel}.`)
        }
      }
      insert.run(
        uuidv4(),
        regNo,
        String(record.studentName ?? '').trim() || 'Student',
        courseCode,
        subjectName,
        targetClassLabel,
        actionType,
        String(record.sourceBatchHint ?? '').trim(),
        record.isRepeat ? 1 : 0,
        section?.id ?? null,
        bumpRosterRevision(db),
        nowIso()
      )
      imported++
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { imported, skipped, total: input.records.length, warnings, warningCount }
}

export function deleteAddDrop(id: string): { ok: boolean } {
  const db = getDb()
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM add_drop_records WHERE id = ?').run(id)
    bumpRosterRevision(db)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true }
}


