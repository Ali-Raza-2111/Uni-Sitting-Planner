import { Fragment, useMemo, useState } from 'react'
import { Printer, Users } from 'lucide-react'
import type { AllocationPlan, RoomAllocation } from '@shared/utils/allocation'
import type { Room, SeatSlot, ZoneType } from '@shared/types/room'
import type { StudentParseResult } from '@shared/types/student'
import universityLogoDataUrl from '../assets/university-logo.png?inline'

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
        <p className="truncate font-mono text-[10px] font-semibold leading-tight tracking-tight text-slate-900">{assigned.regNo}</p>
      ) : (
        <p className="text-[9px]">Empty</p>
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
          <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ring-1 ${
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
            <div className="mb-1 text-[9px] text-slate-500">Row {rowNum} · {rowSeats[0]?.benchId}</div>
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
                    <span className="rotate-180 text-[10px] font-semibold tracking-wider text-blue-900 [writing-mode:vertical-rl]">AISLE {idx + 1}</span>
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

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function buildPdfHtml(allocation: AllocationPlan, legend: Array<{ batchCode: string; color: string }>): string {
  const date = new Date().toLocaleString()
  const pages = (allocation.roomAllocations ?? []).map((room) => {
    // build simple seat grid per section
    const sections = new Map<number, SeatSlot[]>()
    for (const s of room.seats ?? []) {
      if (!s) continue
      const list = sections.get(s.sectionIndex) ?? []
      list.push(s)
      sections.set(s.sectionIndex, list)
    }
    const sectionHtml = Array.from(sections.entries()).sort((a,b)=>a[0]-b[0]).map(([idx, seats]) => {
      const byZone: ZoneType[] = ['frontDynamic', 'fixed', 'backDynamic']
      const zoneHtml = byZone.map((zone) => {
        const zSeats = seats.filter((s) => s.zone === zone)
        if (zSeats.length === 0) return ''
        const rows = new Map<number, SeatSlot[]>()
        for (const s of zSeats) { const l = rows.get(s.row) ?? []; l.push(s); rows.set(s.row, l); }
        const rowsHtml = Array.from(rows.entries()).sort((a,b)=>a[0]-b[0]).map(([rowNum, rowSeats]) => {
          rowSeats.sort((a,b)=>a.col-b.col)
          const cells = rowSeats.map((seat) => {
            const st = seat.assignedStudent
            const color = st ? (legend.find(l=>l.batchCode===st.batchCode)?.color ?? '#64748b') : '#f8fafc'
            const style = st ? `background:${color};color:#fff;border:1px solid ${color};` : 'background:#f8fafc;color:#94a3b8;border:1px dashed #cbd5e1;'
            return `<div class="seat" style="${style}">${st ? `<div class="reg">${escapeHtml(st.regNo)}</div><div class="name">${escapeHtml(st.name)}</div>` : '<div class="name">Empty</div>'}</div>`
          }).join('')
          return `<div class="bench"><div class="benchlabel">Row ${rowNum}</div><div class="benchseats">${cells}</div></div>`
        }).join('')
        return `<div class="zone"><div class="zonelabel">${ZONE_LABEL[zone]}</div>${rowsHtml}</div>`
      }).join('')
      return `<div class="section"><div class="sectiontitle">Sitting ${idx}</div>${zoneHtml}</div>`
    }).join('<div class="aisle">AISLE</div>')

    const summaryRows = (room.batchSummaries ?? []).map((b) => `
      <tr><td><span class="dot" style="background:${b.color}"></span>${escapeHtml(b.batchCode)}</td><td>${escapeHtml(b.firstRegNo)} — ${escapeHtml(b.lastRegNo)}</td><td>${b.count}</td></tr>
    `).join('')

    return `
      <div class="page">
        <img class="watermark" src="${universityLogoDataUrl}" alt="" />
        <div class="pageheader">
          <img class="headerlogo" src="${universityLogoDataUrl}" alt="" />
          <div>
            <h1>${escapeHtml(room.roomName)}</h1>
            <div class="meta">Generated: ${escapeHtml(date)} · Seated: ${room.assignedCount} / ${room.totalSeats} seats</div>
          </div>
        </div>
        <div class="front">FRONT — WHITEBOARD / PODIUM</div>
        <div class="room">${sectionHtml}</div>
        <h2>Door-Posting Summary</h2>
        <table class="summary"><thead><tr><th>Batch</th><th>Registration Range</th><th>Count</th></tr></thead><tbody>${summaryRows || '<tr><td colspan="3">No students assigned.</td></tr>'}</tbody></table>
      </div>`
  }).join('')

  return `<!doctype html><html><head><meta charset="UTF-8" />
  <style>
    body{font-family:Arial,sans-serif;color:#0f172a;margin:0;padding:0;}
    .page{position:relative;overflow:hidden;page-break-after:always;padding:20px 24px;}
    .page:last-child{page-break-after:auto;}
    .page > *:not(.watermark){position:relative;z-index:1;}
    .watermark{position:absolute;left:50%;top:50%;width:420px;height:420px;max-width:80%;object-fit:contain;opacity:.08;transform:translate(-50%,-50%);pointer-events:none;z-index:0;}
    .pageheader{display:flex;align-items:center;gap:12px;margin-bottom:12px;}
    .headerlogo{width:44px;height:44px;object-fit:contain;flex:none;}
    h1{margin:0 0 4px;font-size:22px;} .meta{font-size:11px;color:#475569;margin-bottom:0;}
    .front{background:#1e3a8a;color:#fff;text-align:center;padding:8px;border-radius:8px;font-weight:700;margin-bottom:10px;font-size:12px;}
    .room{display:flex;gap:8px;align-items:flex-start;overflow:visible;}
    .section{flex:1;border:1px solid #cbd5e1;border-radius:8px;padding:6px;min-width:120px;}
    .sectiontitle{background:#0369a1;color:#fff;text-align:center;padding:4px;border-radius:6px;font-size:11px;font-weight:700;margin-bottom:6px;}
    .aisle{width:28px;min-width:28px;align-self:stretch;background:#eff6ff;border:1px dashed #93c5fd;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:8px;font-weight:700;color:#1d4ed8;writing-mode:vertical-rl;transform:rotate(180deg);}
    .zone{margin-bottom:6px;} .zonelabel{font-size:8px;color:#475569;text-align:center;margin-bottom:3px;font-weight:700;text-transform:uppercase;}
    .bench{border:1px solid #e2e8f0;border-radius:6px;padding:3px;margin-bottom:4px;background:#fafafa;}
    .benchlabel{font-size:7px;color:#64748b;margin-bottom:2px;}
    .benchseats{display:flex;gap:3px;flex-wrap:wrap;justify-content:center;}
    .seat{min-width:72px;max-width:100px;padding:3px 2px;border-radius:4px;text-align:center;}
    .reg{font-size:7px;font-weight:700;line-height:1.2;word-break:break-word;} .name{font-size:6px;line-height:1.2;word-break:break-word;}
    h2{font-size:13px;margin:14px 0 6px;}
    table.summary{width:100%;border-collapse:collapse;font-size:10px;} .summary th,.summary td{border:1px solid #cbd5e1;padding:5px 6px;text-align:left;} .summary th{background:#f8fafc;}
    .dot{display:inline-block;width:8px;height:8px;border-radius:999px;margin-right:6px;vertical-align:middle;}
  </style></head><body>${pages}</body></html>`
}

export default function StepPlan({ allocation, rooms: _rooms, studentData, onExportError }: Props): React.JSX.Element {
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const roomAllocs = allocation?.roomAllocations ?? []
  const activeId =
    activeRoomId && roomAllocs.some((r) => r.roomId === activeRoomId)
      ? activeRoomId
      : (roomAllocs[0]?.roomId ?? null)
  const active = roomAllocs.find((r) => r.roomId === activeId) ?? null
  const legend = useMemo(() => buildLegend(allocation), [allocation])

  async function handleExport(): Promise<void> {
    if (!allocation) return
    setExporting(true)
    try {
      const html = buildPdfHtml(allocation, legend)
      const res = await window.planApi.exportPdf(html, `seating-plan-${new Date().toISOString().slice(0, 10)}.pdf`)
      if (!res.ok && !res.cancelled) onExportError('PDF export failed.')
    } catch (err) {
      console.error(err)
      onExportError('PDF export failed.')
    } finally {
      setExporting(false)
    }
  }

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
          <h2 className="text-2xl font-semibold text-slate-900">Seating Plan Preview & PDF Export</h2>
          <p className="mt-1 text-sm text-slate-600">
            Review the generated bench-interleaved seating map per room, then export a print-ready PDF.
          </p>
        </div>
        <button
          onClick={() => void handleExport()}
          disabled={exporting || roomAllocs.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:opacity-60"
        >
          <Printer size={16} /> {exporting ? 'Exporting...' : 'Export PDF'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {legend.map((b) => (
              <span key={b.batchCode} className="inline-flex items-center gap-1.5 rounded-full bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700 ring-1 ring-slate-200">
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
