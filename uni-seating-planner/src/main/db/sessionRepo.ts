import { v4 as uuidv4 } from 'uuid'
import { getDb, getRosterRevision } from './database'
import { getAcademicData } from './academicRepo'
import { listAddDrop, listStudents } from './studentRepo'
import { getAllRooms } from './roomRepo'
import type { Room } from '../../shared/types/room'
import type {
  ExamSession,
  ExamSlot,
  PlacementRule,
  RosterStudent,
  RoomSeating,
  SeatAssignment,
  SeatColumnKey,
  SlotAllocation,
  SlotClassConfig,
  SlotConfig,
  SlotInput
} from '../../shared/types/phase2'
import {
  allocateRoomOnly,
  allocateSlot,
  regenerateRoomColumnAllocation,
  resolveSlotRoster,
  roomCapacity
} from '../../shared/utils/phase2'
import { normalizeRoom } from '../../shared/utils/seatGenerator'

function text(value: unknown): string {
  return value == null ? '' : String(value)
}

function nowIso(): string {
  return new Date().toISOString()
}

function sanitizeConfig(raw: unknown, assumeCurrentRules = false): SlotConfig {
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
  const rawRules = (value as { placementRules?: unknown }).placementRules
  const rulesAreCurrent =
    assumeCurrentRules ||
    value.placementRulesVersion === 2 ||
    (Array.isArray(rawRules) &&
      rawRules.some(
        (r) =>
          r != null &&
          typeof r === 'object' &&
          Object.prototype.hasOwnProperty.call(r as Record<string, unknown>, 'strict')
      ))
  const hasRules = Array.isArray(rawRules) && rulesAreCurrent
  const placementRules: PlacementRule[] = hasRules
    ? (rawRules
        .map((r): PlacementRule | null => {
          const rec = (r ?? {}) as Record<string, unknown>
          const targetKind =
            rec.targetKind === 'program'
              ? 'program'
              : rec.targetKind === 'batch'
                ? 'batch'
                : rec.targetKind === 'class'
                  ? 'class'
                  : null
          const targetValue = String(rec.targetValue ?? '').trim()
          const roomId = String(rec.roomId ?? '').trim()
          const scopeType = rec.scopeType === 'section' ? 'section' : rec.scopeType === 'room' ? 'room' : null
          const sectionIndexRaw = Number(rec.sectionIndex)
          const sectionIndex = Number.isFinite(sectionIndexRaw) && sectionIndexRaw > 0 ? Math.floor(sectionIndexRaw) : undefined
          const zone =
            rec.zone === 'fixed' || rec.zone === 'frontDynamic' || rec.zone === 'backDynamic'
              ? rec.zone
              : undefined
          const position =
            rec.position === 'center'
              ? 'center'
              : rec.position === 'side'
                ? 'side'
                : rec.position === 'whole'
                  ? 'whole'
                  : null
          if (!targetKind || !targetValue || !roomId || !scopeType || !position) return null
          if (scopeType === 'section' && !sectionIndex) return null
          const strict = rec.strict === true
          return {
            targetKind,
            targetValue,
            roomId,
            scopeType,
            ...(sectionIndex ? { sectionIndex } : {}),
            ...(zone ? { zone } : {}),
            position,
            ...(strict ? { strict: true } : {})
          }
        })
        .filter((r) => r !== null) as PlacementRule[])
    : []
  return hasRules
    ? { classes, roomIds, placementRules, placementRulesVersion: 2 }
    : { classes, roomIds }
}

function parseConfig(value: string): SlotConfig {
  try {
    return sanitizeConfig(JSON.parse(value))
  } catch {
    return { classes: [], roomIds: [] }
  }
}

