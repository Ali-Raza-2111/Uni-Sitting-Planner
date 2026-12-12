import { app } from 'electron'
import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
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

export async function initDatabase(): Promise<DatabaseSync> {
  if (db) return db
  const dbPath = path.join(app.getPath('userData'), 'university_seating.db')
  db = new DatabaseSync(dbPath)
  db.exec(SCHEMA)
  migrateRosterSchema(db)
  await migratePhase1Rooms(db)
  return db
}

export function closeDatabase(): void {
  if (db) {
    db.close()
    db = null
  }
}
