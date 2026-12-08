import type { Room, SeatSlot } from '../types/room'
import type { AssignedStudent } from '../types/room'
import type { BatchGroup, StudentRow } from '../types/student'
import { generateRoomSeats } from './seatGenerator'

export interface RoomAllocation {
  roomId: string
  roomName: string
  seats: SeatSlot[] // includes assignedStudent
  totalSeats: number
  assignedCount: number
  batchSummaries: Array<{
    batchCode: string
    color: string
    count: number
    firstRegNo: string
    lastRegNo: string
  }>
}

export interface AllocationPlan {
  roomAllocations: RoomAllocation[]
  totalStudents: number
  totalAssigned: number
  unassigned: StudentRow[]
}

interface BatchQueue {
  batchCode: string
  color: string
  students: StudentRow[]
  next: number
}

function remaining(q: BatchQueue): number {
  return Math.max(0, q.students.length - q.next)
}

function take(q: BatchQueue): StudentRow | null {
  if (q.next >= q.students.length) return null
  const s = q.students[q.next++]
  return s
}

function toAssigned(s: StudentRow): AssignedStudent {
  return { serialNo: s.serialNo, regNo: s.regNo, name: s.name, batchCode: s.batchCode }
}

function activeQueues(queues: BatchQueue[]): BatchQueue[] {
  return queues.filter((q) => remaining(q) > 0)
}

/**
 * Pick a batch different from `avoidBatchCode` when possible.
 */
function pickDifferent(queues: BatchQueue[], avoidBatchCode: string | null): BatchQueue | null {
  const active = activeQueues(queues)
  if (active.length === 0) return null
  if (avoidBatchCode) {
    const diff = active.filter((q) => q.batchCode !== avoidBatchCode)
    if (diff.length > 0) {
      // pick the one with most remaining to keep balance
      diff.sort((a, b) => remaining(b) - remaining(a))
      return diff[0]
    }
  }
  active.sort((a, b) => remaining(b) - remaining(a))
  return active[0]
}

function buildBenchAssignment(
  benchSlots: SeatSlot[],
  queues: BatchQueue[],
  rowCursor: { index: number }
): void {
  const cols = benchSlots.length
  const active = activeQueues(queues)
  if (active.length === 0) return

  if (cols === 1) {
    // Alternate batches front-to-back across rows.
    const sorted = [...queues].sort((a, b) => a.batchCode.localeCompare(b.batchCode))
    const nonEmpty = sorted.filter((q) => remaining(q) > 0)
    if (nonEmpty.length === 0) return
    // Try to alternate based on rowCursor; prefer different from previous row by using index parity.
    const pickIndex = rowCursor.index % nonEmpty.length
    // Prefer a batch different from "last used" encoded by cursor by rotating through active batches.
    // We'll pick by largest remaining among those matching parity, else any.
    const ordered = [...nonEmpty].sort((a, b) => remaining(b) - remaining(a))
    const chosen = ordered[pickIndex % ordered.length] ?? ordered[0]
    const student = take(chosen)
    if (student) benchSlots[0].assignedStudent = toAssigned(student)
    rowCursor.index++
    return
  }

  if (cols === 2) {
    const firstQ = pickDifferent(queues, null)
    const first = firstQ ? take(firstQ) : null
    if (first) benchSlots[0].assignedStudent = toAssigned(first)
    const secondQ = pickDifferent(queues, first?.batchCode ?? null)
    const second = secondQ ? take(secondQ) : null
    if (second) benchSlots[1].assignedStudent = toAssigned(second)
    // If only one batch existed, second is same batch (unavoidable for 2 seats) but we tried.
    // Uneven remainder rule doesn't apply to 2-col in the same way; leave empty if no different.
    if (!benchSlots[1].assignedStudent && first) {
      // only same batch remains - leave empty to avoid adjacency
      const same = queues.find((q) => q.batchCode === first.batchCode && remaining(q) > 0)
      if (same) {
        // can't place adjacent same batch; leave empty
      }
    }
    return
  }

  // cols >= 3
  const activeNow = activeQueues(queues)
  if (activeNow.length === 0) return

  if (activeNow.length === 1) {
    // Uneven Batch Remainder Rule: place only in non-adjacent slots (0,2,4...)
    const only = activeNow[0]
    for (let i = 0; i < cols; i += 2) {
      const s = take(only)
      if (!s) break
      benchSlots[i].assignedStudent = toAssigned(s)
    }
    return
  }

  // 2+ batches available: interleave so adjacent seats differ.
  // Prefer pattern A,B,A,B... when 2 batches; A,B,C,A,B,C... when 3+.
  const sorted = [...activeNow].sort((a, b) => remaining(b) - remaining(a) || a.batchCode.localeCompare(b.batchCode))
  let prevBatch: string | null = null
  for (let i = 0; i < cols; i++) {
    // choose a batch different from prev, with most remaining
    let chosen = pickDifferent(queues, prevBatch)
    if (!chosen) break
    // If we have 3+ batches, also try to avoid repeating pattern too badly by rotating among top candidates.
    if (sorted.length >= 3) {
      const candidates = sorted.filter((q) => remaining(q) > 0 && q.batchCode !== prevBatch)
      if (candidates.length > 0) {
        // cycle through candidates by column index for variety
        chosen = candidates[i % candidates.length] ?? candidates[0]
      }
    }
    const student = take(chosen)
    if (!student) {
      // try anyone else
      const fallback = pickDifferent(queues, prevBatch)
      if (!fallback) break
      const s2 = take(fallback)
      if (!s2) break
      benchSlots[i].assignedStudent = toAssigned(s2)
      prevBatch = s2.batchCode
      continue
    }
    benchSlots[i].assignedStudent = toAssigned(student)
    prevBatch = student.batchCode
  }
}

