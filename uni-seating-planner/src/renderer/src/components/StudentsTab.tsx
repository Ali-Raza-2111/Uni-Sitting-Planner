import { memo, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Search,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import type {
  AcademicData,
  AddDropRecord,
  DbStudent,
  SlotClassConfig
} from '@shared/types/phase2'
import { resolveClassSection } from '@shared/utils/classMatch'
import { addDropSubjectMatches, resolveClassRosterDetailed } from '@shared/utils/phase2'
import { errorMessage } from '../lib/errors'

interface Props {
  academic: AcademicData
  students: DbStudent[]
  addDrop: AddDropRecord[]
  onRefresh: () => void
}

type SubTab = 'records' | 'adddrop' | 'master' | 'backup'

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-900'

const ADD_DROP_PAGE_SIZE = 100
const IMPORT_PREVIEW_PAGE_SIZE = 100
const IMPORT_CHUNK_SIZE = 500

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function findKey(row: Record<string, unknown>, names: string[]): string | null {
  const keys = Object.keys(row)
  for (const name of names) {
    const match = keys.find((key) => normalizeKey(key) === normalizeKey(name))
    if (match) return match
  }
  return null
}

function cell(row: Record<string, unknown>, key: string | null): string {
  if (!key) return ''
  const value = row[key]
  return value == null ? '' : String(value).trim()
}

function StudentsTab({
  academic,
  students,
  addDrop,
  onRefresh
}: Props): React.JSX.Element {
  const [tab, setTab] = useState<SubTab>('records')

  const tabs: Array<{ id: SubTab; label: string }> = [
    { id: 'records', label: 'Records' },
    { id: 'adddrop', label: 'Add / Drop' },
    { id: 'master', label: 'Excel Import' },
    { id: 'backup', label: 'Database Backup' }
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Students &amp; Add/Drop</h1>
          <p className="text-sm text-slate-600">Master roster and add/drop records.</p>
        </div>
        <div className="flex rounded-lg border border-slate-200 bg-white p-1">
          {tabs.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                tab === item.id ? 'bg-blue-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'master' && (
        <MasterImport academic={academic} students={students} onRefresh={onRefresh} />
      )}
      {tab === 'adddrop' && (
        <AddDropImport
          academic={academic}
          students={students}
          addDrop={addDrop}
          onRefresh={onRefresh}
        />
      )}
      {tab === 'records' && (
        <Records academic={academic} students={students} addDrop={addDrop} onRefresh={onRefresh} />
      )}
      {tab === 'backup' && <DatabaseBackup />}
    </div>
  )
}

