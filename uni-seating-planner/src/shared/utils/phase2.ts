import type { Room, SeatSlot, ZoneType } from '../types/room'
import type {
  AcademicSection,
  AddDropRecord,
  ClassCount,
  DbStudent,
  Program,
  RosterStudent,
  RoomSeating,
  PlacementRule,
  SeatAssignment,
  SeatColumnKey,
  SlotAllocation,
  SlotClassConfig,
  SlotConfig
} from '../types/phase2'
import { normalizeClassLabel, resolveClassSection } from './classMatch'
import { fullInternalAisles, generateRoomSeats, normalizeRoom } from './seatGenerator'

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
  /** Unique queue key: class label + batch code. */
  key: string
  classLabel: string
  subjectName: string
  paperGroup: number
  batchCode: string
  programName: string
  students: RosterStudent[]
  next: number
}

function remaining(queue: Queue): number {
  return Math.max(0, queue.students.length - queue.next)
}

function activeQueues(queues: Queue[]): Queue[] {
  return queues.filter((q) => remaining(q) > 0)
}

function pickQueue(
  queues: Queue[],
  preferredKey: string | null,
  avoidGroups: ReadonlySet<number>,
  preferQueue?: ((queue: Queue) => boolean) | null,
  allowedQueue?: ((queue: Queue) => boolean) | null
): Queue | null {
  let eligible = activeQueues(queues)
  if (allowedQueue) eligible = eligible.filter(allowedQueue)
  if (eligible.length === 0) return null

  if (avoidGroups.size > 0) {
    const different = eligible.filter((q) => !avoidGroups.has(q.paperGroup))
    if (different.length > 0) eligible = different
  }

  if (preferredKey) {
    const preferred = eligible.find((q) => q.key === preferredKey)
    if (
      preferred &&
      (!preferQueue || preferQueue(preferred) || !eligible.some((q) => preferQueue(q)))
    ) {
      // Keep class continuity, but allow position preference to override when another valid queue matches.
      return preferred
    }
  }

  let pool = eligible
  if (preferQueue) {
    const preferred = eligible.filter((q) => preferQueue(q))
    if (preferred.length > 0) pool = preferred
  }

  pool.sort((a, b) => remaining(b) - remaining(a) || a.paperGroup - b.paperGroup)
  const top = pool[0]
  if (!top) return null
  // Random tie-break among equally ranked queues so regenerate shuffles placement.
  const best = pool.filter(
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
      // Front/back chairs are always separated by an aisle between columns.
      for (const bench of splitBench(rowSeats, fullInternalAisles(config.columns))) {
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
  usedClassLabels: Set<string>
}

type FillPhase = 'preferred' | 'fill'

type AllowedQueueGate =
  | ((queue: Queue, usedClassLabels: ReadonlySet<string>) => boolean)
  | null

type ExpandedAllowedQueueGate =
  | ((
      queue: Queue,
      avoidGroups: ReadonlySet<number>,
      usedClassLabels: ReadonlySet<string>
    ) => boolean)
  | null

function fillBench(
  roomId: string,
  bench: SeatBench,
  queues: Queue[],
  state: AllocState,
  mode: 'fixed' | 'dynamic',
  colCount: number,
  roomRules: PlacementRule[],
  allowedQueue: AllowedQueueGate | undefined,
  expandedAllowedQueue: ExpandedAllowedQueueGate | undefined,
  phase: FillPhase,
  useColumnPreference: boolean
): void {
  if (activeQueues(queues).length === 0) return

  const seatIdByCol = new Map(bench.seats.map((seat) => [seat.col, seat.seatId]))
  const preferredForSeat = (seat: SeatSlot): string | null =>
    !useColumnPreference
      ? null
      : mode === 'fixed'
        ? (state.columnClass.get(`${seat.sectionIndex}:${seat.col}`) ?? null)
        : (state.dynamicClass.get(`${seat.sectionIndex}:${seat.zone}:${seat.col}`) ?? null)

  const preferForSeat = (seat: SeatSlot): ((q: Queue) => boolean) | null =>
    roomRules.length
      ? (q: Queue) =>
          queuePreferredForSeat(q, roomRules, roomId, seat.sectionIndex, seat.zone, seat.col, colCount)
      : null

  const strictForSeat = (seat: SeatSlot): ((q: Queue) => boolean) | null =>
    strictAllowedForSeat(roomRules, roomId, seat.sectionIndex, seat.zone, seat.col, colCount)

  const isRuleTargetQueue = (queue: Queue): boolean =>
    roomRules.some((rule) => queueMatchesRuleTarget(queue, rule))

  const neighborGroups = (seat: SeatSlot): Set<number> => {
    const groups = new Set<number>()
    for (const dc of [-1, 1]) {
      const neighborSeatId = seatIdByCol.get(seat.col + dc)
      if (!neighborSeatId) continue
      const student = state.assignment.get(neighborSeatId)
      if (student) groups.add(student.paperGroup)
    }
    return groups
  }

  const record = (seat: SeatSlot, queue: Queue, student: RosterStudent): void => {
    state.assignment.set(seat.seatId, student)
    state.usedClassLabels.add(student.classLabel)
    if (mode === 'fixed') {
      state.columnClass.set(`${seat.sectionIndex}:${seat.col}`, queue.key)
      state.lastGroupBySectionCol.set(`${seat.sectionIndex}:${seat.col}`, queue.paperGroup)
    } else {
      state.dynamicClass.set(`${seat.sectionIndex}:${seat.zone}:${seat.col}`, queue.key)
    }
  }

  for (const seat of bench.seats) {
    if (state.assignment.has(seat.seatId)) continue
    const adjacentGroups = neighborGroups(seat)
    const avoidGroups = new Set(adjacentGroups)
    if (bench.seats.length === 1 && mode === 'fixed') {
      const verticalGroup = state.lastGroupBySectionCol.get(`${seat.sectionIndex}:${seat.col}`)
      if (verticalGroup != null) avoidGroups.add(verticalGroup)
    }

    const prefer = preferForSeat(seat)
    const strictAllowed = strictForSeat(seat)
    const phaseAllowed =
      phase === 'fill'
        ? null
        : (queue: Queue): boolean =>
            (prefer ? prefer(queue) : true) || !isRuleTargetQueue(queue)
    const baseAllowed = (queue: Queue): boolean =>
      (!allowedQueue || allowedQueue(queue, state.usedClassLabels)) &&
      (!strictAllowed || strictAllowed(queue)) &&
      (!phaseAllowed || phaseAllowed(queue))
    const expandedAllowed = (queue: Queue): boolean =>
      (!strictAllowed || strictAllowed(queue)) &&
      (!expandedAllowedQueue ||
        expandedAllowedQueue(queue, adjacentGroups, state.usedClassLabels)) &&
      (!phaseAllowed || phaseAllowed(queue))

    let queue = pickQueue(queues, preferredForSeat(seat), avoidGroups, prefer, baseAllowed)
    if (!queue || adjacentGroups.has(queue.paperGroup)) {
      // Main class is exhausted, blocked by a strict rule, or would create a
      // same-paper-group adjacent seat. Let the next matching/fill class take
      // this seat (strict rules still apply) instead of leaving it empty.
      const fallback = pickQueue(queues, preferredForSeat(seat), adjacentGroups, prefer, expandedAllowed)
      queue = fallback && !adjacentGroups.has(fallback.paperGroup) ? fallback : null
    }
    if (!queue) continue
    const student = queue.students[queue.next++]
    if (!student) continue
    record(seat, queue, student)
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

function buildQueues(roster: RosterStudent[], shuffleQueueOrder = true): Queue[] {
  const queues: Queue[] = []
  const queueMap = new Map<string, Queue>()
  for (const student of roster) {
    const key = `${student.classLabel}\u0000${String(student.batchCode ?? '').trim().toLowerCase()}`
    let queue = queueMap.get(key)
    if (!queue) {
      queue = {
        key,
        classLabel: student.classLabel,
        subjectName: student.subjectName,
        paperGroup: student.paperGroup,
        batchCode: student.batchCode || '',
        programName: student.programName || '',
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
  if (shuffleQueueOrder) shuffleInPlace(queues)
  return queues
}

function seatPositionForColumn(col: number, totalCols: number): 'side' | 'center' {
  if (totalCols <= 2) return 'side'
  const edge = Math.max(1, Math.floor(totalCols / 3))
  return col <= edge || col > totalCols - edge ? 'side' : 'center'
}

function queueMatchesRuleTarget(queue: Queue, rule: PlacementRule): boolean {
  const value = rule.targetValue.trim().toLowerCase()
  if (!value) return false
  if (rule.targetKind === 'batch') {
    const batch = queue.batchCode.trim().toLowerCase()
    // Match exact batch code or a year prefix like "24" for "24-NTU-CS-FL".
    return batch === value || batch.startsWith(value + '-')
  }
  if (rule.targetKind === 'program') {
    return queue.programName.trim().toLowerCase() === value
  }
  return queue.classLabel.trim().toLowerCase() === value
}

function ruleAppliesToSeat(
  rule: PlacementRule,
  roomId: string,
  sectionIndex: number,
  zone: ZoneType,
  col: number,
  colCount: number
): boolean {
  if (rule.roomId !== roomId) return false
  if (rule.zone && rule.zone !== zone) return false
  if (rule.scopeType === 'section' && rule.sectionIndex !== sectionIndex) return false
  if (rule.position === 'whole') return true
  const pos = seatPositionForColumn(col, colCount)
  return rule.position === pos
}

function strictAllowedForSeat(
  rules: PlacementRule[],
  roomId: string,
  sectionIndex: number,
  zone: ZoneType,
  col: number,
  colCount: number
): ((q: Queue) => boolean) | null {
  const strictRules = rules.filter(
    (r) => r.strict === true && ruleAppliesToSeat(r, roomId, sectionIndex, zone, col, colCount)
  )
  if (strictRules.length === 0) return null
  return (q: Queue) => strictRules.some((r) => queueMatchesRuleTarget(q, r))
}

function queuePreferredForSeat(
  queue: Queue,
  rules: PlacementRule[],
  roomId: string,
  sectionIndex: number,
  zone: ZoneType,
  col: number,
  colCount: number
): boolean {
  const applicable = rules.filter((r) => ruleAppliesToSeat(r, roomId, sectionIndex, zone, col, colCount))
  if (applicable.length > 0) {
    // Seat is targeted: prefer queues that match any applicable rule.
    return applicable.some((r) => queueMatchesRuleTarget(queue, r))
  }
  // Seat not targeted: deprioritize queues that belong to some rule target (save them for targeted seats).
  const isRuleTarget = rules.some((r) => queueMatchesRuleTarget(queue, r))
  return !isRuleTarget
}

function sectionColumnCount(room: Room, sectionIndex: number, zone: ZoneType): number {
  const section = (room.sections ?? []).find((s) => s.sectionIndex === sectionIndex)
  if (!section) return 1
  return Math.max(1, section[zone]?.columns ?? 1)
}

interface OrderedBench {
  mode: 'fixed' | 'dynamic'
  bench: SeatBench
  colCount: number
  zone: ZoneType
}

interface RoomSeatWork {
  room: Room
  generated: SeatSlot[]
  roomRules: PlacementRule[]
  state: AllocState
  orderedBenches: OrderedBench[]
  useColumnPreference: boolean
}

function createRoomSeatWork(
  room: Room,
  placementRules: PlacementRule[],
  useColumnPreference = true
): RoomSeatWork {
  const generated = generateRoomSeats(room)
  const state: AllocState = {
    assignment: new Map(),
    columnClass: new Map(),
    lastGroupBySectionCol: new Map(),
    dynamicClass: new Map(),
    usedClassLabels: new Set()
  }
  const roomRules = placementRules.filter((rule) => rule.roomId === room.id)

  const orderedBenches: OrderedBench[] = []
  const frontBenches = buildDynamicBenches(room, 'frontDynamic')
  for (let row = 1; row <= maxRows(room, 'frontDynamic'); row++) {
    for (const bench of frontBenches.get(row) ?? []) {
      orderedBenches.push({
        mode: 'dynamic',
        bench,
        colCount: sectionColumnCount(room, bench.sectionIndex, 'frontDynamic'),
        zone: 'frontDynamic'
      })
    }
  }
  const fixedBenches = buildFixedBenches(room)
  for (let row = 1; row <= maxRows(room, 'fixed'); row++) {
    for (const bench of fixedBenches.get(row) ?? []) {
      orderedBenches.push({
        mode: 'fixed',
        bench,
        colCount: sectionColumnCount(room, bench.sectionIndex, 'fixed'),
        zone: 'fixed'
      })
    }
  }
  const backBenches = buildDynamicBenches(room, 'backDynamic')
  for (let row = 1; row <= maxRows(room, 'backDynamic'); row++) {
    for (const bench of backBenches.get(row) ?? []) {
      orderedBenches.push({
        mode: 'dynamic',
        bench,
        colCount: sectionColumnCount(room, bench.sectionIndex, 'backDynamic'),
        zone: 'backDynamic'
      })
    }
  }

  return { room, generated, roomRules, state, orderedBenches, useColumnPreference }
}

function runRoomSeatWork(
  work: RoomSeatWork,
  queues: Queue[],
  allowedQueue: AllowedQueueGate | undefined,
  expandedAllowedQueue: ExpandedAllowedQueueGate | undefined,
  phases: FillPhase[],
  zones?: ZoneType[]
): void {
  for (const phase of phases) {
    for (const entry of work.orderedBenches) {
      if (zones && !zones.includes(entry.zone)) continue
      if (activeQueues(queues).length === 0) return
      fillBench(
        work.room.id,
        entry.bench,
        queues,
        work.state,
        entry.mode,
        entry.colCount,
        work.roomRules,
        allowedQueue,
        expandedAllowedQueue,
        phase,
        work.useColumnPreference
      )
    }
  }
}

function cloneRoomSeatWork(work: RoomSeatWork): RoomSeatWork {
  return {
    ...work,
    state: {
      assignment: new Map(work.state.assignment),
      columnClass: new Map(work.state.columnClass),
      lastGroupBySectionCol: new Map(work.state.lastGroupBySectionCol),
      dynamicClass: new Map(work.state.dynamicClass),
      usedClassLabels: new Set(work.state.usedClassLabels)
    }
  }
}

function finishRoomSeatWork(work: RoomSeatWork): RoomSeating {
  const { room, generated, state } = work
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

  return {
    roomId: room.id,
    roomName: room.name,
    room,
    seats,
    assignedCount,
    capacity: generated.filter((s) => !s.blocked).length,
    classCounts
  }
}

function seatRoomWithQueues(
  room: Room,
  queues: Queue[],
  placementRules: PlacementRule[] = [],
  allowedQueue?: AllowedQueueGate,
  expandedAllowedQueue?: ExpandedAllowedQueueGate,
  useColumnPreference = true
): RoomSeating {
  const work = createRoomSeatWork(room, placementRules, useColumnPreference)
  // Preferred placements first (rule targets land on their target seats, and
  // non-target queues fill unassigned areas), then fill remaining gaps with
  // overflow students while preserving strict rules and adjacency.
  runRoomSeatWork(work, queues, allowedQueue, expandedAllowedQueue, ['preferred', 'fill'])
  return finishRoomSeatWork(work)
}

export function allocateRoomOnly(
  room: Room,
  roster: RosterStudent[],
  placementRules?: PlacementRule[]
): RoomSeating {
  const normalizedRoom = normalizeRoom(room)
  const queues = buildQueues(roster, false)
  const batchCodes = new Set<string>()
  for (const student of roster) {
    const code = student.batchCode.trim().toLowerCase()
    if (code) {
      batchCodes.add(code)
      const prefix = code.split('-')[0]
      if (prefix) batchCodes.add(prefix)
    }
  }
  const rules =
    placementRules !== undefined
      ? placementRules
      : buildDefaultPlacementRules([normalizedRoom], batchCodes)
  const preferred = seatRoomWithQueues(normalizedRoom, queues, rules)
  if (preferred.assignedCount >= preferred.capacity || activeQueues(queues).length === 0) {
    return preferred
  }
  const afterPreferred = queues.map((queue) => queue.next)
  for (const queue of queues) queue.next = 0
  // Some rosters / paper-group mixes need columns to switch groups mid-way
  // to avoid leaving seats empty next to the same paper group. Prefer class
  // columns when possible, but never at the cost of leaving students behind.
  const balanced = seatRoomWithQueues(
    normalizedRoom,
    queues,
    rules,
    undefined,
    undefined,
    false
  )
  if (balanced.assignedCount > preferred.assignedCount) return balanced
  queues.forEach((queue, index) => {
    queue.next = afterPreferred[index]
  })
  return preferred
}

function columnAdjacentGroups(
  roomSeating: RoomSeating,
  targetSeats: SeatAssignment[]
): Map<string, Set<number>> {
  const byKey = new Map(
    roomSeating.seats.map((seat) => [
      `${seat.sectionIndex}:${seat.zone}:${seat.row}:${seat.col}`,
      seat
    ])
  )
  const normalizedRoom = normalizeRoom(roomSeating.room)
  const forbidden = new Map<string, Set<number>>()
  for (const seat of targetSeats) {
    const groups = new Set<number>()
    const section = normalizedRoom.sections.find((item) => item.sectionIndex === seat.sectionIndex)
    const zoneConfig = section?.[seat.zone]
    const aisles =
      seat.zone === 'fixed'
        ? (zoneConfig?.internalAisles ?? [])
        : fullInternalAisles(zoneConfig?.columns ?? 0)
    for (const dc of [-1, 1]) {
      const neighborCol = seat.col + dc
      if (aisles.includes(Math.min(seat.col, neighborCol))) continue
      const neighbor = byKey.get(
        `${seat.sectionIndex}:${seat.zone}:${seat.row}:${neighborCol}`
      )
      if (neighbor?.student) groups.add(neighbor.student.paperGroup)
    }
    forbidden.set(seat.seatId, groups)
  }
  return forbidden
}

function shuffleCopy<T>(items: T[]): T[] {
  const out = [...items]
  shuffleInPlace(out)
  return out
}

/**
 * Find a conflict-free assignment of the column's students to its occupied
 * seats. Uses randomized Kuhn matching over acceptable paper groups, so it
 * succeeds whenever any valid permutation exists (random sampling alone fails
 * for tightly constrained columns).
 */
function findColumnMatching(
  seats: SeatAssignment[],
  students: RosterStudent[],
  forbiddenBySeatId: Map<string, Set<number>>,
  checkMove: (assignment: RosterStudent[]) => boolean,
  forbidStayFor?: RosterStudent
): RosterStudent[] | null {
  const n = seats.length
  const originalIndex = new Map<RosterStudent, number>()
  students.forEach((student, index) => originalIndex.set(student, index))
  const allowedGroups = seats.map((seat) => forbiddenBySeatId.get(seat.seatId) ?? new Set<number>())

  for (let attempt = 0; attempt < 80; attempt++) {
    const studentOrder = shuffleCopy(students)
    const seatOrderPerStudent = new Map<RosterStudent, number[]>()
    for (const student of students) {
      const allowedSeats: number[] = []
      for (let seatIndex = 0; seatIndex < n; seatIndex++) {
        if (student === forbidStayFor && originalIndex.get(student) === seatIndex) continue
        if (!allowedGroups[seatIndex].has(student.paperGroup)) allowedSeats.push(seatIndex)
      }
      seatOrderPerStudent.set(student, shuffleCopy(allowedSeats))
    }
    const seatMatch: Array<RosterStudent | null> = Array(n).fill(null)
    const seenSeat = new Array<boolean>(n).fill(false)

    const augment = (student: RosterStudent): boolean => {
      const order = seatOrderPerStudent.get(student) ?? []
      for (const seatIndex of order) {
        if (seenSeat[seatIndex]) continue
        seenSeat[seatIndex] = true
        const current = seatMatch[seatIndex]
        if (!current || augment(current)) {
          seatMatch[seatIndex] = student
          return true
        }
      }
      return false
    }

    let matched = 0
    for (const student of studentOrder) {
      seenSeat.fill(false)
      if (augment(student)) matched++
      else break
    }
    if (matched < n) continue
    const assignment = seatMatch as RosterStudent[]
    if (!checkMove(assignment)) continue
    if (forbidStayFor) {
      const idx = originalIndex.get(forbidStayFor)
      if (idx != null && assignment[idx] === forbidStayFor) continue
    }
    return assignment
  }
  return null
}

function countColumnConflicts(
  seats: SeatAssignment[],
  assignment: RosterStudent[],
  forbiddenBySeatId: Map<string, Set<number>>
): number {
  let conflicts = 0
  seats.forEach((seat, index) => {
    const groups = forbiddenBySeatId.get(seat.seatId)
    if (groups?.has(assignment[index].paperGroup)) conflicts++
  })
  return conflicts
}

export function regenerateRoomColumnAllocation(
  roomSeating: RoomSeating,
  key: SeatColumnKey
): RoomSeating {
  const occupiedSeats = roomSeating.seats.filter(
    (seat) =>
      seat.sectionIndex === key.sectionIndex &&
      seat.zone === key.zone &&
      seat.col === key.col &&
      !seat.blocked &&
      seat.student
  )
  if (occupiedSeats.length <= 1) return roomSeating

  const originalStudents = occupiedSeats.map((seat) => seat.student as RosterStudent)
  const forbiddenBySeatId = columnAdjacentGroups(roomSeating, occupiedSeats)
  const originalMoved = (assignment: RosterStudent[]): boolean =>
    assignment.some((student, index) => student !== originalStudents[index])

  let assignment = findColumnMatching(
    occupiedSeats,
    originalStudents,
    forbiddenBySeatId,
    (candidate) => originalMoved(candidate),
    undefined
  )

  if (!assignment) {
    // No moving matching found; first make sure a valid matching exists at all.
    const valid = findColumnMatching(
      occupiedSeats,
      originalStudents,
      forbiddenBySeatId,
      () => true
    )
    if (valid && originalMoved(valid)) {
      assignment = valid
    } else if (valid) {
      // Only the current arrangement is conflict-free. Try forcing each
      // student to move once before concluding no safe reshuffle exists.
      for (const student of shuffleCopy(originalStudents)) {
        const forced = findColumnMatching(
          occupiedSeats,
          originalStudents,
          forbiddenBySeatId,
          () => true,
          student
        )
        if (forced && originalMoved(forced)) {
          assignment = forced
          break
        }
      }
      if (!assignment) assignment = valid
    } else {
      // Legacy allocation already had a conflict; pick the least-conflicting
      // permutation and never make it worse than the existing seating.
      let best = [...originalStudents]
      let bestConflicts = countColumnConflicts(occupiedSeats, best, forbiddenBySeatId)
      for (let attempt = 0; attempt < 120; attempt++) {
        const candidate = shuffleCopy(originalStudents)
        const conflicts = countColumnConflicts(occupiedSeats, candidate, forbiddenBySeatId)
        if (conflicts < bestConflicts) {
          best = candidate
          bestConflicts = conflicts
        }
      }
      assignment = best
    }
  }

  const bySeatId = new Map<string, RosterStudent>()
  occupiedSeats.forEach((seat, index) => bySeatId.set(seat.seatId, assignment![index]))

  const seats = roomSeating.seats.map((seat) => {
    if (!bySeatId.has(seat.seatId)) return seat
    return { ...seat, student: bySeatId.get(seat.seatId) ?? null }
  })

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

  return {
    ...roomSeating,
    seats,
    assignedCount,
    classCounts
  }
}

function emptyRoomSeating(room: Room): RoomSeating {
  const generated = generateRoomSeats(room)
  return {
    roomId: room.id,
    roomName: room.name,
    room,
    seats: generated.map((seat) => ({
      seatId: seat.seatId,
      benchId: seat.benchId,
      sectionIndex: seat.sectionIndex,
      zone: seat.zone,
      row: seat.row,
      col: seat.col,
      blocked: seat.blocked === true,
      student: null
    })),
    assignedCount: 0,
    capacity: generated.filter((s) => !s.blocked).length,
    classCounts: []
  }
}

function hasBatchPrefix(batchCodes: Iterable<string>, prefix: string): boolean {
  const wanted = prefix.trim().toLowerCase()
  for (const raw of batchCodes) {
    const code = String(raw ?? '').trim().toLowerCase()
    if (!code) continue
    if (code === wanted || code.startsWith(wanted + '-')) return true
  }
  return false
}

/**
 * Default placement rules: 24 batch on sides, 26 batch in center, and on-chair
 * seats follow the sides batch (24). Generated for every room/sitting.
 */
export function buildDefaultPlacementRules(
  rooms: Room[],
  batchCodes: Iterable<string>
): PlacementRule[] {
  const hasDefaultBatches =
    hasBatchPrefix(batchCodes, '24') || hasBatchPrefix(batchCodes, '26')
  if (!hasDefaultBatches) return []
  const rules: PlacementRule[] = []
  for (const room of rooms) {
    for (const section of room.sections ?? []) {
      rules.push({
        targetKind: 'batch',
        targetValue: '24',
        roomId: room.id,
        scopeType: 'section',
        sectionIndex: section.sectionIndex,
        zone: 'fixed',
        position: 'side',
        strict: true
      })
      rules.push({
        targetKind: 'batch',
        targetValue: '24',
        roomId: room.id,
        scopeType: 'section',
        sectionIndex: section.sectionIndex,
        zone: 'frontDynamic',
        position: 'whole',
        strict: true
      })
      rules.push({
        targetKind: 'batch',
        targetValue: '24',
        roomId: room.id,
        scopeType: 'section',
        sectionIndex: section.sectionIndex,
        zone: 'backDynamic',
        position: 'whole',
        strict: true
      })
      rules.push({
        targetKind: 'batch',
        targetValue: '26',
        roomId: room.id,
        scopeType: 'section',
        sectionIndex: section.sectionIndex,
        zone: 'fixed',
        position: 'center',
        strict: true
      })
    }
  }
  return rules
}

function placementTargetKey(rule: PlacementRule): string {
  return `${rule.targetKind}:${rule.targetValue.trim().toLowerCase()}`
}


interface RoomPolicyContext {
  targetRules: Map<string, PlacementRule>
  priorityOrder: Queue[]
  targetQueues: Map<string, Queue[]>
  queueTargetKeys: Map<string, string[]>
  matchesRoomTarget: (queue: Queue) => boolean
}

function createRoomPolicyContext(
  room: Room,
  placementRules: PlacementRule[],
  active: Queue[]
): RoomPolicyContext {
  const roomRules = placementRules.filter((rule) => rule.roomId === room.id)
  const targetRules = new Map<string, PlacementRule>()
  for (const rule of roomRules) {
    const key = placementTargetKey(rule)
    if (!targetRules.has(key)) targetRules.set(key, rule)
  }
  const priorityOrder = [...active].sort(
    (a, b) =>
      Number(b.next > 0) - Number(a.next > 0) ||
      remaining(b) - remaining(a) ||
      a.paperGroup - b.paperGroup
  )
  const targetQueues = new Map<string, Queue[]>()
  for (const [targetKey, rule] of targetRules) {
    targetQueues.set(
      targetKey,
      priorityOrder.filter((queue) => queueMatchesRuleTarget(queue, rule))
    )
  }
  const queueTargetKeys = new Map<string, string[]>()
  for (const queue of active) {
    const keys: string[] = []
    for (const [targetKey, list] of targetQueues) {
      if (list.some((item) => item.key === queue.key)) keys.push(targetKey)
    }
    if (keys.length > 0) queueTargetKeys.set(queue.key, keys)
  }
  const matchesRoomTarget = (queue: Queue): boolean => queueTargetKeys.has(queue.key)
  return { targetRules, priorityOrder, targetQueues, queueTargetKeys, matchesRoomTarget }
}

function addFallbackPrimaries(primary: Queue[], context: RoomPolicyContext): void {
  const { priorityOrder, targetRules, matchesRoomTarget } = context
  const primaryClasses = (): Set<string> => new Set(primary.map((q) => q.classLabel))
  const primaryGroups = (): Set<number> => new Set(primary.map((q) => q.paperGroup))
  const addFallback = (
    requireStarted: boolean,
    requireClass: boolean,
    requireGroup: boolean
  ): void => {
    if (primary.length >= 2) return
    const candidates = priorityOrder.filter((queue) => {
      if (primary.includes(queue)) return false
      if (requireStarted && queue.next === 0) return false
      if (requireClass && primaryClasses().has(queue.classLabel)) return false
      if (requireGroup && primaryGroups().has(queue.paperGroup)) return false
      // Once a rule target has its main class, other classes matching the
      // same target are overflow/fill classes, not additional main classes.
      if (targetRules.size > 0 && matchesRoomTarget(queue)) return false
      return remaining(queue) > 0
    })
    for (const queue of candidates) {
      if (primary.length >= 2) break
      if (primary.includes(queue)) continue
      if (requireClass && primaryClasses().has(queue.classLabel)) continue
      if (requireGroup && primaryGroups().has(queue.paperGroup)) continue
      primary.push(queue)
    }
  }
  addFallback(true, true, false)
  addFallback(false, true, true)
  addFallback(false, true, false)
  addFallback(true, false, false)
  addFallback(false, false, false)
}

function planRoomPrimaryQueues(
  rooms: Room[],
  placementRules: PlacementRule[],
  queues: Queue[]
): Map<string, Queue[]> {
  const active = activeQueues(queues)
  const usedKeysByTarget = new Map<string, Set<string>>()
  const result = new Map<string, Queue[]>()
  for (const room of rooms) {
    const context = createRoomPolicyContext(room, placementRules, active)
    const primary: Queue[] = []
    // Prefer a different main class for each room per rule target so classes
    // stay together instead of one class spreading across every room's fronts.
    for (const targetKey of context.targetRules.keys()) {
      if (primary.length >= 2) break
      const list = context.targetQueues.get(targetKey) ?? []
      const candidates = list.filter((queue) => !primary.includes(queue) && remaining(queue) > 0)
      let used = usedKeysByTarget.get(targetKey)
      if (!used) {
        used = new Set()
        usedKeysByTarget.set(targetKey, used)
      }
      const match = candidates.find((queue) => !used.has(queue.key)) ?? candidates[0]
      if (match) {
        primary.push(match)
        used.add(match.key)
      }
    }
    addFallbackPrimaries(primary, context)
    result.set(room.id, primary)
  }
  return result
}

interface RoomPlacementPolicy {
  allowedQueue: (queue: Queue, usedClassLabels: ReadonlySet<string>) => boolean
  expandedAllowedQueue: (
    queue: Queue,
    avoidGroups: ReadonlySet<number>,
    usedClassLabels: ReadonlySet<string>
  ) => boolean
}

const MAX_CLASSES_PER_ROOM = 3

function buildRoomPlacementPolicy(
  context: RoomPolicyContext,
  primary: Queue[],
  protectedCounts: Map<string, number>
): RoomPlacementPolicy {
  // Up to two main classes per room (one per distinct rule target), plus one
  // remainder/fill class. Classes assigned as another room's main class are
  // protected until that room has taken its seats, so one section is not
  // pulled apart across rooms by overflow filling.
  const { targetRules, priorityOrder, targetQueues, queueTargetKeys, matchesRoomTarget } =
    context
  const primaryKeys = new Set(primary.map((queue) => queue.key))
  const coreClassLabels = new Set(primary.map((queue) => queue.classLabel))
  const isProtected = (queue: Queue): boolean => (protectedCounts.get(queue.key) ?? 0) > 0

  const classLabelAllowed = (
    queue: Queue,
    usedClassLabels: ReadonlySet<string>
  ): boolean => {
    // With no placement rules the planner is only balancing seats, so keep
    // the legacy behavior and allow any class to fill the room.
    if (targetRules.size === 0) return true
    if (coreClassLabels.has(queue.classLabel) || usedClassLabels.has(queue.classLabel)) {
      return true
    }
    const distinct = new Set<string>(coreClassLabels)
    for (const label of usedClassLabels) distinct.add(label)
    return distinct.size < MAX_CLASSES_PER_ROOM
  }

  const activeForTarget = (
    targetKey: string,
    usedClassLabels: ReadonlySet<string>
  ): Queue | null => {
    const list = targetQueues.get(targetKey) ?? []
    const primaryInTarget = list.find(
      (queue) => primaryKeys.has(queue.key) && remaining(queue) > 0
    )
    if (primaryInTarget) return primaryInTarget
    return (
      list.find(
        (queue) =>
          remaining(queue) > 0 &&
          !isProtected(queue) &&
          classLabelAllowed(queue, usedClassLabels)
      ) ?? null
    )
  }
  const otherPool = priorityOrder.filter((queue) =>
    targetRules.size === 0 ? true : !matchesRoomTarget(queue)
  )
  const activeOtherOverflow = (usedClassLabels: ReadonlySet<string>): Queue | null =>
    otherPool.find(
      (queue) =>
        remaining(queue) > 0 &&
        !primaryKeys.has(queue.key) &&
        !isProtected(queue) &&
        classLabelAllowed(queue, usedClassLabels)
    ) ?? null

  const allowedQueue = (queue: Queue, usedClassLabels: ReadonlySet<string>): boolean => {
    if (primaryKeys.has(queue.key)) return true
    if (isProtected(queue) || !classLabelAllowed(queue, usedClassLabels)) return false
    const keys = queueTargetKeys.get(queue.key)
    if (keys && keys.length > 0) {
      return keys.some((key) => activeForTarget(key, usedClassLabels)?.key === queue.key)
    }
    if (primary.every((main) => remaining(main) === 0)) {
      return activeOtherOverflow(usedClassLabels)?.key === queue.key
    }
    return false
  }

  // When the main/active class cannot take a seat (exhausted target,
  // strict-rule conflict, or same paper-group adjacency), allow the next
  // matching/fill class in priority order, still capped at one fill class.
  const expandedAllowedQueue = (
    queue: Queue,
    avoidGroups: ReadonlySet<number>,
    usedClassLabels: ReadonlySet<string>
  ): boolean => {
    if (primaryKeys.has(queue.key)) return true
    if (isProtected(queue) || !classLabelAllowed(queue, usedClassLabels)) return false
    const keys = queueTargetKeys.get(queue.key)
    if (keys && keys.length > 0) {
      return keys.some((key) => {
        const list = targetQueues.get(key) ?? []
        const available = list.filter(
          (item) =>
            remaining(item) > 0 &&
            (primaryKeys.has(item.key) || !isProtected(item)) &&
            classLabelAllowed(item, usedClassLabels)
        )
        if (avoidGroups.size === 0) {
          return activeForTarget(key, usedClassLabels)?.key === queue.key
        }
        const alt = available.find((item) => !avoidGroups.has(item.paperGroup))
        return alt?.key === queue.key
      })
    }
    const pool = otherPool.filter(
      (queueItem) =>
        remaining(queueItem) > 0 &&
        !isProtected(queueItem) &&
        (primaryKeys.has(queueItem.key) || classLabelAllowed(queueItem, usedClassLabels))
    )
    if (avoidGroups.size > 0) {
      const alt = pool.find((item) => !avoidGroups.has(item.paperGroup))
      return alt?.key === queue.key
    }
    return activeOtherOverflow(usedClassLabels)?.key === queue.key
  }

  return { allowedQueue, expandedAllowedQueue }
}

function releaseProtectedPrimaries(
  protectedCounts: Map<string, number>,
  primaries: Queue[]
): void {
  for (const queue of primaries) {
    const next = (protectedCounts.get(queue.key) ?? 0) - 1
    if (next > 0) protectedCounts.set(queue.key, next)
    else protectedCounts.delete(queue.key)
  }
}

export function allocateSlot(input: AllocateSlotInput): SlotAllocation {
  const rooms = input.rooms.map((room) => normalizeRoom(room))
  const queues = buildQueues(input.roster, false)
  const batchCodes = new Set<string>()
  for (const student of input.roster) {
    const code = student.batchCode.trim().toLowerCase()
    if (code) {
      batchCodes.add(code)
      const prefix = code.split('-')[0]
      if (prefix) batchCodes.add(prefix)
    }
  }
  const placementRules =
    input.config.placementRules !== undefined
      ? input.config.placementRules
      : buildDefaultPlacementRules(rooms, batchCodes)

  const initialActive = activeQueues(queues)
  const plannedPrimaries = planRoomPrimaryQueues(rooms, placementRules, queues)
  const protectedCounts = new Map<string, number>()
  for (const primary of plannedPrimaries.values()) {
    for (const queue of primary) {
      protectedCounts.set(queue.key, (protectedCounts.get(queue.key) ?? 0) + 1)
    }
  }

  interface RoomContext {
    room: Room
    work: RoomSeatWork | null
    primary: Queue[]
    policy: RoomPlacementPolicy
    enforceClassLimit: boolean
  }
  const contexts: RoomContext[] = rooms.map((room) => {
    const primary = plannedPrimaries.get(room.id) ?? []
    const policyContext = createRoomPolicyContext(room, placementRules, initialActive)
    return {
      room,
      work: null,
      primary,
      policy: buildRoomPlacementPolicy(policyContext, primary, protectedCounts),
      enforceClassLimit: policyContext.targetRules.size > 0
    }
  })

  // Fill front chairs in every room first, then fixed chairs. Front/back
  // chairs are separated by aisles, so same-paper-group students may sit in
  // adjacent front/back chairs without violating the adjacency rule.
  for (const context of contexts) {
    if (activeQueues(queues).length === 0) continue
    const work = createRoomSeatWork(context.room, placementRules)
    runRoomSeatWork(
      work,
      queues,
      context.policy.allowedQueue,
      context.policy.expandedAllowedQueue,
      ['preferred', 'fill'],
      ['frontDynamic']
    )
    context.work = work
  }

  for (const context of contexts) {
    if (context.work) {
      runRoomSeatWork(
        context.work,
        queues,
        context.policy.allowedQueue,
        context.policy.expandedAllowedQueue,
        ['preferred', 'fill'],
        ['fixed', 'backDynamic']
      )
    }
    releaseProtectedPrimaries(protectedCounts, context.primary)
  }

  // If a room still has usable seats, let remaining students fill those gaps
  // while keeping strict rules, adjacency, and the per-room class limit.
  for (const context of contexts) {
    if (!context.work) continue
    const current = finishRoomSeatWork(context.work)
    if (current.assignedCount >= current.capacity || activeQueues(queues).length === 0) {
      continue
    }
    const candidate = cloneRoomSeatWork(context.work)
    candidate.useColumnPreference = false
    const classLimitAllowed = (
      queue: Queue,
      usedClassLabels: ReadonlySet<string>
    ): boolean =>
      !context.enforceClassLimit ||
      usedClassLabels.has(queue.classLabel) ||
      usedClassLabels.size < MAX_CLASSES_PER_ROOM
    const classLimitExpandedAllowed = (
      queue: Queue,
      _avoidGroups: ReadonlySet<number>,
      usedClassLabels: ReadonlySet<string>
    ): boolean =>
      !context.enforceClassLimit ||
      usedClassLabels.has(queue.classLabel) ||
      usedClassLabels.size < MAX_CLASSES_PER_ROOM
    runRoomSeatWork(
      candidate,
      queues,
      classLimitAllowed,
      classLimitExpandedAllowed,
      ['preferred', 'fill']
    )
    const next = finishRoomSeatWork(candidate)
    if (next.assignedCount > current.assignedCount) {
      context.work = candidate
    }
  }

  const roomSeatings = contexts.map((context) =>
    context.work ? finishRoomSeatWork(context.work) : emptyRoomSeating(context.room)
  )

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
    config: { ...input.config, placementRules, placementRulesVersion: 2 },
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
