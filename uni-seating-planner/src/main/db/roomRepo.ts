import { dialog } from 'electron'
import { readFile, writeFile } from 'fs/promises'
import { getDb } from './database'
import type { ImportResult, Room, RoomExportBundle } from '../../shared/types/room'
import { calculateRoomStats, normalizeRoom } from '../../shared/utils/seatGenerator'

function text(value: unknown): string {
  return value == null ? '' : String(value)
}

function parseSections(value: string): unknown[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function getAllRooms(): Room[] {
  return getDb()
    .prepare('SELECT * FROM rooms ORDER BY name COLLATE NOCASE')
    .all()
    .map((row) =>
      normalizeRoom({
        id: text(row.id),
        name: text(row.name),
        aisleCount: Number(row.aisle_count ?? 0),
        sections: parseSections(text(row.sections_json)) as Room['sections'],
        createdAt: text(row.created_at),
        updatedAt: text(row.updated_at)
      })
    )
}

function writeRoom(room: Room): void {
  const db = getDb()
  const existing = db
    .prepare('SELECT created_at FROM rooms WHERE id = ?')
    .get(room.id) as { created_at: string } | undefined
  const stats = calculateRoomStats(room)
  db.prepare(
    `INSERT INTO rooms (id, name, aisle_count, sections_json, total_capacity, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       aisle_count = excluded.aisle_count,
       sections_json = excluded.sections_json,
       total_capacity = excluded.total_capacity,
       updated_at = excluded.updated_at`
  ).run(
    room.id,
    room.name,
    room.aisleCount,
    JSON.stringify(room.sections),
    stats.totalCapacity,
    existing?.created_at ?? room.createdAt,
    room.updatedAt
  )
}

export function saveRoom(room: Room): Room[] {
  const normalized = normalizeRoom({ ...room, updatedAt: new Date().toISOString() })
  writeRoom(normalized)
  return getAllRooms()
}

export function deleteRoom(roomId: string): Room[] {
  const db = getDb()
  const used = db
    .prepare('SELECT COUNT(*) AS n FROM seat_allocations WHERE room_id = ?')
    .get(roomId) as { n: number }
  if (used.n > 0) throw new Error('Room is used by a generated plan.')

  const slots = db.prepare('SELECT slot_config_json FROM exam_slots').all() as Array<{
    slot_config_json: string
  }>
  const usedBySlot = slots.some((slot) => {
    try {
      const config = JSON.parse(slot.slot_config_json) as { roomIds?: unknown }
      return Array.isArray(config.roomIds) && config.roomIds.includes(roomId)
    } catch {
      return false
    }
  })
  if (usedBySlot) throw new Error('Room is used by a date sheet slot.')

  db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId)
  return getAllRooms()
}

export async function exportRooms(
  roomIds?: string[]
): Promise<{ ok: boolean; filePath?: string; count?: number; cancelled?: boolean }> {
  const rooms = getAllRooms()
  const selected =
    roomIds && roomIds.length > 0 ? rooms.filter((room) => roomIds.includes(room.id)) : rooms
  if (selected.length === 0) return { ok: false, cancelled: false }

  const defaultName =
    selected.length === 1
      ? `${selected[0].name.replace(/[^a-z0-9-_]+/gi, '_').slice(0, 40) || 'room'}.json`
      : `university-rooms-${new Date().toISOString().slice(0, 10)}.json`

  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Export Rooms',
    defaultPath: defaultName,
    filters: [{ name: 'JSON', extensions: ['json'] }]
  })
  if (canceled || !filePath) return { ok: false, cancelled: true }

  const bundle: RoomExportBundle = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    rooms: selected
  }
  await writeFile(filePath, JSON.stringify(bundle, null, 2), 'utf-8')
  return { ok: true, filePath, count: selected.length }
}

function isRoomLike(value: unknown): value is Partial<Room> {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.name === 'string' && typeof v.aisleCount === 'number' && Array.isArray(v.sections)
}

function parseImportPayload(raw: string): Room[] {
  const parsed = JSON.parse(raw) as unknown
  if (Array.isArray(parsed)) {
    return parsed.filter(isRoomLike).map((room) => normalizeRoom(room))
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid file format: expected a room export bundle.')
  }
  const bundle = parsed as Partial<RoomExportBundle> & { rooms?: unknown }
  if (bundle.schemaVersion !== 1) {
    throw new Error('Unsupported or missing schemaVersion. Expected schemaVersion: 1.')
  }
  if (!Array.isArray(bundle.rooms)) throw new Error('Invalid bundle: "rooms" must be an array.')
  const rooms = bundle.rooms.filter(isRoomLike).map((room) => normalizeRoom(room))
  if (rooms.length === 0 && bundle.rooms.length > 0) {
    throw new Error('No valid rooms found in the import file.')
  }
  return rooms
}

export async function importRooms(): Promise<{
  ok: boolean
  result?: ImportResult
  cancelled?: boolean
  error?: string
}> {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Import Rooms',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  })
  if (canceled || filePaths.length === 0) return { ok: false, cancelled: true }

  try {
    const incoming = parseImportPayload(await readFile(filePaths[0], 'utf-8'))
    if (incoming.length === 0) {
      return { ok: false, error: 'The selected file contains no rooms.' }
    }

    const choice = await dialog.showMessageBox({
      type: 'question',
      buttons: ['Merge (keep existing, add new)', 'Replace all existing rooms', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      title: 'Import Rooms',
      message: `Import ${incoming.length} room(s)?`,
      detail:
        'Merge: adds imported rooms. If a room ID already exists, it is updated with the imported version. Replace: removes all current rooms and keeps only imported ones.'
    })
    if (choice.response === 2) return { ok: false, cancelled: true }
    const mode = choice.response === 1 ? 'replace' : 'merge'

    const db = getDb()
    if (mode === 'replace') {
      const used = db.prepare('SELECT COUNT(*) AS n FROM seat_allocations').get() as { n: number }
      if (used.n > 0) {
        return { ok: false, error: 'Generated plans exist. Delete them before replacing rooms.' }
      }
    }

    const existing = getAllRooms()
    const map = new Map(existing.map((room) => [room.id, room]))
    let imported = 0
    let skipped = 0

    db.exec('BEGIN')
    try {
      if (mode === 'replace') {
        db.prepare('DELETE FROM rooms').run()
        for (const room of incoming) {
          const next = normalizeRoom({ ...room, updatedAt: new Date().toISOString() })
          writeRoom(next)
          imported++
        }
      } else {
        for (const room of incoming) {
          let next = normalizeRoom({ ...room, updatedAt: new Date().toISOString() })
          if (map.has(next.id)) next = { ...next, createdAt: map.get(next.id)!.createdAt }
          writeRoom(next)
          imported++
        }
        skipped = Math.max(0, existing.length + incoming.length - imported - map.size)
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }

    return { ok: true, result: { imported, skipped, total: getAllRooms().length, mode } }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to import rooms.'
    return { ok: false, error: message }
  }
}