function DatabaseBackup(): React.JSX.Element {
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function exportDatabase(): Promise<void> {
    setBusy('export')
    setMessage(null)
    setError(null)
    try {
      const result = await window.phase2.db.exportDatabase()
      if (result.cancelled) return
      if (!result.ok) {
        setError(result.error || 'Database export failed.')
        return
      }
      setMessage(`Database exported to: ${result.filePath}`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  async function importDatabase(): Promise<void> {
    setBusy('import')
    setMessage(null)
    setError(null)
    try {
      const result = await window.phase2.db.importDatabase()
      if (result.cancelled) return
      if (!result.ok) {
        setError(result.error || 'Database import failed.')
        return
      }
      const counts = result.counts
      setMessage(
        'Database imported successfully.' +
          (counts
            ? ` ${counts.students} students, ${counts.rooms} rooms, ${counts.sections} sections, ${counts.subjects} subjects, ${counts.addDrop} add/drop records.`
            : '') +
          ' Reloading…'
      )
      window.setTimeout(() => window.location.reload(), 900)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <Database size={18} className="text-blue-900" />
          <h3 className="text-sm font-semibold text-slate-900">Database Backup &amp; Restore</h3>
        </div>
        <p className="mt-2 text-xs text-slate-600">
          Export the full database to a single <span className="font-semibold">.db</span> file
          (academic setup, students, add/drop records, rooms, date sheets and seating plans). Copy
          it to a USB drive and import it on another computer running this software.
        </p>

        <div className="mt-4 flex flex-wrap gap-3">
          <button
            onClick={() => void exportDatabase()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Download size={16} />
            {busy === 'export' ? 'Exporting…' : 'Export Database'}
          </button>
          <button
            onClick={() => void importDatabase()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-lg border border-blue-900 px-4 py-2 text-sm font-semibold text-blue-900 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Upload size={16} />
            {busy === 'import' ? 'Importing…' : 'Import Database'}
          </button>
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>
            <span className="font-semibold">Import replaces all current data on this computer.</span>{' '}
            A safety copy of the current database is saved automatically before restoring.
          </span>
        </div>

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <AlertCircle size={14} className="mt-0.5 shrink-0" /> {error}
          </div>
        )}
        {message && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> {message}
          </div>
        )}
      </div>
    </div>
  )
}

interface MasterRow {
  serial: string
  regNo: string
  name: string
}

function parseMasterSheet(sheet: XLSX.WorkSheet): MasterRow[] {
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
  if (raw.length === 0) return []
  const regKey = findKey(raw[0], [
    'reg no',
    'regno',
    'registration no',
    'registration',
    'roll no',
    'reg'
  ])
  const nameKey = findKey(raw[0], ['name', 'student name', 'student'])
  const serialKey = findKey(raw[0], ['serial no', 'serial', 'sr no', 'sr'])
  if (!regKey || !nameKey) return []

  const seen = new Set<string>()
  const parsed: MasterRow[] = []
  for (const entry of raw) {
    const regNo = cell(entry, regKey)
    if (!regNo) continue
    const key = regNo.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    parsed.push({ serial: cell(entry, serialKey), regNo, name: cell(entry, nameKey) })
  }
  return parsed
}

function MasterImport({
  academic,
  students,
  onRefresh
}: {
  academic: AcademicData
  students: DbStudent[]
  onRefresh: () => void
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [fileName, setFileName] = useState('')
  const [rows, setRows] = useState<MasterRow[]>([])
  const [sheetNames, setSheetNames] = useState<string[]>([])
  const [activeSheet, setActiveSheet] = useState('')
  const [sheetRows, setSheetRows] = useState<Record<string, MasterRow[]>>({})
  const [importingAll, setImportingAll] = useState(false)
  const [importingSelected, setImportingSelected] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [batchId, setBatchId] = useState('')
  const [programId, setProgramId] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [from, setFrom] = useState('1')
  const [to, setTo] = useState('50')
  const [hideImported, setHideImported] = useState(false)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])

  const imported = useMemo(
    () => new Set(students.map((student) => student.regNo.toLowerCase())),
    [students]
  )

  const batch = academic.batches.find((item) => item.id === batchId) ?? null
  const programs = useMemo(
    () => academic.programs.filter((program) => program.batchId === batchId),
    [academic.programs, batchId]
  )
  const sections = useMemo(
    () => academic.sections.filter((section) => section.programId === programId),
    [academic.sections, programId]
  )

  const filtered = useMemo(() => {
    return rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => {
        if (batch && !row.regNo.toLowerCase().startsWith(batch.batchCode.toLowerCase())) {
          return false
        }
        if (hideImported && imported.has(row.regNo.toLowerCase())) return false
        if (query.trim()) {
          const q = query.trim().toLowerCase()
          if (!row.regNo.toLowerCase().includes(q) && !row.name.toLowerCase().includes(q)) {
            return false
          }
        }
        return true
      })
  }, [rows, batch, hideImported, imported, query])

  const selectableVisible = useMemo(
    () =>
      filtered
        .filter(({ row }) => !imported.has(row.regNo.toLowerCase()))
        .map(({ index }) => index),
    [filtered, imported]
  )
  const allVisibleSelected =
    selectableVisible.length > 0 && selectableVisible.every((index) => selected.has(index))
  const someVisibleSelected = selectableVisible.some((index) => selected.has(index))

  function applySheet(
    name: string,
    source: Record<string, MasterRow[]> = sheetRows,
    autoSelect = true
  ): void {
    setActiveSheet(name)
    setRows(source[name] ?? [])
    setSelected(new Set())
    if (!autoSelect) return
    const section = resolveClassSection(name, academic.sections, academic.programs)
    if (section) {
      setSectionId(section.id)
      setProgramId(section.programId)
      const program = academic.programs.find((item) => item.id === section.programId)
      setBatchId(program?.batchId ?? '')
      return
    }
    const firstBatch = academic.batches[0]
    if (firstBatch) {
      setBatchId(firstBatch.id)
      const firstProgram = academic.programs.find((p) => p.batchId === firstBatch.id)
      setProgramId(firstProgram?.id ?? '')
      const firstSection = academic.sections.find((s) => s.programId === firstProgram?.id)
      setSectionId(firstSection?.id ?? '')
    }
  }

  function clearFile(): void {
    setRows([])
    setFileName('')
    setSheetNames([])
    setActiveSheet('')
    setSheetRows({})
    setSelected(new Set())
    setError(null)
    setResult(null)
    setWarnings([])
  }

  async function parseFile(file: File): Promise<void> {
    setError(null)
    setResult(null)
    setWarnings([])
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      if (workbook.SheetNames.length === 0) throw new Error('The Excel file has no sheets.')
      const parsedSheets: Record<string, MasterRow[]> = {}
      for (const name of workbook.SheetNames) {
        parsedSheets[name] = parseMasterSheet(workbook.Sheets[name])
      }
      const totalRows = Object.values(parsedSheets).reduce((sum, list) => sum + list.length, 0)
      if (totalRows === 0) throw new Error('No student rows found in the workbook.')
      setSheetRows(parsedSheets)
      setSheetNames(workbook.SheetNames)
      setFileName(file.name)
      const firstSheet =
        workbook.SheetNames.find((name) => parsedSheets[name].length > 0) ?? workbook.SheetNames[0]
      applySheet(firstSheet, parsedSheets, true)
    } catch (err) {
      setError(errorMessage(err))
      setRows([])
      setFileName('')
      setSheetNames([])
      setActiveSheet('')
      setSheetRows({})
    }
  }

  function toggle(index: number): void {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  function selectAllFiltered(): void {
    setSelected(
      new Set(
        filtered
          .filter(({ row }) => !imported.has(row.regNo.toLowerCase()))
          .map(({ index }) => index)
      )
    )
  }

  function toggleVisible(): void {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) {
        selectableVisible.forEach((index) => next.delete(index))
      } else {
        selectableVisible.forEach((index) => next.add(index))
      }
      return next
    })
  }

  function selectRange(): void {
    const start = Math.max(1, Number(from) || 1)
    const end = Math.max(start, Number(to) || start)
    const next = new Set<number>()
    filtered.forEach(({ row, index }, position) => {
      const line = position + 1
      if (line >= start && line <= end && !imported.has(row.regNo.toLowerCase())) next.add(index)
    })
    setSelected(next)
  }

  async function importSelected(): Promise<void> {
    if (!batch || !programId || !sectionId) {
      setError('Select batch, program and section.')
      return
    }
    const payload = rows
      .map((row, index) => ({ row, index }))
      .filter(({ index }) => selected.has(index))
      .map(({ row }) => ({ regNo: row.regNo, name: row.name }))
    if (payload.length === 0) {
      setError('Select at least one row.')
      return
    }
    setError(null)
    setResult(null)
    setWarnings([])
    setImportingSelected(true)
    let imported = 0
    let skipped = 0
    const collected: string[] = []
    const failures: string[] = []
    try {
      for (let start = 0; start < payload.length; start += IMPORT_CHUNK_SIZE) {
        const chunk = payload.slice(start, start + IMPORT_CHUNK_SIZE)
        setResult(
          `Importing ${Math.min(start + chunk.length, payload.length)} of ${payload.length}...`
        )
        try {
          const res = await window.phase2.students.import({
            batchId,
            programId,
            sectionId,
            rows: chunk
          })
          imported += res.imported
          skipped += res.skipped
          if (res.warnings) collected.push(...res.warnings)
        } catch (err) {
          failures.push(errorMessage(err))
        }
      }
      setWarnings(collected.slice(0, 50))
      if (failures.length > 0) {
        setError(`Import stopped with errors: ${failures.join('; ')}`)
        setResult(`Imported ${imported}, skipped ${skipped}.`)
      } else {
        setResult(`Imported ${imported}, skipped ${skipped}.`)
        setSelected(new Set())
      }
      onRefresh()
    } finally {
      setImportingSelected(false)
    }
  }

  async function importAllSheets(): Promise<void> {
    if (sheetNames.length === 0) return
    setError(null)
    setResult(null)
    setWarnings([])
    setImportingAll(true)
    const alreadyImported = new Set(students.map((student) => student.regNo.toLowerCase()))
    let imported = 0
    let skipped = 0
    let matched = 0
    const unmatched: string[] = []
    const failures: string[] = []
    const collected: string[] = []
    try {
      for (const name of sheetNames) {
        const list = sheetRows[name] ?? []
        if (list.length === 0) continue
        const section = resolveClassSection(name, academic.sections, academic.programs)
        if (!section) {
          unmatched.push(name)
          continue
        }
        const program = academic.programs.find((item) => item.id === section.programId)
        if (!program) {
          unmatched.push(name)
          continue
        }
        matched++
        const payload = list
          .filter((row) => row.regNo && !alreadyImported.has(row.regNo.toLowerCase()))
          .map((row) => ({ regNo: row.regNo, name: row.name }))
        if (payload.length === 0) continue
        for (let start = 0; start < payload.length; start += IMPORT_CHUNK_SIZE) {
          const chunk = payload.slice(start, start + IMPORT_CHUNK_SIZE)
          try {
            const res = await window.phase2.students.import({
              batchId: program.batchId,
              programId: section.programId,
              sectionId: section.id,
              rows: chunk
            })
            imported += res.imported
            skipped += res.skipped
            if (res.warnings) collected.push(...res.warnings)
          } catch (err) {
            failures.push(`${name}: ${errorMessage(err)}`)
            break
          }
        }
        for (const row of payload) alreadyImported.add(row.regNo.toLowerCase())
      }
      const parts = [`Imported ${imported} from ${matched} sheets`, `skipped ${skipped}`]
      if (unmatched.length > 0) parts.push(`unmatched sheets: ${unmatched.join(', ')}`)
      if (failures.length > 0) parts.push(`errors: ${failures.join('; ')}`)
      setResult(parts.join(' · '))
      setWarnings(collected.slice(0, 50))
      if (unmatched.length > 0 || failures.length > 0) {
        setError('Some sheets could not be imported. See the summary above.')
      }
      setSelected(new Set())
      onRefresh()
    } finally {
      setImportingAll(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void parseFile(file)
              e.target.value = ''
            }}
          />
          <button
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950"
          >
            <FileSpreadsheet size={16} /> Select Excel File
          </button>
          {fileName && (
            <span className="inline-flex items-center gap-2 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
              {fileName}
              <button onClick={clearFile} className="text-slate-500 hover:text-slate-800">
                <X size={13} />
              </button>
            </span>
          )}
          {sheetNames.length > 1 && (
            <label className="text-xs font-medium text-slate-600">
              Sheet
              <select
                value={activeSheet}
                onChange={(e) => applySheet(e.target.value)}
                className="ml-2 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                {sheetNames.map((name) => (
                  <option key={name} value={name}>
                    {name} ({sheetRows[name]?.length ?? 0})
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="text-xs text-slate-500">
            {rows.length > 0
              ? `${rows.length} rows${sheetNames.length > 1 ? ` in ${activeSheet}` : ''}`
              : 'Serial no, REG NO, Name'}
          </span>
        </div>
        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <AlertCircle size={14} className="mt-0.5 shrink-0" /> {error}
          </div>
        )}
        {result && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            <CheckCircle2 size={14} /> {result}
          </div>
        )}
        {warnings.length > 0 && (
          <div className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertCircle size={14} /> Import warnings
            </p>
            <ul className="list-inside list-disc space-y-0.5">
              {warnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <>
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-4">
            <label className="text-xs font-medium text-slate-600">
              Batch
              <select
                value={batchId}
                onChange={(e) => {
                  setBatchId(e.target.value)
                  const firstProgram = academic.programs.find((p) => p.batchId === e.target.value)
                  setProgramId(firstProgram?.id ?? '')
                  const firstSection = academic.sections.find(
                    (s) => s.programId === firstProgram?.id
                  )
                  setSectionId(firstSection?.id ?? '')
                }}
                className={`${inputClass} mt-1`}
              >
                <option value="">Select batch</option>
                {academic.batches.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.batchCode} — {item.title || 'Batch'}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-600">
              Program
              <select
                value={programId}
                onChange={(e) => {
                  setProgramId(e.target.value)
                  const firstSection = academic.sections.find((s) => s.programId === e.target.value)
                  setSectionId(firstSection?.id ?? '')
                }}
                className={`${inputClass} mt-1`}
              >
                <option value="">Select program</option>
                {programs.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.programName} ({item.programCode})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-600">
              Section
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                className={`${inputClass} mt-1`}
              >
                <option value="">Select section</option>
                {sections.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.classLabel}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-col justify-end gap-2">
              <button
                onClick={() => void importSelected()}
                disabled={!sectionId || selected.size === 0 || importingSelected || importingAll}
                className="w-full rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {importingSelected ? 'Importing…' : `Import Selected (${selected.size})`}
              </button>
              {sheetNames.length > 1 && (
                <button
                  onClick={() => void importAllSheets()}
                  disabled={importingAll || importingSelected}
                  className="w-full rounded-lg border border-blue-900 px-4 py-2 text-sm font-semibold text-blue-900 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {importingAll ? 'Importing…' : `Import All Sheets (${sheetNames.length})`}
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
              <div className="relative min-w-[220px] flex-1">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search REG NO or name"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-blue-900"
                />
              </div>
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={hideImported}
                  onChange={(e) => setHideImported(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300"
                />
                Hide Imported
              </label>
              <div className="flex items-center gap-1">
                <input
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="w-16 rounded-md border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-blue-900"
                  placeholder="From"
                />
                <span className="text-xs text-slate-400">–</span>
                <input
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="w-16 rounded-md border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-blue-900"
                  placeholder="To"
                />
                <button
                  onClick={selectRange}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Select Range
                </button>
              </div>
              <button
                onClick={selectAllFiltered}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Select All Visible ({selectableVisible.length})
              </button>
              <button
                onClick={() => setSelected(new Set())}
                className="rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100"
              >
                Clear
              </button>
              {selected.size > 0 && (
                <span className="rounded-md bg-blue-50 px-2 py-1 text-xs font-medium text-blue-900">
                  {selected.size} selected
                </span>
              )}
            </div>

            <div className="max-h-[520px] overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="w-10 px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label="Select all visible students"
                        checked={allVisibleSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected
                        }}
                        onChange={toggleVisible}
                        disabled={selectableVisible.length === 0}
                        className="h-3.5 w-3.5 rounded border-slate-300"
                      />
                    </th>
                    <th className="w-16 px-3 py-2">#</th>
                    <th className="px-3 py-2">REG NO</th>
                    <th className="px-3 py-2">Name</th>
                    <th className="w-24 px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, 800).map(({ row, index }, position) => {
                    const isImported = imported.has(row.regNo.toLowerCase())
                    return (
                      <tr key={`${row.regNo}-${index}`} className="border-t border-slate-100">
                        <td className="px-3 py-1.5">
                          <input
                            type="checkbox"
                            disabled={isImported}
                            checked={selected.has(index)}
                            onChange={() => toggle(index)}
                            className="h-3.5 w-3.5 rounded border-slate-300"
                          />
                        </td>
                        <td className="px-3 py-1.5 text-slate-500">{position + 1}</td>
                        <td className="px-3 py-1.5 font-medium text-slate-900">{row.regNo}</td>
                        <td className="px-3 py-1.5 text-slate-700">{row.name}</td>
                        <td className="px-3 py-1.5">
                          {isImported ? (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[12px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                              Imported
                            </span>
                          ) : (
                            <span className="text-slate-400">Ready</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {filtered.length === 0 && (
                <p className="px-4 py-8 text-center text-xs text-slate-500">No matching rows.</p>
              )}
              {filtered.length > 800 && (
                <p className="px-4 py-2 text-center text-xs text-slate-500">
                  Showing first 800 of {filtered.length} rows.
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

interface AddDropRow {
  regNo: string
  studentName: string
  courseCode: string
  subjectName: string
  targetClassLabel: string
  actionType: 'ADD' | 'DROP'
  isRepeat: boolean
  sourceBatchHint: string
  statusError?: string
}

function parseActionStatus(
  value: string,
  fallback: 'ADD' | 'DROP'
): { actionType: 'ADD' | 'DROP'; isRepeat: boolean; statusError?: string } {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim()
  const compact = normalized.replace(/\s+/g, '')
  if (!normalized) return { actionType: fallback, isRepeat: false }
  if (normalized.includes('repeat')) return { actionType: 'ADD', isRepeat: true }

  const addValues = new Set(['add', 'added', 'addition', 'readd', 're add', 'a'])
  const dropValues = new Set(['drop', 'dropped', 'remove', 'removed', 'withdraw', 'withdrawn', 'd'])
  if (addValues.has(normalized) || addValues.has(compact)) {
    return { actionType: 'ADD', isRepeat: false }
  }
  if (dropValues.has(normalized) || dropValues.has(compact)) {
    return { actionType: 'DROP', isRepeat: false }
  }
  return {
    actionType: fallback,
    isRepeat: false,
    statusError: `Unknown status "${value.trim()}". Use ADD or DROP.`
  }
}

function parseAddDropSheet(
  sheet: XLSX.WorkSheet,
  defaultAction: 'ADD' | 'DROP'
): AddDropRow[] | null {
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
  if (raw.length === 0) return []
  const regKey = findKey(raw[0], [
    'reg no',
    'regno',
    'registration no',
    'registration',
    'roll no',
    'reg'
  ])
  const nameKey = findKey(raw[0], ['name', 'student name', 'student'])
  const courseKey = findKey(raw[0], ['course code', 'coursecode', 'code', 'subject code'])
  const subjectKey = findKey(raw[0], ['subject name', 'subject', 'course name'])
  const classKey = findKey(raw[0], ['class name', 'class', 'section', 'target class'])
  const statusKey = findKey(raw[0], ['status', 'type', 'action', 'add drop', 'adddrop'])
  if (!regKey || !classKey) return null

  const parsed: AddDropRow[] = []
  for (const entry of raw) {
    const regNo = cell(entry, regKey)
    const targetClassLabel = cell(entry, classKey)
    if (!regNo || !targetClassLabel) continue
    const status = parseActionStatus(cell(entry, statusKey), defaultAction)
    parsed.push({
      regNo,
      studentName: cell(entry, nameKey),
      courseCode: cell(entry, courseKey),
      subjectName: cell(entry, subjectKey),
      targetClassLabel,
      actionType: status.actionType,
      isRepeat: status.isRepeat,
      sourceBatchHint: regNo.split('-')[0] ?? '',
      statusError: status.statusError
    })
  }
  return parsed
}

function addDropRecordStatus(
  record: AddDropRecord,
  academic: AcademicData
): { label: string; warn: boolean } {
  if (!record.mappedSectionId) return { label: 'Class not mapped', warn: true }
  const section = academic.sections.find((item) => item.id === record.mappedSectionId)
  if (!section) return { label: 'Class not found', warn: true }
  if (!record.courseCode.trim() && !record.subjectName.trim()) {
    return { label: 'No subject specified', warn: true }
  }
  const matched = academic.subjects
    .filter((subject) => subject.programId === section.programId)
    .filter((subject) =>
      addDropSubjectMatches(record, {
        courseCode: subject.courseCode,
        subjectName: subject.courseName
      })
    )
  if (matched.length === 0) return { label: 'Subject not found', warn: true }
  if (matched.length > 1) return { label: `Ambiguous (${matched.length} papers)`, warn: true }
  return { label: record.mappedClassLabel ?? section.classLabel, warn: false }
}

function AddDropImport({
  academic,
  students,
  addDrop,
  onRefresh
}: {
  academic: AcademicData
  students: DbStudent[]
  addDrop: AddDropRecord[]
  onRefresh: () => void
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [fileName, setFileName] = useState('')
  const [rows, setRows] = useState<AddDropRow[]>([])
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [defaultAction, setDefaultAction] = useState<'ADD' | 'DROP'>('ADD')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [recordQuery, setRecordQuery] = useState('')
  const [recordAction, setRecordAction] = useState<'ALL' | 'ADD' | 'DROP'>('ALL')
  const [recordPage, setRecordPage] = useState(0)
  const [previewSectionId, setPreviewSectionId] = useState('')
  const [previewSubjectId, setPreviewSubjectId] = useState('')
  const [previewPage, setPreviewPage] = useState(0)
  const [importing, setImporting] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const [pendingDelete, setPendingDelete] = useState<AddDropRecord | null>(null)
  const [deleting, setDeleting] = useState(false)

  const addDropCounts = useMemo(
    () => ({
      add: addDrop.filter((record) => record.actionType === 'ADD').length,
      drop: addDrop.filter((record) => record.actionType === 'DROP').length
    }),
    [addDrop]
  )

  const filteredAddDrop = useMemo(() => {
    const q = recordQuery.trim().toLowerCase()
    return addDrop.filter((record) => {
      if (recordAction !== 'ALL' && record.actionType !== recordAction) return false
      if (!q) return true
      return (
        record.regNo.toLowerCase().includes(q) ||
        record.studentName.toLowerCase().includes(q) ||
        record.courseCode.toLowerCase().includes(q) ||
        record.subjectName.toLowerCase().includes(q) ||
        record.targetClassLabel.toLowerCase().includes(q) ||
        (record.mappedClassLabel ?? '').toLowerCase().includes(q)
      )
    })
  }, [addDrop, recordAction, recordQuery])

  const previewSections = useMemo(
    () => [...academic.sections].sort((a, b) => a.classLabel.localeCompare(b.classLabel)),
    [academic.sections]
  )
  const previewSection = academic.sections.find((section) => section.id === previewSectionId)
  const previewSubjects = useMemo(
    () =>
      previewSection
        ? academic.subjects
            .filter((subject) => subject.programId === previewSection.programId)
            .sort((a, b) => a.courseCode.localeCompare(b.courseCode))
        : [],
    [academic.subjects, previewSection]
  )
  const previewSubject = previewSubjects.find((subject) => subject.id === previewSubjectId)
  const previewClass: SlotClassConfig | null = useMemo(() => {
    if (!previewSection || !previewSubject) return null
    return {
      sectionId: previewSection.id,
      classLabel: previewSection.classLabel,
      subjectId: previewSubject.id,
      subjectName: previewSubject.courseName,
      courseCode: previewSubject.courseCode,
      paperGroup: 1
    }
  }, [previewSection, previewSubject])
  const preview = useMemo(
    () =>
      previewClass
        ? resolveClassRosterDetailed(
            previewClass,
            students,
            addDrop,
            academic.sections,
            academic.programs
          )
        : { roster: [], dropped: [] },
    [previewClass, students, addDrop, academic]
  )

  const recordStatuses = useMemo(() => {
    const map = new Map<string, { label: string; warn: boolean }>()
    for (const record of addDrop) {
      map.set(record.id, addDropRecordStatus(record, academic))
    }
    return map
  }, [addDrop, academic])

  const warningCount = useMemo(
    () => [...recordStatuses.values()].filter((status) => status.warn).length,
    [recordStatuses]
  )

  const recordPageCount = Math.max(1, Math.ceil(filteredAddDrop.length / ADD_DROP_PAGE_SIZE))
  const safeRecordPage = Math.min(recordPage, recordPageCount - 1)
  const pagedAddDrop = useMemo(
    () =>
      filteredAddDrop.slice(
        safeRecordPage * ADD_DROP_PAGE_SIZE,
        safeRecordPage * ADD_DROP_PAGE_SIZE + ADD_DROP_PAGE_SIZE
      ),
    [filteredAddDrop, safeRecordPage]
  )

  const validRowIndexes = useMemo(
    () =>
      rows
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => !row.statusError)
        .map(({ index }) => index),
    [rows]
  )
  const previewPageCount = Math.max(1, Math.ceil(rows.length / IMPORT_PREVIEW_PAGE_SIZE))
  const safePreviewPage = Math.min(previewPage, previewPageCount - 1)
  const pagedRows = useMemo(
    () =>
      rows
        .map((row, index) => ({ row, index }))
        .slice(
          safePreviewPage * IMPORT_PREVIEW_PAGE_SIZE,
          safePreviewPage * IMPORT_PREVIEW_PAGE_SIZE + IMPORT_PREVIEW_PAGE_SIZE
        ),
    [rows, safePreviewPage]
  )

  function changePreviewSection(sectionId: string): void {
    setPreviewSectionId(sectionId)
    const section = academic.sections.find((item) => item.id === sectionId)
    const subject = section
      ? academic.subjects.find((item) => item.programId === section.programId)
      : undefined
    setPreviewSubjectId(subject?.id ?? '')
  }

  function previewRecord(record: AddDropRecord): void {
    const section = academic.sections.find((item) => item.id === record.mappedSectionId)
    if (!section) return
    const subjects = academic.subjects.filter((item) => item.programId === section.programId)
    const subject =
      subjects.find((item) =>
        addDropSubjectMatches(record, {
          courseCode: item.courseCode,
          subjectName: item.courseName
        })
      ) ?? subjects[0]
    setPreviewSectionId(section.id)
    setPreviewSubjectId(subject?.id ?? '')
    window.setTimeout(() => {
      document
        .getElementById('roster-preview')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
  }

  async function parseFile(file: File): Promise<void> {
    setError(null)
    setResult(null)
    setWarnings([])
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      if (workbook.SheetNames.length === 0) throw new Error('The Excel file has no sheets.')
      const parsed: AddDropRow[] = []
      let recognizedSheets = 0
      for (const name of workbook.SheetNames) {
        const sheetRows = parseAddDropSheet(workbook.Sheets[name], defaultAction)
        if (sheetRows === null) continue
        recognizedSheets++
        parsed.push(...sheetRows)
      }
      if (recognizedSheets === 0) {
        throw new Error('No add/drop sheet found. REG NO and Class Name columns are required.')
      }
      if (parsed.length === 0) throw new Error('No add/drop rows found.')
      setRows(parsed)
      setSelected(
        new Set(parsed.map((_, index) => index).filter((index) => !parsed[index].statusError))
      )
      setPreviewPage(0)
      setFileName(file.name)
    } catch (err) {
      setError(errorMessage(err))
      setRows([])
      setSelected(new Set())
      setFileName('')
    }
  }

  function toggleRow(index: number): void {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  function selectAllRows(): void {
    setSelected(new Set(validRowIndexes))
  }

  const allRowsSelected =
    validRowIndexes.length > 0 && validRowIndexes.every((index) => selected.has(index))
  const someRowsSelected = validRowIndexes.some((index) => selected.has(index)) && !allRowsSelected

  async function importRows(): Promise<void> {
    if (rows.length === 0) return
    const payload = rows.filter((row, index) => selected.has(index) && !row.statusError)
    if (payload.length === 0) {
      setError('Select at least one valid row to import.')
      return
    }
    setError(null)
    setResult(null)
    setWarnings([])
    setImporting(true)
    let imported = 0
    let skipped = 0
    let warningCount = 0
    const collected: string[] = []
    const failures: string[] = []
    try {
      for (let start = 0; start < payload.length; start += IMPORT_CHUNK_SIZE) {
        const chunk = payload.slice(start, start + IMPORT_CHUNK_SIZE)
        setResult(
          `Importing ${Math.min(start + chunk.length, payload.length)} of ${payload.length}...`
        )
        try {
          const res = await window.phase2.students.importAddDrop({ records: chunk })
          imported += res.imported
          skipped += res.skipped
          warningCount += res.warningCount ?? res.warnings?.length ?? 0
          if (res.warnings) collected.push(...res.warnings)
        } catch (err) {
          failures.push(errorMessage(err))
        }
      }
      if (failures.length > 0) {
        setError(`Import stopped with errors: ${failures.join('; ')}`)
        setResult(`Imported ${imported}, skipped ${skipped}.`)
      } else {
        const summary =
          `Imported ${imported}, skipped ${skipped}.` +
          (warningCount > 0 ? ` ${warningCount} row warning${warningCount === 1 ? '' : 's'}.` : '')
        setResult(summary)
        setRows([])
        setSelected(new Set())
        setFileName('')
      }
      setWarnings(collected.slice(0, 50))
      onRefresh()
    } finally {
      setImporting(false)
    }
  }


  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void parseFile(file)
              e.target.value = ''
            }}
          />
          <button
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950"
          >
            <FileSpreadsheet size={16} /> Select Excel File
          </button>
          {fileName && (
            <span className="inline-flex items-center gap-2 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
              {fileName}
              <button
                onClick={() => {
                  setRows([])
                  setSelected(new Set())
                  setFileName('')
                  setPreviewPage(0)
                  setWarnings([])
                  setResult(null)
                  setError(null)
                }}
                className="text-slate-500 hover:text-slate-800"
              >
                <X size={13} />
              </button>
            </span>
          )}
          <label className="text-xs font-medium text-slate-600">
            Default
            <select
              value={defaultAction}
              onChange={(e) => setDefaultAction(e.target.value === 'DROP' ? 'DROP' : 'ADD')}
              className="ml-2 rounded-md border border-slate-300 px-2 py-1.5 text-xs"
            >
              <option value="ADD">ADD</option>
              <option value="DROP">DROP</option>
            </select>
          </label>
          <span className="text-xs text-slate-500">
            {rows.length > 0
              ? `${rows.length} rows parsed`
              : 'REG NO, Name, Course, Class Name, Status'}
          </span>
          {rows.length > 0 && (
            <button
              onClick={() => void importRows()}
              disabled={selected.size === 0 || importing}
              className="ml-auto rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {importing ? 'Importing…' : `Import Selected (${selected.size})`}
            </button>
          )}
        </div>
        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <AlertCircle size={14} className="mt-0.5 shrink-0" /> {error}
          </div>
        )}
        {result && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            <CheckCircle2 size={14} /> {result}
          </div>
        )}
        {warnings.length > 0 && (
          <div className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertCircle size={14} /> Import warnings
            </p>
            <ul className="list-inside list-disc space-y-0.5">
              {warnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-900">Import Preview</h3>
            <span className="text-xs text-slate-500">
              {selected.size} of {rows.length} selected
            </span>
            {rows.length > validRowIndexes.length && (
              <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-amber-200">
                {rows.length - validRowIndexes.length} invalid row
                {rows.length - validRowIndexes.length === 1 ? '' : 's'} skipped
              </span>
            )}
            <button
              onClick={selectAllRows}
              className="ml-auto rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Select All
            </button>
            <button
              onClick={() => setSelected(new Set())}
              className="rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100"
            >
              Clear
            </button>
          </div>
          <div className="max-h-[360px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600">
                <tr>
                  <th className="w-10 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all add/drop rows"
                      checked={allRowsSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someRowsSelected
                      }}
                      onChange={() => {
                        if (allRowsSelected) setSelected(new Set())
                        else selectAllRows()
                      }}
                      disabled={validRowIndexes.length === 0}
                      className="h-3.5 w-3.5 rounded border-slate-300"
                    />
                  </th>
                  <th className="px-3 py-2">REG NO</th>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Course</th>
                  <th className="px-3 py-2">Subject</th>
                  <th className="px-3 py-2">Class Name</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Repeat</th>
                  <th className="px-3 py-2">Check</th>
                </tr>
              </thead>
              <tbody>
                {pagedRows.map(({ row, index }) => (
                  <tr
                    key={`${row.regNo}-${index}`}
                    className={`border-t border-slate-100 ${
                      row.statusError ? 'bg-amber-50/60' : ''
                    }`}
                  >
                    <td className="px-3 py-1.5">
                      <input
                        type="checkbox"
                        checked={selected.has(index)}
                        onChange={() => toggleRow(index)}
                        disabled={Boolean(row.statusError)}
                        className="h-3.5 w-3.5 rounded border-slate-300"
                      />
                    </td>
                    <td className="px-3 py-1.5 font-medium text-slate-900">{row.regNo}</td>
                    <td className="px-3 py-1.5 text-slate-700">{row.studentName}</td>
                    <td className="px-3 py-1.5 text-slate-700">{row.courseCode}</td>
                    <td className="px-3 py-1.5 text-slate-700">{row.subjectName}</td>
                    <td className="px-3 py-1.5 text-slate-700">{row.targetClassLabel}</td>
                    <td className="px-3 py-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[12px] font-semibold ring-1 ${
                          row.actionType === 'DROP'
                            ? 'bg-rose-50 text-rose-700 ring-rose-200'
                            : 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                        }`}
                      >
                        {row.actionType}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-slate-600">{row.isRepeat ? 'Yes' : ''}</td>
                    <td className="px-3 py-1.5">
                      {row.statusError ? (
                        <span className="text-xs font-medium text-amber-700">
                          {row.statusError}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">OK</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-2 text-xs text-slate-500">
              <span>
                Showing {rows.length === 0 ? 0 : safePreviewPage * IMPORT_PREVIEW_PAGE_SIZE + 1}–
                {Math.min((safePreviewPage + 1) * IMPORT_PREVIEW_PAGE_SIZE, rows.length)} of{' '}
                {rows.length}
              </span>
              <div className="ml-auto flex items-center gap-1">
                <button
                  onClick={() => setPreviewPage(Math.max(0, safePreviewPage - 1))}
                  disabled={safePreviewPage === 0}
                  className="rounded border border-slate-300 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  Previous
                </button>
                <span>
                  Page {safePreviewPage + 1} of {previewPageCount}
                </span>
                <button
                  onClick={() =>
                    setPreviewPage(Math.min(previewPageCount - 1, safePreviewPage + 1))
                  }
                  disabled={safePreviewPage >= previewPageCount - 1}
                  className="rounded border border-slate-300 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-900">Add/Drop Records</h3>
            <span className="text-xs text-slate-500">
              {addDropCounts.add} added · {addDropCounts.drop} dropped · Showing{' '}
              {filteredAddDrop.length} of {addDrop.length}
            </span>
            {warningCount > 0 && (
              <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-amber-200">
                {warningCount} need attention
              </span>
            )}
            <div className="relative ml-auto min-w-[220px]">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={recordQuery}
                onChange={(e) => {
                  setRecordQuery(e.target.value)
                  setRecordPage(0)
                }}
                placeholder="Search student or subject"
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-blue-900"
              />
            </div>
            <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
              {(['ALL', 'ADD', 'DROP'] as const).map((value) => (
                <button
                  key={value}
                  onClick={() => {
                    setRecordAction(value)
                    setRecordPage(0)
                  }}
                  className={`rounded-md px-2 py-1 text-xs font-semibold transition ${
                    recordAction === value
                      ? 'bg-blue-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {value === 'ALL'
                    ? `All (${addDrop.length})`
                    : value === 'ADD'
                      ? `Added (${addDropCounts.add})`
                      : `Dropped (${addDropCounts.drop})`}
                </button>
              ))}
            </div>
          </div>
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full min-w-[960px] text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2">REG NO</th>
                  <th className="px-3 py-2">Student</th>
                  <th className="px-3 py-2">Course</th>
                  <th className="px-3 py-2">Subject</th>
                  <th className="px-3 py-2">Target Class</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="w-8 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {pagedAddDrop.map((record) => {
                  const status = recordStatuses.get(record.id) ?? { label: '', warn: false }
                  return (
                    <tr key={record.id} className="border-t border-slate-100">
                      <td className="px-3 py-1.5 font-medium text-slate-900">{record.regNo}</td>
                      <td className="px-3 py-1.5 text-slate-700">{record.studentName}</td>
                      <td className="px-3 py-1.5 text-slate-700">{record.courseCode || '—'}</td>
                      <td className="px-3 py-1.5 text-slate-700">{record.subjectName || '—'}</td>
                      <td className="px-3 py-1.5 text-slate-700">{record.targetClassLabel}</td>
                      <td className="px-3 py-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[12px] font-semibold ring-1 ${
                            record.actionType === 'DROP'
                              ? 'bg-rose-50 text-rose-700 ring-rose-200'
                              : 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                          }`}
                        >
                          {record.actionType}
                        </span>
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="flex items-center gap-2">
                          <span className={status.warn ? 'text-amber-700' : 'text-slate-600'}>
                            {status.label}
                          </span>
                          {record.mappedSectionId && (
                            <button
                              onClick={() => previewRecord(record)}
                              className="rounded border border-slate-300 px-1.5 py-0.5 text-[12px] font-medium text-slate-600 hover:bg-slate-50"
                            >
                              Preview
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        <button
                          onClick={() => setPendingDelete(record)}
                          disabled={deleting}
                          className="rounded p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                          title="Delete record"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {filteredAddDrop.length === 0 && (
              <p className="px-4 py-8 text-center text-xs text-slate-500">
                {addDrop.length === 0 ? 'No add/drop records.' : 'No matching add/drop records.'}
              </p>
            )}
            {filteredAddDrop.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-2 text-xs text-slate-500">
                <span>
                  Showing {safeRecordPage * ADD_DROP_PAGE_SIZE + 1}–
                  {Math.min((safeRecordPage + 1) * ADD_DROP_PAGE_SIZE, filteredAddDrop.length)} of{' '}
                  {filteredAddDrop.length}
                </span>
                <div className="ml-auto flex items-center gap-1">
                  <button
                    onClick={() => setRecordPage(Math.max(0, safeRecordPage - 1))}
                    disabled={safeRecordPage === 0}
                    className="rounded border border-slate-300 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span>
                    Page {safeRecordPage + 1} of {recordPageCount}
                  </span>
                  <button
                    onClick={() => setRecordPage(Math.min(recordPageCount - 1, safeRecordPage + 1))}
                    disabled={safeRecordPage >= recordPageCount - 1}
                    className="rounded border border-slate-300 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div id="roster-preview" className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-900">Roster Preview</h3>
            <span className="text-xs text-slate-500">
              {preview.roster.length} included · {preview.dropped.length} drop record(s)
            </span>
            <span className="ml-auto text-xs text-slate-500">
              Uses the same logic as seating generation.
            </span>
          </div>
          <div className="grid gap-3 border-b border-slate-200 px-4 py-3 md:grid-cols-2">
            <label className="text-xs font-medium text-slate-600">
              Class
              <select
                value={previewSectionId}
                onChange={(e) => changePreviewSection(e.target.value)}
                className={`${inputClass} mt-1`}
              >
                <option value="">Select class</option>
                {previewSections.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.classLabel}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-600">
              Subject
              <select
                value={previewSubjectId}
                onChange={(e) => setPreviewSubjectId(e.target.value)}
                disabled={!previewSection || previewSubjects.length === 0}
                className={`${inputClass} mt-1 disabled:bg-slate-50`}
              >
                <option value="">
                  {previewSection ? 'Select subject' : 'Select a class first'}
                </option>
                {previewSubjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.courseCode} — {subject.courseName}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {previewClass ? (
            <div className="grid gap-4 p-4 lg:grid-cols-2">
              <div className="rounded-lg border border-slate-200">
                <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
                  <h4 className="text-xs font-semibold text-slate-900">Included</h4>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[12px] font-medium text-slate-600">
                    {preview.roster.length}
                  </span>
                </div>
                <div className="max-h-[280px] overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2">REG NO</th>
                        <th className="px-3 py-2">Name</th>
                        <th className="px-3 py-2">Type</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.roster.map((student) => (
                        <tr key={student.regNo} className="border-t border-slate-100">
                          <td className="px-3 py-1.5 font-medium text-slate-900">
                            {student.regNo}
                          </td>
                          <td className="px-3 py-1.5 text-slate-700">{student.name}</td>
                          <td className="px-3 py-1.5">
                            {student.isRepeatAdd ? (
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[12px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                                Added / Repeat
                              </span>
                            ) : (
                              <span className="text-slate-500">Regular</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {preview.roster.length === 0 && (
                    <p className="px-3 py-8 text-center text-xs text-slate-500">
                      No students for this class and subject.
                    </p>
                  )}
                </div>
              </div>
              <div className="rounded-lg border border-rose-200">
                <div className="flex items-center gap-2 border-b border-rose-200 px-3 py-2">
                  <h4 className="text-xs font-semibold text-rose-800">Excluded by DROP</h4>
                  <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[12px] font-medium text-rose-700">
                    {preview.dropped.length}
                  </span>
                </div>
                <div className="max-h-[280px] overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-rose-50/70 text-rose-700">
                      <tr>
                        <th className="px-3 py-2">REG NO</th>
                        <th className="px-3 py-2">Name</th>
                        <th className="px-3 py-2">Target Class</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.dropped.map((record) => (
                        <tr key={record.id} className="border-t border-rose-100">
                          <td className="px-3 py-1.5 font-medium text-slate-900">{record.regNo}</td>
                          <td className="px-3 py-1.5 text-slate-700">{record.studentName}</td>
                          <td className="px-3 py-1.5 text-slate-700">{record.targetClassLabel}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {preview.dropped.length === 0 && (
                    <p className="px-3 py-8 text-center text-xs text-slate-500">
                      No drops for this class and subject.
                    </p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <p className="px-4 py-8 text-center text-xs text-slate-500">
              Select a class and subject to preview the effective list.
            </p>
          )}
        </div>
      </div>

      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 px-4"
          onClick={() => {
            if (!deleting) setPendingDelete(null)
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 rounded-full bg-rose-50 p-2 text-rose-700 ring-1 ring-rose-200">
                <AlertTriangle size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold text-slate-900">Delete add/drop record?</h3>
                <p className="mt-1 text-sm leading-6 text-slate-600">
                  Delete {pendingDelete.actionType} record for{' '}
                  <span className="font-semibold text-slate-900">{pendingDelete.regNo}</span>? This
                  cannot be undone.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                onClick={() => setPendingDelete(null)}
                disabled={deleting}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  const target = pendingDelete
                  setDeleting(true)
                  setError(null)
                  try {
                    await window.phase2.students.deleteAddDrop(target.id)
                    setPendingDelete(null)
                    await Promise.resolve(onRefresh())
                  } catch (err) {
                    setError(errorMessage(err))
                  } finally {
                    setDeleting(false)
                  }
                }}
                disabled={deleting}
                className="rounded-lg bg-rose-600 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deleting ? 'Deleting…' : 'Delete Record'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Records({
  academic,
  students,
  addDrop,
  onRefresh
}: {
  academic: AcademicData
  students: DbStudent[]
  addDrop: AddDropRecord[]
  onRefresh: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [batchId, setBatchId] = useState('')
  const [programId, setProgramId] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [pendingDeleteStudent, setPendingDeleteStudent] = useState<DbStudent | null>(null)
  const [deletingStudent, setDeletingStudent] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const studentBatchIds = useMemo(
    () => new Set(students.map((student) => student.batchId)),
    [students]
  )
  const studentProgramIds = useMemo(
    () => new Set(students.map((student) => student.programId)),
    [students]
  )
  const studentSectionIds = useMemo(
    () => new Set(students.map((student) => student.sectionId)),
    [students]
  )

  const batchOptions = useMemo(
    () =>
      academic.batches
        .filter((batch) => studentBatchIds.has(batch.id))
        .sort((a, b) => a.batchCode.localeCompare(b.batchCode, undefined, { numeric: true })),
    [academic.batches, studentBatchIds]
  )
  const programOptions = useMemo(
    () =>
      academic.programs
        .filter(
          (program) =>
            studentProgramIds.has(program.id) && (!batchId || program.batchId === batchId)
        )
        .sort((a, b) => a.programName.localeCompare(b.programName)),
    [academic.programs, studentProgramIds, batchId]
  )
  const programBatchIds = useMemo(
    () => new Map(academic.programs.map((program) => [program.id, program.batchId])),
    [academic.programs]
  )
  const sectionOptions = useMemo(
    () =>
      academic.sections
        .filter((section) => {
          if (!studentSectionIds.has(section.id)) return false
          if (programId) return section.programId === programId
          if (batchId) return programBatchIds.get(section.programId) === batchId
          return true
        })
        .sort((a, b) => a.classLabel.localeCompare(b.classLabel)),
    [academic.sections, studentSectionIds, programId, batchId, programBatchIds]
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return students.filter((student) => {
      if (batchId && student.batchId !== batchId) return false
      if (programId && student.programId !== programId) return false
      if (sectionId && student.sectionId !== sectionId) return false
      if (!q) return true
      return (
        student.regNo.toLowerCase().includes(q) ||
        student.name.toLowerCase().includes(q) ||
        student.classLabel.toLowerCase().includes(q) ||
        student.batchCode.toLowerCase().includes(q) ||
        student.programName.toLowerCase().includes(q)
      )
    })
  }, [students, query, batchId, programId, sectionId])

  const hasFilters = Boolean(query.trim() || batchId || programId || sectionId)

  function clearFilters(): void {
    setQuery('')
    setBatchId('')
    setProgramId('')
    setSectionId('')
  }

  const classCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const student of students) {
      map.set(student.classLabel, (map.get(student.classLabel) ?? 0) + 1)
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [students])

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Students" value={students.length} />
        <Stat label="Add/Drop" value={addDrop.length} />
        <Stat label="Sections" value={academic.sections.length} />
        <Stat label="Classes" value={classCounts.length} />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3">
          <h3 className="text-sm font-semibold text-slate-900">Student Records</h3>
          <span className="text-xs text-slate-500">
            Showing {filtered.length} of {students.length}
          </span>
          <div className="relative ml-auto min-w-[240px]">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search records"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-blue-900"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2">
          <label className="text-xs font-medium text-slate-600">
            Batch
            <select
              value={batchId}
              onChange={(e) => {
                setBatchId(e.target.value)
                setProgramId('')
                setSectionId('')
              }}
              className="ml-1.5 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none focus:border-blue-900"
            >
              <option value="">All batches</option>
              {batchOptions.map((batch) => (
                <option key={batch.id} value={batch.id}>
                  {batch.batchCode}
                  {batch.title ? ` — ${batch.title}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-600">
            Program
            <select
              value={programId}
              onChange={(e) => {
                setProgramId(e.target.value)
                setSectionId('')
              }}
              className="ml-1.5 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none focus:border-blue-900"
            >
              <option value="">All programs</option>
              {programOptions.map((program) => (
                <option key={program.id} value={program.id}>
                  {program.programName} ({program.programCode})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-600">
            Section / Class
            <select
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              className="ml-1.5 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none focus:border-blue-900"
            >
              <option value="">All sections</option>
              {sectionOptions.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.classLabel}
                </option>
              ))}
            </select>
          </label>
          <button
            onClick={clearFilters}
            disabled={!hasFilters}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Clear filters
          </button>
        </div>
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2">REG NO</th>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Batch</th>
                <th className="px-3 py-2">Program</th>
                <th className="px-3 py-2">Class</th>
                <th className="w-8 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 800).map((student) => (
                <tr key={student.id} className="border-t border-slate-100">
                  <td className="px-3 py-1.5 font-medium text-slate-900">{student.regNo}</td>
                  <td className="px-3 py-1.5 text-slate-700">{student.name}</td>
                  <td className="px-3 py-1.5 text-slate-600">{student.batchCode}</td>
                  <td className="px-3 py-1.5 text-slate-600">{student.programName}</td>
                  <td className="px-3 py-1.5 text-slate-700">{student.classLabel}</td>
                  <td className="px-2 py-1.5">
                    <button
                      onClick={() => {
                        setDeleteError(null)
                        setPendingDeleteStudent(student)
                      }}
                      disabled={deletingStudent}
                      className="rounded p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      title="Delete student"
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <p className="px-4 py-10 text-center text-xs text-slate-500">No student records.</p>
          )}
        </div>
      </div>

      {deleteError && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <p>{deleteError}</p>
        </div>
      )}

      {pendingDeleteStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 px-4"
          onClick={() => {
            if (!deletingStudent) setPendingDeleteStudent(null)
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 rounded-full bg-rose-50 p-2 text-rose-700 ring-1 ring-rose-200">
                <AlertTriangle size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold text-slate-900">Delete student?</h3>
                <p className="mt-1 text-sm leading-6 text-slate-600">
                  Delete{' '}
                  <span className="font-semibold text-slate-900">
                    {pendingDeleteStudent.regNo}
                  </span>
                  ? This cannot be undone.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                onClick={() => setPendingDeleteStudent(null)}
                disabled={deletingStudent}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  const target = pendingDeleteStudent
                  setDeletingStudent(true)
                  setDeleteError(null)
                  try {
                    await window.phase2.students.delete(target.id)
                    setPendingDeleteStudent(null)
                    await Promise.resolve(onRefresh())
                  } catch (err) {
                    setDeleteError(errorMessage(err))
                  } finally {
                    setDeletingStudent(false)
                  }
                }}
                disabled={deletingStudent}
                className="rounded-lg bg-rose-600 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deletingStudent ? 'Deleting…' : 'Delete Student'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }): React.JSX.Element {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-0.5 text-xl font-semibold text-slate-900">{value}</p>
    </div>
  )
}

export default memo(StudentsTab)
