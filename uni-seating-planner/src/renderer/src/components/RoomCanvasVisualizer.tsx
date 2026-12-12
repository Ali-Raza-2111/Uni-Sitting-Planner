import { Fragment, useMemo, useState } from 'react'
import type { Room, RoomSection, RoomStats, SeatSlot, SeatZoneConfig, ZoneType } from '@shared/types/room'
import { generateZoneSeats } from '@shared/utils/seatGenerator'
import { Info } from 'lucide-react'

interface Props {
  room: Room
  stats: RoomStats
  onToggleSeat?: (sectionIndex: number, zone: ZoneType, row: number, col: number) => void
}

const ZONE_META: Record<
  ZoneType,
  { label: string; seat: string; seatHover: string; badge: string; rowBorder: string }
> = {
  fixed: {
    label: 'Fixed',
    seat: 'bg-slate-600 border-slate-700 text-white',
    seatHover: 'hover:bg-slate-700',
    badge: 'bg-slate-100 text-slate-700 ring-slate-200',
    rowBorder: 'border-slate-300 bg-slate-50/80'
  },
  frontDynamic: {
    label: 'Front Dynamic',
    seat: 'bg-emerald-500 border-emerald-600 text-white',
    seatHover: 'hover:bg-emerald-600',
    badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    rowBorder: 'border-emerald-200 bg-emerald-50/50'
  },
  backDynamic: {
    label: 'Back Dynamic',
    seat: 'bg-amber-500 border-amber-600 text-white',
    seatHover: 'hover:bg-amber-600',
    badge: 'bg-amber-50 text-amber-700 ring-amber-200',
    rowBorder: 'border-amber-200 bg-amber-50/50'
  }
}

function groupByRow(seats: SeatSlot[]): Map<number, SeatSlot[]> {
  const map = new Map<number, SeatSlot[]>()
  for (const seat of seats) {
    const list = map.get(seat.row) ?? []
    list.push(seat)
    map.set(seat.row, list)
  }
  for (const [k, list] of map) {
    list.sort((a, b) => a.col - b.col)
    map.set(k, list)
  }
  return new Map([...map.entries()].sort((a, b) => a[0] - b[0]))
}

