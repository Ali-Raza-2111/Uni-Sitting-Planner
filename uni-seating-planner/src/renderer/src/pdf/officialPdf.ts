import type { RoomSeating, SeatAssignment, SlotAllocation } from '@shared/types/phase2'
import type { RoomSection, ZoneType } from '@shared/types/room'
import { formatLongDate, formatShortDate } from '@shared/utils/phase2'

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
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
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
  return `Students of ${escapeHtml(list)} Semesters are directed to sit in ${escapeHtml(
    room.roomName
  )} according to the given seating plan.`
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
    seats
      .filter((seat) => seat.student)
      .map((seat) => seat.student?.classLabel ?? '')
  )
  const columns = Math.max(1, Math.floor(config.columns))
  const rows = Math.max(1, Math.floor(config.rows))
  const byId = new Map(seats.map((seat) => [seat.seatId, seat]))

  const widths = Array.from({ length: columns })
    .map(() => `<col style="width:${(90 / columns).toFixed(2)}%"><col style="width:${(
      10 / columns
    ).toFixed(2)}%">`)
    .join('')

  const body: string[] = []
  for (let row = 1; row <= rows; row++) {
    const labelsRow: string[] = []
    const regsRow: string[] = []
    for (let col = 1; col <= columns; col++) {
      labelsRow.push('<td class="onchair">On-Chair</td><td class="spacer"></td>')
      const seat = byId.get(`S${section.sectionIndex}-${
        zone === 'frontDynamic' ? 'FRONT' : 'BACK'
      }-R${row}-C${col}`)
      regsRow.push(`<td class="seat">${seatText(seat, markRepeat)}</td><td class="spacer"></td>`)
    }
    body.push(`<tr>${labelsRow.join('')}</tr><tr>${regsRow.join('')}</tr>`)
  }

  return `<table class="zone-table"><colgroup>${widths}</colgroup>
    <tr><td class="zone-class" colspan="${columns * 2}">${escapeHtml(labels.join(' · '))}</td></tr>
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
            ? `<td class="aisle" rowspan="${rows}">AISLE</td>`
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
      header.push(
        `<th class="${labels.length > 1 ? 'multi' : ''}">${
          labels.length > 0 ? escapeHtml(labels.join(' / ')) : '&nbsp;'
        }</th>`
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
  const counts = room.classCounts
    .map(
      (item) =>
        `<tr><td class="count-label">${escapeHtml(item.classLabel)}</td><td class="count-num">${
          item.count
        }</td></tr>`
    )
    .join('')
  const total = room.classCounts.reduce((sum, item) => sum + item.count, 0)

  return `<table class="footer-table">
    <tr>
      <td class="footer-left">
        <div class="footer-line"><span class="footer-key">Date:-</span> ${formatShortDate(
          allocation.examDate
        )}</div>
        <div class="footer-line"><span class="footer-key">Time:-</span> ${escapeHtml(
          allocation.timeSlot
        )}</div>
        <table class="count-table">
          ${counts}
          <tr class="total-row"><td class="count-label">Total</td><td class="count-num">${total}</td></tr>
        </table>
      </td>
      <td class="footer-right">
        <div class="footer-line">No.of Answer Books provided: <span class="fill-line"></span></div>
        <div class="footer-line">No.of Answer Books unused: <span class="fill-line"></span></div>
        <div class="footer-line">Sr. No. of unused Answer Books: <span class="fill-line"></span></div>
        <div class="footer-line footer-invigilator">Invigilator Name: <span class="fill-line short"></span> <span class="footer-key">Signature:</span> <span class="fill-line short"></span></div>
      </td>
    </tr>
  </table>`
}

function scaleFor(room: RoomSeating): number {
  let lines = 4
  for (const section of room.room.sections ?? []) {
    if (section.fixed?.enabled) lines += Math.max(0, section.fixed.rows)
    if (section.frontDynamic?.enabled) lines += Math.max(0, section.frontDynamic.rows) * 2 + 1
    if (section.backDynamic?.enabled) lines += Math.max(0, section.backDynamic.rows) * 2 + 1
  }
  if (lines <= 30) return 1
  return Math.max(0.52, 30 / lines)
}

function roomPage(
  room: RoomSeating,
  allocation: SlotAllocation,
  options: OfficialPdfOptions
): string {
  if (room.assignedCount === 0) return ''
  const markRepeat = options.markRepeat === true
  const zoom = scaleFor(room)
  const front = (room.room.sections ?? [])
    .map((section) => dynamicZone(room, section, 'frontDynamic', markRepeat))
    .join('')
  const back = (room.room.sections ?? [])
    .map((section) => dynamicZone(room, section, 'backDynamic', markRepeat))
    .join('')

  return `<section class="page" style="zoom:${zoom.toFixed(3)}">
    <p class="directive">${directive(room, allocation)}</p>
    <h1 class="title">Seating Plan for ${escapeHtml(room.roomName)} (${formatLongDate(
      allocation.examDate
    )})</h1>
    <p class="front">Front</p>
    ${front}
    ${fixedGrid(room, markRepeat)}
    ${back}
    ${footer(room, allocation)}
  </section>`
}

const STYLES = `
@page { size: A4 landscape; margin: 10mm 10mm 8mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #ffffff; color: #000000; font-family: Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 100%; page-break-after: always; break-after: page; }
.page:last-child { page-break-after: auto; break-after: auto; }
.directive { margin: 0 0 2.4mm; text-align: center; font-size: 10.5pt; line-height: 1.25; color: #000; }
.title { margin: 0 0 2mm; text-align: center; font-size: 13pt; font-weight: 700; text-decoration: underline; color: #000; }
.front { margin: 1.2mm 0 1mm; text-align: center; font-size: 12pt; font-weight: 700; text-decoration: underline; color: #000; }
.zone-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0 0 1.6mm; }
.zone-table td { height: 4.6mm; padding: 0; vertical-align: middle; text-align: center; }
.zone-table td.zone-class { height: 4.6mm; border: 0.7pt solid #000; text-align: center; font-family: Arial, Helvetica, sans-serif; font-size: 10pt; font-weight: 700; text-decoration: underline; background: #d9d9d9; }
.zone-table td.onchair { font-family: Arial, Helvetica, sans-serif; font-size: 7.2pt; font-weight: 700; text-decoration: underline; border: none; }
.zone-table td.seat { border: 0.7pt solid #000; font-family: 'Times New Roman', Times, serif; font-size: 9pt; white-space: nowrap; }
.zone-table td.spacer { border: none; }
.fixed-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0.6mm 0 1.6mm; }
.fixed-table th, .fixed-table td { border: 0.7pt solid #000; height: 4.9mm; padding: 0 0.5mm; text-align: center; vertical-align: middle; color: #000; }
.fixed-table th { font-family: Arial, Helvetica, sans-serif; font-size: 8pt; font-weight: 700; line-height: 1.05; background: #d9d9d9; }
.fixed-table th.multi { font-size: 6.6pt; }
.fixed-table td { font-family: 'Times New Roman', Times, serif; font-size: 7.2pt; white-space: nowrap; }
.fixed-table th.aisle { width: 5%; padding: 0; }
.fixed-table td.aisle { width: 5%; padding: 0; font-family: Arial, Helvetica, sans-serif; font-size: 8.5pt; font-weight: 700; writing-mode: vertical-rl; text-orientation: mixed; }
.footer-table { width: 100%; border-collapse: collapse; margin-top: 3mm; }
.footer-table > tbody > tr > td { vertical-align: top; padding: 0; }
.footer-left { width: 46%; font-size: 10pt; }
.footer-right { width: 54%; font-size: 9.4pt; padding-left: 5mm !important; }
.footer-line { margin: 0 0 2.6mm; line-height: 1.25; white-space: nowrap; }
.footer-key { font-weight: 700; }
.fill-line { display: inline-block; min-width: 42mm; border-bottom: 0.7pt solid #000; height: 3.4mm; vertical-align: bottom; }
.fill-line.short { min-width: 28mm; }
.count-table { border-collapse: collapse; margin-top: 1mm; min-width: 58mm; }
.count-table td { padding: 0.5mm 3mm 0.5mm 0; font-size: 9.6pt; }
.count-label { text-align: left; }
.count-num { text-align: left; width: 14mm; }
.total-row td { font-weight: 700; }
.footer-invigilator { margin-top: 1mm; }
sup { font-size: 6pt; }
`

export function buildOfficialPdfHtml(
  allocations: SlotAllocation[],
  options: OfficialPdfOptions = {}
): string {
  const pages = allocations
    .flatMap((allocation) =>
      allocation.rooms.map((room) => roomPage(room, allocation, options))
    )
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
