import type { BatchGroup, StudentParseResult, StudentRow } from '../types/student'
import { BATCH_COLORS } from '../types/student'

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function pickColumn(row: Record<string, unknown>, candidates: string[]): string {
  const entries = Object.entries(row)
  for (const candidate of candidates) {
    const found = entries.find(([k]) => normalizeKey(k) === normalizeKey(candidate))
    if (found && found[1] !== undefined && found[1] !== null) return String(found[1]).trim()
  }
  return ''
}

export function extractBatchCode(regNo: string): string {
  const clean = regNo.trim()
  // Batch prefix is everything before the final roll-number segment.
  // Examples: 24-NTU-CS-FL-1130 -> 24-NTU-CS-FL, 26-NTU-CS-FL-1130 -> 26-NTU-CS-FL
  const match = clean.match(/^(.*)-(\d+)$/)
  if (match && match[1]) return match[1].trim()
  return clean || 'UNKNOWN'
}

export function parseStudentRows(
  rows: Record<string, unknown>[],
  fileName: string
): StudentParseResult {
  if (rows.length === 0) {
    throw new Error('The Excel sheet is empty.')
  }

  const keys = Object.keys(rows[0] ?? {}).map(normalizeKey)
  const hasReg = keys.some((k) => ['regno', 'registrationno', 'registrationnumber', 'rollno'].includes(k))
  const hasName = keys.some((k) => ['name', 'studentname'].includes(k))
  const hasSerial = keys.some((k) => ['serialno', 'srno', 'sno', 'serialnumber', 'serial'].includes(k))
  const missing: string[] = []
  if (!hasSerial) missing.push('Serial no')
  if (!hasReg) missing.push('REG NO')
  if (!hasName) missing.push('Name')
  if (missing.length > 0) {
    throw new Error(`Missing required column(s): ${missing.join(', ')}. Expected columns: Serial no, REG NO, Name.`)
  }

  const warnings: string[] = []
  const students: StudentRow[] = []

  rows.forEach((row, index) => {
    const serialNo = pickColumn(row, ['Serial no', 'Sr No', 'S.No', 'Serial', 'Serial Number']) || String(index + 1)
    const regNo = pickColumn(row, ['REG NO', 'Reg No', 'Registration No', 'Registration Number', 'Roll No'])
    const name = pickColumn(row, ['Name', 'Student Name'])
    if (!regNo && !name) return // skip empty rows
    if (!regNo) {
      warnings.push(`Row ${index + 2}: missing REG NO, skipped.`)
      return
    }
    students.push({
      serialNo,
      regNo,
      name: name || '-',
      batchCode: extractBatchCode(regNo)
    })
  })

  if (students.length === 0) {
    throw new Error('No valid student rows were found in the sheet.')
  }

  const batchMap = new Map<string, StudentRow[]>()
  for (const s of students) {
    const list = batchMap.get(s.batchCode) ?? []
    list.push(s)
    batchMap.set(s.batchCode, list)
  }

  const batches: BatchGroup[] = Array.from(batchMap.entries()).map(([batchCode, list], i) => ({
    batchCode,
    color: BATCH_COLORS[i % BATCH_COLORS.length],
    students: list
  }))

  return { fileName, students, batches, warnings }
}
