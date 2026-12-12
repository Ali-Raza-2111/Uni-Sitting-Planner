import { useState } from 'react'
import { Plus, Upload, Download, PencilRuler, Trash2, X } from 'lucide-react'
import type { Room, ZoneType } from '@shared/types/room'
import { calculateRoomStats, createEmptyRoom, normalizeRoom, seatBlockKey } from '@shared/utils/seatGenerator'
import { errorMessage } from '../lib/errors'
import RoomWizardForm from './RoomWizardForm'
import RoomCanvasVisualizer from './RoomCanvasVisualizer'

interface Props {
  rooms: Room[]
  loading: boolean
  onSaveRoom: (room: Room) => Promise<void>
  onDeleteRoom: (id: string) => Promise<void>
  onRefresh: () => void
}

export default function RoomsTab({
  rooms,
  loading,
  onSaveRoom,
  onDeleteRoom,
  onRefresh
}: Props): React.JSX.Element {
  const [editorOpen, setEditorOpen] = useState(false)
  const [draft, setDraft] = useState<Room | null>(null)
  const [focusDynamicTick, setFocusDynamicTick] = useState(0)
  const [saving, setSaving] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  function openNewRoom(): void {
    setDraft(normalizeRoom(createEmptyRoom(`Room ${rooms.length + 1}`)))
    setFocusDynamicTick(0)
    setEditorOpen(true)
  }

  function openEditRoom(room: Room, focusDynamic = false): void {
    setDraft(normalizeRoom(JSON.parse(JSON.stringify(room)) as Room))
    setEditorOpen(true)
    setFocusDynamicTick((tick) => (focusDynamic ? tick + 1 : 0))
  }

  async function handleSaveDraft(): Promise<void> {
    if (!draft) return
    setSaving(true)
    try {
      await onSaveRoom(normalizeRoom({ ...draft, updatedAt: new Date().toISOString() }))
      setEditorOpen(false)
      setDraft(null)
    } catch (err) {
      window.alert(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!pendingDelete) return
    try {
      await onDeleteRoom(pendingDelete.id)
      if (draft?.id === pendingDelete.id) {
        setEditorOpen(false)
        setDraft(null)
      }
      setPendingDelete(null)
      setActionError(null)
    } catch (err) {
      setActionError(errorMessage(err))
    }
  }

  function toggleDraftSeat(sectionIndex: number, zone: ZoneType, row: number, col: number): void {
    setDraft((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        sections: prev.sections.map((section) => {
          if (section.sectionIndex !== sectionIndex) return section
          const config = section[zone]
          const key = seatBlockKey(row, col)
          const set = new Set(config.blockedSeats ?? [])
          if (set.has(key)) set.delete(key)
          else set.add(key)
          return { ...section, [zone]: { ...config, blockedSeats: [...set] } }
        })
      }
    })
  }

  const statsForDraft = draft ? calculateRoomStats(draft) : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Rooms</h1>
          <p className="text-sm text-slate-600">Room layouts and seating capacity.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={async () => {
              try {
                const res = await window.roomApi.importJson()
                if (res.ok || res.cancelled) onRefresh()
                if (!res.ok && !res.cancelled) window.alert(res.error || 'Import failed.')
              } catch (err) {
                window.alert(errorMessage(err))
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload size={15} /> Import JSON
          </button>
          <button
            onClick={async () => {
              try {
                const res = await window.roomApi.exportJson()
                if (!res.ok && !res.cancelled) window.alert('No rooms to export.')
              } catch (err) {
                window.alert(errorMessage(err))
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download size={15} /> Export JSON
          </button>
          <button
            onClick={openNewRoom}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950"
          >
            <Plus size={16} /> Add New Room
          </button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {actionError}
        </div>
      )}

      {pendingDelete && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-rose-800">
              Delete <span className="font-semibold">&ldquo;{pendingDelete.name}&rdquo;</span>? This
              cannot be undone.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setPendingDelete(null)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() => void confirmDelete()}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-700"
              >
                Delete Room
              </button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
          Loading rooms...
        </div>
      ) : rooms.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-base font-medium text-slate-800">No rooms saved yet</p>
          <p className="mt-1 text-sm text-slate-500">Add a room to start planning seating.</p>
          <button
            onClick={openNewRoom}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950"
          >
            <Plus size={16} /> Add New Room
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rooms.map((room) => {
            const stats = calculateRoomStats(room)
            return (
              <div
                key={room.id}
                className="rounded-xl border border-slate-200 bg-white p-4 transition hover:border-slate-300"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold text-slate-900">{room.name}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {room.aisleCount} Aisle{room.aisleCount === 1 ? '' : 's'}
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {stats.fixedCount} Fixed
                      </span>
                      <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-amber-200">
                        {stats.frontDynamicCount + stats.backDynamicCount} Dynamic
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-lg font-semibold leading-none text-slate-900">
                      {stats.totalCapacity}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">Seats</p>
                  </div>
                </div>

                <div className="mt-4 flex items-center gap-2">
                  <button
                    onClick={() => openEditRoom(room, true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <PencilRuler size={13} /> Edit Dynamic Rows
                  </button>
                  <button
                    onClick={() => openEditRoom(room, false)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Edit Room
                  </button>
                  <button
                    onClick={() => setPendingDelete({ id: room.id, name: room.name })}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                    title="Delete room"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {editorOpen && draft && statsForDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="flex max-h-[95vh] w-full max-w-[1600px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {rooms.some((r) => r.id === draft.id) ? 'Edit Room' : 'Add New Room'}
                </h3>
                <p className="text-xs text-slate-500">
                  Name, aisles, fixed seating, and front/back rows. Preview updates live.
                </p>
              </div>
              <button
                onClick={() => {
                  setEditorOpen(false)
                  setDraft(null)
                }}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 gap-0 overflow-hidden xl:grid-cols-[560px_minmax(0,1fr)]">
              <div className="min-h-0 overflow-auto border-r border-slate-200">
                <RoomWizardForm
                  room={draft}
                  focusDynamicTick={focusDynamicTick}
                  onChange={setDraft}
                />
              </div>
              <div className="min-h-0 overflow-auto bg-slate-50/40">
                <RoomCanvasVisualizer
                  room={draft}
                  stats={statsForDraft}
                  onToggleSeat={toggleDraftSeat}
                />
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3">
              <p className="text-xs text-slate-500">
                Use dynamic zones for temporary exam-day rows without changing fixed seating.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setEditorOpen(false)
                    setDraft(null)
                  }}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  onClick={() => void handleSaveDraft()}
                  disabled={saving}
                  className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Room'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
