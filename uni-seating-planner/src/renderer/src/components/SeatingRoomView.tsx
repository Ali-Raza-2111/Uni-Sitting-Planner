import { Fragment, useMemo } from 'react'
import type { RoomSeating, SeatAssignment } from '@shared/types/phase2'
import type { RoomSection, ZoneType } from '@shared/types/room'
import { fullInternalAisles } from '@shared/utils/seatGenerator'

interface Props {
  room: RoomSeating
  highlightRegNo: string | null
  onRegenerateColumn?: (sectionIndex: number, zone: ZoneType, col: number) => void
  canRegenerate?: boolean
  onToggleSeatActive?: (seatId: string, nextActive: boolean) => void
  canToggleSeats?: boolean
}

const ZONE_LABEL: Record<ZoneType, string> = {
  frontDynamic: 'Front On-Chair',
  fixed: 'Fixed',
  backDynamic: 'Back On-Chair'
}

function seatId(sectionIndex: number, zone: ZoneType, row: number, col: number): string {
  const tag = zone === 'frontDynamic' ? 'FRONT' : zone === 'backDynamic' ? 'BACK' : 'FIXED'
  return `S${sectionIndex}-${tag}-R${row}-C${col}`
}

function SeatCell({
  seat,
  highlight,
  className,
  onToggleActive
}: {
  seat: SeatAssignment | undefined
  highlight: boolean
  className: string
  onToggleActive?: () => void
}): React.JSX.Element {
  const student = seat?.student
  if (seat?.blocked) {
    return (
      <td
        title="Blocked seat"
        className="h-9 min-w-[86px] border border-transparent bg-transparent px-1 text-center align-middle"
      />
    )
  }
  const deactivated = Boolean(student && seat?.active === false)
  const clickable = Boolean(student && onToggleActive)
  return (
    <td
      data-highlight={highlight ? 'true' : undefined}
      data-seat-active={student ? (deactivated ? 'false' : 'true') : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? onToggleActive : undefined}
      onKeyDown={
        clickable
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onToggleActive?.()
              }
            }
          : undefined
      }
      title={
        student
          ? `${student.regNo} — ${student.name} — ${student.classLabel}\n${
              deactivated ? 'Seat deactivated' : 'Seat active'
            }${clickable ? (deactivated ? ' — click to activate' : ' — click to deactivate') : ''}`
          : seat
            ? 'Empty'
            : undefined
      }
      className={`h-9 min-w-[86px] border px-1 text-center align-middle text-[12px] leading-tight ${
        deactivated
          ? 'border-rose-300 bg-rose-50 font-semibold text-rose-600 line-through'
          : student
            ? highlight
              ? 'border-amber-500 bg-amber-200 font-semibold text-amber-950 ring-2 ring-inset ring-amber-500'
              : `${className} font-medium`
            : 'border-slate-200 bg-white text-slate-300'
      }${clickable ? ' cursor-pointer transition hover:ring-2 hover:ring-inset hover:ring-blue-400' : ''}`}
    >
      {student ? student.regNo : '·'}
    </td>
  )
}

