import {
  AlignmentType, BorderStyle, Document, HeightRule, Packer, Paragraph, ShadingType, Table,
  TableCell, TableRow, TextDirection, TextRun, VerticalAlign, WidthType
} from 'docx'
import { PDFDocument, PDFFont, StandardFonts } from 'pdf-lib'
import type { RoomSeating, SlotAllocation } from '@shared/types/phase2'
import { formatLongDate } from '@shared/utils/phase2'
import {
  joinAnd, planSections, roomClasses, seatLabel, titleRoomName, uniqueLabels,
  type OfficialPdfOptions, type SectionPlan
} from './officialPdf'

// Real Word tables (not a converted PDF): opens and prints correctly in Word.
const FONT = 'Times New Roman'
const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
const LINE = { style: BorderStyle.SINGLE, size: 6, color: '000000' }
const noB = { top: NONE, bottom: NONE, left: NONE, right: NONE }
const boxB = { top: LINE, bottom: LINE, left: LINE, right: LINE }
const TOTAL_W = 10800 // Letter, 0.5in margins
const AISLE_W = 432
const BODY_MAX = 9400 // DXA available for the seat table

interface Col { aisle: boolean; w: number; plan?: SectionPlan; col: number }

function buildCols(plans: SectionPlan[]): Col[] {
  const seatCols = plans.reduce((s, p) => s + p.grid, 0)
  const aisles = Math.max(0, plans.length - 1)
  const seatW = Math.floor((TOTAL_W - aisles * AISLE_W) / Math.max(1, seatCols))
  const cols: Col[] = []
  plans.forEach((plan, i) => {
    if (i > 0) cols.push({ aisle: true, w: AISLE_W, col: -1 })
    for (let c = 0; c < plan.grid; c++) cols.push({ aisle: false, w: seatW, plan, col: c })
  })
  return cols
}

function fit(font: PDFFont, text: string, widthDxa: number, max: number, min = 5): number {
  if (!text) return max
  const unit = font.widthOfTextAtSize(text, 1)
  return Math.max(min, Math.min(max, (widthDxa / 20 - 6) / unit))
}

