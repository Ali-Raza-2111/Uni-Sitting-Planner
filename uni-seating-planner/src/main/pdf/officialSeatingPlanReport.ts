import { existsSync } from 'fs'
import { join } from 'path'
import * as StimulsoftImport from 'stimulsoft-reports-js'
import type { Stimulsoft } from 'stimulsoft-reports-js'
import type { SlotAllocation } from '../../shared/types/phase2'
import {
  OFFICIAL_SEATING_PLAN_FONT,
  OFFICIAL_SEATING_PLAN_PAGE,
  planOfficialSeatingPlan,
  type OfficialSeatingPlanOptions,
  type SeatingPlanElement,
  type SeatingPlanMeasureText,
  type SeatingPlanPageModel,
  type SeatingPlanRectElement,
  type SeatingPlanTextElement
} from '../../shared/utils/officialSeatingPlan'

type StimulsoftApi = typeof Stimulsoft
type StiReportInstance = Stimulsoft.Report.StiReport
type StiPageInstance = Stimulsoft.Report.Components.StiPage

/**
 * `stimulsoft-reports-js` exports the Stimulsoft namespace directly in
 * CommonJS. Depending on the bundler interop it can arrive as the module
 * itself or under `.default`.
 */
const rawStimulsoft = StimulsoftImport as unknown as StimulsoftApi & {
  default?: StimulsoftApi
}
const StimulsoftApiRef = (rawStimulsoft.default ?? rawStimulsoft) as StimulsoftApi

const TEMPLATE_RELATIVE_PATH = 'resources/reports/official-seating-plan.mrt'
const MM_TO_CM = 0.1

export function resolveSeatingPlanTemplatePath(explicitPath?: string): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const candidates = [
    explicitPath,
    process.env['OFFICIAL_SEATING_PLAN_TEMPLATE'],
    join(__dirname, '../../', TEMPLATE_RELATIVE_PATH),
    join(__dirname, '../../../', TEMPLATE_RELATIVE_PATH),
    resourcesPath
      ? join(resourcesPath, 'app.asar.unpacked', TEMPLATE_RELATIVE_PATH)
      : undefined,
    resourcesPath ? join(resourcesPath, 'app', TEMPLATE_RELATIVE_PATH) : undefined,
    resourcesPath ? join(resourcesPath, TEMPLATE_RELATIVE_PATH) : undefined,
    join(process.cwd(), TEMPLATE_RELATIVE_PATH)
  ].filter((value): value is string => Boolean(value))

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(
    `Official seating plan template not found. Expected it at ${TEMPLATE_RELATIVE_PATH}.`
  )
}

function measureTextMm(text: string, fontSizePt: number, bold: boolean): number {
  const font = new StimulsoftApiRef.System.Drawing.Font(
    OFFICIAL_SEATING_PLAN_FONT,
    fontSizePt,
    bold
      ? StimulsoftApiRef.System.Drawing.FontStyle.Bold
      : StimulsoftApiRef.System.Drawing.FontStyle.Regular
  )
  // FontResources returns glyph/advance sizes in points.
  const size = StimulsoftApiRef.System.Drawing.FontResources.getSize(font, text)
  return size.width * (25.4 / 72)
}

const measure: SeatingPlanMeasureText = measureTextMm

function colorGray(): Stimulsoft.System.Drawing.Color {
  return StimulsoftApiRef.System.Drawing.Color.fromArgb(217, 217, 217)
}

