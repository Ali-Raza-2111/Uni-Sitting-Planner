import { Fragment, useMemo } from 'react'
import type { RoomSeating, SeatAssignment } from '@shared/types/phase2'
import type { RoomSection, ZoneType } from '@shared/types/room'

interface Props {
  room: RoomSeating
  highlightRegNo: string | null
  onRegenerateColumn?: (sectionIndex: number, zone: ZoneType, col: number) => void
  canRegenerate?: boolean
  onToggleSeatActive?: (seatId: string, nextActive: boolean) => void
  canToggleSeats?: boolean
}

type DynZone = Extract<ZoneType, 'frontDynamic' | 'backDynamic'>

interface ZonePlan {
  rows: number
  cols: number
  byGrid: Map<number, number>
}

interface SectionPlan {
  section: RoomSection
  index: number
  grid: number
  fixedCols: number
  fixedRows: number
  front: ZonePlan
  back: ZonePlan
}

type GridColumn = { aisle: true } | { aisle: false; plan: SectionPlan; col: number }

function seatId(sectionIndex: number, zone: ZoneType, row: number, col: number): string {
  const tag = zone === 'frontDynamic' ? 'FRONT' : zone === 'backDynamic' ? 'BACK' : 'FIXED'
  return `S${sectionIndex}-${tag}-R${row}-C${col}`
}

// Same column placement as the official PDF so on-screen seats match the room plan.
function dynamicPosition(count: number, grid: number, j: number): number {
  if (count <= 1) return Math.floor((grid - 1) / 2)
  return Math.round((j * (grid - 1)) / (count - 1))
}

function zoneSize(
  room: RoomSeating,
  section: RoomSection,
  zone: DynZone
): { rows: number; cols: number } {
  const config = section[zone]
  if (!config?.enabled) return { rows: 0, cols: 0 }
  const hasStudents = room.seats.some(
    (seat) => seat.sectionIndex === section.sectionIndex && seat.zone === zone && seat.student
  )
  if (!hasStudents) return { rows: 0, cols: 0 }
  return {
    rows: Math.max(1, Math.floor(config.rows)),
    cols: Math.max(1, Math.floor(config.columns))
  }
}

function placeZone(size: { rows: number; cols: number }, grid: number): ZonePlan {
  const byGrid = new Map<number, number>()
  for (let j = 0; j < size.cols; j++) byGrid.set(dynamicPosition(size.cols, grid, j), j + 1)
  return { rows: size.rows, cols: size.cols, byGrid }
}

function planRoom(room: RoomSeating): SectionPlan[] {
  const plans: SectionPlan[] = []
  const sections = [...(room.room.sections ?? [])].sort(
    (a, b) => a.sectionIndex - b.sectionIndex
  )
  for (const section of sections) {
    const fixedOn =
      section.fixed?.enabled && section.fixed.columns > 0 && section.fixed.rows > 0
    const fixedCols = fixedOn ? Math.floor(section.fixed.columns) : 0
    const fixedRows = fixedOn ? Math.floor(section.fixed.rows) : 0
    const frontSize = zoneSize(room, section, 'frontDynamic')
    const backSize = zoneSize(room, section, 'backDynamic')
    const grid = Math.max(fixedCols, frontSize.cols, backSize.cols)
    if (grid === 0) continue
    plans.push({
      section,
      index: section.sectionIndex,
      grid,
      fixedCols,
      fixedRows,
      front: placeZone(frontSize, grid),
      back: placeZone(backSize, grid)
    })
  }
  return plans
}