function para(text: string, o: { size?: number; bold?: boolean; underline?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {}) {
  return new Paragraph({
    alignment: o.align ?? AlignmentType.CENTER,
    spacing: { before: 0, after: 0 },
    // Word sizes are half-points; floor fit-to-width values so text never rounds up past its box.
    children: [new TextRun({ text, font: FONT, size: Math.floor((o.size ?? 10) * 2), bold: o.bold, underline: o.underline ? {} : undefined })]
  })
}

function cell(w: number, o: { text?: string; size?: number; bold?: boolean; underline?: boolean; fill?: string; borders?: typeof boxB; span?: number; rowSpan?: number; dir?: (typeof TextDirection)[keyof typeof TextDirection] } = {}) {
  return new TableCell({
    width: { size: w, type: WidthType.DXA },
    borders: o.borders ?? noB,
    columnSpan: o.span,
    rowSpan: o.rowSpan,
    textDirection: o.dir,
    verticalAlign: VerticalAlign.CENTER,
    shading: o.fill ? { type: ShadingType.CLEAR, fill: o.fill, color: 'auto' } : undefined,
    margins: { top: 0, bottom: 0, left: 60, right: 60 },
    children: [para(o.text ?? '', o)]
  })
}

const row = (cells: TableCell[], h: number) =>
  new TableRow({ height: { value: Math.round(h), rule: HeightRule.EXACT }, cantSplit: true, children: cells })

function bodyTable(room: RoomSeating, markRepeat: boolean, reg: PDFFont, bold: PDFFont): Table | null {
  const plans = planSections(room)
  if (plans.length === 0) return null
  const cols = buildCols(plans)
  const byId = new Map(room.seats.map((s) => [s.seatId, s]))
  const front = Math.max(0, ...plans.map((p) => p.front.rows))
  const back = Math.max(0, ...plans.map((p) => p.back.rows))
  const fixed = Math.max(0, ...plans.map((p) => p.fixedRows))

  const natural = (front + back) * 1000 + (fixed ? 880 + fixed * 890 : 0) + 600
  const k = Math.min(1, BODY_MAX / natural)
  const LABEL = 260 * k, BOX = 380 * k, PAD = 360 * k, HEAD = 880 * k, FROW = 890 * k

  const rows: TableRow[] = []
  const dynamic = (key: 'front' | 'back', tag: 'FRONT' | 'BACK', n: number) => {
    for (let r = 0; r < n; r++) {
      rows.push(row(cols.map((c) => {
        const z = c.plan?.[key]
        return !c.aisle && z && z.byGrid.get(c.col) !== undefined && r + 1 <= z.rows
          ? cell(c.w, { text: 'On-Chair', bold: true, underline: true, size: 8 })
          : cell(c.w)
      }), LABEL))
      rows.push(row(cols.map((c) => {
        const z = c.plan?.[key]
        const dc = !c.aisle && z ? z.byGrid.get(c.col) : undefined
        if (dc === undefined || !z || r + 1 > z.rows) return cell(c.w)
        const text = seatLabel(byId.get(`S${c.plan!.index}-${tag}-R${r + 1}-C${dc}`), markRepeat)
        return cell(c.w, { borders: boxB, text, size: Math.min(BOX / 20 * 0.62, fit(reg, text, c.w, 11)) })
      }), BOX))
      rows.push(row([cell(TOTAL_W, { span: cols.length })], PAD))
    }
  }

  dynamic('front', 'FRONT', front)

  if (fixed > 0) {
    rows.push(row(cols.map((c) => {
      if (c.aisle) return cell(c.w, { rowSpan: fixed + 1, text: 'AISLE', bold: true, size: 10, dir: TextDirection.BOTTOM_TO_TOP_LEFT_TO_RIGHT })
      if (!c.plan || c.col >= c.plan.fixedCols) return cell(c.w)
      const text = uniqueLabels(room.seats
        .filter((s) => s.sectionIndex === c.plan!.index && s.zone === 'fixed' && s.col === c.col + 1 && s.student)
        .map((s) => s.student?.classLabel ?? '')).join(' / ')
      return cell(c.w, { borders: boxB, fill: 'D9D9D9', text, bold: true, size: fit(bold, text, c.w, 10) })
    }), HEAD))
    for (let r = 1; r <= fixed; r++) {
      rows.push(row(cols.filter((c) => !c.aisle).map((c) => {
        if (!c.plan || c.col >= c.plan.fixedCols || r > c.plan.fixedRows) return cell(c.w)
        const text = seatLabel(byId.get(`S${c.plan.index}-FIXED-R${r}-C${c.col + 1}`), markRepeat)
        return cell(c.w, { borders: boxB, text, size: Math.min(FROW / 20 * 0.62, fit(reg, text, c.w, 11)) })
      }), FROW))
    }
    if (back > 0) rows.push(row([cell(TOTAL_W, { span: cols.length })], PAD))
  }

  dynamic('back', 'BACK', back)

  return new Table({
    width: { size: TOTAL_W, type: WidthType.DXA },
    columnWidths: cols.map((c) => c.w),
    borders: { ...noB, insideHorizontal: NONE, insideVertical: NONE },
    rows
  })
}

function footer(room: RoomSeating, allocation: SlotAllocation) {
  const total = room.classCounts.reduce((s, c) => s + c.count, 0)
  const run = (t: string, size: number, bold = false) => new TextRun({ text: t, font: FONT, size: size * 2, bold })
  const line = (kids: TextRun[]) => new Paragraph({ spacing: { after: 120 }, children: kids })
  const top = new Table({
    width: { size: TOTAL_W, type: WidthType.DXA },
    columnWidths: [5000, 5800],
    borders: { ...noB, insideHorizontal: NONE, insideVertical: NONE },
    rows: [new TableRow({ children: [
      new TableCell({ width: { size: 5000, type: WidthType.DXA }, borders: noB, children: [
        line([run('Date:-     ', 10, true), run(formatLongDate(allocation.examDate), 10, true)]),
        line([run('Time:-     ', 10, true), run(allocation.timeSlot, 10, true)])
      ] }),
      new TableCell({ width: { size: 5800, type: WidthType.DXA }, borders: noB, children: [
        line([run('No.of Answer Books provided ______________________', 8)]),
        line([run('No.of Answer Books unused ________________________', 8)]),
        line([run('Sr. No. of unused Answer Books: ____________________________', 8)])
      ] })
    ] })]
  })
  const W1 = 2000, W2 = 1000
  const mk = (label: string, n: string, gray: boolean, b: boolean) => new TableRow({
    height: { value: 400, rule: HeightRule.ATLEAST },
    children: [
      cell(W1, { borders: boxB, fill: gray ? 'D9D9D9' : undefined, text: label, size: 9.5, bold: b }),
      cell(W2, { borders: boxB, fill: gray ? 'D9D9D9' : undefined, text: n, size: 9.5, bold: true })
    ]
  })
  const counts = new Table({
    width: { size: W1 + W2, type: WidthType.DXA },
    columnWidths: [W1, W2],
    rows: [...room.classCounts.map((c) => mk(c.classLabel, String(c.count), true, false)), mk('Total', String(total), false, true)]
  })
  const sign = new Paragraph({ spacing: { before: 200 }, children: [
    run('Invigilator Name: ________________________________________', 8, true),
    run('        Signature: ____________________', 8, true)
  ] })
  const gap = () => new Paragraph({ spacing: { before: 100, after: 0 }, children: [] })
  return [gap(), top, gap(), counts, sign]
}

export async function buildOfficialDocx(
  allocations: SlotAllocation[],
  options: OfficialPdfOptions = {}
): Promise<Buffer> {
  const measure = await PDFDocument.create()
  const reg = await measure.embedFont(StandardFonts.TimesRoman)
  const bold = await measure.embedFont(StandardFonts.TimesRomanBold)
  const markRepeat = options.markRepeat === true

  const sections = allocations.flatMap((allocation) =>
    allocation.rooms.filter((r) => r.assignedCount > 0).map((room) => {
      const classes = roomClasses(room, allocation)
      const noun = classes.length > 1 ? 'Semesters' : 'Semester'
      const list = classes.length ? `${joinAnd(classes)} ${noun}` : noun
      const dir = new Paragraph({
        alignment: AlignmentType.CENTER, spacing: { after: 80 },
        children: [
          new TextRun({ text: 'Students of ', font: FONT, size: 22 }),
          new TextRun({ text: list, font: FONT, size: 22, bold: true }),
          new TextRun({ text: ' are directed to sit in ', font: FONT, size: 22 }),
          new TextRun({ text: room.roomName, font: FONT, size: 22, bold: true }),
          new TextRun({ text: ' according to the given seating plan.', font: FONT, size: 22 })
        ]
      })
      const title = new Paragraph({
        alignment: AlignmentType.CENTER, spacing: { after: 160 },
        children: [new TextRun({ text: `Seating Plan for ${titleRoomName(room.roomName)} (${formatLongDate(allocation.examDate)})`, font: FONT, size: 26, bold: true, underline: {} })]
      })
      const table = bodyTable(room, markRepeat, reg, bold)
      return {
        properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 720, bottom: 720, left: 720, right: 720 } } },
        children: [dir, title, ...(table ? [table] : []), ...footer(room, allocation)]
      }
    })
  )

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT, size: 20 } } } },
    sections: sections.length ? sections : [{ children: [new Paragraph('No seating data.')] }]
  })
  return Packer.toBuffer(doc)
}
