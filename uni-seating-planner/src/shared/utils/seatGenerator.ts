import { v4 as uuidv4 } from 'uuid'
import type { Room, RoomSection, RoomStats, SeatSlot, SeatZoneConfig, ZoneType } from '../types/room'

const ZONE_TAG: Record<ZoneType, string> = {
  frontDynamic: 'FRONT',
  fixed: 'FIXED',
  backDynamic: 'BACK'
}

export function seatBlockKey(row: number, col: number): string {
  return `${row}:${col}`
}

export function isSeatBlocked(config: SeatZoneConfig | undefined, row: number, col: number): boolean {
  return Boolean(config?.blockedSeats?.includes(seatBlockKey(row, col)))
}

function normalizeBlockedSeats(value: unknown, rows: number, columns: number): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    let row: number
    let col: number
    if (typeof item === 'string') {
      const m = item.trim().match(/^(\d+)[:,-](\d+)$/)
      if (!m) continue
      row = Number(m[1])
      col = Number(m[2])
    } else if (item && typeof item === 'object') {
      const r = (item as { row?: unknown; col?: unknown }).row
      const c = (item as { row?: unknown; col?: unknown }).col
      row = Number(r)
      col = Number(c)
    } else {
      continue
    }
    if (!Number.isInteger(row) || !Number.isInteger(col)) continue
    if (row < 1 || col < 1 || row > rows || col > columns) continue
    const key = seatBlockKey(row, col)
    if (!out.includes(key)) out.push(key)
  }
  return out
}

function makeZoneConfig(overrides?: Partial<SeatZoneConfig>): SeatZoneConfig {
  return {
    enabled: false,
    rows: 1,
    columns: 3,
    internalAisles: [],
    blockedSeats: [],
    ...overrides
  }
}

/** Front/back chairs always have an aisle gap between every column. */
export function fullInternalAisles(columns: number): number[] {
  const cols = Math.max(0, Math.floor(Number(columns) || 0))
  return Array.from({ length: Math.max(0, cols - 1) }, (_, i) => i + 1)
}

export function sectionLabel(index: number, total: number): string {
  if (total === 1) return 'Sitting 1'
  if (total === 2) return index === 1 ? 'Sitting 1 (Left)' : 'Sitting 2 (Right)'
  return `Sitting ${index}`
}

export function createDefaultSection(index: number, total: number): RoomSection {
  return {
    id: uuidv4(),
    sectionIndex: index,
    label: sectionLabel(index, total),
    frontDynamic: makeZoneConfig({ enabled: false, rows: 1, columns: 3, internalAisles: fullInternalAisles(3) }),
    fixed: makeZoneConfig({ enabled: true, rows: 5, columns: 3 }),
    backDynamic: makeZoneConfig({ enabled: false, rows: 1, columns: 3, internalAisles: fullInternalAisles(3) })
  }
}

export function createSectionsForAisleCount(aisleCount: number): RoomSection[] {
  const total = Math.max(0, aisleCount) + 1
  return Array.from({ length: total }, (_, i) => createDefaultSection(i + 1, total))
}

/** Resize sections when aisle count changes, preserving existing section configs. */
export function resizeSections(sections: RoomSection[], aisleCount: number): RoomSection[] {
  const total = Math.max(0, aisleCount) + 1
  const next: RoomSection[] = []
  for (let i = 0; i < total; i++) {
    const existing = sections[i]
    if (existing) {
      next.push({
        ...existing,
        sectionIndex: i + 1,
        label: sectionLabel(i + 1, total)
      })
    } else {
      next.push(createDefaultSection(i + 1, total))
    }
  }
  return next
}

