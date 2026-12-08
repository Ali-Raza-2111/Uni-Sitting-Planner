import { getDb } from './database'
import { getAcademicData } from './academicRepo'
import { listAliases } from './studentRepo'
import type {
  ClassSearchResult,
  SearchResults,
  SeatSearchResult
} from '../../shared/types/phase2'
import { normalizeClassLabel, resolveClassSection } from '../../shared/utils/classMatch'

function text(value: unknown): string {
  return value == null ? '' : String(value)
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0)
}

function seatRow(row: Record<string, unknown>): SeatSearchResult {
  const zone = text(row.zone)
  return {
    slotId: text(row.slot_id),
    sessionId: text(row.session_id),
    examDate: text(row.exam_date),
    timeSlot: text(row.time_slot),
    roomId: text(row.room_id),
    roomName: text(row.room_name),
    regNo: text(row.reg_no),
    studentName: text(row.student_name),
    classLabel: text(row.class_label),
    subjectName: text(row.subject_name),
    sectionIndex: num(row.section_index),
    zone: zone === 'frontDynamic' || zone === 'backDynamic' ? zone : 'fixed',
    row: num(row.row_num),
    col: num(row.col_num),
    seatId: text(row.seat_id)
  }
}

export function searchSession(
  sessionId: string,
  query: string,
  slotId?: string
): SearchResults {
  const q = String(query ?? '').trim()
  if (!q) return { students: [], classes: [] }

  const db = getDb()
  const like = `%${q}%`
  const slotFilter = slotId ? ' AND sa.slot_id = ?' : ''
  const rawSlotFilter = slotId ? ' AND slot_id = ?' : ''
  const slotParam = slotId ? [slotId] : []

  const students = db
    .prepare(
      `SELECT sa.*, es.exam_date, es.time_slot
       FROM seat_allocations sa
       JOIN exam_slots es ON es.id = sa.slot_id
       WHERE sa.session_id = ?${slotFilter}
         AND (sa.reg_no LIKE ? OR sa.student_name LIKE ?)
       ORDER BY es.exam_date, es.time_slot, sa.reg_no COLLATE NOCASE
       LIMIT 300`
    )
    .all(sessionId, ...slotParam, like, like)
    .map(seatRow)

  const academic = getAcademicData()
  const aliases = listAliases()
  const normalizedQuery = normalizeClassLabel(q)
  const labels = new Set<string>()

  for (const row of db
    .prepare(
      `SELECT DISTINCT class_label FROM seat_allocations
       WHERE session_id = ?${rawSlotFilter} AND class_label LIKE ?`
    )
    .all(sessionId, ...slotParam, like)) {
    labels.add(text(row.class_label))
  }

  const resolved = resolveClassSection(q, academic.sections, academic.programs, aliases)
  if (resolved) labels.add(resolved.classLabel)

  if (normalizedQuery) {
    for (const section of academic.sections) {
      const label = normalizeClassLabel(section.classLabel)
      if (!label) continue
      if (label.includes(normalizedQuery) || normalizedQuery.includes(label)) {
        labels.add(section.classLabel)
      }
    }
  }

  const classResults: ClassSearchResult[] = []
  if (labels.size > 0) {
    const placeholders = [...labels].map(() => '?').join(', ')
    const rows = db
      .prepare(
        `SELECT sa.slot_id, sa.room_id, sa.room_name, sa.class_label,
                COUNT(*) AS count,
                MIN(sa.reg_no) AS first_reg,
                MAX(sa.reg_no) AS last_reg,
                es.exam_date, es.time_slot
         FROM seat_allocations sa
         JOIN exam_slots es ON es.id = sa.slot_id
         WHERE sa.session_id = ?${slotFilter} AND sa.class_label IN (${placeholders})
         GROUP BY sa.slot_id, sa.room_id, sa.class_label
         ORDER BY es.exam_date, es.time_slot, sa.room_name COLLATE NOCASE`
      )
      .all(sessionId, ...slotParam, ...labels)

    const sectionByLabel = new Map(academic.sections.map((s) => [s.classLabel, s]))
    for (const row of rows) {
      const classLabel = text(row.class_label)
      classResults.push({
        classLabel,
        sectionId: sectionByLabel.get(classLabel)?.id ?? '',
        slotId: text(row.slot_id),
        examDate: text(row.exam_date),
        timeSlot: text(row.time_slot),
        roomId: text(row.room_id),
        roomName: text(row.room_name),
        count: num(row.count),
        firstRegNo: text(row.first_reg),
        lastRegNo: text(row.last_reg)
      })
    }
  }

  return { students, classes: classResults }
}
