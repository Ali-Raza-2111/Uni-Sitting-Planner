import type { Room, SeatSlot, ZoneType } from '../types/room'
import type {
  AcademicSection,
  AddDropRecord,
  BatchSeatRule,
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
import {
  formatStrictCapacityError,
  identityMatchesRule,
  matchedTargetKeysForIdentity,
  ruleAppliesToSeat,
  ruleTargetKey,
  seatPositionForColumn,
  validateStrictCapacity,
  type StrictCapacityReport
} from './placementEligibility'
import { placementRuleKey } from './placementRules'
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

export function resolveUniqueSlotRoster(
  config: SlotConfig,
  students: DbStudent[],
  addDrop: AddDropRecord[],
  sections: AcademicSection[],
  programs: Program[]
): { roster: RosterStudent[]; duplicateCount: number } {
  const raw = resolveSlotRoster(config, students, addDrop, sections, programs)
  const seen = new Set<string>()
  const roster: RosterStudent[] = []
  let duplicateCount = 0
  for (const student of raw) {
    const key = student.regNo.trim().toLowerCase()
    if (!key || seen.has(key)) {
      duplicateCount++
      continue
    }
    seen.add(key)
    roster.push(student)
  }
  return { roster, duplicateCount }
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
  allowedQueue?: ((queue: Queue) => boolean) | null,
  preferLabels?: ReadonlySet<string> | null,
  preferenceScore?: ((queue: Queue) => number) | null
): Queue | null {
  let eligible = activeQueues(queues)
  if (allowedQueue) eligible = eligible.filter(allowedQueue)
  if (eligible.length === 0) return null

  if (avoidGroups.size > 0) {
    const different = eligible.filter((q) => !avoidGroups.has(q.paperGroup))
    if (different.length > 0) eligible = different
  }

  if (preferLabels && preferLabels.size > 0) {
    const sameLabel = eligible.filter((q) => preferLabels.has(q.classLabel))
    if (sameLabel.length > 0) eligible = sameLabel
  }

  const score = (queue: Queue): number => {
    let value = preferenceScore ? preferenceScore(queue) : 0
    if (preferQueue?.(queue)) value += 2
    return value
  }

  if (preferredKey) {
    const preferred = eligible.find((q) => q.key === preferredKey)
    if (preferred) {
      const preferredScore = score(preferred)
      const bestScore = eligible.reduce((max, q) => Math.max(max, score(q)), -Infinity)
      // Keep class continuity only when this seat is not a better match for
      // another queue (e.g. a center seat that specifically belongs to batch 26).
      if (preferredScore >= bestScore) return preferred
    }
  }

  let pool = eligible
  if (!preferenceScore && preferQueue) {
    const preferred = eligible.filter((q) => preferQueue(q))
    if (preferred.length > 0) pool = preferred
  }

  pool.sort(
    (a, b) =>
      score(b) - score(a) ||
      remaining(b) - remaining(a) ||
      a.paperGroup - b.paperGroup
  )
  const top = pool[0]
  if (!top) return null
  const topScore = score(top)
  // Random tie-break among equally ranked queues so regenerate shuffles placement.
  const best = pool.filter(
    (q) =>
      score(q) === topScore &&
      remaining(q) === remaining(top) &&
      q.paperGroup === top.paperGroup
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
  preferredQueue: ((queue: Queue, usedClassLabels: ReadonlySet<string>) => boolean) | undefined,
  phase: FillPhase,
  useColumnPreference: boolean,
  seatRuleKeys: ReadonlyMap<string, ReadonlySet<string>>,
  queueRuleKeys: ReadonlyMap<string, ReadonlySet<string>>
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

  const ruleSpecificityScore = (seat: SeatSlot, q: Queue): number => {
    const seatKeys = seatRuleKeys.get(seat.seatId) ?? emptyRuleKeys
    const queueKeys = queueRuleKeys.get(q.key) ?? emptyRuleKeys
    let best = -1
    for (const rule of roomRules) {
      if (!ruleAppliesToSeat(rule, roomId, seat.sectionIndex, seat.zone, seat.col, colCount)) continue
      if (!queueMatchesRuleTarget(q, rule)) continue
      let score = 1
      if (rule.scopeType === 'section') score += 4
      if (rule.zone) score += 2
      if (rule.position !== 'whole') score += 3
      if (score > best) best = score
    }
    if (best >= 0) return best
    // No matching rule on this seat: prefer unrestricted students on unrestricted seats.
    if (seatKeys.size === 0 && queueKeys.size === 0) return 0
    // Unrestricted student on a rule-covered seat (should be blocked by strictAllowed anyway).
    if (seatKeys.size > 0 && queueKeys.size === 0) return -10
    // Rule-target student on an unrestricted seat.
    if (seatKeys.size === 0 && queueKeys.size > 0) return -5
    return 0
  }

  const emptyRuleKeys: ReadonlySet<string> = new Set<string>()
  const strictlyAllowedForSeat = (seat: SeatSlot): ((q: Queue) => boolean) => {
    const seatKeys = seatRuleKeys.get(seat.seatId) ?? emptyRuleKeys
    return (q: Queue) => {
      const queueKeys = queueRuleKeys.get(q.key) ?? emptyRuleKeys
      return strictQueueAllowedAtSeat(queueKeys, seatKeys)
    }
  }

  const isRuleTargetQueue = (queue: Queue): boolean =>
    (queueRuleKeys.get(queue.key)?.size ?? 0) > 0 ||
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

  const seatOrder =
    mode === 'fixed'
      ? [...bench.seats].sort((a, b) => {
          const aCenter = seatPositionForColumn(a.col, colCount) === 'center' ? 0 : 1
          const bCenter = seatPositionForColumn(b.col, colCount) === 'center' ? 0 : 1
          return aCenter - bCenter || a.col - b.col
        })
      : bench.seats

  for (const seat of seatOrder) {
    if (state.assignment.has(seat.seatId)) continue
    const adjacentGroups = neighborGroups(seat)
    const avoidGroups = new Set(adjacentGroups)
    if (bench.seats.length === 1 && mode === 'fixed') {
      const verticalGroup = state.lastGroupBySectionCol.get(`${seat.sectionIndex}:${seat.col}`)
      if (verticalGroup != null) avoidGroups.add(verticalGroup)
    }

    const prefer = preferForSeat(seat)
    const preferForPick = preferredQueue
      ? (queue: Queue): boolean => preferredQueue(queue, state.usedClassLabels)
      : prefer
    const strictAllowed = strictlyAllowedForSeat(seat)
    const phaseAllowed =
      phase === 'fill'
        ? null
        : (queue: Queue): boolean =>
            (prefer ? prefer(queue) : true) || !isRuleTargetQueue(queue)
    const baseAllowed = (queue: Queue): boolean =>
      (!allowedQueue || allowedQueue(queue, state.usedClassLabels)) &&
      strictAllowed(queue) &&
      (!phaseAllowed || phaseAllowed(queue))
    const expandedAllowed = (queue: Queue): boolean =>
      strictAllowed(queue) &&
      (!expandedAllowedQueue ||
        expandedAllowedQueue(queue, adjacentGroups, state.usedClassLabels)) &&
      (!phaseAllowed || phaseAllowed(queue))

    const preferenceScore = (q: Queue): number => ruleSpecificityScore(seat, q)

    let queue = pickQueue(
      queues,
      preferredForSeat(seat),
      avoidGroups,
      preferForPick,
      baseAllowed,
      state.usedClassLabels,
      preferenceScore
    )
    if (!queue || adjacentGroups.has(queue.paperGroup)) {
      // Main class is exhausted, blocked by a strict rule, or would create a
      // same-paper-group adjacent seat. Let the next matching/fill class take
      // this seat (strict rules still apply) instead of leaving it empty.
      const fallback = pickQueue(
        queues,
        preferredForSeat(seat),
        adjacentGroups,
        preferForPick,
        expandedAllowed,
        state.usedClassLabels,
        preferenceScore
      )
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

function queueMatchesRuleTarget(queue: Queue, rule: PlacementRule): boolean {
  return identityMatchesRule(
    {
      batchCode: queue.batchCode,
      programName: queue.programName,
      classLabel: queue.classLabel
    },
    rule
  )
}

function strictQueueAllowedAtSeat(
  queueRuleKeys: ReadonlySet<string>,
  seatRuleKeys: ReadonlySet<string>
): boolean {
  if (seatRuleKeys.size > 0) {
    if (queueRuleKeys.size === 0) return false
    for (const key of seatRuleKeys) {
      if (queueRuleKeys.has(key)) return true
    }
    return false
  }
  return queueRuleKeys.size === 0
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
  allRules: PlacementRule[]
  roomRules: PlacementRule[]
  seatRuleKeys: Map<string, Set<string>>
  queueRuleKeys: Map<string, Set<string>>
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
  const sectionByIndex = new Map((room.sections ?? []).map((section) => [section.sectionIndex, section]))
  const seatRuleKeys = new Map<string, Set<string>>()
  for (const seat of generated) {
    if (seat.blocked) continue
    const section = sectionByIndex.get(seat.sectionIndex)
    const colCount = Math.max(1, section?.[seat.zone]?.columns ?? 1)
    const keys = new Set<string>()
    for (const rule of roomRules) {
      if (ruleAppliesToSeat(rule, room.id, seat.sectionIndex, seat.zone, seat.col, colCount)) {
        keys.add(ruleTargetKey(rule))
      }
    }
    seatRuleKeys.set(seat.seatId, keys)
  }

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

  return {
    room,
    generated,
    allRules: placementRules,
    roomRules,
    seatRuleKeys,
    queueRuleKeys: new Map(),
    state,
    orderedBenches,
    useColumnPreference
  }
}

function runRoomSeatWork(
  work: RoomSeatWork,
  queues: Queue[],
  allowedQueue: AllowedQueueGate | undefined,
  expandedAllowedQueue: ExpandedAllowedQueueGate | undefined,
  preferredQueue: ((queue: Queue, usedClassLabels: ReadonlySet<string>) => boolean) | undefined,
  phases: FillPhase[],
  zones?: ZoneType[]
): void {
  for (const queue of queues) {
    if (work.queueRuleKeys.has(queue.key)) continue
    work.queueRuleKeys.set(
      queue.key,
      matchedTargetKeysForIdentity(
        {
          batchCode: queue.batchCode,
          programName: queue.programName,
          classLabel: queue.classLabel
        },
        work.allRules
      )
    )
  }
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
        preferredQueue,
        phase,
        work.useColumnPreference,
        work.seatRuleKeys,
        work.queueRuleKeys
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
    },
    queueRuleKeys: new Map(work.queueRuleKeys)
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

/**
 * Expand simple global batch rules into strict per-room / per-sitting rules.
 * `side` allows fixed side columns plus front/back chairs; `center` allows
 * fixed center columns only (never front/back chairs).
 */
export function buildBatchSeatPlacementRules(
  rooms: Room[],
  batchSeatRules: BatchSeatRule[] | undefined
): PlacementRule[] {
  if (!batchSeatRules || batchSeatRules.length === 0) return []
  const rules: PlacementRule[] = []
  const seen = new Set<string>()
  const push = (rule: PlacementRule): void => {
    const key = placementRuleKey(rule, true)
    if (seen.has(key)) return
    seen.add(key)
    rules.push(rule)
  }
  for (const batchRule of batchSeatRules) {
    const batchCode = String(batchRule.batchCode ?? '').trim()
    if (!batchCode) continue
    const area = batchRule.area === 'center' ? 'center' : 'side'
    for (const room of rooms) {
      for (const section of room.sections ?? []) {
        if (area === 'side') {
          push({
            targetKind: 'batch',
            targetValue: batchCode,
            roomId: room.id,
            scopeType: 'section',
            sectionIndex: section.sectionIndex,
            zone: 'fixed',
            position: 'side',
            strict: true
          })
          push({
            targetKind: 'batch',
            targetValue: batchCode,
            roomId: room.id,
            scopeType: 'section',
            sectionIndex: section.sectionIndex,
            zone: 'frontDynamic',
            position: 'whole',
            strict: true
          })
          push({
            targetKind: 'batch',
            targetValue: batchCode,
            roomId: room.id,
            scopeType: 'section',
            sectionIndex: section.sectionIndex,
            zone: 'backDynamic',
            position: 'whole',
            strict: true
          })
        } else {
          push({
            targetKind: 'batch',
            targetValue: batchCode,
            roomId: room.id,
            scopeType: 'section',
            sectionIndex: section.sectionIndex,
            zone: 'fixed',
            position: 'center',
            strict: true
          })
        }
      }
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

function addFallbackPrimaries(
  primary: Queue[],
  context: RoomPolicyContext,
  usedPrimaryKeys: Set<string>
): void {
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
    const unused = candidates.filter((queue) => !usedPrimaryKeys.has(queue.key))
    const ordered = unused.length > 0 ? [...unused, ...candidates.filter((q) => !unused.includes(q))] : candidates
    for (const queue of ordered) {
      if (primary.length >= 2) break
      if (primary.includes(queue)) continue
      if (requireClass && primaryClasses().has(queue.classLabel)) continue
      if (requireGroup && primaryGroups().has(queue.paperGroup)) continue
      primary.push(queue)
      usedPrimaryKeys.add(queue.key)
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
  const usedPrimaryKeys = new Set<string>()
  const result = new Map<string, Queue[]>()
  for (const room of rooms) {
    const context = createRoomPolicyContext(room, placementRules, active)
    const primary: Queue[] = []
    // Prefer two distinct main classes per room: one per rule target where
    // possible, otherwise distinct class labels from the remaining roster.
    for (const targetKey of context.targetRules.keys()) {
      if (primary.length >= 2) break
      const list = context.targetQueues.get(targetKey) ?? []
      const candidates = list.filter((queue) => !primary.includes(queue) && remaining(queue) > 0)
      let used = usedKeysByTarget.get(targetKey)
      if (!used) {
        used = new Set()
        usedKeysByTarget.set(targetKey, used)
      }
      const primaryLabels = new Set(primary.map((queue) => queue.classLabel))
      const match =
        candidates.find((queue) => !used.has(queue.key) && !primaryLabels.has(queue.classLabel)) ??
        candidates.find((queue) => !used.has(queue.key)) ??
        candidates.find((queue) => !primaryLabels.has(queue.classLabel)) ??
        candidates[0]
      if (match) {
        primary.push(match)
        used.add(match.key)
        usedPrimaryKeys.add(match.key)
      }
    }
    addFallbackPrimaries(primary, context, usedPrimaryKeys)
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
  preferredQueue: (queue: Queue, usedClassLabels: ReadonlySet<string>) => boolean
}

const PREFERRED_CLASSES_PER_ROOM = 2
const MAX_CLASSES_PER_ROOM = 3

interface RoomPolicyOptions {
  mode: 'main' | 'extra'
  classBudget: number
  enforceClassLimit: boolean
  ignoreProtected: boolean
}

function buildRoomPlacementPolicy(
  primary: Queue[],
  protectedCounts: Map<string, number>,
  options: RoomPolicyOptions
): RoomPlacementPolicy {
  const primaryKeys = new Set(primary.map((queue) => queue.key))
  const isProtected = (queue: Queue): boolean =>
    !options.ignoreProtected && (protectedCounts.get(queue.key) ?? 0) > 0

  const classLabelAllowed = (
    queue: Queue,
    usedClassLabels: ReadonlySet<string>
  ): boolean => {
    if (!options.enforceClassLimit) return true
    if (usedClassLabels.has(queue.classLabel)) return true
    return usedClassLabels.size < options.classBudget
  }

  const allowedQueue = (queue: Queue, usedClassLabels: ReadonlySet<string>): boolean => {
    if (remaining(queue) <= 0) return false
    if (options.mode === 'main' && !primaryKeys.has(queue.key) && isProtected(queue)) {
      return false
    }
    return classLabelAllowed(queue, usedClassLabels)
  }

  const preferredQueue = (queue: Queue, usedClassLabels: ReadonlySet<string>): boolean => {
    if (!options.enforceClassLimit) {
      return usedClassLabels.size > 0 && usedClassLabels.has(queue.classLabel)
    }
    if (options.mode === 'main') return primaryKeys.has(queue.key)
    return usedClassLabels.has(queue.classLabel)
  }

  return {
    allowedQueue,
    expandedAllowedQueue: (queue, _avoidGroups, usedClassLabels) =>
      allowedQueue(queue, usedClassLabels),
    preferredQueue
  }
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


function snapshotQueueState(queues: Queue[]): number[] {
  return queues.map((queue) => queue.next)
}

function restoreQueueState(queues: Queue[], snapshot: number[]): void {
  queues.forEach((queue, index) => {
    queue.next = snapshot[index] ?? 0
  })
}

export function resolveSlotPlacementRules(
  rooms: Room[],
  _roster: RosterStudent[],
  explicitRules?: PlacementRule[],
  batchSeatRules?: BatchSeatRule[]
): PlacementRule[] {
  const rules: PlacementRule[] = []
  const seen = new Set<string>()
  const push = (rule: PlacementRule): void => {
    const strictRule: PlacementRule = { ...rule, strict: true }
    const key = placementRuleKey(strictRule, true)
    if (seen.has(key)) return
    seen.add(key)
    rules.push(strictRule)
  }
  for (const rule of explicitRules ?? []) push(rule)
  for (const rule of buildBatchSeatPlacementRules(rooms, batchSeatRules)) push(rule)
  return rules
}

export function checkSlotCapacity(
  roomsInput: Room[],
  roster: RosterStudent[],
  explicitRules?: PlacementRule[],
  batchSeatRules?: BatchSeatRule[]
): { report: StrictCapacityReport; rules: PlacementRule[] } {
  const rooms = roomsInput.map((room) => normalizeRoom(room))
  const rules = resolveSlotPlacementRules(rooms, roster, explicitRules, batchSeatRules)
  const report = validateStrictCapacity({ rooms, rules, roster })
  return { report, rules }
}

interface AllocationCoreResult {
  roomSeatings: RoomSeating[]
  unassigned: RosterStudent[]
}

function runAllocationCore(
  rooms: Room[],
  roster: RosterStudent[],
  rules: PlacementRule[]
): AllocationCoreResult {
  const queues = buildQueues(roster, false)
  const rulesActive = rules.length > 0
  const plannedPrimaries = planRoomPrimaryQueues(rooms, rules, queues)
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
    mainPolicy: RoomPlacementPolicy
    frontPolicy: RoomPlacementPolicy
    extraTwoPolicy: RoomPlacementPolicy
  }

  const contexts: RoomContext[] = rooms.map((room) => {
    const primary = plannedPrimaries.get(room.id) ?? []
    const mainPolicy = buildRoomPlacementPolicy(primary, protectedCounts, {
      mode: 'main',
      classBudget: PREFERRED_CLASSES_PER_ROOM,
      enforceClassLimit: rulesActive,
      ignoreProtected: false
    })
    const frontPolicy = buildRoomPlacementPolicy(primary, protectedCounts, {
      mode: 'main',
      classBudget: PREFERRED_CLASSES_PER_ROOM,
      enforceClassLimit: rulesActive,
      ignoreProtected: true
    })
    const extraTwoPolicy = buildRoomPlacementPolicy(primary, protectedCounts, {
      mode: 'extra',
      classBudget: PREFERRED_CLASSES_PER_ROOM,
      enforceClassLimit: rulesActive,
      ignoreProtected: true
    })
    return {
      room,
      work: null,
      primary,
      mainPolicy,
      frontPolicy,
      extraTwoPolicy
    }
  })

  // Fill front chairs in every selected room first, then fixed and back chairs.
  for (const context of contexts) {
    if (activeQueues(queues).length === 0) continue
    const work = createRoomSeatWork(context.room, rules)
    runRoomSeatWork(
      work,
      queues,
      context.frontPolicy.allowedQueue,
      context.frontPolicy.expandedAllowedQueue,
      context.frontPolicy.preferredQueue,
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
        context.mainPolicy.allowedQueue,
        context.mainPolicy.expandedAllowedQueue,
        context.mainPolicy.preferredQueue,
        ['preferred', 'fill'],
        ['fixed', 'backDynamic']
      )
    }
    releaseProtectedPrimaries(protectedCounts, context.primary)
  }

  const runExtraPass = (
    policyFor: (context: RoomContext) => RoomPlacementPolicy
  ): void => {
    for (const context of contexts) {
      if (!context.work || activeQueues(queues).length === 0) continue
      const current = finishRoomSeatWork(context.work)
      if (current.assignedCount >= current.capacity) continue
      const snapshot = snapshotQueueState(queues)
      const candidate = cloneRoomSeatWork(context.work)
      candidate.useColumnPreference = false
      const policy = policyFor(context)
      runRoomSeatWork(
        candidate,
        queues,
        policy.allowedQueue,
        policy.expandedAllowedQueue,
        policy.preferredQueue,
        ['preferred', 'fill']
      )
      const next = finishRoomSeatWork(candidate)
      if (next.assignedCount > current.assignedCount) {
        context.work = candidate
      } else {
        restoreQueueState(queues, snapshot)
      }
    }
  }

  // Try to seat leftovers without introducing a third class per room. Any
  // genuinely necessary third class is handled by the post-processing
  // ejection-chain pass, which also repairs center gaps and compaction.
  runExtraPass((context) => context.extraTwoPolicy)

  const rawSeatings = contexts.map((context) =>
    context.work ? finishRoomSeatWork(context.work) : emptyRoomSeating(context.room)
  )
  const roomSeatings = postProcessAllocation(rooms, rules, roster, rawSeatings)
  const seatedRegs = new Set<string>()
  for (const room of roomSeatings) {
    for (const seat of room.seats) {
      if (seat.student) seatedRegs.add(seat.student.regNo.trim().toLowerCase())
    }
  }
  const unassigned = roster.filter(
    (student) => !seatedRegs.has(student.regNo.trim().toLowerCase())
  )
  return { roomSeatings, unassigned }
}

export function allocateSlot(input: AllocateSlotInput): SlotAllocation {
  const rooms = input.rooms.map((room) => normalizeRoom(room))
  const { report, rules: placementRules } = checkSlotCapacity(
    rooms,
    input.roster,
    input.config.placementRules,
    input.config.batchSeatRules
  )
  if (!report.valid) throw new Error(formatStrictCapacityError(report))
  const { roomSeatings, unassigned } = runAllocationCore(rooms, input.roster, placementRules)
  const assignedCount = roomSeatings.reduce((sum, room) => sum + room.assignedCount, 0)
  const savedConfig: SlotConfig = {
    ...input.config,
    ...(input.config.placementRules !== undefined
      ? {
          placementRules: input.config.placementRules.map((rule) => ({
            ...rule,
            strict: true
          }))
        }
      : {}),
    ...(input.config.batchSeatRules !== undefined
      ? { batchSeatRules: input.config.batchSeatRules.map((rule) => ({ ...rule })) }
      : {}),
    placementRulesVersion: 2
  }
  return {
    slotId: input.slotId,
    sessionId: input.sessionId,
    examDate: input.examDate,
    timeSlot: input.timeSlot,
    config: savedConfig,
    rooms: roomSeatings,
    totalStudents: input.roster.length,
    assignedCount,
    unassigned,
    generatedAt: input.generatedAt ?? new Date().toISOString()
  }
}

export function allocateRoomOnly(
  room: Room,
  roster: RosterStudent[],
  placementRules?: PlacementRule[],
  batchSeatRules?: BatchSeatRule[]
): RoomSeating {
  const normalizedRoom = normalizeRoom(room)
  const { report, rules } = checkSlotCapacity(
    [normalizedRoom],
    roster,
    placementRules,
    batchSeatRules
  )
  if (!report.valid) throw new Error(formatStrictCapacityError(report))
  const { roomSeatings } = runAllocationCore([normalizedRoom], roster, rules)
  return roomSeatings[0] ?? emptyRoomSeating(normalizedRoom)
}


interface PostRoomState {
  room: Room
  seating: RoomSeating
  seats: SeatAssignment[]
  seatByKey: Map<string, SeatAssignment>
  seatKeys: Map<string, Set<string>>
}

interface PostProcessContext {
  rules: PlacementRule[]
  rulesActive: boolean
  roster: RosterStudent[]
  states: PostRoomState[]
  studentKeys: Map<string, Set<string>>
}

const EMPTY_POST_RULE_KEYS: ReadonlySet<string> = new Set<string>()

function postSeatCoordKey(
  seat: Pick<SeatAssignment, 'sectionIndex' | 'zone' | 'row' | 'col'>
): string {
  return `${seat.sectionIndex}:${seat.zone}:${seat.row}:${seat.col}`
}

function comparePostSeats(a: SeatAssignment, b: SeatAssignment): number {
  return a.row - b.row || a.sectionIndex - b.sectionIndex || a.col - b.col
}

function postSeatsAdjacent(room: Room, a: SeatAssignment, b: SeatAssignment): boolean {
  if (a.sectionIndex !== b.sectionIndex || a.zone !== b.zone || a.row !== b.row) return false
  if (Math.abs(a.col - b.col) !== 1) return false
  const section = (room.sections ?? []).find((item) => item.sectionIndex === a.sectionIndex)
  const config = section?.[a.zone]
  const aisles =
    a.zone === 'fixed'
      ? (config?.internalAisles ?? [])
      : fullInternalAisles(config?.columns ?? 0)
  return !aisles.includes(Math.min(a.col, b.col))
}

function postNeighbors(state: PostRoomState, seat: SeatAssignment): SeatAssignment[] {
  const result: SeatAssignment[] = []
  for (const dc of [-1, 1]) {
    const neighbor = state.seatByKey.get(
      postSeatCoordKey({ ...seat, col: seat.col + dc })
    )
    if (!neighbor) continue
    if (!postSeatsAdjacent(state.room, seat, neighbor)) continue
    result.push(neighbor)
  }
  return result
}

function postIsCenterSeat(room: Room, seat: SeatAssignment): boolean {
  if (seat.zone !== 'fixed' || seat.blocked) return false
  const section = (room.sections ?? []).find((item) => item.sectionIndex === seat.sectionIndex)
  const columns = Math.max(1, section?.fixed?.columns ?? 1)
  return seatPositionForColumn(seat.col, columns) === 'center'
}

function postStudentKeys(
  ctx: PostProcessContext,
  student: RosterStudent
): ReadonlySet<string> {
  const key = student.regNo.trim().toLowerCase()
  let keys = ctx.studentKeys.get(key)
  if (!keys) {
    keys = matchedTargetKeysForIdentity(
      {
        batchCode: student.batchCode ?? '',
        programName: student.programName ?? '',
        classLabel: student.classLabel ?? ''
      },
      ctx.rules
    )
    ctx.studentKeys.set(key, keys)
  }
  return keys
}

function postStudentEligible(
  ctx: PostProcessContext,
  state: PostRoomState,
  seat: SeatAssignment,
  student: RosterStudent
): boolean {
  const seatKeys = state.seatKeys.get(seat.seatId) ?? EMPTY_POST_RULE_KEYS
  return strictQueueAllowedAtSeat(postStudentKeys(ctx, student), seatKeys)
}

function postRoomLabels(state: PostRoomState): Set<string> {
  const labels = new Set<string>()
  for (const seat of state.seats) {
    if (seat.student) labels.add(seat.student.classLabel)
  }
  return labels
}

function postAllRoomCapsValid(ctx: PostProcessContext): boolean {
  if (!ctx.rulesActive) return true
  for (const state of ctx.states) {
    if (postRoomLabels(state).size > MAX_CLASSES_PER_ROOM) return false
  }
  return true
}

function postNeighborConflict(
  state: PostRoomState,
  seat: SeatAssignment,
  student: RosterStudent,
  ignoreSeatIds?: ReadonlySet<string>
): boolean {
  for (const neighbor of postNeighbors(state, seat)) {
    if (!neighbor.student) continue
    if (ignoreSeatIds?.has(neighbor.seatId)) continue
    if (neighbor.student.paperGroup === student.paperGroup) return true
  }
  return false
}

function postAdjacencyValidAt(state: PostRoomState, seat: SeatAssignment): boolean {
  if (!seat.student) return true
  return !postNeighborConflict(state, seat, seat.student)
}

function snapshotPostStates(states: PostRoomState[]): Array<Array<RosterStudent | null>> {
  return states.map((state) => state.seats.map((seat) => seat.student ?? null))
}

function restorePostStates(
  states: PostRoomState[],
  snapshot: Array<Array<RosterStudent | null>>
): void {
  states.forEach((state, stateIndex) => {
    state.seats.forEach((seat, seatIndex) => {
      seat.student = snapshot[stateIndex]?.[seatIndex] ?? null
    })
  })
}

function postCollectSeatedRegs(states: PostRoomState[]): Set<string> {
  const seated = new Set<string>()
  for (const state of states) {
    for (const seat of state.seats) {
      if (seat.student) seated.add(seat.student.regNo.trim().toLowerCase())
    }
  }
  return seated
}

function postUnassignedStudents(ctx: PostProcessContext): RosterStudent[] {
  const seated = postCollectSeatedRegs(ctx.states)
  return ctx.roster.filter((student) => !seated.has(student.regNo.trim().toLowerCase()))
}

function postTryMoveConflictToChair(
  ctx: PostProcessContext,
  holeState: PostRoomState,
  hole: SeatAssignment,
  conflictSeat: SeatAssignment,
  sideStudent: RosterStudent
): boolean {
  const candidates: Array<{ state: PostRoomState; seat: SeatAssignment; score: number }> = []
  for (const state of ctx.states) {
    const labels = postRoomLabels(state)
    for (const seat of state.seats) {
      if (seat.student || seat.blocked) continue
      if (seat.zone !== 'frontDynamic' && seat.zone !== 'backDynamic') continue
      if (!postStudentEligible(ctx, state, seat, sideStudent)) continue
      if (
        ctx.rulesActive &&
        !labels.has(sideStudent.classLabel) &&
        labels.size >= MAX_CLASSES_PER_ROOM
      ) {
        continue
      }
      const score =
        (state === holeState ? 0 : 100) +
        (labels.has(sideStudent.classLabel) ? 0 : 10) +
        labels.size
      candidates.push({ state, seat, score })
    }
  }
  candidates.sort((a, b) => a.score - b.score)
  for (const candidate of candidates) {
    const snapshot = snapshotPostStates(ctx.states)
    conflictSeat.student = null
    candidate.seat.student = sideStudent
    const valid =
      postAdjacencyValidAt(candidate.state, candidate.seat) &&
      postAdjacencyValidAt(holeState, hole) &&
      postAllRoomCapsValid(ctx)
    if (valid) return true
    restorePostStates(ctx.states, snapshot)
  }
  return false
}

function postTrySwapConflict(
  ctx: PostProcessContext,
  holeState: PostRoomState,
  hole: SeatAssignment,
  conflictSeat: SeatAssignment,
  sideStudent: RosterStudent
): boolean {
  const sideReg = sideStudent.regNo.trim().toLowerCase()
  const candidates: Array<{ state: PostRoomState; seat: SeatAssignment; score: number }> = []
  for (const state of ctx.states) {
    for (const seat of state.seats) {
      const other = seat.student
      if (!other) continue
      if (seat === conflictSeat || seat === hole) continue
      if (other.regNo.trim().toLowerCase() === sideReg) continue
      if (!postStudentEligible(ctx, state, seat, sideStudent)) continue
      if (!postStudentEligible(ctx, holeState, conflictSeat, other)) continue
      const score =
        (state === holeState ? 0 : 100) +
        (seat.zone === 'frontDynamic' || seat.zone === 'backDynamic' ? 0 : 10)
      candidates.push({ state, seat, score })
    }
  }
  candidates.sort((a, b) => a.score - b.score)
  for (const candidate of candidates) {
    const snapshot = snapshotPostStates(ctx.states)
    const other = candidate.seat.student
    if (!other) continue
    conflictSeat.student = other
    candidate.seat.student = sideStudent
    const valid =
      postAdjacencyValidAt(holeState, conflictSeat) &&
      postAdjacencyValidAt(candidate.state, candidate.seat) &&
      postAdjacencyValidAt(holeState, hole) &&
      postAllRoomCapsValid(ctx)
    if (valid) return true
    restorePostStates(ctx.states, snapshot)
  }
  return false
}

function postFixCenterGaps(ctx: PostProcessContext): void {
  const totalSeats = ctx.states.reduce((sum, state) => sum + state.seats.length, 0)
  const maxIterations = totalSeats * totalSeats + ctx.roster.length * 4 + 100
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let changed = false
    scan: for (const state of ctx.states) {
      const centerSeats = state.seats
        .filter((seat) => postIsCenterSeat(state.room, seat))
        .sort(comparePostSeats)
      for (let index = 0; index < centerSeats.length; index++) {
        const hole = centerSeats[index]
        if (hole.student) continue
        const unassigned = postUnassignedStudents(ctx)
        const labels = postRoomLabels(state)
        const unassignedCandidates = unassigned
          .filter((student) => {
            if (!postStudentEligible(ctx, state, hole, student)) return false
            if (!ctx.rulesActive) return true
            return labels.has(student.classLabel) || labels.size < MAX_CLASSES_PER_ROOM
          })
          .sort(
            (a, b) => Number(labels.has(b.classLabel)) - Number(labels.has(a.classLabel))
          )

        const neighborIds = new Set(postNeighbors(state, hole).map((seat) => seat.seatId))
        const occupiedEligible = state.seats
          .filter((seat) => {
            if (seat === hole || !seat.student) return false
            if (seat.zone === 'frontDynamic') return false
            if (!postStudentEligible(ctx, state, hole, seat.student)) return false
            const centerIndex = centerSeats.indexOf(seat)
            if (centerIndex >= 0) return centerIndex > index
            if (seat.zone === 'fixed') {
              // Only pull from positions at or after this hole in the
              // row-major zone sequence so compaction never moves backwards.
              return comparePostSeats(seat, hole) > 0
            }
            // Back dynamic chairs come after fixed in the seating order.
            return seat.zone === 'backDynamic'
          })
          .sort((a, b) => {
            const score = (seat: SeatAssignment): number => {
              const centerIndex = centerSeats.indexOf(seat)
              if (centerIndex >= 0) return 0
              if (seat.zone === 'fixed') {
                return neighborIds.has(seat.seatId) ? 1 : 2
              }
              return 3
            }
            return score(a) - score(b) || comparePostSeats(a, b)
          })

        const candidates: Array<{ student: RosterStudent; fromSeat: SeatAssignment | null }> =
          []
        const seen = new Set<string>()
        const addCandidate = (
          student: RosterStudent,
          fromSeat: SeatAssignment | null
        ): void => {
          const key = student.regNo.trim().toLowerCase()
          if (seen.has(key)) return
          if (!postStudentEligible(ctx, state, hole, student)) return
          seen.add(key)
          candidates.push({ student, fromSeat })
        }
        for (const student of unassignedCandidates) addCandidate(student, null)
        for (const seat of occupiedEligible) {
          if (seat.student) addCandidate(seat.student, seat)
        }
        if (candidates.length === 0) continue

        for (const candidate of candidates) {
          const snapshot = snapshotPostStates(ctx.states)
          if (candidate.fromSeat) {
            const current = candidate.fromSeat.student
            if (!current || current.regNo !== candidate.student.regNo) continue
            candidate.fromSeat.student = null
            hole.student = candidate.student
          } else {
            if (ctx.rulesActive) {
              const roomLabels = postRoomLabels(state)
              if (
                !roomLabels.has(candidate.student.classLabel) &&
                roomLabels.size >= MAX_CLASSES_PER_ROOM
              ) {
                continue
              }
            }
            hole.student = candidate.student
          }

          let ok = true
          for (let round = 0; round < 6; round++) {
            const conflicts = postNeighbors(state, hole).filter(
              (neighbor) =>
                neighbor.student &&
                neighbor.student.paperGroup === candidate.student.paperGroup
            )
            if (conflicts.length === 0) break
            let resolved = false
            for (const conflictSeat of conflicts) {
              const sideStudent = conflictSeat.student
              if (!sideStudent) continue
              if (sideStudent.paperGroup !== candidate.student.paperGroup) continue
              let handled = postTryMoveConflictToChair(
                ctx,
                state,
                hole,
                conflictSeat,
                sideStudent
              )
              if (!handled) {
                handled = postTrySwapConflict(
                  ctx,
                  state,
                  hole,
                  conflictSeat,
                  sideStudent
                )
              }
              if (!handled) {
                ok = false
                break
              }
              resolved = true
            }
            if (!ok) break
            if (!resolved) {
              ok = false
              break
            }
          }
          if (!ok) {
            restorePostStates(ctx.states, snapshot)
            continue
          }
          if (!postAdjacencyValidAt(state, hole) || !postAllRoomCapsValid(ctx)) {
            restorePostStates(ctx.states, snapshot)
            continue
          }
          changed = true
          break scan
        }
      }
    }
    if (!changed) break
  }
}

function postStudentClassAllowed(
  ctx: PostProcessContext,
  state: PostRoomState,
  student: RosterStudent
): boolean {
  if (!ctx.rulesActive) return true
  const labels = postRoomLabels(state)
  return labels.has(student.classLabel) || labels.size < MAX_CLASSES_PER_ROOM
}

function postZoneRank(zone: ZoneType): number {
  if (zone === 'frontDynamic') return 0
  if (zone === 'fixed') return 1
  return 2
}

interface PostChainBudget {
  nodes: number
}

/**
 * Place `student` either directly on an empty seat or by moving an occupant to
 * a seat further down a short augmenting chain. Every step preserves strict
 * rule eligibility, class limits and same-paper-group adjacency; the chain
 * ends by filling an empty seat, so no occupied seat becomes a hole.
 */
function postTrySeatChain(
  ctx: PostProcessContext,
  student: RosterStudent,
  depth: number,
  visited: ReadonlySet<string>,
  reserved: ReadonlySet<string>,
  budget: PostChainBudget,
  sourceState: PostRoomState | null,
  requireExistingLabel: boolean
): boolean {
  budget.nodes++
  if (budget.nodes > 30000) return false
  const studentKey = student.regNo.trim().toLowerCase()

  interface EmptyCandidate {
    state: PostRoomState
    seat: SeatAssignment
    stateIndex: number
    existing: boolean
  }
  const emptyCandidates: EmptyCandidate[] = []
  ctx.states.forEach((state, stateIndex) => {
    const labels = postRoomLabels(state)
    const existing = labels.has(student.classLabel)
    if (
      requireExistingLabel &&
      ctx.rulesActive &&
      state !== sourceState &&
      !existing
    ) {
      return
    }
    for (const seat of state.seats) {
      if (seat.student || seat.blocked) continue
      if (reserved.has(seat.seatId)) continue
      if (!postStudentEligible(ctx, state, seat, student)) continue
      if (postNeighborConflict(state, seat, student)) continue
      if (!postStudentClassAllowed(ctx, state, student)) continue
      emptyCandidates.push({ state, seat, stateIndex, existing })
    }
  })
  emptyCandidates.sort(
    (a, b) =>
      Number(b.existing) - Number(a.existing) ||
      (a.state === sourceState ? 0 : 1) - (b.state === sourceState ? 0 : 1) ||
      a.stateIndex - b.stateIndex ||
      postZoneRank(a.seat.zone) - postZoneRank(b.seat.zone) ||
      comparePostSeats(a.seat, b.seat)
  )
  for (const candidate of emptyCandidates) {
    candidate.seat.student = student
    return true
  }

  if (depth <= 0) return false

  interface OccupiedCandidate {
    state: PostRoomState
    seat: SeatAssignment
    stateIndex: number
    existing: boolean
  }
  const occupiedCandidates: OccupiedCandidate[] = []
  ctx.states.forEach((state, stateIndex) => {
    const labels = postRoomLabels(state)
    const existing = labels.has(student.classLabel)
    if (
      requireExistingLabel &&
      ctx.rulesActive &&
      state !== sourceState &&
      !existing
    ) {
      return
    }
    for (const seat of state.seats) {
      if (!seat.student || seat.blocked) continue
      if (reserved.has(seat.seatId)) continue
      const occupant = seat.student
      if (occupant.regNo.trim().toLowerCase() === studentKey) continue
      if (visited.has(occupant.regNo.trim().toLowerCase())) continue
      if (!postStudentEligible(ctx, state, seat, student)) continue
      occupiedCandidates.push({ state, seat, stateIndex, existing })
    }
  })
  occupiedCandidates.sort(
    (a, b) =>
      Number(b.existing) - Number(a.existing) ||
      (a.state === sourceState ? 0 : 1) - (b.state === sourceState ? 0 : 1) ||
      a.stateIndex - b.stateIndex ||
      postZoneRank(a.seat.zone) - postZoneRank(b.seat.zone) ||
      comparePostSeats(a.seat, b.seat)
  )

  for (const candidate of occupiedCandidates) {
    const occupant = candidate.seat.student
    if (!occupant) continue
    const snapshot = snapshotPostStates(ctx.states)
    candidate.seat.student = null
    if (
      !postAdjacencyValidAt(candidate.state, candidate.seat) ||
      !postStudentClassAllowed(ctx, candidate.state, student)
    ) {
      restorePostStates(ctx.states, snapshot)
      continue
    }
    const nextVisited = new Set(visited)
    nextVisited.add(occupant.regNo.trim().toLowerCase())
    const nextReserved = new Set(reserved)
    nextReserved.add(candidate.seat.seatId)
    const moved = postTrySeatChain(
      ctx,
      occupant,
      depth - 1,
      nextVisited,
      nextReserved,
      budget,
      candidate.state,
      requireExistingLabel
    )
    if (moved) {
      candidate.seat.student = student
      if (
        postAdjacencyValidAt(candidate.state, candidate.seat) &&
        postAllRoomCapsValid(ctx)
      ) {
        return true
      }
    }
    restorePostStates(ctx.states, snapshot)
  }
  return false
}

function postSeatUnassigned(
  ctx: PostProcessContext,
  requireExistingLabel: boolean
): boolean {
  let anyPlaced = false
  const maxRounds = ctx.roster.length * 2 + 4
  for (let round = 0; round < maxRounds; round++) {
    const unassigned = postUnassignedStudents(ctx)
    if (unassigned.length === 0) break
    let placedThisRound = false
    for (const student of unassigned) {
      const budget: PostChainBudget = { nodes: 0 }
      const visited = new Set<string>([student.regNo.trim().toLowerCase()])
      if (
        postTrySeatChain(
          ctx,
          student,
          5,
          visited,
          new Set<string>(),
          budget,
          null,
          requireExistingLabel
        )
      ) {
        placedThisRound = true
        anyPlaced = true
        break
      }
    }
    if (!placedThisRound) break
  }
  return anyPlaced
}

function postCompactTrailingEmpties(ctx: PostProcessContext): void {
  for (const state of ctx.states) {
    for (const zone of ['frontDynamic', 'fixed', 'backDynamic'] as ZoneType[]) {
      const zoneSeats = state.seats
        .filter((seat) => !seat.blocked && seat.zone === zone)
        .sort(comparePostSeats)
      const groups = new Map<string, SeatAssignment[]>()
      for (const seat of zoneSeats) {
        const keys = state.seatKeys.get(seat.seatId)
        const ruleSignature = keys && keys.size > 0 ? [...keys].sort().join('|') : ''
        const section = (state.room.sections ?? []).find(
          (item) => item.sectionIndex === seat.sectionIndex
        )
        const colCount = Math.max(1, section?.[seat.zone]?.columns ?? 1)
        const position = seat.zone === 'fixed' ? seatPositionForColumn(seat.col, colCount) : 'all'
        const signature = `${position}\u0000${ruleSignature}`
        const list = groups.get(signature) ?? []
        list.push(seat)
        groups.set(signature, list)
      }
      for (const seats of groups.values()) {
        for (let i = 0; i < seats.length; i++) {
          if (seats[i].student) continue
          for (let j = i + 1; j < seats.length; j++) {
            const student = seats[j].student
            if (!student) continue
            if (!postStudentEligible(ctx, state, seats[i], student)) continue
            const ignore = new Set<string>([seats[j].seatId])
            if (postNeighborConflict(state, seats[i], student, ignore)) continue
            seats[j].student = null
            seats[i].student = student
            break
          }
        }
      }
    }
  }
}

function postProcessAllocation(
  rooms: Room[],
  rules: PlacementRule[],
  roster: RosterStudent[],
  roomSeatings: RoomSeating[]
): RoomSeating[] {
  const rulesActive = rules.length > 0
  const states: PostRoomState[] = rooms.map((room, index) => {
    const seating = roomSeatings[index] ?? emptyRoomSeating(room)
    const seats = seating.seats.map((seat) => ({ ...seat }))
    const seatByKey = new Map<string, SeatAssignment>()
    for (const seat of seats) seatByKey.set(postSeatCoordKey(seat), seat)
    const seatKeys = new Map<string, Set<string>>()
    for (const seat of seats) {
      const keys = new Set<string>()
      const section = (room.sections ?? []).find(
        (item) => item.sectionIndex === seat.sectionIndex
      )
      const colCount = Math.max(1, section?.[seat.zone]?.columns ?? 1)
      for (const rule of rules) {
        if (
          ruleAppliesToSeat(rule, room.id, seat.sectionIndex, seat.zone, seat.col, colCount)
        ) {
          keys.add(ruleTargetKey(rule))
        }
      }
      seatKeys.set(seat.seatId, keys)
    }
    return { room, seating, seats, seatByKey, seatKeys }
  })
  const ctx: PostProcessContext = {
    rules,
    rulesActive,
    roster,
    states,
    studentKeys: new Map()
  }
  // Prefer placing leftovers in rooms where their class already exists, so a
  // third class is only used when it is genuinely necessary.
  postSeatUnassigned(ctx, true)
  postFixCenterGaps(ctx)
  postSeatUnassigned(ctx, false)
  postCompactTrailingEmpties(ctx)
  postSeatUnassigned(ctx, false)
  postCompactTrailingEmpties(ctx)
  return states.map((state, index) => {
    const base = roomSeatings[index] ?? emptyRoomSeating(state.room)
    const seats = state.seats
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
      ...base,
      seats,
      assignedCount,
      capacity: seats.filter((seat) => !seat.blocked).length,
      classCounts
    }
  })
}

export function roomCapacity(rooms: Room[]): number {
  return rooms.reduce((sum, room) => sum + generateRoomSeats(room).filter((s) => !s.blocked).length, 0)
}
