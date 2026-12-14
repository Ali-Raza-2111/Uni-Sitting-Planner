import type { Room, SeatSlot, ZoneType } from '../types/room'
import type {
  AcademicSection,
  AddDropRecord,
  ClassCount,
  DbStudent,
  Program,
  RosterStudent,
  RoomSeating,
  SeatAssignment,
  SlotAllocation,
  SlotClassConfig,
  SlotConfig
} from '../types/phase2'
import { normalizeClassLabel, resolveClassSection } from './classMatch'
import { generateRoomSeats } from './seatGenerator'

export function formatLongDate(isoDate: string): string {
  const match = String(isoDate ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return isoDate || ''
  const [, y, m, d] = match
  const date = new Date(Number(y), Number(m) - 1, Number(d))
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

export function formatShortDate(isoDate: string): string {
  const match = String(isoDate ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return isoDate || ''
  const [, y, m, d] = match
  return `${d}-${m}-${y}`
}

function normalizeReg(regNo: string): string {
  return String(regNo ?? '')
    .trim()
    .toLowerCase()
}

type SubjectIdentity = {
  courseCode: string
  subjectName: string
}

function containsTokenRun(haystack: string[], needle: string[]): boolean {
  if (needle.length < 2 || needle.length > haystack.length) return false
  for (let start = 0; start <= haystack.length - needle.length; start++) {
    let matched = true
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[start + offset] !== needle[offset]) {
        matched = false
        break
      }
    }
    if (matched) return true
  }
  return false
}

export function addDropSubjectMatches(record: SubjectIdentity, target: SubjectIdentity): boolean {
  const recordCode = normalizeClassLabel(record.courseCode)
  const targetCode = normalizeClassLabel(target.courseCode)
  const recordSubject = normalizeClassLabel(record.subjectName)
  const targetSubject = normalizeClassLabel(target.subjectName)

  if (recordCode && targetCode && recordCode === targetCode) return true

  if (recordSubject && targetSubject) {
    if (recordSubject === targetSubject) return true
    const recordTokens = recordSubject.split(' ').filter(Boolean)
    const targetTokens = targetSubject.split(' ').filter(Boolean)
    if (recordTokens.length >= 2 && targetTokens.length >= 2) {
      return (
        containsTokenRun(recordTokens, targetTokens) || containsTokenRun(targetTokens, recordTokens)
      )
    }
  }

  // Records without a subject are deliberately not treated as wildcards.
  return false
}

function sectionForRecord(
  record: AddDropRecord,
  sections: AcademicSection[],
  programs: Program[]
): AcademicSection | null {
  if (record.mappedSectionId) {
    const direct = sections.find((s) => s.id === record.mappedSectionId)
    if (direct) return direct
  }
  return resolveClassSection(record.targetClassLabel, sections, programs)
}

export function addDropRecordMatchesClass(
  record: AddDropRecord,
  cls: SlotClassConfig,
  sections: AcademicSection[],
  programs: Program[]
): boolean {
  const target = sectionForRecord(record, sections, programs)
  return target?.id === cls.sectionId && addDropSubjectMatches(record, cls)
}

export interface ClassRosterResult {
  roster: RosterStudent[]
  dropped: AddDropRecord[]
}

export function resolveClassRosterDetailed(
  cls: SlotClassConfig,
  students: DbStudent[],
  addDrop: AddDropRecord[],
  sections: AcademicSection[],
  programs: Program[]
): ClassRosterResult {
  const section = sections.find((s) => s.id === cls.sectionId)
  const classLabel = section?.classLabel || cls.classLabel
  const regular = students.filter((s) => s.sectionId === cls.sectionId)

  const relevant = addDrop.filter((r) => {
    const target = sectionForRecord(r, sections, programs)
    return target?.id === cls.sectionId && addDropSubjectMatches(r, cls)
  })

  // Latest action wins when a student has both ADD and DROP records for this class/subject.
  const latestByReg = new Map<string, AddDropRecord>()
  for (const record of [...relevant].sort((a, b) => {
    const byDate = String(b.createdAt).localeCompare(String(a.createdAt))
    if (byDate !== 0) return byDate
    return Number(b.seq ?? 0) - Number(a.seq ?? 0)
  })) {
    const key = normalizeReg(record.regNo)
    if (!key || latestByReg.has(key)) continue
    latestByReg.set(key, record)
  }

  const result: RosterStudent[] = []
  const byReg = new Map<string, RosterStudent>()

  for (const student of regular) {
    const key = normalizeReg(student.regNo)
    const latest = latestByReg.get(key)
    if (latest?.actionType === 'DROP') continue
    const roster: RosterStudent = {
      regNo: student.regNo,
      name: student.name,
      sectionId: student.sectionId,
      classLabel,
      subjectName: cls.subjectName,
      courseCode: cls.courseCode,
      paperGroup: cls.paperGroup,
      isRepeatAdd: latest?.actionType === 'ADD',
      batchCode: student.batchCode,
      programName: student.programName
    }
    result.push(roster)
    byReg.set(key, roster)
  }

  for (const record of latestByReg.values()) {
    if (record.actionType !== 'ADD') continue
    const key = normalizeReg(record.regNo)
    if (!key) continue
    const existing = byReg.get(key)
    if (existing) {
      existing.isRepeatAdd = true
      continue
    }
    const added: RosterStudent = {
      regNo: record.regNo,
      name: record.studentName || 'Student',
      sectionId: cls.sectionId,
      classLabel,
      subjectName: cls.subjectName,
      courseCode: cls.courseCode,
      paperGroup: cls.paperGroup,
      isRepeatAdd: true,
      batchCode: record.sourceBatchHint || record.regNo.split('-')[0] || '-',
      programName: '-'
    }
    result.push(added)
    byReg.set(key, added)
  }

  const dropped = [...latestByReg.values()]
    .filter((record) => record.actionType === 'DROP')
    .sort((a, b) => a.regNo.localeCompare(b.regNo, undefined, { numeric: true }))

  return {
    roster: result.sort((a, b) => a.regNo.localeCompare(b.regNo, undefined, { numeric: true })),
    dropped
  }
}

export function resolveClassRoster(
  cls: SlotClassConfig,
  students: DbStudent[],
  addDrop: AddDropRecord[],
  sections: AcademicSection[],
  programs: Program[]
): RosterStudent[] {
  return resolveClassRosterDetailed(cls, students, addDrop, sections, programs).roster
}

export function resolveSlotRoster(
  config: SlotConfig,
  students: DbStudent[],
  addDrop: AddDropRecord[],
  sections: AcademicSection[],
  programs: Program[]
): RosterStudent[] {
  return config.classes.flatMap((cls) =>
    resolveClassRoster(cls, students, addDrop, sections, programs)
  )
}

interface Queue {
  classLabel: string
  subjectName: string
  paperGroup: number
  students: RosterStudent[]
  next: number
}

function remaining(queue: Queue): number {
  return Math.max(0, queue.students.length - queue.next)
}

function activeQueues(queues: Queue[]): Queue[] {
  return queues.filter((q) => remaining(q) > 0)
}

function distinctGroups(queues: Queue[]): number[] {
  return [...new Set(activeQueues(queues).map((q) => q.paperGroup))]
}

function pickQueue(
  queues: Queue[],
  preferredClass: string | null,
  avoidGroup: number | null
): Queue | null {
  let eligible = activeQueues(queues)
  if (eligible.length === 0) return null

  if (avoidGroup != null) {
    const different = eligible.filter((q) => q.paperGroup !== avoidGroup)
    if (different.length > 0) eligible = different
  }

  if (preferredClass) {
    const preferred = eligible.find((q) => q.classLabel === preferredClass)
    if (preferred) return preferred
  }

  eligible.sort((a, b) => remaining(b) - remaining(a) || a.paperGroup - b.paperGroup)
  const top = eligible[0]
  if (!top) return null
  // Random tie-break among equally ranked queues so regenerate shuffles placement.
  const best = eligible.filter(
    (q) => remaining(q) === remaining(top) && q.paperGroup === top.paperGroup
  )
  return best[Math.floor(Math.random() * best.length)] ?? top
}

interface SeatBench {
  sectionIndex: number
  zone: ZoneType
  row: number
  seats: SeatSlot[]
}

function splitBench(seats: SeatSlot[], internalAisles: number[]): SeatSlot[][] {
  const sorted = [...seats].sort((a, b) => a.col - b.col)
  const groups: SeatSlot[][] = []
  let current: SeatSlot[] = []
  for (const seat of sorted) {
    current.push(seat)
    if (internalAisles.includes(seat.col)) {
      groups.push(current)
      current = []
    }
  }
  if (current.length > 0) groups.push(current)
  return groups.length > 0 ? groups : [sorted]
}

function buildFixedBenches(room: Room): Map<number, SeatBench[]> {
  const generated = generateRoomSeats(room)
  const byRow = new Map<number, SeatBench[]>()
  for (const section of room.sections ?? []) {
    const sectionFixed = generated.filter(
      (s) => s.sectionIndex === section.sectionIndex && s.zone === 'fixed' && !s.blocked
    )
    const rows = new Map<number, SeatSlot[]>()
    for (const seat of sectionFixed) {
      const list = rows.get(seat.row) ?? []
      list.push(seat)
      rows.set(seat.row, list)
    }
    for (const [row, seats] of rows) {
      const list = byRow.get(row) ?? []
      for (const bench of splitBench(seats, section.fixed.internalAisles)) {
        list.push({ sectionIndex: section.sectionIndex, zone: 'fixed', row, seats: bench })
      }
      byRow.set(row, list)
    }
  }
  for (const list of byRow.values()) {
    list.sort((a, b) => a.sectionIndex - b.sectionIndex || a.seats[0].col - b.seats[0].col)
  }
  return byRow
}

function buildDynamicBenches(
  room: Room,
  zone: 'frontDynamic' | 'backDynamic'
): Map<number, SeatBench[]> {
  const generated = generateRoomSeats(room)
  const byRow = new Map<number, SeatBench[]>()
  for (const section of room.sections ?? []) {
    const config = section[zone]
    if (!config.enabled) continue
    const seats = generated.filter(
      (s) => s.sectionIndex === section.sectionIndex && s.zone === zone && !s.blocked
    )
    const rows = new Map<number, SeatSlot[]>()
    for (const seat of seats) {
      const list = rows.get(seat.row) ?? []
      list.push(seat)
      rows.set(seat.row, list)
    }
    for (const [row, rowSeats] of rows) {
      const list = byRow.get(row) ?? []
      for (const bench of splitBench(rowSeats, config.internalAisles)) {
        list.push({ sectionIndex: section.sectionIndex, zone, row, seats: bench })
      }
      byRow.set(row, list)
    }
  }
  for (const list of byRow.values()) {
    list.sort((a, b) => a.sectionIndex - b.sectionIndex || a.seats[0].col - b.seats[0].col)
  }
  return byRow
}

function maxRows(room: Room, zone: ZoneType): number {
  let max = 0
  for (const section of room.sections ?? []) {
    const config = section[zone]
    if (config.enabled) max = Math.max(max, config.rows)
  }
  return max
}

interface AllocState {
  assignment: Map<string, RosterStudent>
  columnClass: Map<string, string>
  lastGroupBySectionCol: Map<string, number>
  dynamicClass: Map<string, string>
}

function fillBench(
  bench: SeatBench,
  queues: Queue[],
  state: AllocState,
  mode: 'fixed' | 'dynamic',
  useSingleGroupSpacing: boolean
): void {
  const active = activeQueues(queues)
  if (active.length === 0) return

  const groups = distinctGroups(queues)
  if (useSingleGroupSpacing && groups.length === 1 && bench.seats.length > 1) {
    // Uneven remainder rule: one paper group remains, leave alternate seats empty.
    let prev: number | null = null
    for (let i = 0; i < bench.seats.length; i += 2) {
      const seat = bench.seats[i]
      const queue = pickQueue(
        queues,
        mode === 'fixed'
          ? (state.columnClass.get(`${seat.sectionIndex}:${seat.col}`) ?? null)
          : (state.dynamicClass.get(`${seat.sectionIndex}:${seat.zone}`) ?? null),
        prev
      )
      if (!queue) break
      const student = queue.students[queue.next++]
      if (!student) break
      state.assignment.set(seat.seatId, student)
      if (mode === 'fixed') {
        state.columnClass.set(`${seat.sectionIndex}:${seat.col}`, student.classLabel)
        if (bench.seats.length === 1) {
          state.lastGroupBySectionCol.set(`${seat.sectionIndex}:${seat.col}`, queue.paperGroup)
        }
      } else {
        state.dynamicClass.set(`${seat.sectionIndex}:${seat.zone}`, student.classLabel)
      }
      prev = queue.paperGroup
    }
    return
  }

  let prevGroup: number | null = null
  for (const seat of bench.seats) {
    if (bench.seats.length === 1 && mode === 'fixed') {
      prevGroup = state.lastGroupBySectionCol.get(`${seat.sectionIndex}:${seat.col}`) ?? null
    }
    const preferred =
      mode === 'fixed'
        ? (state.columnClass.get(`${seat.sectionIndex}:${seat.col}`) ?? null)
        : (state.dynamicClass.get(`${seat.sectionIndex}:${seat.zone}`) ?? null)
    const queue = pickQueue(queues, preferred, prevGroup)
    if (!queue) continue
    const student = queue.students[queue.next++]
    if (!student) continue
    state.assignment.set(seat.seatId, student)
    if (mode === 'fixed') {
      state.columnClass.set(`${seat.sectionIndex}:${seat.col}`, student.classLabel)
      state.lastGroupBySectionCol.set(`${seat.sectionIndex}:${seat.col}`, queue.paperGroup)
    } else {
      state.dynamicClass.set(`${seat.sectionIndex}:${seat.zone}`, student.classLabel)
    }
    prevGroup = queue.paperGroup
  }
}

export interface AllocateSlotInput {
  slotId: string
  sessionId: string
  examDate: string
  timeSlot: string
  config: SlotConfig
  rooms: Room[]
  roster: RosterStudent[]
  generatedAt?: string
  previousFirstRoomId?: string
  previousClassRooms?: Map<string, string>
}

function shuffleInPlace<T>(items: T[]): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const temp = items[i]
    items[i] = items[j]
    items[j] = temp
  }
}