function zoneSeatCount(zone: SeatZoneConfig | undefined): number {
  if (!zone?.enabled) return 0
  const rows = Math.max(0, zone.rows || 0)
  const cols = Math.max(0, zone.columns || 0)
  const total = rows * cols
  const blocked = (zone.blockedSeats ?? []).filter((key) => {
    const m = key.match(/^(\d+)[:,-](\d+)$/)
    if (!m) return false
    const r = Number(m[1])
    const c = Number(m[2])
    return r >= 1 && r <= rows && c >= 1 && c <= cols
  }).length
  return Math.max(0, total - blocked)
}

function zoneBenchCount(zone: SeatZoneConfig | undefined): number {
  if (!zone?.enabled) return 0
  return Math.max(0, zone.rows || 0)
}

export function generateZoneSeats(
  sectionIndex: number,
  zone: ZoneType,
  config: SeatZoneConfig | undefined
): SeatSlot[] {
  if (!config?.enabled) return []
  const rows = Math.max(0, Math.floor(config.rows || 0))
  const cols = Math.max(0, Math.floor(config.columns || 0))
  const tag = ZONE_TAG[zone]
  const slots: SeatSlot[] = []
  for (let r = 1; r <= rows; r++) {
    const benchId = `S${sectionIndex}-${tag}-R${r}`
    for (let c = 1; c <= cols; c++) {
      slots.push({
        seatId: `S${sectionIndex}-${tag}-R${r}-C${c}`,
        benchId,
        sectionIndex,
        zone,
        row: r,
        col: c,
        blocked: isSeatBlocked(config, r, c),
        assignedStudent: null
      })
    }
  }
  return slots
}

export function generateSectionSeats(section: RoomSection): SeatSlot[] {
  return [
    ...generateZoneSeats(section.sectionIndex, 'frontDynamic', section.frontDynamic),
    ...generateZoneSeats(section.sectionIndex, 'fixed', section.fixed),
    ...generateZoneSeats(section.sectionIndex, 'backDynamic', section.backDynamic)
  ]
}

export function generateRoomSeats(room: Room): SeatSlot[] {
  return (room.sections ?? []).flatMap((s) => generateSectionSeats(s))
}

export function calculateRoomStats(room: Room): RoomStats {
  let fixedCount = 0
  let frontDynamicCount = 0
  let backDynamicCount = 0
  let totalBenches = 0

  for (const section of room.sections ?? []) {
    if (!section) continue
    fixedCount += zoneSeatCount(section.fixed)
    frontDynamicCount += zoneSeatCount(section.frontDynamic)
    backDynamicCount += zoneSeatCount(section.backDynamic)
    totalBenches +=
      zoneBenchCount(section.fixed) +
      zoneBenchCount(section.frontDynamic) +
      zoneBenchCount(section.backDynamic)
  }

  return {
    fixedCount,
    frontDynamicCount,
    backDynamicCount,
    totalBenches,
    totalCapacity: fixedCount + frontDynamicCount + backDynamicCount
  }
}

export function normalizeZone(zone: Partial<SeatZoneConfig> | undefined, fallback: SeatZoneConfig): SeatZoneConfig {
  const z = zone ?? {}
  const rows = Number.isFinite(z.rows) ? Math.max(0, Math.floor(z.rows as number)) : fallback.rows
  const columns = Number.isFinite(z.columns)
    ? Math.max(0, Math.floor(z.columns as number))
    : fallback.columns
  const internalAisles = Array.isArray(z.internalAisles)
    ? z.internalAisles
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n > 0 && n < columns)
        .sort((a, b) => a - b)
        .filter((n, i, arr) => arr.indexOf(n) === i)
    : []
  const blockedSeats = normalizeBlockedSeats(z.blockedSeats, rows, columns)
  return {
    enabled: typeof z.enabled === 'boolean' ? z.enabled : fallback.enabled,
    rows,
    columns,
    internalAisles,
    blockedSeats
  }
}

