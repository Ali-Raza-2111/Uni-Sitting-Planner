import { Fragment, useMemo, useState } from 'react'
import { Users } from 'lucide-react'
import type { AllocationPlan, RoomAllocation } from '@shared/utils/allocation'
import type { Room, SeatSlot, ZoneType } from '@shared/types/room'
import type { StudentParseResult } from '@shared/types/student'

interface Props {
  allocation: AllocationPlan | null
  rooms: Room[]
  studentData: StudentParseResult | null
  onExportError: (msg: string) => void
}

const ZONE_LABEL: Record<ZoneType, string> = {
  frontDynamic: 'Front Dynamic',
  fixed: 'Fixed',
  backDynamic: 'Back Dynamic'
}

// batch color is resolved from room summaries at render time.

function buildLegend(allocation: AllocationPlan | null): Array<{ batchCode: string; color: string; count: number }> {
  if (!allocation?.roomAllocations) return []
  const map = new Map<string, { batchCode: string; color: string; count: number }>()
  for (const room of allocation.roomAllocations) {
    for (const b of room.batchSummaries ?? []) {
      const ex = map.get(b.batchCode)
      if (ex) ex.count += b.count
      else map.set(b.batchCode, { batchCode: b.batchCode, color: b.color, count: b.count })
    }
  }
  return Array.from(map.values())
}

function SeatCell({ seat, color }: { seat: SeatSlot; color: string }): React.JSX.Element {
  const assigned = seat.assignedStudent
  return (
    <div
      className={`min-w-[72px] max-w-[96px] rounded border px-1 py-1 text-center ${assigned ? 'bg-white' : 'border-dashed border-slate-300 bg-slate-50 text-slate-400'}`}
      style={assigned ? { borderLeftColor: color, borderLeftWidth: 4, borderColor: '#E2E8F0' } : undefined}
      title={assigned ? `${assigned.name}\n${assigned.regNo}\nBatch: ${assigned.batchCode}\nBench: ${seat.benchId}\nSeat: ${seat.seatId}` : `${seat.seatId}\nEmpty`}
    >
      {assigned ? (
        <p className="truncate font-mono text-[12px] font-semibold leading-tight tracking-tight text-slate-900">{assigned.regNo}</p>
      ) : (
        <p className="text-[12px]">Empty</p>
      )}
    </div>
  )
}

