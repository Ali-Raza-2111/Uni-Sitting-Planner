import { v4 as uuidv4 } from 'uuid'
import { getDb } from './database'
import { getAcademicData } from './academicRepo'
import { listAddDrop, listAliases, listStudents } from './studentRepo'
import { getAllRooms } from './roomRepo'
import type {
  ExamSession,
  ExamSlot,
  SlotAllocation,
  SlotClassConfig,
  SlotConfig,
  SlotInput
} from '../../shared/types/phase2'
import { allocateSlot, resolveSlotRoster, roomCapacity } from '../../shared/utils/phase2'

function text(value: unknown): string {
  return value == null ? '' : String(value)
}

function nowIso(): string {
  return new Date().toISOString()
}

function sanitizeConfig(raw: unknown): SlotConfig {
  const value = (raw ?? {}) as Partial<SlotConfig>
  const classes: SlotClassConfig[] = Array.isArray(value.classes)
    ? value.classes
        .map((cls) => ({
          sectionId: String(cls?.sectionId ?? '').trim(),
          classLabel: String(cls?.classLabel ?? '').trim(),
          subjectId: String(cls?.subjectId ?? '').trim(),
          subjectName: String(cls?.subjectName ?? '').trim(),
          courseCode: String(cls?.courseCode ?? '').trim(),
          paperGroup: Math.max(1, Math.floor(Number(cls?.paperGroup ?? 1)) || 1)
        }))
        .filter((cls) => cls.sectionId && cls.subjectId)
    : []
  const roomIds = Array.isArray(value.roomIds)
    ? [...new Set(value.roomIds.map((id) => String(id ?? '').trim()).filter(Boolean))]
    : []
  return { classes, roomIds }
}

function parseConfig(value: string): SlotConfig {
  try {
    return sanitizeConfig(JSON.parse(value))
  } catch {
    return { classes: [], roomIds: [] }
  }
}

function rowToSession(row: Record<string, unknown>): ExamSession {
  return {
    id: text(row.id),
    title: text(row.title),
    createdAt: text(row.created_at),
    slotCount: Number(row.slot_count ?? 0)
  }
}

function rowToSlot(row: Record<string, unknown>): ExamSlot {
  return {
    id: text(row.id),
    sessionId: text(row.session_id),
    examDate: text(row.exam_date),
    timeSlot: text(row.time_slot),
    config: parseConfig(text(row.slot_config_json)),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at)
  }
}

export function listSessions(): ExamSession[] {
  return getDb()
    .prepare(
      `SELECT s.*, (SELECT COUNT(*) FROM exam_slots es WHERE es.session_id = s.id) AS slot_count
       FROM exam_sessions s
       ORDER BY s.created_at DESC`
    )
    .all()
    .map(rowToSession)
}

export function createSession(title: string): ExamSession[] {
  const clean = title.trim()
  if (!clean) throw new Error('Session title is required.')
  getDb()
    .prepare('INSERT INTO exam_sessions (id, title, created_at) VALUES (?, ?, ?)')
    .run(uuidv4(), clean, nowIso())
  return listSessions()
}

export function renameSession(id: string, title: string): ExamSession[] {
  const clean = title.trim()
  if (!clean) throw new Error('Session title is required.')
  getDb().prepare('UPDATE exam_sessions SET title = ? WHERE id = ?').run(clean, id)
  return listSessions()
}

export function deleteSession(id: string): ExamSession[] {
  getDb().prepare('DELETE FROM exam_sessions WHERE id = ?').run(id)
  return listSessions()
}

export function listSlots(sessionId: string): ExamSlot[] {
  return getDb()
    .prepare(
      `SELECT * FROM exam_slots WHERE session_id = ?
       ORDER BY exam_date, time_slot, created_at`
    )
    .all(sessionId)
    .map(rowToSlot)
}

function getSlotRow(slotId: string): Record<string, unknown> | undefined {
  return getDb().prepare('SELECT * FROM exam_slots WHERE id = ?').get(slotId)
}

