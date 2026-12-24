import type { PlacementRule, RosterStudent } from '../types/phase2'
import type { Room, ZoneType } from '../types/room'
import { generateRoomSeats, normalizeRoom } from './seatGenerator'

export interface RuleIdentity {
  batchCode: string
  programName: string
  classLabel: string
}

export interface StrictCapacityIssue {
  key: string
  label: string
  students: number
  seats: number
  shortage: number
  roomNames: string[]
}

export interface StrictCapacityReport {
  valid: boolean
  totalStudents: number
  totalSeats: number
  seatableStudents: number
  unseated: number
  issues: StrictCapacityIssue[]
  selectedRoomNames: string[]
}

export interface StrictCapacityInput {
  rooms: Room[]
  rules: PlacementRule[]
  roster: RosterStudent[]
}

export function ruleTargetKey(rule: Pick<PlacementRule, 'targetKind' | 'targetValue'>): string {
  return `${rule.targetKind}:${rule.targetValue.trim().toLowerCase()}`
}

/** Open-room rules (`all:*`) grant permission; they never restrict students elsewhere. */
export function isUniversalRuleKey(key: string): boolean {
  return key.startsWith('all:')
}

export function ruleTargetLabel(key: string): string {
  if (key === 'combined') return 'Combined strict placement rules'
  if (key === 'unrestricted') return 'Students with no matching rule'
  const separator = key.indexOf(':')
  const kind = separator >= 0 ? key.slice(0, separator) : 'rule'
  const value = separator >= 0 ? key.slice(separator + 1) : key
  if (kind === 'batch') return `Batch ${value}`
  if (kind === 'program') return `Program ${value}`
  if (kind === 'class') return `Class ${value}`
  if (kind === 'all') return 'All students'
  return value
}

export function identityMatchesRule(identity: RuleIdentity, rule: PlacementRule): boolean {
  if (rule.targetKind === 'all') return true
  const value = rule.targetValue.trim().toLowerCase()
  if (!value) return false
  if (rule.targetKind === 'batch') {
    const batch = String(identity.batchCode ?? '')
      .trim()
      .toLowerCase()
    // Match exact batch code or a year prefix like "24" for "24-NTU-CS-FL".
    return batch === value || batch.startsWith(value + '-')
  }
  if (rule.targetKind === 'program') {
    return String(identity.programName ?? '')
      .trim()
      .toLowerCase() === value
  }
  return (
    String(identity.classLabel ?? '')
      .trim()
      .toLowerCase() === value
  )
}

export function seatPositionForColumn(col: number, totalCols: number): 'side' | 'center' {
  if (totalCols <= 2) return 'side'
  const edge = Math.max(1, Math.floor(totalCols / 3))
  return col <= edge || col > totalCols - edge ? 'side' : 'center'
}

