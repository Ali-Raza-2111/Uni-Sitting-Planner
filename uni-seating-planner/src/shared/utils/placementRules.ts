import type { PlacementRule } from '../types/phase2'

export interface PlacementRuleGroup {
  key: string
  targetKind: PlacementRule['targetKind']
  targetValue: string
  scopeType: PlacementRule['scopeType']
  sectionIndex?: number
  zone?: PlacementRule['zone']
  position: PlacementRule['position']
  strict: boolean
  roomIds: string[]
  /** Indices in the original rule array, used for group removal. */
  indices: number[]
}

/** Stable identity for a rule, optionally including the room it applies to. */
export function placementRuleKey(rule: PlacementRule, includeRoom = false): string {
  const parts = [
    rule.targetKind,
    rule.targetValue.trim().toLowerCase(),
    rule.scopeType,
    rule.scopeType === 'section' ? String(rule.sectionIndex ?? 0) : '',
    rule.zone ?? '',
    rule.position,
    rule.strict ? '1' : '0'
  ]
  if (includeRoom) parts.push(rule.roomId)
  return parts.join('|')
}

/**
 * Collapse rules with the same target/seat settings across rooms into one
 * display group. Stored rules stay per room so allocation behavior is
 * unchanged.
 */
export function groupPlacementRules(rules: PlacementRule[]): PlacementRuleGroup[] {
  const groups = new Map<string, PlacementRuleGroup>()
  rules.forEach((rule, index) => {
    const key = placementRuleKey(rule)
    const existing = groups.get(key)
    if (existing) {
      existing.indices.push(index)
      if (!existing.roomIds.includes(rule.roomId)) existing.roomIds.push(rule.roomId)
      return
    }
    groups.set(key, {
      key,
      targetKind: rule.targetKind,
      targetValue: rule.targetValue,
      scopeType: rule.scopeType,
      ...(rule.scopeType === 'section' && rule.sectionIndex ? { sectionIndex: rule.sectionIndex } : {}),
      ...(rule.zone ? { zone: rule.zone } : {}),
      position: rule.position,
      strict: rule.strict === true,
      roomIds: [rule.roomId],
      indices: [index]
    })
  })
  return [...groups.values()]
}

/** Human-readable room label for a rule group. */
export function placementRuleRoomLabel(
  roomIds: string[],
  selectedRoomIds: string[],
  rooms: Array<{ id: string; name: string }>
): string {
  const unique = [...new Set(roomIds)]
  const selected = selectedRoomIds.length > 0 ? [...new Set(selectedRoomIds)] : rooms.map((room) => room.id)
  const coversAllSelected =
    selected.length > 1 &&
    unique.length === selected.length &&
    selected.every((id) => unique.includes(id))
  if (coversAllSelected) return `All selected rooms (${unique.length})`
  if (unique.length === 1) {
    return rooms.find((room) => room.id === unique[0])?.name ?? 'Room'
  }
  if (unique.length <= 3) {
    return unique.map((id) => rooms.find((room) => room.id === id)?.name ?? 'Room').join(', ')
  }
  return `${unique.length} rooms`
}