function sanitizeAllocation(raw: unknown): SlotAllocation | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const slotId = text(value.slotId)
  const generatedAt = text(value.generatedAt)
  const config = sanitizeConfig(value.config)
  if (!slotId || !generatedAt || config.classes.length === 0) return null

  const rooms: RoomSeating[] = []
  const roomsRaw = Array.isArray(value.rooms) ? value.rooms : []
  for (const item of roomsRaw) {
    if (!item || typeof item !== 'object') continue
    const room = item as Record<string, unknown>
    const roomId = text(room.roomId)
    const roomData = room.room
    if (!roomId || !roomData || typeof roomData !== 'object') continue
    const sections = (roomData as Record<string, unknown>).sections
    if (!Array.isArray(sections)) continue

    const seatsRaw = Array.isArray(room.seats) ? room.seats : []
    const seats: SeatAssignment[] = []
    for (const rawSeat of seatsRaw) {
      if (!rawSeat || typeof rawSeat !== 'object') continue
      const seat = rawSeat as Record<string, unknown>
      const seatId = text(seat.seatId)
      if (!seatId) continue
      const student = seat.student
      seats.push({
        seatId,
        benchId: text(seat.benchId),
        sectionIndex: Number(seat.sectionIndex ?? 0) || 0,
        zone: seat.zone === 'fixed' || seat.zone === 'backDynamic' ? seat.zone : 'frontDynamic',
        row: Number(seat.row ?? 0) || 0,
        col: Number(seat.col ?? 0) || 0,
        blocked: seat.blocked === true,
        student: student && typeof student === 'object' ? (student as RosterStudent) : null
      })
    }

    rooms.push({
      roomId,
      roomName: text(room.roomName),
      room: normalizeRoom(roomData as Partial<Room>),
      seats,
      assignedCount: Number(room.assignedCount ?? 0) || 0,
      capacity: Number(room.capacity ?? 0) || 0,
      classCounts: Array.isArray(room.classCounts)
        ? (room.classCounts as RoomSeating['classCounts'])
        : []
    })
  }
  if (rooms.length === 0) return null

  return {
    slotId,
    sessionId: text(value.sessionId),
    examDate: text(value.examDate),
    timeSlot: text(value.timeSlot),
    config,
    rooms,
    totalStudents: Number(value.totalStudents ?? 0) || 0,
    assignedCount: Number(value.assignedCount ?? 0) || 0,
    unassigned: Array.isArray(value.unassigned)
      ? (value.unassigned.filter(
          (student) => student && typeof student === 'object'
        ) as RosterStudent[])
      : [],
    generatedAt,
    rosterRevision:
      typeof value.rosterRevision === 'number' && Number.isFinite(value.rosterRevision)
        ? value.rosterRevision
        : undefined,
    duplicateCount:
      typeof value.duplicateCount === 'number' && Number.isFinite(value.duplicateCount)
        ? value.duplicateCount
        : undefined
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
  const config = sanitizeConfig(input.config, true)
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

function sameQueueKey(a: RosterStudent, b: RosterStudent): boolean {
  return (
    a.classLabel === b.classLabel &&
    String(a.batchCode ?? '').trim().toLowerCase() ===
      String(b.batchCode ?? '').trim().toLowerCase() &&
    String(a.programName ?? '').trim().toLowerCase() ===
      String(b.programName ?? '').trim().toLowerCase() &&
    a.paperGroup === b.paperGroup
  )
}

/** Swap two students from the same class queue so a regenerate always moves someone when possible. */
function swapSameQueueStudents<T extends { seats: SeatAssignment[] }>(room: T): T {
  const occupied = room.seats
    .map((seat, index) => ({ seat, index }))
    .filter(
      (entry): entry is { seat: SeatAssignment; index: number } =>
        Boolean(entry.seat.student) && !entry.seat.blocked
    )
  for (let i = 0; i < occupied.length; i++) {
    for (let j = i + 1; j < occupied.length; j++) {
      const first = occupied[i].seat
      const second = occupied[j].seat
      const a = first.student
      const b = second.student
      if (!a || !b || a.regNo === b.regNo) continue
      if (!sameQueueKey(a, b)) continue
      const seats = [...room.seats]
      seats[occupied[i].index] = { ...first, student: b }
      seats[occupied[j].index] = { ...second, student: a }
      return { ...room, seats }
    }
  }
  return room
}

function roomSeatingSignature(room: RoomSeating): string {
  return room.seats
    .map((seat) => `${seat.seatId}:${seat.student ? seat.student.regNo : ''}`)
    .join('|')
}

function allocationSignature(allocation: SlotAllocation): string {
  return allocation.rooms
    .map((room) => `${room.roomId}@${roomSeatingSignature(room)}`)
    .join(';')
}

function swapSameQueueInAllocation(allocation: SlotAllocation): SlotAllocation {
  const rooms = [...allocation.rooms]
  for (let i = 0; i < rooms.length; i++) {
    const swapped = swapSameQueueStudents(rooms[i])
    if (swapped !== rooms[i]) {
      rooms[i] = swapped
      return { ...allocation, rooms }
    }
  }
  return allocation
}

function generateSlotAllocation(
  slot: ExamSlot,
  config: SlotConfig,
  rooms: Room[],
  roster: RosterStudent[],
  slotId: string
): SlotAllocation {
  return allocateSlot({
    slotId,
    sessionId: slot.sessionId,
    examDate: slot.examDate,
    timeSlot: slot.timeSlot,
    config,
    rooms,
    roster
  })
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
  const roster = resolveSlotRoster(
    config,
    students,
    addDrop,
    academic.sections,
    academic.programs
  )
  if (roster.length === 0) throw new Error('No students found for this slot.')

  // A student can only occupy one seat in a slot. Keep the first class's entry
  // and report how many overlapping entries were skipped.
  const seenRegs = new Set<string>()
  const uniqueRoster: RosterStudent[] = []
  let duplicateCount = 0
  for (const student of roster) {
    const key = student.regNo.trim().toLowerCase()
    if (!key || seenRegs.has(key)) {
      duplicateCount++
      continue
    }
    seenRegs.add(key)
    uniqueRoster.push(student)
  }
  if (uniqueRoster.length === 0) throw new Error('No students found for this slot.')

  const capacity = roomCapacity(selectedRooms)
  if (capacity < uniqueRoster.length) {
    throw new Error(`Capacity shortfall: ${uniqueRoster.length - capacity} more seats needed.`)
  }

  const rosterRevision = getRosterRevision()
  const previousAllocation = getAllocation(slotId)
  const previousSignature = previousAllocation ? allocationSignature(previousAllocation) : null
  let allocation = generateSlotAllocation(slot, config, selectedRooms, uniqueRoster, slotId)
  if (previousSignature && allocationSignature(allocation) === previousSignature) {
    allocation = swapSameQueueInAllocation(allocation)
    if (allocationSignature(allocation) === previousSignature) {
      for (let attempt = 0; attempt < 24; attempt++) {
        const candidate = generateSlotAllocation(slot, config, selectedRooms, uniqueRoster, slotId)
        if (allocationSignature(candidate) !== previousSignature) {
          allocation = candidate
          break
        }
      }
    }
  }
  allocation.rosterRevision = rosterRevision
  allocation.duplicateCount = duplicateCount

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
    return sanitizeAllocation(JSON.parse(row.allocation_json))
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
        return sanitizeAllocation(JSON.parse(text(row.allocation_json)))
      } catch {
        return null
      }
    })
    .filter((item): item is SlotAllocation => Boolean(item))
}

