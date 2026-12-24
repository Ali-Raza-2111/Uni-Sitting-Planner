import { app } from 'electron'
import { existsSync } from 'fs'
import { copyFile, readFile, rm } from 'fs/promises'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import type { Room } from '../../shared/types/room'
import {
  buildSampleRooms,
  calculateRoomStats,
  normalizeRoom
} from '../../shared/utils/seatGenerator'

let db: DatabaseSync | null = null

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  batch_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS programs (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  program_code TEXT NOT NULL,
  program_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(batch_id, program_code)
);

CREATE TABLE IF NOT EXISTS sections (
  id TEXT PRIMARY KEY,
  program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  section_name TEXT NOT NULL,
  class_label TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  course_code TEXT NOT NULL,
  course_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  reg_no TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE RESTRICT,
  program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE RESTRICT,
  section_id TEXT NOT NULL REFERENCES sections(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS add_drop_records (
  id TEXT PRIMARY KEY,
  reg_no TEXT NOT NULL,
  student_name TEXT NOT NULL DEFAULT '',
  course_code TEXT NOT NULL DEFAULT '',
  subject_name TEXT NOT NULL DEFAULT '',
  target_class_label TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('ADD','DROP')),
  source_batch_hint TEXT NOT NULL DEFAULT '',
  is_repeat INTEGER NOT NULL DEFAULT 0,
  mapped_section_id TEXT REFERENCES sections(id) ON DELETE SET NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  aisle_count INTEGER NOT NULL DEFAULT 0,
  sections_json TEXT NOT NULL,
  total_capacity INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exam_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  room_priority_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exam_slots (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
  exam_date TEXT NOT NULL,
  time_slot TEXT NOT NULL,
  slot_config_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS slot_allocations (
  slot_id TEXT PRIMARY KEY REFERENCES exam_slots(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
  generated_at TEXT NOT NULL,
  allocation_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS session_plan_versions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
  generated_at TEXT NOT NULL,
  slot_count INTEGER NOT NULL DEFAULT 0,
  assigned_count INTEGER NOT NULL DEFAULT 0,
  allocations_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seat_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot_id TEXT NOT NULL REFERENCES exam_slots(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL,
  room_name TEXT NOT NULL,
  seat_id TEXT NOT NULL,
  bench_id TEXT NOT NULL,
  section_index INTEGER NOT NULL,
  zone TEXT NOT NULL,
  row_num INTEGER NOT NULL,
  col_num INTEGER NOT NULL,
  reg_no TEXT NOT NULL COLLATE NOCASE,
  student_name TEXT NOT NULL,
  class_label TEXT NOT NULL,
  subject_name TEXT NOT NULL DEFAULT '',
  paper_group INTEGER NOT NULL DEFAULT 0,
  is_repeat_add INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_seat_alloc_slot ON seat_allocations(slot_id);
CREATE INDEX IF NOT EXISTS idx_seat_alloc_session ON seat_allocations(session_id);
CREATE INDEX IF NOT EXISTS idx_seat_alloc_reg ON seat_allocations(reg_no);
CREATE INDEX IF NOT EXISTS idx_seat_alloc_class ON seat_allocations(class_label);
CREATE INDEX IF NOT EXISTS idx_exam_slots_session ON exam_slots(session_id);
CREATE INDEX IF NOT EXISTS idx_session_plan_versions_session
  ON session_plan_versions(session_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_students_section ON students(section_id);
CREATE INDEX IF NOT EXISTS idx_add_drop_section ON add_drop_records(mapped_section_id);
`

export function getDb(): DatabaseSync {
  if (!db) throw new Error('Database is not initialised.')
  return db
}

function getRoomsJsonPath(): string {
  return path.join(app.getPath('userData'), 'rooms.json')
}

function isRoomLike(value: unknown): value is Partial<Room> {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.name === 'string' && typeof v.aisleCount === 'number' && Array.isArray(v.sections)
}

async function loadPhase1Rooms(): Promise<Room[]> {
  const filePath = getRoomsJsonPath()
  if (!existsSync(filePath)) return []
  try {
    const raw = await readFile(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { rooms?: unknown }).rooms)
        ? (parsed as { rooms: unknown[] }).rooms
        : []
    return list.filter(isRoomLike).map((r) => normalizeRoom(r))
  } catch (err) {
    console.error('Phase 1 room migration skipped:', err)
    return []
  }
}

function insertRoomRow(room: Room): void {
  const stats = calculateRoomStats(room)
  getDb()
    .prepare(
      `INSERT INTO rooms (id, name, aisle_count, sections_json, total_capacity, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         aisle_count = excluded.aisle_count,
         sections_json = excluded.sections_json,
         total_capacity = excluded.total_capacity,
         updated_at = excluded.updated_at`
    )
    .run(
      room.id,
      room.name,
      room.aisleCount,
      JSON.stringify(room.sections),
      stats.totalCapacity,
      room.createdAt,
      room.updatedAt
    )
}

async function migratePhase1Rooms(database: DatabaseSync): Promise<void> {
  const seeded = database.prepare(`SELECT value FROM meta WHERE key = 'rooms_seeded'`).get()
  if (seeded) return
  const count = database.prepare('SELECT COUNT(*) AS n FROM rooms').get() as
    { n: number } | undefined
  if ((count?.n ?? 0) > 0) {
    database.prepare(`INSERT INTO meta (key, value) VALUES ('rooms_seeded', '1')`).run()
    return
  }

  const oldRooms = await loadPhase1Rooms()
  const rooms = oldRooms.length > 0 ? oldRooms : buildSampleRooms()
  for (const room of rooms) insertRoomRow(room)
  database.prepare(`INSERT INTO meta (key, value) VALUES ('rooms_seeded', '1')`).run()
  if (oldRooms.length > 0) {
    console.info(`Migrated ${oldRooms.length} Phase 1 room(s) into SQLite.`)
  }
}

function tableColumns(database: DatabaseSync, table: string): Set<string> {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>
  return new Set(rows.map((row) => String(row.name ?? '')))
}

function migrateRoomDynamicAisles(database: DatabaseSync): void {
  const done = database
    .prepare(`SELECT value FROM meta WHERE key = 'room_dynamic_aisles_v1'`)
    .get()
  if (done) return
  const rows = database
    .prepare(
      `SELECT id, name, aisle_count, sections_json, created_at, updated_at FROM rooms`
    )
    .all() as Array<Record<string, unknown>>
  const update = database.prepare(`UPDATE rooms SET sections_json = ? WHERE id = ?`)
  for (const row of rows) {
    let parsedSections: unknown
    try {
      parsedSections = JSON.parse(String(row.sections_json ?? '[]'))
    } catch {
      continue
    }
    if (!Array.isArray(parsedSections)) continue
    const room = normalizeRoom({
      id: String(row.id ?? ''),
      name: String(row.name ?? ''),
      aisleCount: Number(row.aisle_count ?? 0) || 0,
      sections: parsedSections as Room['sections'],
      createdAt: String(row.created_at ?? ''),
      updatedAt: String(row.updated_at ?? '')
    })
    const nextSections = JSON.stringify(room.sections)
    if (nextSections !== String(row.sections_json ?? '')) {
      update.run(nextSections, String(row.id))
    }
  }
  database
    .prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('room_dynamic_aisles_v1', '1')`)
    .run()
}

function migrateSessionRoomPriority(database: DatabaseSync): void {
  const columns = tableColumns(database, 'exam_sessions')
  if (!columns.has('room_priority_json')) {
    database.exec(
      `ALTER TABLE exam_sessions ADD COLUMN room_priority_json TEXT NOT NULL DEFAULT '[]'`
    )
  }
}

function migrateRosterSchema(database: DatabaseSync): void {
  // Remove legacy add/drop alias table (aliases removed — mapping is direct only).
  database.exec('DROP TABLE IF EXISTS add_drop_aliases')

  const columns = tableColumns(database, 'add_drop_records')
  if (!columns.has('seq')) {
    database.exec('ALTER TABLE add_drop_records ADD COLUMN seq INTEGER NOT NULL DEFAULT 0')
  }

  // Keep only the newest copy of each logical record before enforcing uniqueness.
  database.exec(`
    DELETE FROM add_drop_records
    WHERE rowid NOT IN (
      SELECT MAX(rowid)
      FROM add_drop_records
      GROUP BY lower(reg_no), lower(course_code), lower(subject_name),
               lower(target_class_label), action_type
    )
  `)
  database.exec('UPDATE add_drop_records SET seq = rowid WHERE seq = 0')

  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_add_drop_unique
    ON add_drop_records (
      lower(reg_no), lower(course_code), lower(subject_name),
      lower(target_class_label), action_type
    )
  `)

  const revision = database
    .prepare(`SELECT value FROM meta WHERE key = 'roster_revision'`)
    .get() as { value?: string } | undefined
  if (!revision) {
    const max = database
      .prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM add_drop_records')
      .get() as { n?: number } | undefined
    database
      .prepare(`INSERT INTO meta (key, value) VALUES ('roster_revision', ?)`)
      .run(String(Number(max?.n ?? 0) || 0))
  }
}

function readRosterRevision(database: DatabaseSync): number {
  const row = database.prepare(`SELECT value FROM meta WHERE key = 'roster_revision'`).get() as
    { value?: string } | undefined
  return Number(row?.value ?? 0) || 0
}

export function getRosterRevision(): number {
  return readRosterRevision(getDb())
}

export function bumpRosterRevision(database: DatabaseSync = getDb()): number {
  const next = readRosterRevision(database) + 1
  database
    .prepare(
      `INSERT INTO meta (key, value) VALUES ('roster_revision', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(String(next))
  return next
}

export function getDatabasePath(): string {
  return path.join(app.getPath('userData'), 'university_seating.db')
}

export async function initDatabase(): Promise<DatabaseSync> {
  if (db) return db
  const dbPath = getDatabasePath()
  let opening: DatabaseSync | null = null
  try {
    opening = new DatabaseSync(dbPath)
    db = opening
    opening.exec(SCHEMA)
    migrateSessionRoomPriority(opening)
    migrateRosterSchema(opening)
    await migratePhase1Rooms(opening)
    migrateRoomDynamicAisles(opening)
    return opening
  } catch (err) {
    try {
      opening?.close()
    } catch {
      // Ignore close errors while handling the original failure.
    }
    db = null
    throw err
  }
}

export function closeDatabase(): void {
  if (db) {
    db.close()
    db = null
  }
}

const REQUIRED_TABLES = [
  'meta',
  'batches',
  'programs',
  'sections',
  'subjects',
  'students',
  'add_drop_records',
  'rooms',
  'exam_sessions',
  'exam_slots',
  'slot_allocations'
] as const

export interface DatabaseCounts {
  batches: number
  programs: number
  sections: number
  subjects: number
  students: number
  addDrop: number
  rooms: number
  sessions: number
  slots: number
  allocations: number
}

export interface DatabaseValidation {
  ok: boolean
  error?: string
  counts?: DatabaseCounts
}

/**
 * Validates that a file is a SQLite database created by this app.
 * Opens the file read-only when possible so it is not modified.
 */
export function validateDatabaseFile(filePath: string): DatabaseValidation {
  let candidate: DatabaseSync | null = null
  try {
    try {
      candidate = new DatabaseSync(filePath, { readOnly: true })
    } catch {
      // Fall back to a normal open (some filesystems cannot open WAL read-only).
      candidate = new DatabaseSync(filePath)
    }
    const tables = new Set(
      (
        candidate
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
          .all() as Array<{ name?: unknown }>
      ).map((row) => String(row.name ?? ''))
    )
    const missing = REQUIRED_TABLES.filter((table) => !tables.has(table))
    if (missing.length > 0) {
      return {
        ok: false,
        error: `This file is not a compatible University Sitting Planner database (missing: ${missing.join(', ')}).`
      }
    }
    const count = (table: string): number => {
      const row = candidate!.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as
        { n?: number } | undefined
      return Number(row?.n ?? 0) || 0
    }
    return {
      ok: true,
      counts: {
        batches: count('batches'),
        programs: count('programs'),
        sections: count('sections'),
        subjects: count('subjects'),
        students: count('students'),
        addDrop: count('add_drop_records'),
        rooms: count('rooms'),
        sessions: count('exam_sessions'),
        slots: count('exam_slots'),
        allocations: count('slot_allocations')
      }
    }
  } catch (err) {
    return {
      ok: false,
      error: `Could not read the selected database: ${err instanceof Error ? err.message : String(err)}`
    }
  } finally {
    try {
      candidate?.close()
    } catch {
      // Ignore close errors on invalid files.
    }
  }
}

/** Writes a consistent snapshot of the live database to the given path. */
export async function exportDatabaseTo(filePath: string): Promise<void> {
  if (path.resolve(filePath) === path.resolve(getDatabasePath())) {
    throw new Error('Choose a different location — this is the app’s active database file.')
  }
  const database = getDb()
  // Ensure the snapshot includes everything (WAL journal mode is used).
  database.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  await rm(filePath, { force: true })
  const escaped = filePath.replace(/'/g, "''")
  database.exec(`VACUUM INTO '${escaped}'`)
}

export interface ImportDatabaseResult {
  backupPath: string
  counts: DatabaseCounts
}

/**
 * Replaces the app database with the given file.
 * Keeps a copy of the current database next to it before replacing (safety).
 */
export async function importDatabaseFrom(filePath: string): Promise<ImportDatabaseResult> {
  const validation = validateDatabaseFile(filePath)
  if (!validation.ok || !validation.counts) {
    throw new Error(validation.error || 'The selected file is not a valid database.')
  }

  const dbPath = getDatabasePath()
  if (path.resolve(filePath) === path.resolve(dbPath)) {
    throw new Error('The selected file is the app’s current database. Choose a backup file instead.')
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = `${dbPath.replace(/\.db$/i, '')}.before-restore-${stamp}.db`

  // Flush WAL, close the live connection, then snapshot it for rollback.
  if (db) {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    closeDatabase()
  }
  if (existsSync(dbPath)) {
    await copyFile(dbPath, backupPath)
  }

  try {
    await copyFile(filePath, dbPath)
    await rm(`${dbPath}-wal`, { force: true })
    await rm(`${dbPath}-shm`, { force: true })
    await initDatabase()
  } catch (err) {
    // Restore the pre-import database if replacing failed.
    try {
      if (existsSync(backupPath)) {
        await copyFile(backupPath, dbPath)
        await rm(`${dbPath}-wal`, { force: true })
        await rm(`${dbPath}-shm`, { force: true })
      }
    } catch {
      // Ignore rollback errors; the original error is more useful.
    }
    await initDatabase().catch(() => undefined)
    throw err
  }

  return { backupPath, counts: validation.counts }
}