export function saveSlot(input: SlotInput): { slots: ExamSlot[]; slotId: string } {
  const db = getDb()
  if (!input.sessionId) throw new Error('Session is required.')
  const examDate = String(input.examDate ?? '').trim()
  const timeSlot = String(input.timeSlot ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate)) throw new Error('Exam date is required.')
  if (!timeSlot) throw new Error('Time slot is required.')
  const config = sanitizeConfig(input.config)
  const stamp = nowIso()
  const slotId = input.id ?? uuidv4()

  if (input.id) {
    db.prepare(
      `UPDATE exam_slots
       SET session_id = ?, exam_date = ?, time_slot = ?, slot_config_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(input.sessionId, examDate, timeSlot, JSON.stringify(config), stamp, input.id)
    clearAllocation(input.id)
  } else {
    db.prepare(
      `INSERT INTO exam_slots
        (id, session_id, exam_date, time_slot, slot_config_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(slotId, input.sessionId, examDate, timeSlot, JSON.stringify(config), stamp, stamp)
  }
  return { slots: listSlots(input.sessionId), slotId }
}

export function deleteSlot(id: string): ExamSlot[] {
  const db = getDb()
  const row = getSlotRow(id)
  if (!row) return []
  const sessionId = text(row.session_id)
  db.prepare('DELETE FROM exam_slots WHERE id = ?').run(id)
  return listSlots(sessionId)
}

function clearAllocation(slotId: string): void {
  const db = getDb()
  db.prepare('DELETE FROM seat_allocations WHERE slot_id = ?').run(slotId)
  db.prepare('DELETE FROM slot_allocations WHERE slot_id = ?').run(slotId)
}

export function generateSlot(slotId: string): SlotAllocation {
  const db = getDb()
  const row = getSlotRow(slotId)
  if (!row) throw new Error('Date sheet slot not found.')
  const slot = rowToSlot(row)
  const config = slot.config
  if (config.classes.length === 0) throw new Error('Select at least one class.')

  const academic = getAcademicData()
  const rooms = getAllRooms()
  const roomMap = new Map(rooms.map((room) => [room.id, room]))
  const selectedRooms = config.roomIds
    .map((id) => roomMap.get(id))
    .filter((room): room is NonNullable<typeof room> => Boolean(room))
  if (selectedRooms.length === 0) throw new Error('Select at least one room.')

  const students = listStudents()
  const addDrop = listAddDrop()
  const aliases = listAliases()
  const roster = resolveSlotRoster(
    config,
    students,
    addDrop,
    academic.sections,
    academic.programs,
    aliases
  )
  if (roster.length === 0) throw new Error('No students found for this slot.')

  const capacity = roomCapacity(selectedRooms)
  if (capacity < roster.length) {
    throw new Error(`Capacity shortfall: ${roster.length - capacity} more seats needed.`)
  }

  const allocation = allocateSlot({
    slotId,
    sessionId: slot.sessionId,
    examDate: slot.examDate,
    timeSlot: slot.timeSlot,
    config,
    rooms: selectedRooms,
    roster
  })

  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM seat_allocations WHERE slot_id = ?').run(slotId)
    db.prepare('DELETE FROM slot_allocations WHERE slot_id = ?').run(slotId)
    db.prepare(
      `INSERT INTO slot_allocations (slot_id, session_id, generated_at, allocation_json)
       VALUES (?, ?, ?, ?)`
    ).run(slotId, slot.sessionId, allocation.generatedAt, JSON.stringify(allocation))

    const insertSeat = db.prepare(
      `INSERT INTO seat_allocations
        (slot_id, session_id, room_id, room_name, seat_id, bench_id, section_index, zone,
         row_num, col_num, reg_no, student_name, class_label, subject_name, paper_group,
         is_repeat_add)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const room of allocation.rooms) {
      for (const seat of room.seats) {
        const student = seat.student
        if (!student) continue
        insertSeat.run(
          slotId,
          slot.sessionId,
          room.roomId,
          room.roomName,
          seat.seatId,
          seat.benchId,
          seat.sectionIndex,
          seat.zone,
          seat.row,
          seat.col,
          student.regNo,
          student.name,
          student.classLabel,
          student.subjectName,
          student.paperGroup,
          student.isRepeatAdd ? 1 : 0
        )
      }
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  return allocation
}

export function getAllocation(slotId: string): SlotAllocation | null {
  const row = getDb()
    .prepare('SELECT allocation_json FROM slot_allocations WHERE slot_id = ?')
    .get(slotId) as { allocation_json: string } | undefined
  if (!row) return null
  try {
    return JSON.parse(row.allocation_json) as SlotAllocation
  } catch {
    return null
  }
}

export function getAllSessionAllocations(sessionId: string): SlotAllocation[] {
  return getDb()
    .prepare(
      `SELECT sa.allocation_json
       FROM slot_allocations sa
       JOIN exam_slots es ON es.id = sa.slot_id
       WHERE sa.session_id = ?
       ORDER BY es.exam_date, es.time_slot`
    )
    .all(sessionId)
    .map((row) => {
      try {
        return JSON.parse(text(row.allocation_json)) as SlotAllocation
      } catch {
        return null
      }
    })
    .filter((item): item is SlotAllocation => Boolean(item))
}