function persistAllocation(allocation: SlotAllocation): void {
  const db = getDb()
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM seat_allocations WHERE slot_id = ?').run(allocation.slotId)
    db.prepare('DELETE FROM slot_allocations WHERE slot_id = ?').run(allocation.slotId)
    db.prepare(
      `INSERT INTO slot_allocations (slot_id, session_id, generated_at, allocation_json)
       VALUES (?, ?, ?, ?)`
    ).run(allocation.slotId, allocation.sessionId, allocation.generatedAt, JSON.stringify(allocation))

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
          allocation.slotId,
          allocation.sessionId,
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
}

function recomputeAllocationTotals(allocation: SlotAllocation): SlotAllocation {
  const assignedCount = allocation.rooms.reduce((sum, room) => sum + room.assignedCount, 0)
  const unassigned = Array.isArray(allocation.unassigned) ? allocation.unassigned : []
  return {
    ...allocation,
    assignedCount,
    totalStudents: assignedCount + unassigned.length,
    generatedAt: new Date().toISOString()
  }
}

export function regenerateSlotRoom(slotId: string, roomId: string): SlotAllocation {
  const current = getAllocation(slotId)
  if (!current) throw new Error('Generate seating first.')
  const roomIndex = current.rooms.findIndex((room) => room.roomId === roomId)
  if (roomIndex < 0) throw new Error('Room not found in this allocation.')
  const target = current.rooms[roomIndex]
  const roster = target.seats
    .map((seat) => seat.student)
    .filter((student): student is RosterStudent => Boolean(student))
  if (roster.length <= 1) throw new Error('Not enough students in this room to regenerate.')

  const previousRoomSignature = roomSeatingSignature(target)
  let regenerated = allocateRoomOnly(target.room, roster, current.config.placementRules)
  if (roomSeatingSignature(regenerated) === previousRoomSignature) {
    const swapped = swapSameQueueStudents(regenerated)
    if (swapped !== regenerated) {
      regenerated = swapped
    } else {
      for (let attempt = 0; attempt < 24; attempt++) {
        const candidate = allocateRoomOnly(target.room, roster, current.config.placementRules)
        if (roomSeatingSignature(candidate) !== previousRoomSignature) {
          regenerated = candidate
          break
        }
      }
    }
  }
  const nextRooms = [...current.rooms]
  nextRooms[roomIndex] = regenerated
  const next = recomputeAllocationTotals({ ...current, rooms: nextRooms })
  persistAllocation(next)
  return next
}

export function regenerateSlotColumn(
  slotId: string,
  roomId: string,
  key: SeatColumnKey
): SlotAllocation {
  const current = getAllocation(slotId)
  if (!current) throw new Error('Generate seating first.')
  const roomIndex = current.rooms.findIndex((room) => room.roomId === roomId)
  if (roomIndex < 0) throw new Error('Room not found in this allocation.')
  const target = current.rooms[roomIndex]

  const colSeats = target.seats.filter(
    (seat) =>
      seat.sectionIndex === key.sectionIndex &&
      seat.zone === key.zone &&
      seat.col === key.col &&
      !seat.blocked &&
      seat.student
  )
  if (colSeats.length <= 1) throw new Error('Not enough students in this column to regenerate.')

  const regeneratedRoom = regenerateRoomColumnAllocation(target, key)
  const nextRooms = [...current.rooms]
  nextRooms[roomIndex] = regeneratedRoom
  const next = recomputeAllocationTotals({ ...current, rooms: nextRooms })
  persistAllocation(next)
  return next
}