function ZoneBlock({
  sectionIndex,
  zone,
  config,
  onHover,
  onLeave,
  onToggleSeat
}: {
  sectionIndex: number
  zone: ZoneType
  config: SeatZoneConfig
  onHover: (seat: SeatSlot) => void
  onLeave: () => void
  onToggleSeat?: (sectionIndex: number, zone: ZoneType, row: number, col: number) => void
}): React.JSX.Element | null {
  const seats = useMemo(() => generateZoneSeats(sectionIndex, zone, config), [sectionIndex, zone, config])
  if (!config.enabled || seats.length === 0) return null

  const meta = ZONE_META[zone]
  const rows = groupByRow(seats)
  const aisleSet = new Set(config.internalAisles || [])

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-center">
        <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ring-1 ${meta.badge}`}>
          {meta.label} · {config.rows}r × {config.columns}c
        </span>
      </div>
      {[...rows.entries()].map(([rowNum, rowSeats]) => (
        <div
          key={`${zone}-${rowNum}`}
          className={`rounded-md border px-1.5 py-1 ${meta.rowBorder}`}
        >
          <div className="mb-1 flex items-center justify-between gap-2 px-0.5">
            <span className="text-[9px] font-medium text-slate-500">Row {rowNum}</span>
            <span className="text-[9px] text-slate-400">Bench {rowSeats[0]?.benchId}</span>
          </div>
          <div className="flex items-center justify-center gap-1">
            {rowSeats.map((seat, idx) => (
              <Fragment key={seat.seatId}>
                <button
                  type="button"
                  onClick={() => onToggleSeat?.(sectionIndex, zone, seat.row, seat.col)}
                  onMouseEnter={() => onHover(seat)}
                  onMouseLeave={onLeave}
                  onFocus={() => onHover(seat)}
                  onBlur={onLeave}
                  title={
                    seat.blocked
                      ? `${seat.seatId}\nBlocked (click to unblock)`
                      : `${seat.seatId}\nBench: ${seat.benchId}${onToggleSeat ? '\nClick to block this seat' : ''}`
                  }
                  className={`flex h-8 min-w-8 items-center justify-center rounded border px-1 text-[9px] font-semibold shadow-sm transition ${
                    seat.blocked
                      ? 'border-rose-300 bg-rose-50 text-rose-600 hover:bg-rose-100'
                      : `${meta.seat} ${meta.seatHover}`
                  } ${onToggleSeat ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  {seat.blocked ? '✕' : `C${seat.col}`}
                </button>
                {aisleSet.has(seat.col) && idx < rowSeats.length - 1 && (
                  <div
                    className="mx-0.5 h-7 w-3 shrink-0 rounded-sm bg-sky-100 ring-1 ring-inset ring-sky-200"
                    title="Internal sub-aisle"
                  />
                )}
              </Fragment>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function SectionColumn({
  section,
  onHover,
  onLeave,
  onToggleSeat
}: {
  section: RoomSection
  onHover: (seat: SeatSlot) => void
  onLeave: () => void
  onToggleSeat?: (sectionIndex: number, zone: ZoneType, row: number, col: number) => void
}): React.JSX.Element {
  const hasFront = section.frontDynamic.enabled && section.frontDynamic.rows > 0 && section.frontDynamic.columns > 0
  const hasBack = section.backDynamic.enabled && section.backDynamic.rows > 0 && section.backDynamic.columns > 0

  return (
    <div className="min-w-[180px] flex-1 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
      <div className="mb-2 rounded-lg bg-sky-700 px-2 py-1.5 text-center">
        <p className="text-xs font-semibold text-white">{section.label}</p>
        <p className="text-[10px] text-sky-100">Section {section.sectionIndex}</p>
      </div>

      <div className="space-y-3">
        <ZoneBlock
          sectionIndex={section.sectionIndex}
          zone="frontDynamic"
          config={section.frontDynamic}
          onHover={onHover}
          onLeave={onLeave}
          onToggleSeat={onToggleSeat}
        />

        {hasFront && <div className="border-t border-dashed border-slate-200" />}

        <ZoneBlock
          sectionIndex={section.sectionIndex}
          zone="fixed"
          config={section.fixed}
          onHover={onHover}
          onLeave={onLeave}
          onToggleSeat={onToggleSeat}
        />

        {hasBack && <div className="border-t border-dashed border-slate-200" />}

        <ZoneBlock
          sectionIndex={section.sectionIndex}
          zone="backDynamic"
          config={section.backDynamic}
          onHover={onHover}
          onLeave={onLeave}
          onToggleSeat={onToggleSeat}
        />
      </div>
    </div>
  )
}

function Aisle({ index }: { index: number }): React.JSX.Element {
  return (
    <div className="flex w-14 min-w-14 flex-col items-center justify-center self-stretch rounded-xl border border-sky-100 bg-sky-50/60 px-1 py-3">
      <div className="h-full w-full rounded-lg border border-dashed border-sky-200 bg-[repeating-linear-gradient(180deg,transparent,transparent_10px,rgba(186,230,253,0.45)_10px,rgba(186,230,253,0.45)_20px)]" />
      <div className="mt-2 rotate-180 text-center [writing-mode:vertical-rl]">
        <span className="text-[10px] font-semibold tracking-wider text-sky-700">AISLE {index}</span>
      </div>
      <div className="mt-2 h-full w-full rounded-lg border border-dashed border-sky-200 bg-[repeating-linear-gradient(180deg,transparent,transparent_10px,rgba(186,230,253,0.45)_10px,rgba(186,230,253,0.45)_20px)]" />
    </div>
  )
}

export default function RoomCanvasVisualizer({ room, stats, onToggleSeat }: Props): React.JSX.Element {
  const [hovered, setHovered] = useState<SeatSlot | null>(null)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-slate-200 p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Live 2D Room Preview</h2>
            <p className="text-xs text-slate-500">
              Top-down layout for <span className="font-medium text-slate-700">{room.name || 'Untitled Room'}</span>. Hover a seat to see its ID.
              {onToggleSeat ? ' Click a seat to block/unblock it (blocked seats won’t be assigned).' : ''}
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-right ring-1 ring-slate-200">
            <p className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Total capacity</p>
            <p className="text-xl font-bold text-slate-900">{stats.totalCapacity}</p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-600" /> Fixed: {stats.fixedCount}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Front dynamic: {stats.frontDynamicCount}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700 ring-1 ring-amber-200">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Back dynamic: {stats.backDynamicCount}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-700 ring-1 ring-sky-200">
            Benches: {stats.totalBenches}
          </span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-slate-50/50 p-4">
        <div className="mx-auto max-w-full">
          <div className="mb-3 rounded-xl border border-slate-200 bg-blue-900 px-4 py-3 text-center shadow-sm">
            <p className="text-sm font-bold tracking-wide text-white">FRONT — WHITEBOARD / PODIUM</p>
            <p className="mt-0.5 text-[10px] text-blue-100">Front of room (students face this direction)</p>
          </div>

          <div className="overflow-x-auto pb-2">
            <div className="flex min-w-max items-stretch gap-3">
              {room.sections.map((section, idx) => (
                <Fragment key={section.id}>
                  <SectionColumn
                    section={section}
                    onHover={setHovered}
                    onLeave={() => setHovered(null)}
                    onToggleSeat={onToggleSeat}
                  />
                  {idx < room.sections.length - 1 && <Aisle index={idx + 1} />}
                </Fragment>
              ))}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-center">
            <div className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[10px] font-medium text-slate-500">
              BACK OF ROOM / ENTRY SIDE
            </div>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-200 bg-white px-4 py-3">
        <div className="flex min-h-[42px] items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Info size={14} className="text-slate-400" />
            {hovered ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Seat ID: <span className="font-mono font-semibold text-slate-900">{hovered.seatId}</span>
                </span>
                <span>
                  Bench ID: <span className="font-mono font-semibold text-slate-900">{hovered.benchId}</span>
                </span>
                <span>
                  Zone: <span className="font-medium text-slate-800">{ZONE_META[hovered.zone].label}</span>
                </span>
                <span>
                  Position: <span className="font-medium text-slate-800">Row {hovered.row}, Col {hovered.col}</span>
                </span>
              </div>
            ) : (
              <span>Hover a seat to see its deterministic ID and bench group (used by Phase 2 allocation).</span>
            )}
          </div>
          <div className="text-[10px] text-slate-400">
            ID format: S{'{section}'}-{'{ZONE}'}-R{'{row}'}-C{'{col}'}
          </div>
        </div>
      </div>
    </div>
  )
}
