import { useMemo, useState } from 'react'
import { Plus, Upload, Download, AlertTriangle, CheckCircle2, PencilRuler, Trash2, X } from 'lucide-react'
import type { Room } from '@shared/types/room'
import { calculateRoomStats, createEmptyRoom, normalizeRoom } from '@shared/utils/seatGenerator'
import RoomWizardForm from './RoomWizardForm'
import RoomCanvasVisualizer from './RoomCanvasVisualizer'

interface Props {
  rooms: Room[]
  loading: boolean
  selectedRoomIds: string[]
  totalStudents: number
  selectedCapacity: number
  capacityOk: boolean
  capacityGap: number
  onToggleRoom: (id: string) => void
  onSaveRoom: (room: Room) => Promise<void>
  onDeleteRoom: (id: string) => Promise<void>
  onRefresh: () => void
}

export default function StepRooms({
  rooms,
  loading,
  selectedRoomIds,
  totalStudents,
  selectedCapacity,
  capacityOk,
  capacityGap,
  onToggleRoom,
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

  const selectedSet = useMemo(() => new Set(selectedRoomIds), [selectedRoomIds])

  function openNewRoom(): void {
    setDraft(normalizeRoom(createEmptyRoom(`Room ${rooms.length + 1}`)))
    setFocusDynamicTick(0)
    setEditorOpen(true)
  }

  function openEditRoom(room: Room, focusDynamic = false): void {
    setDraft(normalizeRoom(JSON.parse(JSON.stringify(room)) as Room))
    setEditorOpen(true)
    setFocusDynamicTick(focusDynamic ? Date.now() : 0)
  }

  async function handleSaveDraft(): Promise<void> {
    if (!draft) return
    setSaving(true)
    try {
      await onSaveRoom(normalizeRoom({ ...draft, updatedAt: new Date().toISOString() }))
      setEditorOpen(false)
      setDraft(null)
    } catch (err) {
      console.error(err)
      window.alert('Failed to save room. Please try again.')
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
      console.error(err)
      setActionError('Failed to delete room. Please try again.')
    }
  }

  const statsForDraft = draft ? calculateRoomStats(draft) : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-slate-900">Rooms</h2>
          <p className="mt-1 text-sm text-slate-600">Select rooms for the exam.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={async () => {
              try {
                const res = await window.roomApi.importJson()
                if (res.ok || res.cancelled) onRefresh()
                if (!res.ok && !res.cancelled) window.alert(res.error || 'Import failed.')
              } catch (err) {
                console.error(err)
                window.alert('Import failed.')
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
                console.error(err)
                window.alert('Export failed.')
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

      {/* Capacity status bar */}
      <div
        className={`rounded-xl border px-4 py-3 ${
          totalStudents === 0
            ? 'border-slate-200 bg-white'
            : capacityOk
              ? 'border-emerald-200 bg-emerald-50'
              : 'border-amber-200 bg-amber-50'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {capacityOk ? (
              <CheckCircle2 className="text-emerald-600" size={20} />
            ) : (
              <AlertTriangle className={totalStudents === 0 ? 'text-slate-400' : 'text-amber-600'} size={20} />
            )}
            <div>
              <p className={`text-sm font-semibold ${capacityOk ? 'text-emerald-800' : totalStudents === 0 ? 'text-slate-800' : 'text-amber-800'}`}>
                Selected Capacity: {selectedCapacity} / {totalStudents} Students
              </p>
              <p className={`text-xs ${capacityOk ? 'text-emerald-700' : totalStudents === 0 ? 'text-slate-500' : 'text-amber-700'}`}>
                {totalStudents === 0
                  ? 'Load students in Step 1 to validate capacity.'
                  : capacityOk
                    ? 'Capacity fulfilled.'
                    : `Capacity insufficient: ${capacityGap} more seats needed. Select more rooms, add a room, or add dynamic rows.`}
              </p>
            </div>
          </div>
          <div className="min-w-[220px]">
            <div className="h-2 overflow-hidden rounded-full bg-white/70 ring-1 ring-slate-200">
              <div
                className={`h-full rounded-full ${capacityOk ? 'bg-emerald-500' : 'bg-amber-500'}`}
                style={{ width: `${totalStudents > 0 ? Math.min(100, (selectedCapacity / totalStudents) * 100) : 0}%` }}
              />
            </div>
            <p className="mt-1 text-right text-[11px] text-slate-500">
              {selectedRoomIds.length} room{selectedRoomIds.length === 1 ? '' : 's'} selected
            </p>
          </div>
        </div>
      </div>

      {/* Rooms grid */}
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Loading rooms...</div>
      ) : rooms.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-base font-medium text-slate-800">No rooms saved yet</p>
          <p className="mt-1 text-sm text-slate-500">Add a room to start planning seating.</p>
          <button onClick={openNewRoom} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950">
            <Plus size={16} /> Add New Room
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rooms.map((room) => {
            const stats = calculateRoomStats(room)
            const selected = selectedSet.has(room.id)
            return (
              <div
                key={room.id}
                className={`rounded-xl border bg-white p-4 transition ${
                  selected ? 'border-blue-900 ring-1 ring-blue-900/20' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => onToggleRoom(room.id)}
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-900"
                    aria-label={`Select ${room.name}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <button onClick={() => onToggleRoom(room.id)} className="min-w-0 text-left">
                        <p className="truncate text-base font-semibold text-slate-900">{room.name}</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">{room.aisleCount} Aisle{room.aisleCount === 1 ? '' : 's'}</span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">{stats.fixedCount} Fixed</span>
                          <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-amber-200">{stats.frontDynamicCount + stats.backDynamicCount} Dynamic</span>
                        </div>
                      </button>
                      <div className="shrink-0 text-right">
                        <p className="text-lg font-semibold leading-none text-slate-900">{stats.totalCapacity}</p>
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
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Add/Edit Room Modal */}
      {editorOpen && draft && statsForDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="flex max-h-[95vh] w-full max-w-[1600px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {rooms.some((r) => r.id === draft.id) ? 'Edit Room' : 'Add New Room'}
                </h3>
                <p className="text-xs text-slate-500">Configure name, aisles, fixed seating, and dynamic front/back rows. Preview updates live.</p>
              </div>
              <button onClick={() => { setEditorOpen(false); setDraft(null) }} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
                <X size={18} />
              </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 gap-0 overflow-hidden xl:grid-cols-[560px_minmax(0,1fr)]">
              <div className="min-h-0 overflow-auto border-r border-slate-200">
                <RoomWizardForm room={draft} focusDynamicTick={focusDynamicTick} onChange={setDraft} />
              </div>
              <div className="min-h-0 overflow-auto bg-slate-50/40">
                <RoomCanvasVisualizer room={draft} stats={statsForDraft} />
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3">
              <p className="text-xs text-slate-500">Tip: use “Dynamic” zones for temporary exam-day rows without changing fixed seating.</p>
              <div className="flex gap-2">
                <button
                  onClick={() => { setEditorOpen(false); setDraft(null) }}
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
