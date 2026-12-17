import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Room, RoomSection, SeatZoneConfig } from '@shared/types/room'
import { fullInternalAisles, resizeSections } from '@shared/utils/seatGenerator'
import { ChevronDown, LayoutGrid } from 'lucide-react'

interface Props {
  room: Room
  focusDynamicTick: number
  onChange: (room: Room) => void
}

function clampInt(value: string, min: number, max: number, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

function parseInternalAisles(value: string, columns: number): number[] {
  return value
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n))
    .map((n) => Math.floor(n))
    .filter((n) => n > 0 && n < columns)
    .sort((a, b) => a - b)
    .filter((n, i, arr) => arr.indexOf(n) === i)
}

function internalAislesToString(aisles: number[]): string {
  return aisles.join(', ')
}

function ZoneEditor({
  title,
  zone,
  onChange
}: {
  title: string
  zone: SeatZoneConfig
  onChange: (next: SeatZoneConfig) => void
}): React.JSX.Element {
  const canEdit = zone.enabled
  const dynamicZone = title === 'Front Dynamic' || title === 'Back Dynamic'
  const set = (patch: Partial<SeatZoneConfig>): void => {
    const next = { ...zone, ...patch }
    if (dynamicZone) next.internalAisles = fullInternalAisles(next.columns)
    onChange(next)
  }

  return (
    <div className="space-y-3">
      {title !== 'Fixed' && (
        <label className="inline-flex items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={zone.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-blue-900"
          />
          Enable
        </label>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Rows</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                const rows = Math.max(title === 'Fixed' ? 1 : 0, zone.rows - 1)
                const blockedSeats = (zone.blockedSeats ?? []).filter((key) => {
                  const m = key.match(/^(\d+)[:,-](\d+)$/)
                  return !m || Number(m[1]) <= rows
                })
                set({ rows, blockedSeats })
              }}
              className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs hover:bg-slate-50 disabled:opacity-50"
            >
              -
            </button>
            <input
              type="number"
              min={title === 'Fixed' ? 1 : 0}
              max={50}
              disabled={!canEdit}
              value={zone.rows}
              onChange={(e) => {
                const rows = clampInt(e.target.value, title === 'Fixed' ? 1 : 0, 50, zone.rows)
                const blockedSeats = (zone.blockedSeats ?? []).filter((key) => {
                  const m = key.match(/^(\d+)[:,-](\d+)$/)
                  if (!m) return false
                  return Number(m[1]) <= rows
                })
                set({ rows, blockedSeats })
              }}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm disabled:bg-slate-50"
            />
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => set({ rows: Math.min(50, zone.rows + 1) })}
              className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs hover:bg-slate-50 disabled:opacity-50"
            >
              +
            </button>
          </div>
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Columns</span>
          <input
            type="number"
            min={1}
            max={20}
            disabled={!canEdit}
            value={zone.columns}
            onChange={(e) => {
              const columns = clampInt(e.target.value, 1, 20, zone.columns)
              const internalAisles = dynamicZone
                ? fullInternalAisles(columns)
                : zone.internalAisles.filter((a) => a > 0 && a < columns)
              const blockedSeats = (zone.blockedSeats ?? []).filter((key) => {
                const m = key.match(/^(\d+)[:,-](\d+)$/)
                if (!m) return false
                return Number(m[2]) <= columns
              })
              set({ columns, internalAisles, blockedSeats })
            }}
            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm disabled:bg-slate-50"
          />
        </label>
      </div>

      {dynamicZone ? (
        <div>
          <span className="mb-1 block text-xs font-medium text-slate-600">Internal sub-aisles</span>
          <div className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-600">
            {fullInternalAisles(zone.columns).length > 0
              ? `Aisle after column ${fullInternalAisles(zone.columns).join(', ')} (between every front/back chair)`
              : 'Single column — no internal aisle needed'}
          </div>
        </div>
      ) : (
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Internal sub-aisles</span>
          <input
            type="text"
            disabled={!canEdit}
            value={internalAislesToString(zone.internalAisles)}
            onChange={(e) => set({ internalAisles: parseInternalAisles(e.target.value, zone.columns) })}
            placeholder="e.g. 2, 4"
            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm placeholder:text-slate-400 disabled:bg-slate-50"
          />
        </label>
      )}
    </div>
  )
}

function Accordion({
  title,
  subtitle,
  open,
  onToggle,
  children,
  tone = 'default'
}: {
  title: string
  subtitle?: string
  open: boolean
  onToggle: () => void
  children: ReactNode
  tone?: 'default' | 'front' | 'back'
}): React.JSX.Element {
  const toneClass =
    tone === 'front'
      ? 'border-emerald-200 bg-emerald-50/30'
      : tone === 'back'
        ? 'border-amber-200 bg-amber-50/30'
        : 'border-slate-200 bg-white'
  return (
    <div className={`rounded-lg border ${toneClass}`}>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
      >
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900">{title}</p>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        <ChevronDown size={16} className={`shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="border-t border-slate-200 px-3 py-3">{children}</div>}
    </div>
  )
}