function RoomPlanView({ roomAlloc }: { roomAlloc: RoomAllocation }): React.JSX.Element {
  // group by section, then by zone, then by row
  const sections = useMemo(() => {
    const map = new Map<number, SeatSlot[]>()
    for (const s of roomAlloc.seats ?? []) {
      if (!s) continue
      const sectionIndex = Number(s.sectionIndex) || 0
      const list = map.get(sectionIndex) ?? []
      list.push(s)
      map.set(sectionIndex, list)
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([sectionIndex, seats]) => {
        const byZone = new Map<ZoneType, Map<number, SeatSlot[]>>()
        for (const zone of ['frontDynamic', 'fixed', 'backDynamic'] as ZoneType[]) {
          const zSeats = seats.filter((s) => s.zone === zone)
          const byRow = new Map<number, SeatSlot[]>()
          for (const seat of zSeats) {
            const rowNum = Number(seat.row) || 0
            const list = byRow.get(rowNum) ?? []
            list.push(seat)
            byRow.set(rowNum, list)
          }
          for (const [, list] of byRow) list.sort((a, b) => (a.col || 0) - (b.col || 0))
          byZone.set(zone, new Map(Array.from(byRow.entries()).sort((a, b) => a[0] - b[0])))
        }
        return { sectionIndex, byZone }
      })
  }, [roomAlloc])

  const benchRows = (
    zone: ZoneType,
    rows: Map<number, SeatSlot[]>
  ): React.JSX.Element | null => {
    const entries = Array.from(rows.entries())
    if (entries.length === 0) return null
    return (
      <div className="space-y-1.5">
        <div className="text-center">
          <span className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ring-1 ${
            zone === 'fixed'
              ? 'bg-slate-100 text-slate-700 ring-slate-200'
              : zone === 'frontDynamic'
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : 'bg-amber-50 text-amber-700 ring-amber-200'
          }`}>
            {ZONE_LABEL[zone]}
          </span>
        </div>
        {entries.map(([rowNum, rowSeats]) => (
          <div key={`${zone}-${rowNum}`} className="rounded-md border border-slate-200 bg-white px-1.5 py-1">
            <div className="mb-1 text-[12px] text-slate-500">Row {rowNum} · {rowSeats[0]?.benchId}</div>
            <div className="flex flex-wrap justify-center gap-1">
              {rowSeats.map((seat) => (
                <SeatCell key={seat.seatId} seat={seat} color={seat.assignedStudent ? (roomAlloc.batchSummaries.find(b=>b.batchCode===seat.assignedStudent?.batchCode)?.color ?? '#64748b') : '#64748b'} />
              ))}
            </div>
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-blue-900 px-4 py-3 text-center text-white">
        <p className="text-sm font-bold tracking-wide">FRONT — WHITEBOARD / PODIUM</p>
      </div>

      <div className="overflow-x-auto pb-2">
        <div className="flex min-w-max items-stretch gap-3">
          {sections.map((section, idx) => {
            const frontRows = section.byZone.get('frontDynamic') ?? new Map<number, SeatSlot[]>()
            const fixedRows = section.byZone.get('fixed') ?? new Map<number, SeatSlot[]>()
            const backRows = section.byZone.get('backDynamic') ?? new Map<number, SeatSlot[]>()
            return (
              <Fragment key={section.sectionIndex}>
                <div className="min-w-[220px] flex-1 rounded-xl border border-slate-200 bg-slate-50 p-2">
                  <div className="mb-2 rounded-lg bg-blue-900 px-2 py-1.5 text-center text-white">
                    <p className="text-xs font-semibold">Sitting {section.sectionIndex}</p>
                  </div>
                  <div className="space-y-3">
                    {benchRows('frontDynamic', frontRows)}
                    {frontRows.size > 0 && <div className="border-t border-dashed border-slate-200" />}
                    {benchRows('fixed', fixedRows)}
                    {backRows.size > 0 && <div className="border-t border-dashed border-slate-200" />}
                    {benchRows('backDynamic', backRows)}
                  </div>
                </div>
                {idx < sections.length - 1 && (
                  <div className="flex w-12 min-w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-100">
                    <span className="rotate-180 text-[12px] font-semibold tracking-wider text-blue-900 [writing-mode:vertical-rl]">AISLE {idx + 1}</span>
                  </div>
                )}
              </Fragment>
            )
          })}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h4 className="text-sm font-semibold text-slate-900">Door-Posting Summary</h4>
        <p className="mt-0.5 text-xs text-slate-500">Batch ranges seated in this room.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-4 font-medium">Batch</th>
                <th className="py-2 pr-4 font-medium">Registration Range</th>
                <th className="py-2 pr-4 font-medium">Count</th>
              </tr>
            </thead>
            <tbody>
              {(roomAlloc.batchSummaries ?? []).map((b) => (
                <tr key={b.batchCode} className="border-b border-slate-100">
                  <td className="py-2 pr-4">
                    <span className="inline-flex items-center gap-2 font-medium text-slate-800">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: b.color }} />
                      <span className="font-mono">{b.batchCode}</span>
                    </span>
                  </td>
                  <td className="py-2 pr-4 font-mono text-slate-700">{b.firstRegNo} — {b.lastRegNo}</td>
                  <td className="py-2 pr-4 text-slate-700">{b.count}</td>
                </tr>
              ))}
              {(roomAlloc.batchSummaries ?? []).length === 0 && (
                <tr><td className="py-3 text-slate-500" colSpan={3}>No students assigned to this room.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

export default function StepPlan({ allocation, rooms: _rooms, studentData }: Props): React.JSX.Element {
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null)

  const roomAllocs = allocation?.roomAllocations ?? []
  const activeId =
    activeRoomId && roomAllocs.some((r) => r.roomId === activeRoomId)
      ? activeRoomId
      : (roomAllocs[0]?.roomId ?? null)
  const active = roomAllocs.find((r) => r.roomId === activeId) ?? null
  const legend = useMemo(() => buildLegend(allocation), [allocation])

  if (!studentData) {
    return <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-600">Load students in Step 1 first.</div>
  }
  if (_rooms.length === 0 || !allocation) {
    return <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-600">Select rooms in Step 2 to generate a seating plan.</div>
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-slate-900">Seating Plan Preview</h2>
          <p className="mt-1 text-sm text-slate-600">
            Review the generated bench-interleaved seating map per room. PDF export is available from the
            Schedule tab.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {legend.map((b) => (
              <span key={b.batchCode} className="inline-flex items-center gap-1.5 rounded-full bg-slate-50 px-2.5 py-1 text-xs text-slate-700 ring-1 ring-slate-200">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: b.color }} />
                <span className="font-mono">{b.batchCode}</span>
                <span className="text-slate-400">{b.count}</span>
              </span>
            ))}
          </div>
          <div className="mb-4 flex flex-wrap gap-2">
            {roomAllocs.map((r) => (
              <button
                key={r.roomId}
                onClick={() => setActiveRoomId(r.roomId)}
                className={`rounded-lg px-3 py-2 text-sm font-medium ${
                  r.roomId === activeId ? 'bg-blue-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {r.roomName} <span className="opacity-80">({r.assignedCount})</span>
              </button>
            ))}
          </div>

          {active ? <RoomPlanView key={active.roomId} roomAlloc={active} /> : <p className="text-sm text-slate-500">No room allocation.</p>}
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">Allocation Summary</h3>
            <div className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Total students</span><span className="font-semibold">{allocation.totalStudents}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Assigned</span><span className="font-semibold text-emerald-700">{allocation.totalAssigned}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Unassigned</span><span className={`font-semibold ${allocation.unassigned.length > 0 ? 'text-amber-700' : 'text-slate-700'}`}>{allocation.unassigned.length}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Rooms used</span><span className="font-semibold">{roomAllocs.length}</span></div>
            </div>
            {allocation.unassigned.length > 0 && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Not enough selected capacity for all students. Go back to Step 2 and add more rooms.
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">Batch Legend</h3>
            <div className="mt-3 space-y-2">
              {legend.map((b) => (
                <div key={b.batchCode} className="flex items-center justify-between gap-2 text-sm">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: b.color }} />
                    <span className="font-mono text-xs text-slate-800">{b.batchCode}</span>
                  </span>
                  <span className="text-xs text-slate-500">{b.count}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Users size={15} /> Allocation rule</h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Bench-interleaved anti-cheating pattern: multi-seat benches alternate batches across columns (A/B/A), two-seat benches use A/B, single-column benches alternate front-to-back. When only one batch remains, non-adjacent slots are used.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