function buildGridColumns(plans: SectionPlan[]): GridColumn[] {
  const columns: GridColumn[] = []
  plans.forEach((plan, i) => {
    if (i > 0) columns.push({ aisle: true })
    for (let col = 0; col < plan.grid; col++) {
      columns.push({ aisle: false, plan, col })
    }
  })
  return columns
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

const EMPTY_CELL = 'h-9 min-w-[86px] border-0 bg-transparent p-0'
const HEADER_EMPTY_CELL = 'min-w-[86px] border-0 bg-transparent p-0'
const EMPTY_AISLE = 'w-5 min-w-[20px] border-x border-slate-200 bg-slate-50 p-0'
const HEADER_AISLE = 'w-5 min-w-[20px] border-0 bg-transparent p-0'
const REGEN_BUTTON =
  'rounded px-1 text-[10px] font-medium text-slate-500 hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-40'

export default function SeatingRoomView({
  room,
  highlightRegNo,
  onRegenerateColumn,
  canRegenerate,
  onToggleSeatActive,
  canToggleSeats
}: Props): React.JSX.Element | null {
  const byId = useMemo(() => new Map(room.seats.map((seat) => [seat.seatId, seat])), [room.seats])
  const plans = useMemo(() => planRoom(room), [room])
  const columns = useMemo(() => buildGridColumns(plans), [plans])

  if (plans.length === 0) return null

  const maxFront = Math.max(0, ...plans.map((plan) => plan.front.rows))
  const maxFixed = Math.max(0, ...plans.map((plan) => plan.fixedRows))
  const maxBack = Math.max(0, ...plans.map((plan) => plan.back.rows))

  function hasStudentsInColumn(
    sectionIndex: number,
    zone: ZoneType,
    rows: number,
    col: number
  ): boolean {
    return Array.from({ length: rows }, (_, rowIndex) =>
      byId.get(seatId(sectionIndex, zone, rowIndex + 1, col))
    ).some((seat) => seat?.student)
  }

  function toggleProps(seat: SeatAssignment | undefined): (() => void) | undefined {
    if (!seat?.student || !onToggleSeatActive || !canToggleSeats) return undefined
    return () => onToggleSeatActive(seat.seatId, seat.active === false)
  }

  function regenerateButton(
    sectionIndex: number,
    zone: ZoneType,
    col: number,
    colHasStudents: boolean
  ): React.JSX.Element | null {
    if (!onRegenerateColumn) return null
    return (
      <button
        type="button"
        disabled={!canRegenerate || !colHasStudents}
        onClick={() => onRegenerateColumn(sectionIndex, zone, col)}
        className={REGEN_BUTTON}
        title="Regenerate this column"
      >
        ↻
      </button>
    )
  }

  function fixedColumnLabels(sectionIndex: number, col: number): string[] {
    const set = new Set<string>()
    for (const seat of room.seats) {
      if (
        seat.sectionIndex === sectionIndex &&
        seat.zone === 'fixed' &&
        seat.col === col &&
        seat.student
      ) {
        set.add(seat.student.classLabel)
      }
    }
    return [...set]
  }

  function renderDynamicHeaderRow(zone: DynZone): React.JSX.Element {
    const label = zone === 'frontDynamic' ? 'Front On-Chair' : 'Back On-Chair'
    return (
      <tr>
        {columns.map((column, columnIndex) => {
          if (column.aisle) {
            return <th key={`${zone}-header-aisle-${columnIndex}`} className={HEADER_AISLE} />
          }
          const { plan, col } = column
          const zonePlan = zone === 'frontDynamic' ? plan.front : plan.back
          const dynCol = zonePlan.byGrid.get(col)
          if (dynCol === undefined || zonePlan.rows === 0) {
            return (
              <th
                key={`${zone}-header-empty-${plan.index}-${col}`}
                className={HEADER_EMPTY_CELL}
              />
            )
          }
          return (
            <th
              key={`${zone}-header-${plan.index}-${col}`}
              scope="col"
              className="border border-slate-200 bg-slate-50 px-1 py-0.5 text-[11px] font-semibold leading-tight text-slate-600"
            >
              <div className="flex flex-col items-center gap-0.5">
                <span>{label}</span>
                {regenerateButton(
                  plan.index,
                  zone,
                  dynCol,
                  hasStudentsInColumn(plan.index, zone, zonePlan.rows, dynCol)
                )}
              </div>
            </th>
          )
        })}
      </tr>
    )
  }

  function renderDynamicRows(
    zone: DynZone,
    maxRows: number,
    seatClass: string
  ): React.JSX.Element[] {
    return Array.from({ length: maxRows }, (_, rowIndex) => {
      const rowNumber = rowIndex + 1
      return (
        <tr key={`${zone}-row-${rowNumber}`}>
          {columns.map((column, columnIndex) => {
            if (column.aisle) {
              return <td key={`${zone}-aisle-${rowNumber}-${columnIndex}`} className={EMPTY_AISLE} />
            }
            const { plan, col } = column
            const zonePlan = zone === 'frontDynamic' ? plan.front : plan.back
            const dynCol = zonePlan.byGrid.get(col)
            if (dynCol === undefined || rowNumber > zonePlan.rows) {
              return (
                <td key={`${zone}-empty-${rowNumber}-${plan.index}-${col}`} className={EMPTY_CELL} />
              )
            }
            const seat = byId.get(seatId(plan.index, zone, rowNumber, dynCol))
            const highlight = !!highlightRegNo && seat?.student?.regNo === highlightRegNo
            return (
              <SeatCell
                key={`${zone}-${rowNumber}-${plan.index}-${col}`}
                seat={seat}
                highlight={highlight}
                className={seatClass}
                onToggleActive={toggleProps(seat)}
              />
            )
          })}
        </tr>
      )
    })
  }

  return (
    <div className="overflow-x-auto">
      <table className="border-collapse">
        <thead>
          <tr>
            {plans.map((plan, index) => (
              <Fragment key={`section-heading-${plan.section.id}`}>
                {index > 0 && <th className={HEADER_AISLE} />}
                <th
                  colSpan={plan.grid}
                  className="border border-slate-200 bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700"
                >
                  {plan.section.label || `Sitting ${plan.index}`}
                </th>
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {maxFront > 0 && (
            <>
              {renderDynamicHeaderRow('frontDynamic')}
              {renderDynamicRows('frontDynamic', maxFront, 'border-emerald-200 bg-emerald-50 text-emerald-900')}
            </>
          )}

          {maxFront > 0 && maxFixed > 0 && (
            <tr aria-hidden="true">
              <td colSpan={columns.length} className="h-2 border-0 bg-transparent p-0" />
            </tr>
          )}

          {maxFixed > 0 && (
            <>
              <tr>
                {columns.map((column, columnIndex) => {
                  if (column.aisle) {
                    return (
                      <td
                        key={`fixed-header-aisle-${columnIndex}`}
                        rowSpan={1 + maxFixed}
                        className="w-5 min-w-[20px] border border-slate-300 bg-slate-100 p-0 text-center align-middle text-[11px] font-semibold text-slate-500"
                      >
                        <span className="inline-block [writing-mode:vertical-rl]">AISLE</span>
                      </td>
                    )
                  }
                  const { plan, col } = column
                  if (plan.fixedRows === 0 || col >= plan.fixedCols) {
                    return (
                      <th
                        key={`fixed-header-empty-${plan.index}-${col}`}
                        className={HEADER_EMPTY_CELL}
                      />
                    )
                  }
                  const labels = fixedColumnLabels(plan.index, col + 1)
                  return (
                    <th
                      key={`fixed-header-${plan.index}-${col}`}
                      scope="col"
                      className="border border-slate-300 bg-slate-50 px-1 py-1 text-[12px] font-semibold leading-tight text-slate-700"
                    >
                      <div className="flex flex-col items-center gap-0.5">
                        <span>{labels.length > 0 ? labels.join(' / ') : '—'}</span>
                        {regenerateButton(
                          plan.index,
                          'fixed',
                          col + 1,
                          hasStudentsInColumn(plan.index, 'fixed', plan.fixedRows, col + 1)
                        )}
                      </div>
                    </th>
                  )
                })}
              </tr>
              {Array.from({ length: maxFixed }, (_, rowIndex) => {
                const rowNumber = rowIndex + 1
                return (
                  <tr key={`fixed-row-${rowNumber}`}>
                    {columns.map((column, columnIndex) => {
                      if (column.aisle) return null
                      const { plan, col } = column
                      if (rowNumber > plan.fixedRows || col >= plan.fixedCols) {
                        return (
                          <td
                            key={`fixed-empty-${rowNumber}-${plan.index}-${col}-${columnIndex}`}
                            className={EMPTY_CELL}
                          />
                        )
                      }
                      const seat = byId.get(seatId(plan.index, 'fixed', rowNumber, col + 1))
                      const highlight =
                        !!highlightRegNo && seat?.student?.regNo === highlightRegNo
                      return (
                        <SeatCell
                          key={`fixed-${rowNumber}-${plan.index}-${col}`}
                          seat={seat}
                          highlight={highlight}
                          className="border-slate-300 bg-slate-50 text-slate-800"
                          onToggleActive={toggleProps(seat)}
                        />
                      )
                    })}
                  </tr>
                )
              })}
            </>
          )}

          {maxBack > 0 && (maxFront > 0 || maxFixed > 0) && (
            <tr aria-hidden="true">
              <td colSpan={columns.length} className="h-2 border-0 bg-transparent p-0" />
            </tr>
          )}

          {maxBack > 0 && (
            <>
              {renderDynamicHeaderRow('backDynamic')}
              {renderDynamicRows('backDynamic', maxBack, 'border-amber-200 bg-amber-50 text-amber-900')}
            </>
          )}
        </tbody>
      </table>
    </div>
  )
}