export default function RoomWizardForm({ room, focusDynamicTick, onChange }: Props): React.JSX.Element {
  const [sectionSelection, setExpandedSection] = useState<string | null>(
    room.sections[0]?.id ?? null
  )
  const [expandedZone, setExpandedZone] = useState<Record<string, 'front' | 'back' | null>>({})
  const dynamicRef = useRef<HTMLDivElement | null>(null)

  const expandedSection =
    sectionSelection && room.sections.some((section) => section.id === sectionSelection)
      ? sectionSelection
      : (room.sections[0]?.id ?? null)

  useEffect(() => {
    if (focusDynamicTick <= 0) return
    const first = room.sections[0]?.id ?? null
    if (!first) return
    const timer = setTimeout(() => {
      setExpandedSection(first)
      setExpandedZone((prev) => ({ ...prev, [first]: 'front' }))
      dynamicRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
    return () => clearTimeout(timer)
  }, [focusDynamicTick, room.sections])

  const update = (patch: Partial<Room>): void => onChange({ ...room, ...patch })

  const updateSection = (sectionId: string, patch: Partial<RoomSection>): void => {
    update({ sections: room.sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s)) })
  }

  const setAisleCount = (count: number): void => {
    const aisleCount = Math.max(0, Math.min(10, Math.floor(count)))
    update({ aisleCount, sections: resizeSections(room.sections, aisleCount) })
  }

  const toggleZone = (sectionId: string, zone: 'front' | 'back'): void => {
    setExpandedZone((prev) => ({ ...prev, [sectionId]: prev[sectionId] === zone ? null : zone }))
  }

  return (
    <div className="p-4">
      <div className="mb-4">
        <h2 className="text-base font-semibold text-slate-900">Room Setup</h2>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
        <div className="mb-3 flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-blue-900 text-xs font-bold text-white">1</span>
          <h3 className="text-sm font-semibold text-slate-900">Room & Aisles</h3>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">Room name</span>
            <input
              type="text"
              value={room.name}
              onChange={(e) => update({ name: e.target.value })}
              placeholder="Room 101"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">Main vertical aisles</span>
            <input
              type="number"
              min={0}
              max={10}
              value={room.aisleCount}
              onChange={(e) => setAisleCount(clampInt(e.target.value, 0, 10, room.aisleCount))}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {room.sections.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200">
              <LayoutGrid size={12} className="text-blue-900" />
              {s.label}
            </span>
          ))}
        </div>
      </div>

      <div ref={dynamicRef} className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-blue-900 text-xs font-bold text-white">2</span>
          <h3 className="text-sm font-semibold text-slate-900">Sitting Sections</h3>
        </div>

        <div className="space-y-2">
          {room.sections.map((section) => {
            const open = expandedSection === section.id
            const frontOpen = expandedZone[section.id] === 'front'
            const backOpen = expandedZone[section.id] === 'back'
            const fixedSeats = section.fixed.rows * section.fixed.columns
            const dynCount =
              (section.frontDynamic.enabled ? section.frontDynamic.rows * section.frontDynamic.columns : 0) +
              (section.backDynamic.enabled ? section.backDynamic.rows * section.backDynamic.columns : 0)
            return (
              <div key={section.id} className="rounded-lg border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() => setExpandedSection(open ? null : section.id)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{section.label}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{fixedSeats} fixed · {dynCount} dynamic</p>
                  </div>
                  <ChevronDown size={16} className={`shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>

                {open && (
                  <div className="space-y-3 border-t border-slate-200 px-3 py-3">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <p className="mb-2 text-xs font-semibold text-slate-800">Fixed Seating</p>
                      <ZoneEditor
                        title="Fixed"
                        zone={section.fixed}
                        onChange={(next) => updateSection(section.id, { fixed: { ...next, enabled: true } })}
                      />
                    </div>

                    <Accordion
                      title="Front Dynamic Rows"
                      subtitle={section.frontDynamic.enabled ? `${section.frontDynamic.rows} rows × ${section.frontDynamic.columns} cols` : 'Disabled'}
                      open={frontOpen}
                      onToggle={() => toggleZone(section.id, 'front')}
                      tone="front"
                    >
                      <ZoneEditor
                        title="Front Dynamic"
                        zone={section.frontDynamic}
                        onChange={(next) => updateSection(section.id, { frontDynamic: next })}
                      />
                    </Accordion>

                    <Accordion
                      title="Back Dynamic Rows"
                      subtitle={section.backDynamic.enabled ? `${section.backDynamic.rows} rows × ${section.backDynamic.columns} cols` : 'Disabled'}
                      open={backOpen}
                      onToggle={() => toggleZone(section.id, 'back')}
                      tone="back"
                    >
                      <ZoneEditor
                        title="Back Dynamic"
                        zone={section.backDynamic}
                        onChange={(next) => updateSection(section.id, { backDynamic: next })}
                      />
                    </Accordion>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
