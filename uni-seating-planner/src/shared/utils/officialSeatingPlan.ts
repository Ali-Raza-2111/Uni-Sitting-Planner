import type { RoomSeating, SeatAssignment, SlotAllocation } from '../types/phase2'
import type { RoomSection } from '../types/room'
import { formatLongDate } from './phase2'

/**
 * Layout model for the single-page official seating plan report.
 *
 * The model is deliberately independent from the renderer: the Stimulsoft
 * report module converts these millimetre-based elements into StiText / StiShape
 * components inside the official `.mrt` report format.
 */

export type SeatingPlanTextAlign = 'left' | 'center' | 'right'
export type SeatingPlanVAlign = 'top' | 'middle' | 'bottom'

export interface SeatingPlanTextElement {
  kind: 'text'
  name: string
  x: number
  y: number
  width: number
  height: number
  text: string
  allowHtml: boolean
  fontSize: number
  bold: boolean
  align: SeatingPlanTextAlign
  valign: SeatingPlanVAlign
  /** Border thickness in points (0 = no border). */
  borderWidth: number
  fill: 'white' | 'gray'
  /** Rotation in degrees (0 = horizontal). */
  rotation: number
  wordWrap: boolean
  shrinkToFit: boolean
  paddingX: number
  paddingY: number
}

export interface SeatingPlanRectElement {
  kind: 'rect'
  name: string
  x: number
  y: number
  width: number
  height: number
  fill: 'black'
}

export type SeatingPlanElement = SeatingPlanTextElement | SeatingPlanRectElement

export interface SeatingPlanPageModel {
  roomName: string
  elements: SeatingPlanElement[]
}

export type SeatingPlanMeasureText = (text: string, fontSizePt: number, bold: boolean) => number

export interface OfficialSeatingPlanOptions {
  markRepeat?: boolean
  /** Returns the rendered width of text in millimetres. */
  measureText?: SeatingPlanMeasureText
}

type DynZone = 'frontDynamic' | 'backDynamic'

interface ZonePlan {
  rows: number
  cols: number
  byGrid: Map<number, number> // grid column (0-based) -> dynamic column (1-based)
}

interface SectionPlan {
  index: number
  grid: number
  fixedCols: number
  fixedRows: number
  front: ZonePlan
  back: ZonePlan
}

type ColumnInfo = { kind: 'aisle' } | { kind: 'seat'; plan: SectionPlan; col: number }

const PAGE_WIDTH_MM = 215.9
const PAGE_HEIGHT_MM = 279.4
const MARGIN_TOP_MM = 11
const MARGIN_RIGHT_MM = 12
const MARGIN_LEFT_MM = 12
const PAGE_BODY_HEIGHT_MM = 246
const CONTENT_LEFT_MM = MARGIN_LEFT_MM + 2
const CONTENT_WIDTH_MM = PAGE_WIDTH_MM - MARGIN_LEFT_MM - MARGIN_RIGHT_MM - 4
const CONTENT_RIGHT_MM = CONTENT_LEFT_MM + CONTENT_WIDTH_MM

const AISLE_PCT = 4
const FONT_FAMILY = 'Times New Roman'
const PT_TO_MM = 0.3528

const BASE_OVERHEAD_MM = 52 // directive + title + footer (without count rows)
const COUNT_ROW_MM = 5.6
const SPACER_MM = 3
const HEADER_ROW_RATIO = 0.8
const LABEL_ROW_RATIO = 0.45
const BOX_ROW_RATIO = 0.55
const DYNAMIC_ROW_UNITS = LABEL_ROW_RATIO + BOX_ROW_RATIO
const MIN_ROW_HEIGHT_MM = 3.8
const MAX_ROW_HEIGHT_MM = 18
const CHAR_WIDTH_EM = 0.56

const GRAY_FILL = 217 / 255