function addTextComponent(page: StiPageInstance, element: SeatingPlanTextElement): void {
  const text = new StimulsoftApiRef.Report.Components.StiText()
  text.name = element.name
  // Stimulsoft component coordinates are relative to the page content area
  // (the top-left corner after page margins).
  text.left = (element.x - OFFICIAL_SEATING_PLAN_PAGE.marginLeftMm) * MM_TO_CM
  text.top = (element.y - OFFICIAL_SEATING_PLAN_PAGE.marginTopMm) * MM_TO_CM
  text.width = element.width * MM_TO_CM
  text.height = element.height * MM_TO_CM
  text.text = element.text
  text.allowHtmlTags = element.allowHtml
  text.font = new StimulsoftApiRef.System.Drawing.Font(
    OFFICIAL_SEATING_PLAN_FONT,
    element.fontSize,
    element.bold
      ? StimulsoftApiRef.System.Drawing.FontStyle.Bold
      : StimulsoftApiRef.System.Drawing.FontStyle.Regular
  )
  text.horAlignment =
    element.align === 'left'
      ? StimulsoftApiRef.Base.Drawing.StiTextHorAlignment.Left
      : element.align === 'right'
        ? StimulsoftApiRef.Base.Drawing.StiTextHorAlignment.Right
        : StimulsoftApiRef.Base.Drawing.StiTextHorAlignment.Center
  text.vertAlignment =
    element.valign === 'top'
      ? StimulsoftApiRef.Base.Drawing.StiVertAlignment.Top
      : element.valign === 'bottom'
        ? StimulsoftApiRef.Base.Drawing.StiVertAlignment.Bottom
        : StimulsoftApiRef.Base.Drawing.StiVertAlignment.Center
  text.wordWrap = element.wordWrap
  text.shrinkFontToFit = element.shrinkToFit
  if (element.paddingX > 0 || element.paddingY > 0) {
    const margins = new StimulsoftApiRef.Report.Components.StiMargins(
      element.paddingX * MM_TO_CM,
      element.paddingX * MM_TO_CM,
      element.paddingY * MM_TO_CM,
      element.paddingY * MM_TO_CM
    )
    text.margins = margins
  }
  if (element.borderWidth > 0) {
    text.border = new StimulsoftApiRef.Base.Drawing.StiBorder(
      StimulsoftApiRef.Base.Drawing.StiBorderSides.All,
      StimulsoftApiRef.System.Drawing.Color.black,
      element.borderWidth,
      StimulsoftApiRef.Base.Drawing.StiPenStyle.Solid
    )
  }
  text.brush = new StimulsoftApiRef.Base.Drawing.StiSolidBrush(
    element.fill === 'gray'
      ? colorGray()
      : StimulsoftApiRef.System.Drawing.Color.white
  )
  text.textBrush = new StimulsoftApiRef.Base.Drawing.StiSolidBrush(
    StimulsoftApiRef.System.Drawing.Color.black
  )
  if (element.rotation !== 0) text.angle = element.rotation
  page.components.add(text)
}

function addRectComponent(page: StiPageInstance, element: SeatingPlanRectElement): void {
  const shape = new StimulsoftApiRef.Report.Components.StiShape()
  shape.name = element.name
  shape.left = (element.x - OFFICIAL_SEATING_PLAN_PAGE.marginLeftMm) * MM_TO_CM
  shape.top = (element.y - OFFICIAL_SEATING_PLAN_PAGE.marginTopMm) * MM_TO_CM
  shape.width = element.width * MM_TO_CM
  shape.height = element.height * MM_TO_CM
  shape.shapeType = new StimulsoftApiRef.Report.Components.StiRectangleShapeType()
  shape.brush = new StimulsoftApiRef.Base.Drawing.StiSolidBrush(
    StimulsoftApiRef.System.Drawing.Color.black
  )
  page.components.add(shape)
}

function addElement(page: StiPageInstance, element: SeatingPlanElement): void {
  if (element.kind === 'text') addTextComponent(page, element)
  else addRectComponent(page, element)
}

function configureBasePage(report: StiReportInstance): StiPageInstance {
  const page = report.pages.getByIndex(0)
  page.name = 'SeatingPlanPage1'
  page.pageWidth = OFFICIAL_SEATING_PLAN_PAGE.widthMm * MM_TO_CM
  page.pageHeight = OFFICIAL_SEATING_PLAN_PAGE.heightMm * MM_TO_CM
  page.margins.left = OFFICIAL_SEATING_PLAN_PAGE.marginLeftMm * MM_TO_CM
  page.margins.right = OFFICIAL_SEATING_PLAN_PAGE.marginRightMm * MM_TO_CM
  page.margins.top = OFFICIAL_SEATING_PLAN_PAGE.marginTopMm * MM_TO_CM
  page.margins.bottom = OFFICIAL_SEATING_PLAN_PAGE.marginBottomMm * MM_TO_CM
  return page
}

function addModelPage(
  report: StiReportInstance,
  basePage: StiPageInstance,
  model: SeatingPlanPageModel,
  pageIndex: number
): void {
  const page = basePage.clone()
  page.name = `SeatingPlanPage${pageIndex + 1}`
  for (let i = page.components.count - 1; i >= 0; i--) {
    page.components.remove(page.components.getByIndex(i))
  }
  for (const element of model.elements) addElement(page, element)
  report.pages.add(page)
}

