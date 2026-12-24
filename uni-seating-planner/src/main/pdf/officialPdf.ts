import { PDFDocument, PDFFont, PDFPage, StandardFonts, degrees, rgb } from 'pdf-lib'
import type { RoomSeating, SeatAssignment, SlotAllocation } from '@shared/types/phase2'
import type { RoomSection } from '@shared/types/room'
import { formatLongDate } from '@shared/utils/phase2'

export interface OfficialPdfOptions {
  markRepeat?: boolean
}

// ---------------------------------------------------------------------------
// Page geometry (US Letter, points). All positions below are fixed coordinates
// measured from the reference form, so nothing is re-flowed by a browser.
// ---------------------------------------------------------------------------
const PAGE_W = 612
const PAGE_H = 792
const LEFT = 36
const CONTENT_W = 540
const RIGHT = LEFT + CONTENT_W
const AISLE_W = CONTENT_W * 0.04

const DIRECTIVE_BASE = 50
const TITLE_BASE = 88
const BODY_START = 114 // top of first On-Chair label row
const BODY_LIMIT = 588 // body must end above this
const DYN_PITCH = 54
const DYN_BOX_OFFSET = 19
const DYN_BOX_H = 18
const FIXED_HEAD_H = 44
const FIXED_ROW_H = 44.5
const GAP_TO_FIXED = 18
const GAP_TO_BACK = 8

const FOOT_DATE_BASE = 612
const FOOT_TIME_BASE = 642
const FOOT_ANSWER_X = 321
const FOOT_ANSWER_BASES = [598, 629, 659]
const COUNT_X = 127
const COUNT_COL1 = 80
const COUNT_COL2 = 90
const COUNT_TOP = 667
const COUNT_TOTAL_H = 15
const SIGN_BASE = 707

const BLACK = rgb(0, 0, 0)
const GRAY = rgb(0.85, 0.85, 0.85)
const BORDER = 0.6

type DynZone = 'frontDynamic' | 'backDynamic'

export interface ZonePlan {
  rows: number
  cols: number
  byGrid: Map<number, number> // grid column (0-based) -> dynamic column (1-based)
}

export interface SectionPlan {
  index: number
  grid: number
  fixedCols: number
  fixedRows: number
  front: ZonePlan
  back: ZonePlan
}