export function allocateSeats(rooms: Room[], batches: BatchGroup[]): AllocationPlan {
  // Preserve batch order as detected; clone queues.
  const safeBatches = Array.isArray(batches) ? batches : []
  const queues: BatchQueue[] = safeBatches.map((b) => ({
    batchCode: b?.batchCode ?? 'UNKNOWN',
    color: b?.color ?? '#64748b',
    students: Array.isArray(b?.students) ? [...b.students] : [],
    next: 0
  }))

  const roomAllocations: RoomAllocation[] = []

  for (const room of rooms ?? []) {
    if (!room) continue
    const seats = generateRoomSeats(room)
    // Group by section then by zone order already in generateRoomSeats; within each section/zone, group by row.
    // generateRoomSeats emits in frontDynamic, fixed, backDynamic order per section - which matches spec.
    const byBench = new Map<string, SeatSlot[]>()
    for (const seat of seats) {
      const list = byBench.get(seat.benchId) ?? []
      list.push(seat)
      byBench.set(seat.benchId, list)
    }
    // preserve insertion order of benches as emitted
    const rowCursor = { index: 0 }
    // Track per-section row alternation for 1-column benches: reset per section for nicer distribution.
    const sectionRowCursor = new Map<number, { index: number }>()

    for (const [benchId, benchSlots] of byBench) {
      benchSlots.sort((a, b) => a.col - b.col)
      const sectionIndex = benchSlots[0]?.sectionIndex ?? 1
      if (!sectionRowCursor.has(sectionIndex)) sectionRowCursor.set(sectionIndex, { index: 0 })
      const cursor = benchSlots.length === 1 ? sectionRowCursor.get(sectionIndex)! : rowCursor
      buildBenchAssignment(benchSlots, queues, cursor)
      void benchId
    }

    const assigned = seats.filter((s) => s.assignedStudent)
    // build batch summaries in room
    const summaryMap = new Map<string, { batchCode: string; color: string; count: number; firstRegNo: string; lastRegNo: string }>()
    for (const seat of assigned) {
      const st = seat.assignedStudent!
      const existing = summaryMap.get(st.batchCode)
      if (!existing) {
        const color = batches.find((b) => b.batchCode === st.batchCode)?.color ?? '#64748b'
        summaryMap.set(st.batchCode, { batchCode: st.batchCode, color, count: 1, firstRegNo: st.regNo, lastRegNo: st.regNo })
      } else {
        existing.count++
        existing.lastRegNo = st.regNo
      }
    }

    roomAllocations.push({
      roomId: room.id,
      roomName: room.name,
      seats,
      totalSeats: seats.length,
      assignedCount: assigned.length,
      batchSummaries: Array.from(summaryMap.values())
    })
  }

  const unassigned: StudentRow[] = []
  for (const q of queues) {
    for (let i = q.next; i < q.students.length; i++) unassigned.push(q.students[i])
  }
  const totalStudents = batches.reduce((sum, b) => sum + b.students.length, 0)
  const totalAssigned = roomAllocations.reduce((sum, r) => sum + r.assignedCount, 0)

  return { roomAllocations, totalStudents, totalAssigned, unassigned }
}