export function allocateSlot(input: AllocateSlotInput): SlotAllocation {
  const queues: Queue[] = []
  const queueMap = new Map<string, Queue>()

  for (const student of input.roster) {
    const key = student.classLabel
    let queue = queueMap.get(key)
    if (!queue) {
      queue = {
        classLabel: student.classLabel,
        subjectName: student.subjectName,
        paperGroup: student.paperGroup,
        students: [],
        next: 0
      }
      queueMap.set(key, queue)
      queues.push(queue)
    }
    queue.students.push(student)
  }
  for (const queue of queues) {
    queue.students.sort((a, b) => a.regNo.localeCompare(b.regNo, undefined, { numeric: true }))
    shuffleInPlace(queue.students)
  }
  // Shuffle queue order so regenerate changes which classes fill which rooms.
  shuffleInPlace(queues)

  const singlePaperGroup = distinctGroups(queues).length === 1

  const roomSeatings: RoomSeating[] = []

  for (const room of input.rooms) {
    const generated = generateRoomSeats(room)
    const state: AllocState = {
      assignment: new Map(),
      columnClass: new Map(),
      lastGroupBySectionCol: new Map(),
      dynamicClass: new Map()
    }

    const frontBenches = buildDynamicBenches(room, 'frontDynamic')
    for (let row = 1; row <= maxRows(room, 'frontDynamic'); row++) {
      const benches = frontBenches.get(row) ?? []
      for (const bench of benches) fillBench(bench, queues, state, 'dynamic', singlePaperGroup)
    }

    const fixedBenches = buildFixedBenches(room)
    for (let row = 1; row <= maxRows(room, 'fixed'); row++) {
      const benches = fixedBenches.get(row) ?? []
      for (const bench of benches) fillBench(bench, queues, state, 'fixed', singlePaperGroup)
    }

    const backBenches = buildDynamicBenches(room, 'backDynamic')
    for (let row = 1; row <= maxRows(room, 'backDynamic'); row++) {
      const benches = backBenches.get(row) ?? []
      for (const bench of benches) fillBench(bench, queues, state, 'dynamic', singlePaperGroup)
    }

    const seats: SeatAssignment[] = generated.map((seat) => ({
      seatId: seat.seatId,
      benchId: seat.benchId,
      sectionIndex: seat.sectionIndex,
      zone: seat.zone,
      row: seat.row,
      col: seat.col,
      blocked: seat.blocked === true,
      student: state.assignment.get(seat.seatId) ?? null
    }))

    const counts = new Map<string, number>()
    let assignedCount = 0
    for (const seat of seats) {
      if (!seat.student) continue
      assignedCount++
      counts.set(seat.student.classLabel, (counts.get(seat.student.classLabel) ?? 0) + 1)
    }
    const classCounts: ClassCount[] = [...counts.entries()]
      .map(([classLabel, count]) => ({ classLabel, count }))
      .sort((a, b) => a.classLabel.localeCompare(b.classLabel))

    roomSeatings.push({
      roomId: room.id,
      roomName: room.name,
      room,
      seats,
      assignedCount,
      capacity: generated.filter((s) => !s.blocked).length,
      classCounts
    })
  }

  const unassigned: RosterStudent[] = []
  for (const queue of queues) {
    for (let i = queue.next; i < queue.students.length; i++) unassigned.push(queue.students[i])
  }

  const assignedCount = roomSeatings.reduce((sum, room) => sum + room.assignedCount, 0)

  return {
    slotId: input.slotId,
    sessionId: input.sessionId,
    examDate: input.examDate,
    timeSlot: input.timeSlot,
    config: input.config,
    rooms: roomSeatings,
    totalStudents: input.roster.length,
    assignedCount,
    unassigned,
    generatedAt: input.generatedAt ?? new Date().toISOString()
  }
}

export function roomCapacity(rooms: Room[]): number {
  return rooms.reduce((sum, room) => sum + generateRoomSeats(room).filter((s) => !s.blocked).length, 0)
}
