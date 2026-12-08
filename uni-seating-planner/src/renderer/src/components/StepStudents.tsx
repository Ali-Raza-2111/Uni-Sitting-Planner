import { useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { Upload, X, AlertCircle, Users } from 'lucide-react'
import excelLogo from '../assets/excel-logo.svg'
import type { StudentParseResult } from '@shared/types/student'
import { parseStudentRows } from '@shared/utils/studentParser'

interface Props {
  studentData: StudentParseResult | null
  onLoaded: (data: StudentParseResult) => void
  onClear: () => void
}

export default function StepStudents({ studentData, onLoaded, onClear }: Props): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [parsing, setParsing] = useState(false)

  async function handleFile(file: File): Promise<void> {
    setError(null)
    setParsing(true)
    try {
      const buffer = await file.arrayBuffer()
      const wb = XLSX.read(buffer, { type: 'array' })
      const firstSheetName = wb.SheetNames[0]
      if (!firstSheetName) throw new Error('The Excel file has no sheets.')
      const sheet = wb.Sheets[firstSheetName]
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
      const parsed = parseStudentRows(rows, file.name)
      onLoaded(parsed)
    } catch (err) {
      console.error(err)
      setError(err instanceof Error ? err.message : 'Failed to parse the Excel file.')
    } finally {
      setParsing(false)
    }
  }

  function onInputChange(e: React.ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0]
    if (file) void handleFile(file)
    e.target.value = ''
  }

  function onDrop(e: React.DragEvent): void {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    if (file) void handleFile(file)
  }

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-6 flex items-center gap-3">
        <img src={excelLogo} alt="Microsoft Excel" className="h-11 w-11 shrink-0" />
        <div>
          <h2 className="text-2xl font-semibold text-slate-900">Students</h2>
          <p className="mt-1 text-sm text-slate-600">Upload the exam Excel sheet.</p>
        </div>
      </div>

      {!studentData ? (
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`rounded-xl border border-dashed p-10 text-center transition ${
            dragOver ? 'border-blue-900 bg-blue-50/40' : 'border-slate-300 bg-white'
          }`}
        >
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-xl bg-emerald-50 ring-1 ring-emerald-100">
            <img src={excelLogo} alt="Microsoft Excel" className="h-12 w-12" />
          </div>
          <h3 className="mt-4 text-lg font-semibold text-slate-900">Select Excel File</h3>
          <p className="mt-2 inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
            Single sheet • Columns: Serial no, REG NO, Name
          </p>
          <div className="mt-5">
            <button
              onClick={() => inputRef.current?.click()}
              disabled={parsing}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-950 disabled:opacity-60"
            >
              <Upload size={16} />
              {parsing ? 'Reading...' : 'Select Excel File'}
            </button>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={onInputChange}
          />

          <p className="mt-4 text-xs text-slate-500">.xlsx or .xls</p>

          {error && (
            <div className="mx-auto mt-4 flex max-w-xl items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-left text-sm text-rose-700">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <div>{error}</div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 ring-1 ring-emerald-100">
                  <img src={excelLogo} alt="Microsoft Excel" className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-500">Loaded file</p>
                  <p className="text-base font-semibold text-slate-900">{studentData.fileName}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200">
                      <Users size={13} /> {studentData.students.length} students
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                      {studentData.batches.length} batch{studentData.batches.length === 1 ? '' : 'es'} detected
                    </span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => {
                  setError(null)
                  onClear()
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <X size={14} /> Change File
              </button>
            </div>

            {studentData.warnings.length > 0 && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {studentData.warnings.slice(0, 3).map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">Detected Batches</h3>
            <p className="mt-1 text-xs text-slate-500">Each batch gets a distinct color for the seating plan.</p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {studentData.batches.map((batch) => (
                <div key={batch.batchCode} className="rounded-xl border border-slate-200 p-4" style={{ borderLeftColor: batch.color, borderLeftWidth: 4 }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2">
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: batch.color }} />
                      <span className="font-mono text-sm font-semibold text-slate-900">{batch.batchCode}</span>
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                      {batch.students.length}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    {batch.students[0]?.regNo} … {batch.students[batch.students.length - 1]?.regNo}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <div>{error}</div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
