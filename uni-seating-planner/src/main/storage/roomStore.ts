import { app, dialog } from 'electron'
import { existsSync } from 'fs'
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import type { ImportResult, Room, RoomExportBundle } from '../../shared/types/room'
import { buildSampleRooms, normalizeRoom } from '../../shared/utils/seatGenerator'

function getDbPath(): string {
  return path.join(app.getPath('userData'), 'rooms.json')
}

async function ensureDb(): Promise<void> {
  const dbPath = getDbPath()
  if (existsSync(dbPath)) return
  await mkdir(path.dirname(dbPath), { recursive: true })
  const samples = buildSampleRooms()
  await atomicWrite(dbPath, JSON.stringify(samples, null, 2))
}

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, content, 'utf-8')
  await rename(tmp, filePath)
}

async function readRooms(): Promise<Room[]> {
  await ensureDb()
  const dbPath = getDbPath()
  try {
    const raw = await readFile(dbPath, 'utf-8')
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((r) => normalizeRoom(r as Partial<Room>))
  } catch (err) {
    console.error('Failed to read rooms.json, recovering with empty list:', err)
    return []
  }
}

async function writeRooms(rooms: Room[]): Promise<void> {
  await atomicWrite(getDbPath(), JSON.stringify(rooms, null, 2))
}

export async function getAllRooms(): Promise<Room[]> {
  const rooms = await readRooms()
  // Keep file normalized on disk if needed
  return rooms.sort((a, b) => a.name.localeCompare(b.name))
}

export async function saveRoom(room: Room): Promise<Room[]> {
  const rooms = await readRooms()
  const normalized = normalizeRoom({ ...room, updatedAt: new Date().toISOString() })
  const idx = rooms.findIndex((r) => r.id === normalized.id)
  if (idx >= 0) {
    // preserve createdAt if existing
    normalized.createdAt = rooms[idx].createdAt || normalized.createdAt
    rooms[idx] = normalized
  } else {
    rooms.push(normalized)
  }
  await writeRooms(rooms)
  return getAllRooms()
}

export async function deleteRoom(roomId: string): Promise<Room[]> {
  const rooms = await readRooms()
  const next = rooms.filter((r) => r.id !== roomId)
  await writeRooms(next)
  return getAllRooms()
}

function isRoomLike(value: unknown): value is Partial<Room> {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.name === 'string' && typeof v.aisleCount === 'number' && Array.isArray(v.sections)
}

function parseImportPayload(raw: string): Room[] {
  const parsed = JSON.parse(raw) as unknown
  // Accept either a bundle or a raw rooms array
  if (Array.isArray(parsed)) {
    return parsed.filter(isRoomLike).map((r) => normalizeRoom(r))
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid file format: expected a room export bundle.')
  }
  const bundle = parsed as Partial<RoomExportBundle> & { rooms?: unknown }
  if (bundle.schemaVersion !== 1) {
    throw new Error('Unsupported or missing schemaVersion. Expected schemaVersion: 1.')
  }
  if (!Array.isArray(bundle.rooms)) {
    throw new Error('Invalid bundle: "rooms" must be an array.')
  }
  const rooms = bundle.rooms.filter(isRoomLike).map((r) => normalizeRoom(r))
  if (rooms.length === 0 && bundle.rooms.length > 0) {
    throw new Error('No valid rooms found in the import file.')
  }
  return rooms
}

export async function exportRooms(
  roomIds?: string[]
): Promise<{ ok: boolean; filePath?: string; count?: number; cancelled?: boolean }> {
  const rooms = await readRooms()
  const selected = roomIds && roomIds.length > 0 ? rooms.filter((r) => roomIds.includes(r.id)) : rooms

  if (selected.length === 0) {
    return { ok: false, cancelled: false }
  }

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
  await atomicWrite(filePath, JSON.stringify(bundle, null, 2))
  return { ok: true, filePath, count: selected.length }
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
    const raw = await readFile(filePaths[0], 'utf-8')
    const incoming = parseImportPayload(raw)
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

    const existing = await readRooms()
    let next: Room[]
    let imported = 0
    let skipped = 0

    if (mode === 'replace') {
      next = incoming.map((r) => normalizeRoom({ ...r, updatedAt: new Date().toISOString() }))
      imported = next.length
      skipped = 0
    } else {
      const map = new Map(existing.map((r) => [r.id, r]))
      for (const room of incoming) {
        const normalized = normalizeRoom({ ...room, updatedAt: new Date().toISOString() })
        if (map.has(normalized.id)) {
          // Update existing (merge by id) - keep createdAt
          normalized.createdAt = map.get(normalized.id)!.createdAt || normalized.createdAt
          map.set(normalized.id, normalized)
          imported++
        } else {
          // Avoid accidental collision: if id missing/duplicate was normalized, ensure unique
          let candidate = normalized
          if (map.has(candidate.id)) {
            candidate = { ...candidate, id: uuidv4() }
          }
          map.set(candidate.id, candidate)
          imported++
        }
      }
      next = Array.from(map.values())
      skipped = Math.max(0, existing.length + incoming.length - imported - next.length)
    }

    await writeRooms(next)
    return { ok: true, result: { imported, skipped, total: next.length, mode } }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to import rooms.'
    return { ok: false, error: message }
  }
}