export function ruleAppliesToSeat(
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

export function matchedTargetKeysForIdentity(
  identity: RuleIdentity,
  rules: readonly PlacementRule[]
): Set<string> {
  const keys = new Set<string>()
  for (const rule of rules) {
    if (!identityMatchesRule(identity, rule)) continue
    keys.add(ruleTargetKey(rule))
  }
  return keys
}

export function studentMatchesRule(student: RosterStudent, rule: PlacementRule): boolean {
  return identityMatchesRule(student, rule)
}

function sortedSignature(keys: ReadonlySet<string>): string {
  return [...keys].sort().join('|')
}

class Dinic {
  private graph: Array<Array<{ to: number; rev: number; cap: number }>>

  constructor(size: number) {
    this.graph = Array.from({ length: size }, () => [])
  }

  addEdge(from: number, to: number, cap: number): void {
    if (cap <= 0) return
    const forward = { to, rev: this.graph[to].length, cap }
    const backward = { to: from, rev: this.graph[from].length, cap: 0 }
    this.graph[from].push(forward)
    this.graph[to].push(backward)
  }

  maxFlow(source: number, sink: number): number {
    let flow = 0
    const size = this.graph.length
    for (;;) {
      const level = new Array<number>(size).fill(-1)
      const queue: number[] = [source]
      level[source] = 0
      for (let head = 0; head < queue.length; head++) {
        const node = queue[head]
        for (const edge of this.graph[node]) {
          if (edge.cap > 0 && level[edge.to] < 0) {
            level[edge.to] = level[node] + 1
            queue.push(edge.to)
          }
        }
      }
      if (level[sink] < 0) break
      const work = new Array<number>(size).fill(0)
      const send = (node: number, pushed: number): number => {
        if (node === sink) return pushed
        while (work[node] < this.graph[node].length) {
          const edge = this.graph[node][work[node]]
          if (edge.cap > 0 && level[edge.to] === level[node] + 1) {
            const sent = send(edge.to, Math.min(pushed, edge.cap))
            if (sent > 0) {
              edge.cap -= sent
              this.graph[edge.to][edge.rev].cap += sent
              return sent
            }
          }
          work[node]++
        }
        return 0
      }
      for (;;) {
        const sent = send(source, Number.MAX_SAFE_INTEGER)
        if (sent <= 0) break
        flow += sent
      }
    }
    return flow
  }
}

/**
 * Strict rule semantics:
 * - A seat covered by one or more rules accepts only students matching at least
 *   one of those rules.
 * - A student that matches at least one rule may only sit in a seat covered by
 *   one of their matching rules.
 * - A seat not covered by any rule is open only to students that match no rule.
 *
 * Validation checks exact bipartite seat eligibility with max-flow, so
 * overlapping rule targets cannot hide a combined capacity shortage.
 */
export function validateStrictCapacity(input: StrictCapacityInput): StrictCapacityReport {
  const rooms = input.rooms.map((room) => normalizeRoom(room))
  const roomNames = rooms.map((room) => room.name)
  const roomIds = new Set(rooms.map((room) => room.id))
  const selectedRules = input.rules.filter((rule) => roomIds.has(rule.roomId))
  const roster = input.roster

  const seatGroups = new Map<string, number>()
  const seatsByTarget = new Map<string, { count: number; roomIds: Set<string> }>()
  const targetRoomIds = new Map<string, Set<string>>()
  let totalSeats = 0

  for (const rule of selectedRules) {
    const key = ruleTargetKey(rule)
    const set = targetRoomIds.get(key) ?? new Set<string>()
    set.add(rule.roomId)
    targetRoomIds.set(key, set)
  }

  for (const room of rooms) {
    for (const seat of generateRoomSeats(room)) {
      if (seat.blocked) continue
      totalSeats++
      const section = (room.sections ?? []).find((item) => item.sectionIndex === seat.sectionIndex)
      const colCount = Math.max(1, section?.[seat.zone]?.columns ?? 1)
      const keys = new Set<string>()
      for (const rule of selectedRules) {
        if (
          ruleAppliesToSeat(rule, room.id, seat.sectionIndex, seat.zone, seat.col, colCount)
        ) {
          keys.add(ruleTargetKey(rule))
        }
      }
      const signature = sortedSignature(keys)
      seatGroups.set(signature, (seatGroups.get(signature) ?? 0) + 1)
      for (const key of keys) {
        const entry = seatsByTarget.get(key) ?? { count: 0, roomIds: new Set<string>() }
        entry.count++
        entry.roomIds.add(room.id)
        seatsByTarget.set(key, entry)
      }
    }
  }

  const studentGroups = new Map<string, number>()
  const studentsByTarget = new Map<string, number>()
  let unmatchedStudents = 0
  for (const student of roster) {
    const keys = matchedTargetKeysForIdentity(
      {
        batchCode: student.batchCode ?? '',
        programName: student.programName ?? '',
        classLabel: student.classLabel ?? ''
      },
      selectedRules
    )
    const signature = sortedSignature(keys)
    studentGroups.set(signature, (studentGroups.get(signature) ?? 0) + 1)
    if (keys.size === 0) unmatchedStudents++
    for (const key of keys) studentsByTarget.set(key, (studentsByTarget.get(key) ?? 0) + 1)
  }

  const studentSignatures = [...studentGroups.keys()]
  const seatSignatures = [...seatGroups.keys()]
  const source = 0
  const studentStart = 1
  const seatStart = studentStart + studentSignatures.length
  const sink = seatStart + seatSignatures.length
  const flow = new Dinic(sink + 1)

  const studentNode = new Map<string, number>()
  studentSignatures.forEach((signature, index) => {
    const node = studentStart + index
    studentNode.set(signature, node)
    flow.addEdge(source, node, studentGroups.get(signature) ?? 0)
  })
  const seatNode = new Map<string, number>()
  seatSignatures.forEach((signature, index) => {
    const node = seatStart + index
    seatNode.set(signature, node)
    flow.addEdge(node, sink, seatGroups.get(signature) ?? 0)
  })

  const signatureKeys = (signature: string): string[] =>
    signature ? signature.split('|').filter(Boolean) : []
  const allowed = (studentSig: string, seatSig: string): boolean => {
    const studentKeys = signatureKeys(studentSig)
    const seatKeys = signatureKeys(seatSig)
    if (seatKeys.some(isUniversalRuleKey)) return true
    if (seatKeys.length > 0) {
      return seatKeys.some((key) => studentKeys.includes(key))
    }
    // Seats not covered by any specific rule are open to students that do
    // not match any specific rule. Universal open-room keys never restrict.
    return !studentKeys.some((key) => !isUniversalRuleKey(key))
  }

  for (const studentSig of studentSignatures) {
    for (const seatSig of seatSignatures) {
      if (!allowed(studentSig, seatSig)) continue
      flow.addEdge(
        studentNode.get(studentSig) as number,
        seatNode.get(seatSig) as number,
        roster.length
      )
    }
  }

  const seatableStudents = flow.maxFlow(source, sink)
  const unseated = Math.max(0, roster.length - seatableStudents)
  const issues: StrictCapacityIssue[] = []

  const roomNamesForTarget = (key: string): string[] => {
    const ids = targetRoomIds.get(key)
    if (!ids || ids.size === 0) return roomNames
    const names = rooms.filter((room) => ids.has(room.id)).map((room) => room.name)
    return names.length > 0 ? names : roomNames
  }

  for (const key of targetRoomIds.keys()) {
    // Open-room rules in no-aisle rooms intentionally allow every student, so
    // their raw target count is not a shortage signal (max-flow already checks it).
    if (isUniversalRuleKey(key)) continue
    const students = studentsByTarget.get(key) ?? 0
    const seats = seatsByTarget.get(key)?.count ?? 0
    if (students > seats) {
      issues.push({
        key,
        label: ruleTargetLabel(key),
        students,
        seats,
        shortage: students - seats,
        roomNames: roomNamesForTarget(key)
      })
    }
  }

  const openSeats = seatGroups.get('') ?? 0
  if (unmatchedStudents > openSeats) {
    issues.push({
      key: 'unrestricted',
      label:
        selectedRules.length === 0 ? 'Total seat capacity' : 'Students with no matching rule',
      students: unmatchedStudents,
      seats: openSeats,
      shortage: unmatchedStudents - openSeats,
      roomNames
    })
  }

  const explainedShortage = issues.reduce((sum, issue) => sum + issue.shortage, 0)
  if (unseated > explainedShortage) {
    issues.push({
      key: 'combined',
      label: 'Combined strict placement rules',
      students: roster.length,
      seats: seatableStudents,
      shortage: unseated,
      roomNames
    })
  }

  issues.sort((a, b) => b.shortage - a.shortage)

  return {
    valid: unseated === 0,
    totalStudents: roster.length,
    totalSeats,
    seatableStudents,
    unseated,
    issues,
    selectedRoomNames: roomNames
  }
}

export function formatStrictCapacityError(report: StrictCapacityReport): string {
  const details = report.issues
    .slice(0, 4)
    .map(
      (issue) =>
        `${issue.label}: ${issue.students} students, ${issue.seats} eligible seats, ${issue.shortage} cannot be seated`
    )
    .join('; ')
  const rooms = report.selectedRoomNames.join(', ')
  return `Generation blocked because strict seating rules cannot be satisfied. ${
    details || `${report.unseated} students cannot be seated`
  }. Selected rooms: ${rooms}. Add a room or edit placement rules to continue.`
}