export function normalizeSection(
  section: Partial<RoomSection> | null | undefined,
  index: number,
  total: number
): RoomSection {
  const defaults = createDefaultSection(index, total)
  const s = (section ?? {}) as Partial<RoomSection>
  const frontDynamic = normalizeZone(
    s.frontDynamic as Partial<SeatZoneConfig>,
    defaults.frontDynamic
  )
  const backDynamic = normalizeZone(
    s.backDynamic as Partial<SeatZoneConfig>,
    defaults.backDynamic
  )
  return {
    id: typeof s.id === 'string' && s.id ? s.id : defaults.id,
    sectionIndex: index,
    label:
      typeof s.label === 'string' && s.label.trim() ? s.label : sectionLabel(index, total),
    frontDynamic: {
      ...frontDynamic,
      internalAisles: fullInternalAisles(frontDynamic.columns)
    },
    fixed: { ...normalizeZone(s.fixed as Partial<SeatZoneConfig>, defaults.fixed), enabled: true },
    backDynamic: {
      ...backDynamic,
      internalAisles: fullInternalAisles(backDynamic.columns)
    }
  }
}

export function normalizeRoom(room: Partial<Room> | null | undefined): Room {
  const now = new Date().toISOString()
  const r = (room ?? {}) as Partial<Room>
  const aisleCountRaw = Number(r.aisleCount)
  const aisleCount = Number.isFinite(aisleCountRaw) ? Math.max(0, Math.floor(aisleCountRaw)) : 0
  const total = aisleCount + 1
  const rawSections = Array.isArray(r.sections) ? r.sections : []
  const sections: RoomSection[] = Array.from({ length: total }, (_, i) =>
    normalizeSection((rawSections[i] as Partial<RoomSection>) ?? {}, i + 1, total)
  )

  return {
    id: typeof r.id === 'string' && r.id ? r.id : uuidv4(),
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : 'Untitled Room',
    aisleCount,
    sections,
    createdAt: typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'string' && r.updatedAt ? r.updatedAt : now
  }
}

export function createEmptyRoom(name = 'New Room'): Room {
  const now = new Date().toISOString()
  return {
    id: uuidv4(),
    name,
    aisleCount: 1,
    sections: createSectionsForAisleCount(1),
    createdAt: now,
    updatedAt: now
  }
}

export function buildSampleRooms(): Room[] {
  const now = new Date().toISOString()

  const sample1: Room = {
    id: uuidv4(),
    name: 'Sample 1 — 2-Section Multi-Seater Room',
    aisleCount: 1,
    sections: [
      {
        id: uuidv4(),
        sectionIndex: 1,
        label: 'Sitting 1 (Left)',
        frontDynamic: { enabled: true, rows: 2, columns: 3, internalAisles: [1, 2] },
        fixed: { enabled: true, rows: 5, columns: 3, internalAisles: [] },
        backDynamic: { enabled: false, rows: 1, columns: 3, internalAisles: [] }
      },
      {
        id: uuidv4(),
        sectionIndex: 2,
        label: 'Sitting 2 (Right)',
        frontDynamic: { enabled: true, rows: 2, columns: 3, internalAisles: [1, 2] },
        fixed: { enabled: true, rows: 5, columns: 3, internalAisles: [] },
        backDynamic: { enabled: false, rows: 1, columns: 3, internalAisles: [] }
      }
    ],
    createdAt: now,
    updatedAt: now
  }

  const sample2: Room = {
    id: uuidv4(),
    name: 'Sample 2 — 4-Section Single-Column Room',
    aisleCount: 3,
    sections: [1, 2, 3, 4].map((i) => ({
      id: uuidv4(),
      sectionIndex: i,
      label: `Sitting ${i}`,
      frontDynamic: { enabled: false, rows: 1, columns: 1, internalAisles: [] },
      fixed: { enabled: true, rows: 6, columns: 1, internalAisles: [] },
      backDynamic: { enabled: true, rows: 2, columns: 1, internalAisles: [] }
    })),
    createdAt: now,
    updatedAt: now
  }

  return [sample1, sample2]
}
