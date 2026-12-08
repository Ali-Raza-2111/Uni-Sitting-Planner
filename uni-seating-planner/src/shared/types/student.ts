export interface StudentRow {
  serialNo: string
  regNo: string
  name: string
  batchCode: string
}

export interface BatchGroup {
  batchCode: string
  color: string
  students: StudentRow[]
}

export interface StudentParseResult {
  fileName: string
  students: StudentRow[]
  batches: BatchGroup[]
  warnings: string[]
}

export const BATCH_COLORS = [
  '#2563eb', // blue
  '#059669', // emerald
  '#d97706', // amber
  '#dc2626', // red
  '#7c3aed', // violet
  '#0891b2', // cyan
  '#be185d', // pink
  '#65a30d' // lime
]