function addEmptyPage(report: StiReportInstance, basePage: StiPageInstance): void {
  const page = basePage.clone()
  page.name = 'SeatingPlanPage1'
  for (let i = page.components.count - 1; i >= 0; i--) {
    page.components.remove(page.components.getByIndex(i))
  }
  const message = new StimulsoftApiRef.Report.Components.StiText()
  message.name = 'NoSeatingData'
  message.left = 0
  message.top = 30 * MM_TO_CM
  message.width =
    (OFFICIAL_SEATING_PLAN_PAGE.widthMm -
      OFFICIAL_SEATING_PLAN_PAGE.marginLeftMm -
      OFFICIAL_SEATING_PLAN_PAGE.marginRightMm) *
    MM_TO_CM
  message.height = 12 * MM_TO_CM
  message.text = 'No seating data.'
  message.horAlignment = StimulsoftApiRef.Base.Drawing.StiTextHorAlignment.Center
  message.vertAlignment = StimulsoftApiRef.Base.Drawing.StiVertAlignment.Center
  message.font = new StimulsoftApiRef.System.Drawing.Font(
    OFFICIAL_SEATING_PLAN_FONT,
    11,
    StimulsoftApiRef.System.Drawing.FontStyle.Regular
  )
  message.textBrush = new StimulsoftApiRef.Base.Drawing.StiSolidBrush(
    StimulsoftApiRef.System.Drawing.Color.black
  )
  page.components.add(message)
  report.pages.add(page)
}

export interface BuildOfficialSeatingPlanReportOptions extends OfficialSeatingPlanOptions {
  /**
   * Explicit template path, `undefined` to resolve the bundled template, or
   * `null` to build a fresh report (used when generating the `.mrt` template).
   */
  templatePath?: string | null
}

export function buildOfficialSeatingPlanReport(
  allocations: SlotAllocation[],
  options: BuildOfficialSeatingPlanReportOptions = {}
): StiReportInstance {
  const report = StimulsoftApiRef.Report.StiReport.createNewReport()
  let basePage: StiPageInstance

  if (options.templatePath === null) {
    report.reportName = 'Official Seating Plan'
    report.reportAlias = 'OfficialSeatingPlan'
    report.reportDescription =
      'Official single-page-per-room university exam seating plan report.'
    basePage = configureBasePage(report)
  } else {
    const templatePath =
      options.templatePath === undefined
        ? resolveSeatingPlanTemplatePath()
        : resolveSeatingPlanTemplatePath(options.templatePath)
    report.loadFile(templatePath)
    basePage = report.pages.getByIndex(0)
    if (!basePage) {
      throw new Error('Official seating plan template does not contain a page.')
    }
  }

  const models = planOfficialSeatingPlan(allocations, {
    markRepeat: options.markRepeat,
    measureText: options.measureText ?? measure
  })

  report.pages.clear()
  if (models.length === 0) {
    addEmptyPage(report, basePage)
  } else {
    models.forEach((model, index) => addModelPage(report, basePage, model, index))
  }
  return report
}

export function createOfficialSeatingPlanReport(
  allocations: SlotAllocation[],
  options: OfficialSeatingPlanOptions = {}
): StiReportInstance {
  return buildOfficialSeatingPlanReport(allocations, options)
}

export async function renderOfficialSeatingPlanPdf(
  allocations: SlotAllocation[],
  options: OfficialSeatingPlanOptions = {}
): Promise<Buffer> {
  const report = createOfficialSeatingPlanReport(allocations, options)
  await report.renderAsync2()
  const exported = await report.exportDocumentAsync2(
    StimulsoftApiRef.Report.StiExportFormat.Pdf
  )
  if (Buffer.isBuffer(exported)) return exported
  if (typeof exported === 'string') return Buffer.from(exported, 'binary')
  return Buffer.from(exported)
}

export async function renderOfficialSeatingPlanPng(
  allocations: SlotAllocation[],
  options: OfficialSeatingPlanOptions = {}
): Promise<Buffer> {
  const report = createOfficialSeatingPlanReport(allocations, options)
  await report.renderAsync2()
  const exported = await report.exportDocumentAsync2(
    StimulsoftApiRef.Report.StiExportFormat.ImagePng
  )
  if (Buffer.isBuffer(exported)) return exported
  if (typeof exported === 'string') return Buffer.from(exported, 'binary')
  return Buffer.from(exported)
}

export function serializeOfficialSeatingPlanTemplate(
  allocations: SlotAllocation[],
  options: OfficialSeatingPlanOptions = {}
): string {
  const report = buildOfficialSeatingPlanReport(allocations, {
    ...options,
    templatePath: null
  })
  return report.saveToJsonString()
}