interface Fonts {
  reg: PDFFont
  bold: PDFFont
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
export function uniqueLabels(labels: string[]): string[] {
  return [...new Set(labels.filter(Boolean))]
}

export function joinAnd(labels: string[]): string {
  if (labels.length === 0) return ''
  if (labels.length === 1) return labels[0]
  return `${labels.slice(0, -1).join(', ')} & ${labels[labels.length - 1]}`
}

// Standard PDF fonts only cover Latin-1; replace anything else so drawing never throws.
function safe(text: string): string {
  return String(text ?? '').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?')
}

const Y = (top: number): number => PAGE_H - top

export function roomClasses(room: RoomSeating, allocation: SlotAllocation): string[] {
  const present = new Set(room.classCounts.map((item) => item.classLabel))
  const ordered = allocation.config.classes
    .map((cls) => cls.classLabel)
    .filter((label) => present.has(label))
  const extras = room.classCounts
    .map((item) => item.classLabel)
    .filter((label) => !ordered.includes(label))
  return uniqueLabels([...ordered, ...extras])
}

export function titleRoomName(roomName: string): string {
  return roomName.replace(/^Room\s+No\.?\s*/i, 'Room ')
}

export function seatLabel(seat: SeatAssignment | undefined, markRepeat: boolean): string {
  if (!seat?.student) return ''
  return markRepeat && seat.student.isRepeatAdd ? `${seat.student.regNo}*` : seat.student.regNo
}

function fitSize(font: PDFFont, text: string, maxWidth: number, maxSize: number, minSize = 4): number {
  if (!text) return maxSize
  const unit = font.widthOfTextAtSize(text, 1)
  return Math.max(minSize, Math.min(maxSize, maxWidth / unit))
}

function drawText(
  page: PDFPage,
  text: string,
  x: number,
  baselineTop: number,
  font: PDFFont,
  size: number
): number {
  const t = safe(text)
  page.drawText(t, { x, y: Y(baselineTop), size, font, color: BLACK })
  return font.widthOfTextAtSize(t, size)
}

function drawCentered(
  page: PDFPage,
  text: string,
  cx: number,
  baselineTop: number,
  font: PDFFont,
  size: number,
  underline = false
): void {
  const t = safe(text)
  const w = font.widthOfTextAtSize(t, size)
  const x = cx - w / 2
  page.drawText(t, { x, y: Y(baselineTop), size, font, color: BLACK })
  if (underline) {
    page.drawLine({
      start: { x, y: Y(baselineTop) - 1.4 },
      end: { x: x + w, y: Y(baselineTop) - 1.4 },
      thickness: 0.5,
      color: BLACK
    })
  }
}

function drawBox(
  page: PDFPage,
  x: number,
  top: number,
  w: number,
  h: number,
  fill?: ReturnType<typeof rgb>
): void {
  page.drawRectangle({
    x,
    y: Y(top + h),
    width: w,
    height: h,
    borderWidth: BORDER,
    borderColor: BLACK,
    color: fill
  })
}

function drawLineTo(page: PDFPage, x1: number, x2: number, baselineTop: number): void {
  page.drawLine({
    start: { x: x1, y: Y(baselineTop) - 1.5 },
    end: { x: x2, y: Y(baselineTop) - 1.5 },
    thickness: 0.5,
    color: BLACK
  })
}

// ---------------------------------------------------------------------------
// Planning: every section has a column grid; front/back dynamic boxes are
// placed on that same grid so they line up with the fixed seat columns.
// ---------------------------------------------------------------------------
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

export function planSections(room: RoomSeating): SectionPlan[] {
  const plans: SectionPlan[] = []
  for (const section of room.room.sections ?? []) {
    const fixedOn = section.fixed?.enabled && section.fixed.columns > 0 && section.fixed.rows > 0
    const fixedCols = fixedOn ? Math.floor(section.fixed.columns) : 0
    const fixedRows = fixedOn ? Math.floor(section.fixed.rows) : 0
    const front = zoneSize(room, section, 'frontDynamic')
    const back = zoneSize(room, section, 'backDynamic')
    const grid = Math.max(fixedCols, front.cols, back.cols)
    if (grid === 0) continue
    plans.push({
      index: section.sectionIndex,
      grid,
      fixedCols,
      fixedRows,
      front: placeZone(front, grid),
      back: placeZone(back, grid)
    })
  }
  return plans
}

interface Column {
  aisle: boolean
  x: number
  w: number
  plan?: SectionPlan
  col: number
}

function buildColumns(plans: SectionPlan[]): Column[] {
  const seatCols = plans.reduce((sum, p) => sum + p.grid, 0)
  const aisles = Math.max(0, plans.length - 1)
  const seatW = (CONTENT_W - aisles * AISLE_W) / Math.max(1, seatCols)
  const cols: Column[] = []
  let x = LEFT
  plans.forEach((plan, i) => {
    if (i > 0) {
      cols.push({ aisle: true, x, w: AISLE_W, col: -1 })
      x += AISLE_W
    }
    for (let c = 0; c < plan.grid; c++) {
      cols.push({ aisle: false, x, w: seatW, plan, col: c })
      x += seatW
    }
  })
  return cols
}

// ---------------------------------------------------------------------------
// Drawing one room page
// ---------------------------------------------------------------------------
function drawDirective(page: PDFPage, fonts: Fonts, room: RoomSeating, allocation: SlotAllocation) {
  const classes = roomClasses(room, allocation)
  const noun = classes.length > 1 ? 'Semesters' : 'Semester'
  const list = classes.length ? `${joinAnd(classes)} ${noun}` : noun
  const parts: { text: string; bold: boolean }[] = [
    { text: 'Students of ', bold: false },
    { text: list, bold: true },
    { text: ' are directed to sit in ', bold: false },
    { text: room.roomName, bold: true },
    { text: ' according to the given seating plan.', bold: false }
  ]
  // word-level wrap, centred
  const size = 11
  const words: { text: string; bold: boolean }[] = []
  for (const p of parts) {
    p.text.split(/(\s+)/).forEach((w) => w && words.push({ text: w, bold: p.bold }))
  }
  const lines: { text: string; bold: boolean }[][] = [[]]
  let width = 0
  for (const w of words) {
    const wd = (w.bold ? fonts.bold : fonts.reg).widthOfTextAtSize(safe(w.text), size)
    if (width + wd > CONTENT_W && lines[lines.length - 1].length) {
      lines.push([])
      width = 0
      if (!w.text.trim()) continue
    }
    lines[lines.length - 1].push(w)
    width += wd
  }
  lines.forEach((line, li) => {
    const total = line.reduce(
      (s, w) => s + (w.bold ? fonts.bold : fonts.reg).widthOfTextAtSize(safe(w.text), size),
      0
    )
    let x = LEFT + (CONTENT_W - total) / 2
    for (const w of line) {
      x += drawText(page, w.text, x, DIRECTIVE_BASE + li * 13, w.bold ? fonts.bold : fonts.reg, size)
    }
  })
}

function drawBody(page: PDFPage, fonts: Fonts, room: RoomSeating, markRepeat: boolean) {
  const plans = planSections(room)
  if (plans.length === 0) return
  const cols = buildColumns(plans)
  const byId = new Map(room.seats.map((seat) => [seat.seatId, seat]))

  const front = Math.max(0, ...plans.map((p) => p.front.rows))
  const back = Math.max(0, ...plans.map((p) => p.back.rows))
  const fixed = Math.max(0, ...plans.map((p) => p.fixedRows))

  const dynH = (n: number) => (n > 0 ? (n - 1) * DYN_PITCH + DYN_BOX_OFFSET + DYN_BOX_H : 0)
  const fixedH = fixed > 0 ? FIXED_HEAD_H + fixed * FIXED_ROW_H : 0
  const natural =
    dynH(front) +
    (front > 0 && fixed > 0 ? GAP_TO_FIXED : 0) +
    fixedH +
    (back > 0 ? (fixed > 0 || front > 0 ? GAP_TO_BACK : 0) + dynH(back) : 0)
  const k = natural > 0 ? Math.min(1, (BODY_LIMIT - BODY_START) / natural) : 1

  const pitch = DYN_PITCH * k
  const boxOff = DYN_BOX_OFFSET * k
  const boxH = DYN_BOX_H * k
  const headH = FIXED_HEAD_H * k
  const rowH = FIXED_ROW_H * k
  const labelSize = Math.max(5, 8 * k)

  const drawDynamic = (zone: DynZone, startTop: number): number => {
    const key = zone === 'frontDynamic' ? 'front' : 'back'
    const tag = zone === 'frontDynamic' ? 'FRONT' : 'BACK'
    const count = key === 'front' ? front : back
    for (let r = 0; r < count; r++) {
      const top = startTop + r * pitch
      for (const c of cols) {
        if (c.aisle || !c.plan) continue
        const z = c.plan[key]
        const dynCol = z.byGrid.get(c.col)
        if (dynCol === undefined || r + 1 > z.rows) continue
        drawCentered(page, 'On-Chair', c.x + c.w / 2, top + 12 * k, fonts.bold, labelSize, true)
        drawBox(page, c.x, top + boxOff, c.w, boxH)
        const text = seatLabel(byId.get(`S${c.plan.index}-${tag}-R${r + 1}-C${dynCol}`), markRepeat)
        if (text) {
          const size = Math.min(boxH * 0.62, fitSize(fonts.reg, text, c.w - 4, 11))
          drawCentered(page, text, c.x + c.w / 2, top + boxOff + boxH / 2 + size * 0.33, fonts.reg, size)
        }
      }
    }
    return startTop + (count > 0 ? (count - 1) * pitch + boxOff + boxH : 0)
  }

  let y = BODY_START
  if (front > 0) y = drawDynamic('frontDynamic', y) + GAP_TO_FIXED * k
  else y = BODY_START - 9

  if (fixed > 0) {
    const headTop = y
    for (const c of cols) {
      if (c.aisle || !c.plan || c.col >= c.plan.fixedCols) continue
      const labels = uniqueLabels(
        room.seats
          .filter(
            (s) =>
              s.sectionIndex === c.plan!.index && s.zone === 'fixed' && s.col === c.col + 1 && s.student
          )
          .map((s) => s.student?.classLabel ?? '')
      )
      drawBox(page, c.x, headTop, c.w, headH, GRAY)
      const text = labels.join(' / ')
      if (text) {
        const size = Math.min(10, fitSize(fonts.bold, text, c.w - 4, 10))
        drawCentered(page, text, c.x + c.w / 2, headTop + headH / 2 + size * 0.33, fonts.bold, size)
      }
    }
    for (let r = 1; r <= fixed; r++) {
      const top = headTop + headH + (r - 1) * rowH
      for (const c of cols) {
        if (c.aisle || !c.plan || c.col >= c.plan.fixedCols || r > c.plan.fixedRows) continue
        drawBox(page, c.x, top, c.w, rowH)
        const text = seatLabel(byId.get(`S${c.plan.index}-FIXED-R${r}-C${c.col + 1}`), markRepeat)
        if (text) {
          const size = Math.min(rowH * 0.62, fitSize(fonts.reg, text, c.w - 4, 11))
          drawCentered(page, text, c.x + c.w / 2, top + rowH / 2 + size * 0.33, fonts.reg, size)
        }
      }
    }
    // AISLE: vertical text centred over the fixed block
    const blockMid = headTop + (headH + fixed * rowH) / 2
    for (const c of cols) {
      if (!c.aisle) continue
      const size = 10
      const w = fonts.bold.widthOfTextAtSize('AISLE', size)
      page.drawText('AISLE', {
        x: c.x + c.w / 2 + size * 0.33,
        y: Y(blockMid) - w / 2,
        size,
        font: fonts.bold,
        color: BLACK,
        rotate: degrees(90)
      })
    }
    y = headTop + headH + fixed * rowH
  }

  if (back > 0) drawDynamic('backDynamic', y + GAP_TO_BACK * k)
}

function drawFooter(
  page: PDFPage,
  fonts: Fonts,
  room: RoomSeating,
  allocation: SlotAllocation
) {
  // Date / Time
  drawText(page, 'Date:-', 40, FOOT_DATE_BASE, fonts.bold, 10)
  drawText(page, formatLongDate(allocation.examDate), COUNT_X, FOOT_DATE_BASE, fonts.bold, 10)
  drawText(page, 'Time:-', 40, FOOT_TIME_BASE, fonts.bold, 10)
  drawText(page, allocation.timeSlot, COUNT_X, FOOT_TIME_BASE, fonts.bold, 10)

  // Answer-book lines
  const answers = [
    'No.of Answer Books provided',
    'No.of Answer Books unused',
    'Sr. No. of unused Answer Books:'
  ]
  answers.forEach((label, i) => {
    const w = drawText(page, label, FOOT_ANSWER_X, FOOT_ANSWER_BASES[i], fonts.reg, 8)
    drawLineTo(page, FOOT_ANSWER_X + w + 3, RIGHT, FOOT_ANSWER_BASES[i])
  })

  // Class count table
  const counts = room.classCounts
  const total = counts.reduce((sum, item) => sum + item.count, 0)
  const classH = Math.min(30, (68 - COUNT_TOTAL_H) / Math.max(1, counts.length))
  let top = COUNT_TOP
  for (const item of counts) {
    drawBox(page, COUNT_X, top, COUNT_COL1, classH, GRAY)
    drawBox(page, COUNT_X + COUNT_COL1, top, COUNT_COL2, classH, GRAY)
    drawCentered(page, item.classLabel, COUNT_X + COUNT_COL1 / 2, top + classH / 2 + 3, fonts.reg, 9.5)
    drawCentered(
      page,
      String(item.count),
      COUNT_X + COUNT_COL1 + COUNT_COL2 / 2,
      top + classH / 2 + 3,
      fonts.bold,
      9.5
    )
    top += classH
  }
  drawBox(page, COUNT_X, top, COUNT_COL1, COUNT_TOTAL_H)
  drawBox(page, COUNT_X + COUNT_COL1, top, COUNT_COL2, COUNT_TOTAL_H)
  drawCentered(page, 'Total', COUNT_X + COUNT_COL1 / 2, top + 11, fonts.bold, 9.5)
  drawCentered(page, String(total), COUNT_X + COUNT_COL1 + COUNT_COL2 / 2, top + 11, fonts.bold, 9.5)

  // Invigilator / Signature
  const nameW = drawText(page, 'Invigilator Name:', FOOT_ANSWER_X, SIGN_BASE, fonts.bold, 8)
  drawLineTo(page, FOOT_ANSWER_X + nameW + 3, 480, SIGN_BASE)
  const sigX = 489
  const sigW = drawText(page, 'Signature:', sigX, SIGN_BASE, fonts.bold, 8)
  drawLineTo(page, sigX + sigW + 3, RIGHT, SIGN_BASE)
}

function drawRoomPage(
  doc: PDFDocument,
  fonts: Fonts,
  room: RoomSeating,
  allocation: SlotAllocation,
  markRepeat: boolean
) {
  if (room.assignedCount === 0) return
  const page = doc.addPage([PAGE_W, PAGE_H])
  drawDirective(page, fonts, room, allocation)

  const title = `Seating Plan for ${titleRoomName(room.roomName)} (${formatLongDate(allocation.examDate)})`
  drawCentered(page, title, PAGE_W / 2, TITLE_BASE, fonts.bold, 13, true)

  drawBody(page, fonts, room, markRepeat)
  drawFooter(page, fonts, room, allocation)
}

// ---------------------------------------------------------------------------
// Public API — returns the finished PDF bytes (one page per room).
// ---------------------------------------------------------------------------
export async function buildOfficialPdf(
  allocations: SlotAllocation[],
  options: OfficialPdfOptions = {}
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const fonts: Fonts = {
    reg: await doc.embedFont(StandardFonts.TimesRoman),
    bold: await doc.embedFont(StandardFonts.TimesRomanBold)
  }
  const markRepeat = options.markRepeat === true
  for (const allocation of allocations) {
    for (const room of allocation.rooms) drawRoomPage(doc, fonts, room, allocation, markRepeat)
  }
  if (doc.getPageCount() === 0) {
    const page = doc.addPage([PAGE_W, PAGE_H])
    drawCentered(page, 'No seating data.', PAGE_W / 2, DIRECTIVE_BASE, fonts.reg, 11)
  }
  return doc.save()
}

export async function buildSlotPdf(allocations: SlotAllocation[]): Promise<Uint8Array> {
  return buildOfficialPdf(allocations)
}
