import type { RoomSeating, SeatAssignment, SlotAllocation } from '@shared/types/phase2'
import type { RoomSection, ZoneType } from '@shared/types/room'
import { formatLongDate } from '@shared/utils/phase2'

export interface OfficialPdfOptions {
  markRepeat?: boolean
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function uniqueLabels(labels: string[]): string[] {
  return [...new Set(labels.filter(Boolean))]
}

function joinAnd(labels: string[]): string {
  if (labels.length === 0) return ''
  if (labels.length === 1) return labels[0]
  return `${labels.slice(0, -1).join(', ')} & ${labels[labels.length - 1]}`
}

function roomClasses(room: RoomSeating, allocation: SlotAllocation): string[] {
  const present = new Set(room.classCounts.map((item) => item.classLabel))
  const ordered = allocation.config.classes
    .map((cls) => cls.classLabel)
    .filter((label) => present.has(label))
  const extras = room.classCounts
    .map((item) => item.classLabel)
    .filter((label) => !ordered.includes(label))
  return uniqueLabels([...ordered, ...extras])
}

function directive(room: RoomSeating, allocation: SlotAllocation): string {
  const classes = roomClasses(room, allocation)
  const list = joinAnd(classes) || 'Students'
  // Match reference: "Students of   <classes> Semesters are directed to sit in <room> according to the given seating plan."
  return `<span class="dir-normal">Students of </span><span class="dir-bold">&nbsp;&nbsp;${escapeHtml(list)} Semesters </span><span class="dir-normal">are directed to sit in </span><span class="dir-bold">${escapeHtml(room.roomName)}</span><span class="dir-normal"> according to the given seating plan.</span>`
}

function seatText(seat: SeatAssignment | undefined, markRepeat: boolean): string {
  if (!seat?.student) return '&nbsp;'
  const reg = escapeHtml(seat.student.regNo)
  return markRepeat && seat.student.isRepeatAdd ? `${reg}<sup>*</sup>` : reg
}

function dynamicZone(
  room: RoomSeating,
  section: RoomSection,
  zone: Extract<ZoneType, 'frontDynamic' | 'backDynamic'>,
  markRepeat: boolean
): string {
  const config = section[zone]
  if (!config?.enabled) return ''
  const seats = room.seats.filter(
    (seat) => seat.sectionIndex === section.sectionIndex && seat.zone === zone
  )
  if (!seats.some((seat) => seat.student)) return ''

  const labels = uniqueLabels(
    seats.filter((seat) => seat.student).map((seat) => seat.student?.classLabel ?? '')
  )
  const columns = Math.max(1, Math.floor(config.columns))
  const rows = Math.max(1, Math.floor(config.rows))
  const byId = new Map(seats.map((seat) => [seat.seatId, seat]))

  const widths = Array.from({ length: columns })
    .map(
      () =>
        `<col style="width:${(84 / columns).toFixed(2)}%"><col style="width:${(
          16 / columns
        ).toFixed(2)}%">`
    )
    .join('')

  const body: string[] = []
  for (let row = 1; row <= rows; row++) {
    const labelsRow: string[] = []
    const regsRow: string[] = []
    for (let col = 1; col <= columns; col++) {
      labelsRow.push('<td class="onchair">On-Chair</td><td class="spacer"></td>')
      const seat = byId.get(
        `S${section.sectionIndex}-${zone === 'frontDynamic' ? 'FRONT' : 'BACK'}-R${row}-C${col}`
      )
      regsRow.push(`<td class="seat">${seatText(seat, markRepeat)}</td><td class="spacer"></td>`)
    }
    body.push(`<tr>${labelsRow.join('')}</tr><tr>${regsRow.join('')}</tr>`)
  }

  const classLabel = labels.join(' / ')
  return `<table class="zone-table"><colgroup>${widths}</colgroup>
    ${classLabel ? `<tr><td class="zone-class" colspan="${columns * 2}">${escapeHtml(classLabel)}</td></tr>` : ''}
    ${body.join('')}
  </table>`
}

function fixedGrid(room: RoomSeating, markRepeat: boolean): string {
  const sections = (room.room.sections ?? []).filter(
    (section) => section.fixed?.enabled && section.fixed.columns > 0
  )
  if (sections.length === 0) return ''

  const rows = Math.max(...sections.map((section) => Math.max(0, section.fixed.rows)), 0)
  if (rows === 0) return ''
  const byId = new Map(room.seats.map((seat) => [seat.seatId, seat]))

  const bodyRows: string[] = []

  for (let row = 1; row <= rows; row++) {
    const cells: string[] = []
    sections.forEach((section, sectionIndex) => {
      const columns = Math.max(0, section.fixed.columns)
      for (let col = 1; col <= columns; col++) {
        const seat = byId.get(`S${section.sectionIndex}-FIXED-R${row}-C${col}`)
        cells.push(`<td>${seatText(seat, markRepeat)}</td>`)
      }
      if (sectionIndex < sections.length - 1) {
        cells.push(
          row === 1
            ? `<td class="aisle" rowspan="${rows}"><span class="aisle-text">AISLE</span></td>`
            : ''
        )
      }
    })
    bodyRows.push(`<tr>${cells.join('')}</tr>`)
  }

  const header: string[] = []
  sections.forEach((section, sectionIndex) => {
    const columns = Math.max(0, section.fixed.columns)
    for (let col = 1; col <= columns; col++) {
      const labels = uniqueLabels(
        room.seats
          .filter(
            (seat) =>
              seat.sectionIndex === section.sectionIndex &&
              seat.zone === 'fixed' &&
              seat.col === col &&
              seat.student
          )
          .map((seat) => seat.student?.classLabel ?? '')
      )
      const shown = uniqueLabels(labels)
      header.push(
        `<th class="${shown.length > 1 ? 'multi' : ''}">${shown.length > 0 ? escapeHtml(shown.join(' / ')) : '&nbsp;'}</th>`
      )
    }
    if (sectionIndex < sections.length - 1) {
      header.push('<th class="aisle">&nbsp;</th>')
    }
  })

  return `<table class="fixed-table">
    <thead><tr>${header.join('')}</tr></thead>
    <tbody>${bodyRows.join('')}</tbody>
  </table>`
}

function footer(room: RoomSeating, allocation: SlotAllocation): string {
  const total = room.classCounts.reduce((sum, item) => sum + item.count, 0)
  const counts = room.classCounts
    .map(
      (item) =>
        `<span class="count-item"><span class="count-name">${escapeHtml(item.classLabel)}</span><span class="count-num">${item.count}</span></span>`
    )
    .join('')

  return `<div class="footer">
    <div class="footer-top">
      <div class="footer-left">
        <div class="meta-row"><span class="meta-key">Date:-</span><span class="meta-val">${escapeHtml(formatLongDate(allocation.examDate))}</span></div>
        <div class="meta-row"><span class="meta-key">Time:-</span><span class="meta-val">${escapeHtml(allocation.timeSlot)}</span></div>
      </div>
      <div class="footer-answer">
        <div>No.of Answer Books provided __________________</div>
        <div>No.of Answer Books unused ____________________</div>
        <div>Sr. No. of unused Answer Books: ________________________________</div>
      </div>
    </div>
    <div class="count-row">${counts}<span class="count-item total-item"><span class="count-name">Total</span><span class="count-num">${total}</span></span></div>
    <div class="sign-row">
      <span>Invigilator Name: ________________________________________</span>
      <span>Signature: ____________________</span>
    </div>
  </div>`
}

interface PageLayout {
  rowHeight: number
  seatFont: number
  headFont: number
  zoom: number
}

const PAGE_CONTENT_WIDTH_MM = 192
const PAGE_OVERHEAD_MM = 78
const FIXED_HEADER_MM = 6
const DYNAMIC_HEADER_MM = 7
const MIN_ROW_HEIGHT_MM = 3.8
const MAX_ROW_HEIGHT_MM = 18
const CHAR_WIDTH_EM = 0.56
const PT_TO_MM = 0.3528

function seatFontFor(maxRegLength: number, cellWidthMm: number): number {
  const usable = Math.max(2, cellWidthMm - 3)
  return usable / (maxRegLength * CHAR_WIDTH_EM * PT_TO_MM)
}

function layoutFor(room: RoomSeating): PageLayout {
  const sections = room.room.sections ?? []
  let fixedRows = 0
  let fixedColumns = 0
  let fixedTables = 0
  let fixedAisles = 0
  let dynamicRows = 0
  let dynamicTables = 0
  let maxDynamicColumns = 0

  const hasStudents = (sectionIndex: number, zone: 'frontDynamic' | 'backDynamic'): boolean =>
    room.seats.some(
      (seat) => seat.sectionIndex === sectionIndex && seat.zone === zone && seat.student
    )

  for (const section of sections) {
    if (section.fixed?.enabled && section.fixed.columns > 0 && section.fixed.rows > 0) {
      fixedRows = Math.max(fixedRows, section.fixed.rows)
      fixedColumns += section.fixed.columns
      fixedTables = 1
      fixedAisles += 1
    }
    for (const zone of ['frontDynamic', 'backDynamic'] as const) {
      const config = section[zone]
      if (!config?.enabled || config.rows <= 0 || config.columns <= 0) continue
      if (!hasStudents(section.sectionIndex, zone)) continue
      dynamicRows += config.rows
      dynamicTables += 1
      maxDynamicColumns = Math.max(maxDynamicColumns, config.columns)
    }
  }
  fixedAisles = Math.max(0, fixedAisles - 1)

  const rowUnits = fixedRows + dynamicRows * 1.6
  const availableRows =
    246 - PAGE_OVERHEAD_MM - (fixedTables ? FIXED_HEADER_MM : 0) - dynamicTables * DYNAMIC_HEADER_MM
  const rawRowHeight = rowUnits > 0 ? availableRows / rowUnits : MAX_ROW_HEIGHT_MM
  const zoom =
    rawRowHeight < MIN_ROW_HEIGHT_MM ? Math.max(0.4, rawRowHeight / MIN_ROW_HEIGHT_MM) : 1
  const rowHeight = Math.min(MAX_ROW_HEIGHT_MM, Math.max(MIN_ROW_HEIGHT_MM, rawRowHeight))

  const maxRegLength = Math.max(
    10,
    ...room.seats.filter((seat) => seat.student).map((seat) => seat.student?.regNo.length ?? 0)
  )
  let widthLimit = 13
  if (fixedColumns > 0) {
    const tableWidth = PAGE_CONTENT_WIDTH_MM - fixedAisles * (PAGE_CONTENT_WIDTH_MM * 0.05)
    widthLimit = Math.min(widthLimit, seatFontFor(maxRegLength, tableWidth / fixedColumns))
  }
  if (maxDynamicColumns > 0) {
    widthLimit = Math.min(
      widthLimit,
      seatFontFor(maxRegLength, (PAGE_CONTENT_WIDTH_MM * 0.84) / maxDynamicColumns)
    )
  }

  const visualFont = Math.min(widthLimit, rowHeight * 1.7)
  const seatFont = Math.min(13, Math.max(4, visualFont)) / zoom
  const headFont = Math.min(10.5, Math.max(5.5, seatFont * 0.92))
  return { rowHeight, seatFont, headFont, zoom }
}

function roomPage(
  room: RoomSeating,
  allocation: SlotAllocation,
  options: OfficialPdfOptions
): string {
  if (room.assignedCount === 0) return ''
  const markRepeat = options.markRepeat === true
  const layout = layoutFor(room)
  const front = (room.room.sections ?? [])
    .map((section) => dynamicZone(room, section, 'frontDynamic', markRepeat))
    .join('')
  const back = (room.room.sections ?? [])
    .map((section) => dynamicZone(room, section, 'backDynamic', markRepeat))
    .join('')
  const style = [
    `--row-h:${layout.rowHeight.toFixed(2)}mm`,
    `--seat-font:${layout.seatFont.toFixed(2)}pt`,
    `--head-font:${layout.headFont.toFixed(2)}pt`,
    layout.zoom < 1 ? `--zoom:${layout.zoom.toFixed(3)}` : '',
    layout.zoom < 1 ? `zoom:${layout.zoom.toFixed(3)}` : ''
  ]
    .filter(Boolean)
    .join(';')

  return `<section class="page" style="${style}">
    <p class="directive">${directive(room, allocation)}</p>
    <h1 class="title">Seating Plan for ${escapeHtml(room.roomName)}  (${escapeHtml(formatLongDate(allocation.examDate))})</h1>
    <p class="front">Front</p>
    <div class="seating-body">
      ${front}
      ${fixedGrid(room, markRepeat)}
      ${back}
    </div>
    ${footer(room, allocation)}
  </section>`
}

const STYLES = `
@page { size: 8.5in 11in; margin: 11mm 12mm 8mm 12mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: 'Times New Roman', Times, serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { --row-h: 10mm; --seat-font: 9pt; --head-font: 7.5pt; width: calc(100% / var(--zoom, 1)); height: calc(246mm / var(--zoom, 1)); max-height: calc(246mm / var(--zoom, 1)); min-height: calc(246mm / var(--zoom, 1)); page-break-after: always; break-after: page; break-inside: avoid; display: flex; flex-direction: column; padding: 0 2mm; overflow: hidden; }
.page:last-child { page-break-after: auto; break-after: auto; }
.directive { margin: 2mm 0 2mm; text-align: center; font-size: 11pt; line-height: 1.25; color: #000; overflow-wrap: anywhere; }
.dir-normal { font-family: 'Times New Roman', Times, serif; font-weight: 700; }
.dir-bold { font-family: 'Times New Roman', Times, serif; font-weight: 700; }
.title { margin: 0 0 1.5mm; text-align: center; font-size: 13pt; font-weight: 700; font-family: 'Times New Roman', Times, serif; color: #000; }
.front { margin: 1mm 0 1.5mm; text-align: center; font-size: 13pt; font-weight: 700; font-family: 'Times New Roman', Times, serif; color: #000; }
.seating-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
.zone-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0 0 1.5mm; }
.zone-table td { padding: 0; vertical-align: middle; text-align: center; }
.zone-table td.zone-class { border: none; text-align: center; font-family: 'Times New Roman', Times, serif; font-weight: 700; height: 5mm; font-size: calc(var(--head-font) + 1.2pt); line-height: 1.1; padding-bottom: 0.8mm; }
.zone-table td.onchair { font-family: 'Times New Roman', Times, serif; font-weight: 700; border: none; height: calc(var(--row-h) * 0.5); font-size: calc(var(--seat-font) * 0.72); vertical-align: bottom; padding-bottom: 0.4mm; }
.zone-table td.seat { border: 0.6pt solid #000; font-family: 'Times New Roman', Times, serif; white-space: nowrap; height: var(--row-h); font-size: var(--seat-font); padding: 0 1mm; }
.zone-table td.spacer { border: none; width: 3%; }
.fixed-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 1mm 0 1.5mm; }
.fixed-table th, .fixed-table td { border: 0.6pt solid #000; padding: 0 0.8mm; text-align: center; vertical-align: middle; color: #000; }
.fixed-table th { font-family: 'Times New Roman', Times, serif; font-weight: 700; line-height: 1.15; background: #fff; font-size: calc(var(--head-font) + 1.2pt); overflow-wrap: anywhere; padding-top: 0.8mm; padding-bottom: 0.8mm; }
.fixed-table td { font-family: 'Times New Roman', Times, serif; white-space: nowrap; height: var(--row-h); font-size: var(--seat-font); }
.fixed-table th.aisle { width: 4%; padding: 0; border: none; }
.fixed-table td.aisle { width: 4%; padding: 0; border: none; font-family: 'Times New Roman', Times, serif; font-size: calc(var(--head-font) + 1.5pt); font-weight: 700; }
.aisle-text { display: inline-block; transform: rotate(180deg); writing-mode: vertical-rl; white-space: nowrap; letter-spacing: 0.5px; }
.fixed-table th.multi { font-size: calc(var(--head-font) + 0.3pt); }
.footer { margin-top: auto; padding-top: 0.8mm; font-size: 8pt; line-height: 1.15; break-inside: avoid; }
.footer-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 6mm; margin-bottom: 1mm; }
.footer-left { min-width: 52mm; }
.meta-row { display: flex; gap: 2mm; margin-bottom: 0.5mm; font-size: 9.5pt; }
.meta-key { font-weight: 700; min-width: 10mm; }
.meta-val { font-weight: 400; }
.footer-answer { font-size: 8pt; line-height: 1.7; text-align: left; min-width: 78mm; }
.count-row { display: flex; flex-wrap: wrap; justify-content: center; gap: 1mm 5mm; font-size: 9.5pt; margin: 0.5mm 0 1mm; }
.count-item { white-space: nowrap; }
.count-name { margin-right: 2mm; }
.count-num { font-weight: 700; }
.total-item .count-name { font-weight: 700; }
.sign-row { display: flex; justify-content: space-between; gap: 8mm; font-size: 8pt; margin-top: 0.5mm; white-space: nowrap; }
sup { font-size: 60%; }
`

export function buildOfficialPdfHtml(
  allocations: SlotAllocation[],
  options: OfficialPdfOptions = {}
): string {
  const pages = allocations
    .flatMap((allocation) => allocation.rooms.map((room) => roomPage(room, allocation, options)))
    .filter(Boolean)
    .join('')

  return `<!doctype html><html><head><meta charset="UTF-8" />
  <title>Seating Plan</title>
  <style>${STYLES}</style>
  </head><body>${pages || '<p class="directive">No seating data.</p>'}</body></html>`
}

export function buildSlotPdf(allocations: SlotAllocation[]): string {
  return buildOfficialPdfHtml(allocations)
}
