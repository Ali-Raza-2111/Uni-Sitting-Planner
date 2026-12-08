import { calculateRoomStats } from '@shared/utils/seatGenerator'
import type { Room } from '@shared/types/room'
import {
  Copy,
  Download,
  FileUp,
  PencilRuler,
  Plus,
  Trash2,
  Upload,
  DoorOpen
} from 'lucide-react'

interface Props {
  rooms: Room[]
  selectedRoomId: string | null
  loading: boolean
  onSelect: (id: string) => void
  onNew: () => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onExportAll: () => void
  onExportOne: (id: string) => void
  onImport: () => void
  onEditDynamic: (id: string) => void
}

export default function RoomListSidebar({
  rooms,
  selectedRoomId,
  loading,
  onSelect,
  onNew,
  onDuplicate,
  onDelete,
  onExportAll,
  onExportOne,
  onImport,
  onEditDynamic
}: Props): React.JSX.Element {
  return (
    <aside className="flex w-[320px] min-w-[320px] flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Rooms</h2>
            <p className="text-xs text-slate-500">Configure and reuse room layouts</p>
          </div>
          <button
            onClick={onNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            title="Create a new room"
          >
            <Plus size={14} /> New
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            onClick={onImport}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            title="Import rooms from a JSON file"
          >
            <Upload size={14} /> Import JSON
          </button>
          <button
            onClick={onExportAll}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            title="Export all rooms to a JSON file"
          >
            <Download size={14} /> Export All
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-2">
        {loading ? (
          <div className="p-4 text-sm text-slate-500">Loading rooms...</div>
        ) : rooms.length === 0 ? (
          <div className="p-4 text-sm text-slate-500">
            No rooms yet. Create one or import a JSON backup.
          </div>
        ) : (
          <ul className="space-y-2">
            {rooms.map((room) => {
              const stats = calculateRoomStats(room)
              const active = room.id === selectedRoomId
              return (
                <li key={room.id}>
                  <button
                    onClick={() => onSelect(room.id)}
                    className={`w-full rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-sky-300 bg-sky-50/70 ring-1 ring-sky-200'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <DoorOpen size={15} className={active ? 'text-sky-700' : 'text-slate-500'} />
                          <p className="truncate text-sm font-semibold text-slate-900">{room.name}</p>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {room.aisleCount} aisle{room.aisleCount === 1 ? '' : 's'} · {room.sections.length}{' '}
                          section{room.sections.length === 1 ? '' : 's'}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                        {stats.totalCapacity} seats
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        Fixed {stats.fixedCount}
                      </span>
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">
                        Front {stats.frontDynamicCount}
                      </span>
                      <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                        Back {stats.backDynamicCount}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => onEditDynamic(room.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50"
                        title="Edit dynamic seating"
                      >
                        <PencilRuler size={12} /> Dynamic
                      </button>
                      <button
                        onClick={() => onDuplicate(room.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50"
                        title="Duplicate room"
                      >
                        <Copy size={12} /> Duplicate
                      </button>
                      <button
                        onClick={() => onExportOne(room.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50"
                        title="Export this room"
                      >
                        <FileUp size={12} /> Export
                      </button>
                      <button
                        onClick={() => onDelete(room.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-medium text-rose-700 hover:bg-rose-100"
                        title="Delete room"
                      >
                        <Trash2 size={12} /> Delete
                      </button>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="border-t border-slate-200 p-3 text-[11px] text-slate-500">
        Tip: use <span className="font-medium text-slate-700">Export All</span> to move room setups to another PC.
      </div>
    </aside>
  )
}
