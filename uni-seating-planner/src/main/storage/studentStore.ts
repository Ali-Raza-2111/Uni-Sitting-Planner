import { app } from 'electron'
import { existsSync } from 'fs'
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import path from 'path'
import type { StudentParseResult } from '../../shared/types/student'

function getDbPath(): string {
  return path.join(app.getPath('userData'), 'students.json')
}

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, content, 'utf-8')
  await rename(tmp, filePath)
}

export async function getSavedStudents(): Promise<StudentParseResult | null> {
  const dbPath = getDbPath()
  if (!existsSync(dbPath)) return null
  try {
    const raw = await readFile(dbPath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<StudentParseResult> | null
    if (!parsed || !Array.isArray(parsed.students) || !Array.isArray(parsed.batches)) return null
    return {
      fileName: typeof parsed.fileName === 'string' ? parsed.fileName : 'Saved students',
      students: parsed.students,
      batches: parsed.batches,
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : []
    }
  } catch (err) {
    console.error('Failed to read students.json:', err)
    return null
  }
}

export async function saveStudents(data: StudentParseResult): Promise<void> {
  await atomicWrite(getDbPath(), JSON.stringify(data, null, 2))
}

export async function clearStudents(): Promise<void> {
  await atomicWrite(getDbPath(), JSON.stringify(null))
}