function defaultMeasureText(text: string, fontSizePt: number, bold: boolean): number {
  const factor = bold ? CHAR_WIDTH_EM * 1.05 : CHAR_WIDTH_EM
  return text.length * fontSizePt * factor * PT_TO_MM
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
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

interface DirectiveSegment {
  text: string
  bold: boolean
}

function directiveSegments(room: RoomSeating, allocation: SlotAllocation): DirectiveSegment[] {
  const classes = roomClasses(room, allocation)
  const noun = classes.length > 1 ? 'Semesters' : 'Semester'
  const list = classes.length ? `${joinAnd(classes)} ${noun}` : noun
  return [
    { text: 'Students of', bold: false },
    // Stimulsoft's HTML text renderer adds extra visual spacing around bold
    // tag boundaries, so the spaces adjacent to <b> live inside the tag.
    { text: ` ${list} `, bold: true },
    { text: 'are directed to sit in', bold: false },
    { text: ` ${room.roomName} `, bold: true },
    { text: 'according to the given seating plan.', bold: false }
  ]
}

function segmentsToHtml(segments: DirectiveSegment[]): string {
  return segments
    .map((segment) =>
      segment.bold ? `<b>${escapeHtml(segment.text)}</b>` : escapeHtml(segment.text)
    )
    .join('')
}

function titleRoomName(roomName: string): string {
  return roomName.replace(/^Room\s+No\.?\s*/i, 'Room ')
}

function seatText(seat: SeatAssignment | undefined, markRepeat: boolean): string {
  if (!seat?.student) return ''
  const reg = escapeHtml(seat.student.regNo)
  return markRepeat && seat.student.isRepeatAdd ? `${reg}<sup>*</sup>` : reg
}

// ---------------------------------------------------------------------------
// Planning: every section gets a column grid; front/back dynamic boxes are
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

function planSections(room: RoomSeating): SectionPlan[] {
  const plans: SectionPlan[] = []
  for (const section of room.room.sections ?? []) {
    const fixedOn =
      section.fixed?.enabled && section.fixed.columns > 0 && section.fixed.rows > 0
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

function seatFontFor(maxRegLength: number, cellWidthMm: number): number {
  const usable = Math.max(2, cellWidthMm - 3)
  return usable / (maxRegLength * CHAR_WIDTH_EM * PT_TO_MM)
}

interface LayoutMetrics {
  rowHeight: number
  /** Scale applied to typography and page furniture for very dense rooms. */
  zoom: number
  seatFont: number
  headFont: number // effective rendered header cell font size for single-class labels
  multiHeadFont: number
  onChairFont: number
  aisleFont: number
  colWidthMm: number
}

function layoutFor(room: RoomSeating, plans: SectionPlan[]): LayoutMetrics {
  const fixedRows = Math.max(0, ...plans.map((p) => p.fixedRows))
  const frontRows = Math.max(0, ...plans.map((p) => p.front.rows))
  const backRows = Math.max(0, ...plans.map((p) => p.back.rows))
  const seatCols = Math.max(
    1,
    plans.reduce((sum, p) => sum + p.grid, 0)
  )
  const aisles = Math.max(0, plans.length - 1)
  const colWidthMm = (CONTENT_WIDTH_MM * (1 - (aisles * AISLE_PCT) / 100)) / seatCols

  const blockCount = [frontRows, fixedRows, backRows].filter((n) => n > 0).length
  const overhead = BASE_OVERHEAD_MM + (room.classCounts.length + 1) * COUNT_ROW_MM
  const availableRows = Math.max(
    1,
    PAGE_BODY_HEIGHT_MM - overhead - Math.max(0, blockCount - 1) * SPACER_MM
  )
  const rowUnits =
    fixedRows +
    (fixedRows > 0 ? HEADER_ROW_RATIO : 0) +
    (frontRows + backRows) * DYNAMIC_ROW_UNITS
  const rawRowHeight = rowUnits > 0 ? availableRows / rowUnits : MAX_ROW_HEIGHT_MM
  const zoom =
    rawRowHeight < MIN_ROW_HEIGHT_MM ? Math.max(0.25, rawRowHeight / MIN_ROW_HEIGHT_MM) : 1
  const rowHeight = Math.min(MAX_ROW_HEIGHT_MM, Math.max(MIN_ROW_HEIGHT_MM, rawRowHeight))

  const maxRegLength = Math.max(
    10,
    ...room.seats
      .filter((seat) => seat.student)
      .map((seat) => seat.student?.regNo.length ?? 0)
  )
  const widthLimit = Math.min(13, seatFontFor(maxRegLength, colWidthMm))
  const visualFont = Math.min(widthLimit, rowHeight * 1.4)
  const cssSeatFont = Math.min(13, Math.max(4, visualFont)) / zoom
  const cssHeadFont = Math.min(10.5, Math.max(5.5, cssSeatFont * 0.92))

  // When zoom < 1, the effective row height is rawRowHeight while the
  // typography/furniture shrink by zoom (mirrors the old CSS zoom approach).
  const effectiveRowHeight = zoom < 1 ? rawRowHeight : rowHeight
  return {
    rowHeight: effectiveRowHeight,
    zoom,
    seatFont: Math.min(13, Math.max(4, visualFont)),
    headFont: (cssHeadFont + 1.2) * zoom,
    multiHeadFont: (cssHeadFont + 0.3) * zoom,
    onChairFont: Math.min(13, Math.max(4, visualFont)) * 0.72,
    aisleFont: (cssHeadFont + 1.5) * zoom,
    colWidthMm
  }
}

interface WrapResult {
  lines: number
  widths: number[]
}

function measureWords(
  segments: DirectiveSegment[],
  widthMm: number,
  fontSizePt: number,
  measureText: SeatingPlanMeasureText
): WrapResult {
  const spaceWidth = measureText(' ', fontSizePt, false)
  const words: Array<{ text: string; bold: boolean }> = []
  for (const segment of segments) {
    for (const word of segment.text.split(/\s+/).filter(Boolean)) {
      words.push({ text: word, bold: segment.bold })
    }
  }

  const widths: number[] = []
  let lineWidth = 0
  let lines = 1
  for (const word of words) {
    const wordWidth = measureText(word.text, fontSizePt, word.bold)
    if (lineWidth === 0) {
      lineWidth = wordWidth
    } else if (lineWidth + spaceWidth + wordWidth <= widthMm) {
      lineWidth += spaceWidth + wordWidth
    } else {
      widths.push(lineWidth)
      lines += 1
      lineWidth = wordWidth
    }
  }
  widths.push(lineWidth)
  return { lines, widths }
}

function wrapPlainText(
  text: string,
  widthMm: number,
  fontSizePt: number,
  bold: boolean,
  measureText: SeatingPlanMeasureText
): WrapResult {
  return measureWords(
    [{ text, bold }],
    widthMm,
    fontSizePt,
    measureText
  )
}

function makeText(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  text: string,
  options: Partial<SeatingPlanTextElement> = {}
): SeatingPlanTextElement {
  return {
    kind: 'text',
    name,
    x,
    y,
    width,
    height,
    text,
    allowHtml: true,
    fontSize: 10,
    bold: false,
    align: 'center',
    valign: 'middle',
    borderWidth: 0,
    fill: 'white',
    rotation: 0,
    wordWrap: false,
    shrinkToFit: false,
    paddingX: 0,
    paddingY: 0,
    ...options
  }
}

function makeRect(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number
): SeatingPlanRectElement {
  return { kind: 'rect', name, x, y, width, height, fill: 'black' }
}

function buildRoomPage(
  room: RoomSeating,
  allocation: SlotAllocation,
  options: OfficialSeatingPlanOptions,
  measureText: SeatingPlanMeasureText,
  pageIndex: number
): SeatingPlanPageModel {
  const markRepeat = options.markRepeat === true
  const plans = planSections(room)
  const metrics = layoutFor(room, plans)
  const zoom = metrics.zoom
  const rowHeight = metrics.rowHeight
  const elements: SeatingPlanElement[] = []
  const prefix = `P${pageIndex + 1}_`

  let counter = 0
  const nextName = (base: string): string => `${prefix}${base}_${++counter}`

  // -------------------------------------------------------------------------
  // Heading: directive + underlined title
  // -------------------------------------------------------------------------
  const directiveFont = 11 * zoom
  const directiveLineHeight = directiveFont * 1.25 * PT_TO_MM
  const directiveTop = MARGIN_TOP_MM + 2 * zoom
  const segments = directiveSegments(room, allocation)
  const directiveWrap = measureWords(segments, CONTENT_WIDTH_MM, directiveFont, measureText)
  const directiveHeight = directiveWrap.lines * directiveLineHeight
  elements.push(
    makeText(
      nextName('Directive'),
      CONTENT_LEFT_MM,
      directiveTop,
      CONTENT_WIDTH_MM,
      directiveHeight,
      segmentsToHtml(segments),
      {
        fontSize: directiveFont,
        align: 'center',
        valign: 'middle',
        wordWrap: true,
        allowHtml: true
      }
    )
  )

  const titleFont = 13 * zoom
  const titleLineHeight = titleFont * 1.2 * PT_TO_MM
  const titleTop = directiveTop + directiveHeight + 2 * zoom
  const title = `Seating Plan for ${titleRoomName(room.roomName)} (${formatLongDate(allocation.examDate)})`
  const titleWrap = wrapPlainText(title, CONTENT_WIDTH_MM, titleFont, true, measureText)
  const titleHeight = titleWrap.lines * titleLineHeight
  elements.push(
    makeText(
      nextName('Title'),
      CONTENT_LEFT_MM,
      titleTop,
      CONTENT_WIDTH_MM,
      titleHeight,
      escapeHtml(title),
      {
        fontSize: titleFont,
        bold: true,
        align: 'center',
        valign: 'middle',
        wordWrap: true,
        allowHtml: true
      }
    )
  )
  if (titleWrap.lines === 1) {
    const lineWidth = Math.min(CONTENT_WIDTH_MM, titleWrap.widths[0] ?? 0)
    elements.push(
      makeRect(
        nextName('TitleUnderline'),
        CONTENT_LEFT_MM + (CONTENT_WIDTH_MM - lineWidth) / 2,
        titleTop + titleHeight - 0.55 * zoom,
        lineWidth,
        0.22 * zoom
      )
    )
  }

  const seatingTop = titleTop + titleHeight + 3 * zoom

  // -------------------------------------------------------------------------
  // Seat grid
  // -------------------------------------------------------------------------
  if (plans.length > 0) {
    const byId = new Map(room.seats.map((seat) => [seat.seatId, seat]))
    const cols: ColumnInfo[] = []
    plans.forEach((plan, i) => {
      if (i > 0) cols.push({ kind: 'aisle' })
      for (let c = 0; c < plan.grid; c++) cols.push({ kind: 'seat', plan, col: c })
    })

    const seatCols = cols.filter((c) => c.kind === 'seat').length
    const aisles = cols.length - seatCols
    const seatPct = (100 - aisles * AISLE_PCT) / seatCols
    const colWidths = cols.map((c) =>
      CONTENT_WIDTH_MM * ((c.kind === 'aisle' ? AISLE_PCT : seatPct) / 100)
    )
    const colLefts: number[] = []
    let cursorX = CONTENT_LEFT_MM
    for (const width of colWidths) {
      colLefts.push(cursorX)
      cursorX += width
    }

    const fixedRowsMax = Math.max(0, ...plans.map((p) => p.fixedRows))
    const frontRowsMax = Math.max(0, ...plans.map((p) => p.front.rows))
    const backRowsMax = Math.max(0, ...plans.map((p) => p.back.rows))
    const presentBlocks = [
      frontRowsMax > 0 ? 'front' : '',
      fixedRowsMax > 0 ? 'fixed' : '',
      backRowsMax > 0 ? 'back' : ''
    ].filter(Boolean)

    let blockTop = seatingTop
    let blockIndex = 0

    const addSpacerIfNeeded = (): void => {
      if (blockIndex < presentBlocks.length - 1) {
        blockTop += SPACER_MM * zoom
      }
    }

    const seatBox = (
      x: number,
      y: number,
      width: number,
      height: number,
      seat: SeatAssignment | undefined,
      suffix: string
    ): void => {
      elements.push(
        makeText(
          nextName(`Seat_${suffix}`),
          x,
          y,
          width,
          height,
          seatText(seat, markRepeat),
          {
            fontSize: metrics.seatFont,
            bold: false,
            align: 'center',
            valign: 'middle',
            borderWidth: 0.6,
            fill: 'white',
            wordWrap: false,
            allowHtml: true,
            paddingX: 0.8,
            paddingY: 0.25
          }
        )
      )
    }

    const dynamicBlock = (key: 'front' | 'back', tag: 'FRONT' | 'BACK'): void => {
      const rowCount = key === 'front' ? frontRowsMax : backRowsMax
      if (rowCount === 0) return
      const labelHeight = rowHeight * LABEL_ROW_RATIO
      const boxHeight = rowHeight * BOX_ROW_RATIO
      for (let r = 1; r <= rowCount; r++) {
        const rowTop = blockTop + (r - 1) * rowHeight
        const labelTop = rowTop
        const boxTop = rowTop + labelHeight
        cols.forEach((col, ci) => {
          if (col.kind === 'aisle') return
          const zonePlan = col.plan[key]
          const dynCol = zonePlan.byGrid.get(col.col)
          if (dynCol === undefined || r > zonePlan.rows) return
          const x = colLefts[ci]
          const width = colWidths[ci]
          const seat = byId.get(`S${col.plan.index}-${tag}-R${r}-C${dynCol}`)
          elements.push(
            makeText(
              nextName('OnChair'),
              x,
              labelTop,
              width,
              Math.max(0.5, labelHeight - 0.7 * zoom),
              'On-Chair',
              {
                fontSize: metrics.onChairFont,
                bold: true,
                align: 'center',
                valign: 'bottom',
                fill: 'white'
              }
            )
          )
          const labelTextWidth = Math.min(
            Math.max(1, width - 1 * zoom),
            measureText('On-Chair', metrics.onChairFont, true)
          )
          elements.push(
            makeRect(
              nextName('OnChairUnderline'),
              x + (width - labelTextWidth) / 2,
              labelTop + labelHeight - 0.72 * zoom,
              labelTextWidth,
              0.2 * zoom
            )
          )
          seatBox(x, boxTop, width, boxHeight, seat, `${key}_R${r}_C${ci + 1}`)
        })
      }
      blockTop += rowCount * rowHeight
      blockIndex += 1
      addSpacerIfNeeded()
    }

    const fixedBlock = (): void => {
      if (fixedRowsMax === 0) return
      const headerHeight = rowHeight * HEADER_ROW_RATIO
      const headerTop = blockTop
      cols.forEach((col, ci) => {
        if (col.kind === 'aisle') return
        if (col.col >= col.plan.fixedCols) return
        const labels = uniqueLabels(
          room.seats
            .filter(
              (seat) =>
                seat.sectionIndex === col.plan.index &&
                seat.zone === 'fixed' &&
                seat.col === col.col + 1 &&
                seat.student
            )
            .map((seat) => seat.student?.classLabel ?? '')
        )
        const x = colLefts[ci]
        const width = colWidths[ci]
        elements.push(
          makeText(
            nextName(`Head_C${ci + 1}`),
            x,
            headerTop,
            width,
            headerHeight,
            labels.length ? escapeHtml(labels.join(' / ')) : '',
            {
              fontSize: labels.length > 1 ? metrics.multiHeadFont : metrics.headFont,
              bold: true,
              align: 'center',
              valign: 'middle',
              borderWidth: 0.6,
              fill: 'gray',
              wordWrap: true,
              allowHtml: true,
              shrinkToFit: true,
              paddingX: 0.8,
              paddingY: 0.8
            }
          )
        )
      })

      for (let r = 1; r <= fixedRowsMax; r++) {
        const rowTop = headerTop + headerHeight + (r - 1) * rowHeight
        cols.forEach((col, ci) => {
          if (col.kind === 'aisle') return
          if (col.col >= col.plan.fixedCols || r > col.plan.fixedRows) return
          const x = colLefts[ci]
          const width = colWidths[ci]
          const seat = byId.get(`S${col.plan.index}-FIXED-R${r}-C${col.col + 1}`)
          seatBox(x, rowTop, width, rowHeight, seat, `fixed_R${r}_C${ci + 1}`)
        })
      }

      // Vertical AISLE label spanning the fixed header + all fixed rows.
      const aisleHeight = headerHeight + fixedRowsMax * rowHeight
      cols.forEach((col, ci) => {
        if (col.kind !== 'aisle') return
        elements.push(
          makeText(
            nextName(`Aisle_C${ci + 1}`),
            colLefts[ci],
            headerTop,
            colWidths[ci],
            aisleHeight,
            'AISLE',
            {
              fontSize: metrics.aisleFont,
              bold: true,
              align: 'center',
              valign: 'middle',
              rotation: -90,
              // Stimulsoft renders HTML-tagged text incorrectly when rotated
              // by -90 degrees, so keep the aisle label as plain text.
              allowHtml: false,
              fill: 'white'
            }
          )
        )
      })

      blockTop += aisleHeight
      blockIndex += 1
      addSpacerIfNeeded()
    }

    if (frontRowsMax > 0) dynamicBlock('front', 'FRONT')
    fixedBlock()
    if (backRowsMax > 0) dynamicBlock('back', 'BACK')
  }

  // -------------------------------------------------------------------------
  // Footer anchored to the bottom of the 246 mm page body
  // -------------------------------------------------------------------------
  const footerBottom = MARGIN_TOP_MM + PAGE_BODY_HEIGHT_MM
  const signFont = 8.5 * zoom
  const signLineHeight = signFont * 1.15 * PT_TO_MM
  const signTop = footerBottom - signLineHeight
  const invigilatorText = 'Invigilator Name: ________________________________________'
  const signatureText = 'Signature: ____________________'
  const invigilatorWidth = Math.min(
    CONTENT_WIDTH_MM,
    measureText(invigilatorText, signFont, true) + 0.6 * zoom
  )
  const signatureX = CONTENT_LEFT_MM + invigilatorWidth + 4 * zoom
  elements.push(
    makeText(
      nextName('Invigilator'),
      CONTENT_LEFT_MM,
      signTop,
      invigilatorWidth,
      signLineHeight,
      invigilatorText,
      {
        fontSize: signFont,
        bold: true,
        align: 'left',
        valign: 'middle',
        fill: 'white'
      }
    )
  )
  elements.push(
    makeText(
      nextName('Signature'),
      signatureX,
      signTop,
      Math.max(1, CONTENT_RIGHT_MM - signatureX),
      signLineHeight,
      signatureText,
      {
        fontSize: signFont,
        bold: true,
        align: 'left',
        valign: 'middle',
        fill: 'white'
      }
    )
  )

  const countRows = room.classCounts.length + 1
  const countRowHeight = COUNT_ROW_MM * zoom
  const countTableBottom = signTop - 2.5 * zoom
  const countTableTop = countTableBottom - countRows * countRowHeight
  const countFont = 9.5 * zoom
  const labelWidth = 30 * zoom
  const numberWidth = 18 * zoom
  const total = room.classCounts.reduce((sum, item) => sum + item.count, 0)

  room.classCounts.forEach((item, rowIndex) => {
    const rowTop = countTableTop + rowIndex * countRowHeight
    elements.push(
      makeText(
        nextName(`CountClass_${rowIndex + 1}`),
        CONTENT_LEFT_MM,
        rowTop,
        labelWidth,
        countRowHeight,
        escapeHtml(item.classLabel),
        {
          fontSize: countFont,
          bold: false,
          align: 'center',
          valign: 'middle',
          borderWidth: 0.6,
          fill: 'gray',
          allowHtml: true,
          paddingX: 1,
          paddingY: 0.2
        }
      )
    )
    elements.push(
      makeText(
        nextName(`CountValue_${rowIndex + 1}`),
        CONTENT_LEFT_MM + labelWidth,
        rowTop,
        numberWidth,
        countRowHeight,
        String(item.count),
        {
          fontSize: countFont,
          bold: true,
          align: 'center',
          valign: 'middle',
          borderWidth: 0.6,
          fill: 'white',
          paddingX: 1,
          paddingY: 0.2
        }
      )
    )
  })

  const totalTop = countTableTop + (countRows - 1) * countRowHeight
  elements.push(
    makeText(
      nextName('CountTotalLabel'),
      CONTENT_LEFT_MM,
      totalTop,
      labelWidth,
      countRowHeight,
      'Total',
      {
        fontSize: countFont,
        bold: true,
        align: 'center',
        valign: 'middle',
        borderWidth: 0.6,
        fill: 'white',
        paddingX: 1,
        paddingY: 0.2
      }
    )
  )
  elements.push(
    makeText(
      nextName('CountTotalValue'),
      CONTENT_LEFT_MM + labelWidth,
      totalTop,
      numberWidth,
      countRowHeight,
      String(total),
      {
        fontSize: countFont,
        bold: true,
        align: 'center',
        valign: 'middle',
        borderWidth: 0.6,
        fill: 'white',
        paddingX: 1,
        paddingY: 0.2
      }
    )
  )

  // Footer top: Date/Time on the left, answer-book blanks on the right.
  const metaFont = 9.5 * zoom
  const metaLineHeight = metaFont * 1.15 * PT_TO_MM
  const answerFont = 8 * zoom
  const answerLineHeight = answerFont * 1.75 * PT_TO_MM
  const answerLines = [
    'No.of Answer Books provided ____________',
    'No.of Answer Books unused _______________',
    'Sr. No. of unused Answer Books: _______________________'
  ]
  const footerTopHeight = Math.max(
    metaLineHeight * 2 + 2 * zoom,
    answerLineHeight * answerLines.length
  )
  const footerTopBottom = countTableTop - 2.5 * zoom
  const footerTopTop = footerTopBottom - footerTopHeight

  const dateLabel = 'Date:-'
  const timeLabel = 'Time:-'
  const metaGap = 1.5 * zoom
  const dateValueX = CONTENT_LEFT_MM + measureText(dateLabel, metaFont, true) + metaGap
  elements.push(
    makeText(
      nextName('DateLabel'),
      CONTENT_LEFT_MM,
      footerTopTop,
      Math.max(1, dateValueX - CONTENT_LEFT_MM),
      metaLineHeight,
      dateLabel,
      { fontSize: metaFont, bold: true, align: 'left', valign: 'middle', fill: 'white' }
    )
  )
  elements.push(
    makeText(
      nextName('DateValue'),
      dateValueX,
      footerTopTop,
      CONTENT_RIGHT_MM - dateValueX,
      metaLineHeight,
      escapeHtml(formatLongDate(allocation.examDate)),
      { fontSize: metaFont, bold: true, align: 'left', valign: 'middle', fill: 'white', allowHtml: true }
    )
  )

  const timeTop = footerTopTop + metaLineHeight + zoom
  const timeValueX = CONTENT_LEFT_MM + measureText(timeLabel, metaFont, true) + metaGap
  elements.push(
    makeText(
      nextName('TimeLabel'),
      CONTENT_LEFT_MM,
      timeTop,
      Math.max(1, timeValueX - CONTENT_LEFT_MM),
      metaLineHeight,
      timeLabel,
      { fontSize: metaFont, bold: true, align: 'left', valign: 'middle', fill: 'white' }
    )
  )
  elements.push(
    makeText(
      nextName('TimeValue'),
      timeValueX,
      timeTop,
      CONTENT_RIGHT_MM - timeValueX,
      metaLineHeight,
      escapeHtml(allocation.timeSlot),
      { fontSize: metaFont, bold: true, align: 'left', valign: 'middle', fill: 'white', allowHtml: true }
    )
  )

  const answerX = CONTENT_RIGHT_MM - 96 * zoom
  answerLines.forEach((line, i) => {
    elements.push(
      makeText(
        nextName(`AnswerBooks_${i + 1}`),
        answerX,
        footerTopTop + i * answerLineHeight,
        CONTENT_RIGHT_MM - answerX,
        answerLineHeight,
        escapeHtml(line),
        {
          fontSize: answerFont,
          bold: false,
          align: 'left',
          valign: 'middle',
          fill: 'white',
          allowHtml: true
        }
      )
    )
  })

  return { roomName: room.roomName, elements }
}

export function planOfficialSeatingPlan(
  allocations: SlotAllocation[],
  options: OfficialSeatingPlanOptions = {}
): SeatingPlanPageModel[] {
  const measureText = options.measureText ?? defaultMeasureText
  const pages: SeatingPlanPageModel[] = []
  for (const allocation of allocations) {
    for (const room of allocation.rooms) {
      if (room.assignedCount === 0) continue
      pages.push(buildRoomPage(room, allocation, options, measureText, pages.length))
    }
  }
  return pages
}

// Keep the fill constant referenced for palette parity / template generation.
export const OFFICIAL_SEATING_PLAN_GRAY = GRAY_FILL
export const OFFICIAL_SEATING_PLAN_FONT = FONT_FAMILY
export const OFFICIAL_SEATING_PLAN_PAGE = {
  widthMm: PAGE_WIDTH_MM,
  heightMm: PAGE_HEIGHT_MM,
  marginTopMm: MARGIN_TOP_MM,
  marginRightMm: MARGIN_RIGHT_MM,
  marginBottomMm: 8,
  marginLeftMm: MARGIN_LEFT_MM
}