function DynamicBlock({
  room,
  section,
  zone,
  highlightRegNo,
  byId,
  onRegenerateColumn,
  canRegenerate,
  onToggleSeatActive,
  canToggleSeats
}: {
  room: RoomSeating
  section: RoomSection
  zone: Extract<ZoneType, 'frontDynamic' | 'backDynamic'>
  highlightRegNo: string | null
  byId: Map<string, SeatAssignment>
  onRegenerateColumn?: (sectionIndex: number, zone: ZoneType, col: number) => void
  canRegenerate?: boolean
  onToggleSeatActive?: (seatId: string, nextActive: boolean) => void
  canToggleSeats?: boolean
}): React.JSX.Element | null {
  const config = section[zone]
  if (!config?.enabled || config.rows <= 0 || config.columns <= 0) return null
  const seats = room.seats.filter(
    (seat) => seat.sectionIndex === section.sectionIndex && seat.zone === zone
  )
  if (!seats.some((seat) => seat.student)) return null

  const labels = [
    ...new Set(
      seats.filter((seat) => seat.student).map((seat) => seat.student?.classLabel ?? '')
    )
  ].filter(Boolean)
  const seatClass =
    zone === 'frontDynamic'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : 'border-amber-200 bg-amber-50 text-amber-900'
  const aisles = new Set(fullInternalAisles(config.columns))
  const hasAisleAfter = (col: number): boolean => col < config.columns && aisles.has(col)

  return (
    <div className="mb-4">
      <div className="mb-1 flex items-center gap-2">
        <span
          className={`rounded px-1.5 py-0.5 text-[12px] font-semibold ring-1 ${
            zone === 'frontDynamic'
              ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
              : 'bg-amber-50 text-amber-700 ring-amber-200'
          }`}
        >
          {ZONE_LABEL[zone]}
        </span>
        <span className="text-xs font-medium text-slate-700">{labels.join(' · ')}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="border-collapse">
          <tbody>
            <tr>
              {Array.from({ length: config.columns }, (_, i) => {
                const colNumber = i + 1
                const colHasStudents = Array.from({ length: config.rows }, (_, rowIndex) =>
                  byId.get(seatId(section.sectionIndex, zone, rowIndex + 1, colNumber))
                ).some((seat) => seat?.student)
                return (
                <Fragment key={`on-${i}`}>
                  <th className="border border-slate-200 bg-slate-50 px-1 py-0.5 text-[12px] font-semibold text-slate-600">
                    <div className="flex flex-col items-center gap-0.5">
                      <span>On-Chair</span>
                      {onRegenerateColumn && (
                        <button
                          type="button"
                          disabled={!canRegenerate || !colHasStudents}
                          onClick={() => onRegenerateColumn(section.sectionIndex, zone, colNumber)}
                          className="rounded px-1 text-[10px] font-medium text-slate-500 hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                          title="Regenerate this column"
                        >
                          ↻
                        </button>
                      )}
                    </div>
                  </th>
                  {hasAisleAfter(colNumber) && (
                    <th
                      className="w-3 min-w-[12px] border-0 bg-transparent p-0"
                      title="Aisle between chairs"
                    />
                  )}
                </Fragment>
              )})}
            </tr>
            {Array.from({ length: config.rows }, (_, rowIndex) => {
              const rowNumber = rowIndex + 1
              const rowSeats = Array.from({ length: config.columns }, (_, colIndex) =>
                byId.get(seatId(section.sectionIndex, zone, rowNumber, colIndex + 1))
              )
              return (
              <tr key={`dyn-${zone}-${rowIndex}`}>
                {rowSeats.map((seat, colIndex) => {
                  const highlight =
                    !!highlightRegNo && seat?.student?.regNo === highlightRegNo
                  return (
                    <Fragment key={`dyn-cell-${rowIndex}-${colIndex}`}>
                      <SeatCell
                        seat={seat}
                        highlight={highlight}
                        className={seatClass}
                        onToggleActive={
                          seat?.student && onToggleSeatActive && canToggleSeats
                            ? () => onToggleSeatActive(seat.seatId, seat.active === false)
                            : undefined
                        }
                      />
                      {hasAisleAfter(colIndex + 1) && (
                        <td
                          className="w-3 min-w-[12px] border-0 bg-transparent p-0"
                          title="Aisle between chairs"
                        />
                      )}
                    </Fragment>
                  )
                })}

              </tr>
            )})}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function SeatingRoomView({
  room,
  highlightRegNo,
  onRegenerateColumn,
  canRegenerate,
  onToggleSeatActive,
  canToggleSeats
}: Props): React.JSX.Element {
  const byId = useMemo(() => new Map(room.seats.map((seat) => [seat.seatId, seat])), [room.seats])
  const sections = useMemo(
    () => [...(room.room.sections ?? [])].sort((a, b) => a.sectionIndex - b.sectionIndex),
    [room.room.sections]
  )
  const fixedSections = sections.filter((section) => section.fixed?.enabled)
  const fixedRows = fixedSections.reduce(
    (max, section) => Math.max(max, Math.max(0, section.fixed.rows)),
    0
  )

  function columnLabels(section: RoomSection, col: number): string[] {
    const set = new Set<string>()
    for (const seat of room.seats) {
      if (
        seat.sectionIndex === section.sectionIndex &&
        seat.zone === 'fixed' &&
        seat.col === col &&
        seat.student
      ) {
        set.add(seat.student.classLabel)
      }
    }
    return [...set]
  }

  return (
    <div className="space-y-3">
      {sections.map((section) => (
        <DynamicBlock
          key={`front-${section.id}`}
          room={room}
          section={section}
          zone="frontDynamic"
          highlightRegNo={highlightRegNo}
          byId={byId}
          onRegenerateColumn={onRegenerateColumn}
          canRegenerate={canRegenerate}
          onToggleSeatActive={onToggleSeatActive}
          canToggleSeats={canToggleSeats}
        />
      ))}

      {fixedSections.length > 0 && fixedRows > 0 && (
        <div>
          <div className="mb-1 flex items-center gap-2">
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[12px] font-semibold text-slate-700 ring-1 ring-slate-200">
              Fixed
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="border-collapse">
              <thead>
                <tr>
                  {fixedSections.map((section, sectionIndex) => (
                    <Fragment key={`head-${section.id}`}>
                      {Array.from({ length: section.fixed.columns }, (_, colIndex) => {
                        const colNumber = colIndex + 1
                        const labels = columnLabels(section, colNumber)
                        const colHasStudents = Array.from({ length: fixedRows }, (_, rowIndex) =>
                          byId.get(seatId(section.sectionIndex, 'fixed', rowIndex + 1, colNumber))
                        ).some((seat) => seat?.student)
                        return (
                          <th
                            key={`head-${section.id}-${colIndex}`}
                            className="border border-slate-300 bg-slate-50 px-1 py-1 text-[12px] font-semibold leading-tight text-slate-700"
                          >
                            <div className="flex flex-col items-center gap-0.5">
                              <span>{labels.length > 0 ? labels.join(' / ') : '—'}</span>
                              {onRegenerateColumn && (
                                <button
                                  type="button"
                                  disabled={!canRegenerate || !colHasStudents}
                                  onClick={() => onRegenerateColumn(section.sectionIndex, 'fixed', colNumber)}
                                  className="rounded px-1 text-[10px] font-medium text-slate-500 hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                                  title="Regenerate this column"
                                >
                                  ↻
                                </button>
                              )}
                            </div>
                          </th>
                        )
                      })}
                      {sectionIndex < fixedSections.length - 1 && (
                        <th
                          key={`aisle-head-${section.id}`}
                          className="w-6 border border-slate-300 bg-slate-100 px-0 py-1 align-middle text-[12px] font-semibold text-slate-500"
                        >
                          <span className="inline-block [writing-mode:vertical-rl]">AISLE</span>
                        </th>
                      )}
                    </Fragment>
                  ))}

                </tr>
              </thead>
              <tbody>
                {Array.from({ length: fixedRows }, (_, rowIndex) => {
                  return (
                  <tr key={`fixed-row-${rowIndex}`}>
                    {fixedSections.map((section, sectionIndex) => (
                      <Fragment key={`fixed-${rowIndex}-${section.id}`}>
                        {Array.from({ length: section.fixed.columns }, (_, colIndex) => {
                          const seat = byId.get(
                            seatId(section.sectionIndex, 'fixed', rowIndex + 1, colIndex + 1)
                          )
                          const highlight =
                            !!highlightRegNo && seat?.student?.regNo === highlightRegNo
                          return (
                            <SeatCell
                              key={`fixed-cell-${rowIndex}-${colIndex}`}
                              seat={seat}
                              highlight={highlight}
                              className="border-slate-300 bg-slate-50 text-slate-800"
                              onToggleActive={
                                seat?.student && onToggleSeatActive && canToggleSeats
                                  ? () => onToggleSeatActive(seat.seatId, seat.active === false)
                                  : undefined
                              }
                            />
                          )
                        })}
                        {sectionIndex < fixedSections.length - 1 && (
                          <td
                            key={`aisle-${rowIndex}-${section.id}`}
                            className="w-6 border border-slate-300 bg-slate-100 text-center text-[11px] text-slate-500"
                          >
                            <span className="inline-block [writing-mode:vertical-rl]">AISLE</span>
                          </td>
                        )}
                      </Fragment>
                    ))}

                  </tr>
                )})}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {sections.map((section) => (
        <DynamicBlock
          key={`back-${section.id}`}
          room={room}
          section={section}
          zone="backDynamic"
          highlightRegNo={highlightRegNo}
          byId={byId}
          onRegenerateColumn={onRegenerateColumn}
          canRegenerate={canRegenerate}
          onToggleSeatActive={onToggleSeatActive}
          canToggleSeats={canToggleSeats}
        />
      ))}
    </div>
  )
}
