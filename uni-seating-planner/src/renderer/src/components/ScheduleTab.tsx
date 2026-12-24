import { memo, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X
} from 'lucide-react'
import type {
  AcademicData,
  AddDropRecord,
  BatchSeatRule,
  DbStudent,
  ExamSession,
  ExamSlot,
  PlacementRule,
  SearchResults,
  SlotAllocation,
  SlotClassConfig
} from '@shared/types/phase2'
import type { Room } from '@shared/types/room'
import {
  addDropRecordMatchesClass,
  checkSlotCapacity,
  formatLongDate,
  formatShortDate,
  resolveUniqueSlotRoster
} from '@shared/utils/phase2'
import { groupPlacementRules, placementRuleRoomLabel } from '@shared/utils/placementRules'
import { normalizeRoom } from '@shared/utils/seatGenerator'
import type { StrictCapacityReport } from '@shared/utils/placementEligibility'
import { errorMessage } from '../lib/errors'
import SlotEditor, { type SlotDraft } from './SlotEditor'
import SeatingRoomView from './SeatingRoomView'

interface Props {
  academic: AcademicData
  students: DbStudent[]
  addDrop: AddDropRecord[]
  rooms: Room[]
  rosterRevision: number
  onOpenRooms: () => void
}

type ConfirmRequest =
  | { kind: 'delete-slot'; slotId: string; timeSlot: string }
  | { kind: 'delete-session'; sessionId: string; title: string }
  | { kind: 'regenerate-slot' }
  | { kind: 'regenerate-room'; roomId: string; roomName: string }
  | {
      kind: 'regenerate-column'
      roomId: string
      roomName: string
      sectionIndex: number
      zone: 'frontDynamic' | 'fixed' | 'backDynamic'
      col: number
    }

type BlockingIssue = {
  source: 'existing' | 'draft'
  report: StrictCapacityReport
  slotId?: string
}

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-900'

function todayIso(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`
}

function zoneLabel(zone: string): string {
  if (zone === 'frontDynamic') return 'Front On-Chair'
  if (zone === 'backDynamic') return 'Back On-Chair'
  return 'Fixed'
}

function ScheduleTab({
  academic,
  students,
  addDrop,
  rooms,
  rosterRevision,
  onOpenRooms
}: Props): React.JSX.Element {
  const [sessions, setSessions] = useState<ExamSession[]>([])
  const [selectedSessionId, setSelectedSessionId] = useState('')
  const [slots, setSlots] = useState<ExamSlot[]>([])
  const [allocations, setAllocations] = useState<Record<string, SlotAllocation>>({})
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null)
  const [draft, setDraft] = useState<SlotDraft | null>(null)
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
  const [sessionModal, setSessionModal] = useState<
    { mode: 'create' } | { mode: 'rename'; session: ExamSession } | null
  >(null)
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const [blockingIssue, setBlockingIssue] = useState<BlockingIssue | null>(null)
  const [sessionTitle, setSessionTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchScope, setSearchScope] = useState<'session' | 'slot'>('session')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<SearchResults | null>(null)
  const [highlightRegNo, setHighlightRegNo] = useState<string | null>(null)

  async function refreshSessions(): Promise<void> {
    try {
      const list = await window.phase2.sessions.list()
      setSessions(list)
      setSelectedSessionId((prev) =>
        list.some((item) => item.id === prev) ? prev : (list[0]?.id ?? '')
      )
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshSessions(), 0)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    let cancelled = false
    if (!selectedSessionId) {
      // Defer the reset so the effect does not trigger a synchronous cascading render.
      queueMicrotask(() => {
        if (cancelled) return
        setSlots([])
        setAllocations({})
        setSelectedSlotId(null)
      })
      return () => {
        cancelled = true
      }
    }
    void (async () => {
      try {
        const [slotList, allocationList] = await Promise.all([
          window.phase2.slots.list(selectedSessionId),
          window.phase2.slots.getAllSessionAllocations(selectedSessionId)
        ])
        if (cancelled) return
        setSlots(slotList)
        const map: Record<string, SlotAllocation> = {}
        for (const item of allocationList) map[item.slotId] = item
        setAllocations(map)
        setSelectedSlotId((prev) =>
          slotList.some((slot) => slot.id === prev) ? prev : (slotList[0]?.id ?? null)
        )
        setDraft(null)
        setHighlightRegNo(null)
        setResults(null)
      } catch (err) {
        if (!cancelled) setError(errorMessage(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [selectedSessionId])

  const selectedSlot = useMemo(
    () => slots.find((slot) => slot.id === selectedSlotId) ?? null,
    [slots, selectedSlotId]
  )
  const allocation = selectedSlotId ? (allocations[selectedSlotId] ?? null) : null
  const activeRoomId =
    allocation && allocation.rooms.some((room) => room.roomId === selectedRoomId)
      ? selectedRoomId
      : (allocation?.rooms[0]?.roomId ?? null)
  const activeRoom = useMemo(() => {
    if (!allocation) return null
    return (
      allocation.rooms.find((room) => room.roomId === activeRoomId) ?? allocation.rooms[0] ?? null
    )
  }, [allocation, activeRoomId])

  const activeRoomDeactivatedCount = useMemo(
    () =>
      activeRoom
        ? activeRoom.seats.filter((seat) => Boolean(seat.student) && seat.active === false).length
        : 0,
    [activeRoom]
  )

  const staleSlotIds = useMemo(() => {
    const stale = new Set<string>()
    for (const slot of slots) {
      const slotAllocation = allocations[slot.id]
      if (!slotAllocation) continue
      if (typeof slotAllocation.rosterRevision === 'number') {
        if (slotAllocation.rosterRevision !== rosterRevision) stale.add(slot.id)
        continue
      }
      // Legacy allocations have no revision; fall back to the timestamp check.
      const affected = addDrop.some(
        (record) =>
          record.createdAt > slotAllocation.generatedAt &&
          slotAllocation.config.classes.some((cls) =>
            addDropRecordMatchesClass(record, cls, academic.sections, academic.programs)
          )
      )
      if (affected) stale.add(slot.id)
    }
    return stale
  }, [slots, allocations, addDrop, academic, rosterRevision])

  const staleAllocation = Boolean(allocation && staleSlotIds.has(allocation.slotId))

  useEffect(() => {
    if (!highlightRegNo) return
    const timer = window.setTimeout(() => {
      const element = document.querySelector('[data-highlight="true"]')
      element?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [highlightRegNo, selectedSlotId, activeRoomId, allocation])

  const groupedSlots = useMemo(() => {
    const groups = new Map<string, ExamSlot[]>()
    for (const slot of slots) {
      const list = groups.get(slot.examDate) ?? []
      list.push(slot)
      groups.set(slot.examDate, list)
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [slots])

  async function createSession(): Promise<void> {
    const title = sessionTitle.trim()
    if (!title) return
    setBusy(true)
    setError(null)
    try {
      const list = await window.phase2.sessions.create(title)
      setSessions(list)
      setSelectedSessionId(list[0]?.id ?? '')
      setSessionModal(null)
      setSessionTitle('')
      setNotice('Session created.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function renameSession(): Promise<void> {
    if (!sessionModal || sessionModal.mode !== 'rename') return
    const title = sessionTitle.trim()
    if (!title) return
    setBusy(true)
    setError(null)
    try {
      const list = await window.phase2.sessions.rename(sessionModal.session.id, title)
      setSessions(list)
      setSessionModal(null)
      setSessionTitle('')
      setNotice('Session renamed.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function requestDeleteSession(): void {
    if (!selectedSessionId || busy) return
    const session = sessions.find((item) => item.id === selectedSessionId)
    setConfirmRequest({
      kind: 'delete-session',
      sessionId: selectedSessionId,
      title: session?.title ?? 'this session'
    })
  }

  async function performDeleteSession(sessionId: string): Promise<void> {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const list = await window.phase2.sessions.delete(sessionId)
      setSessions(list)
      setSelectedSessionId(list[0]?.id ?? '')
      setDraft(null)
      setResults(null)
      setHighlightRegNo(null)
      setSelectedRoomId(null)
      setNotice('Session deleted.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function newSlot(): void {
    setDraft({
      examDate: selectedSlot?.examDate ?? todayIso(),
      timeSlot: '',
      classes: [],
      roomIds: [],
      placementRules: undefined,
      batchSeatRules: undefined
    })
    setError(null)
    setNotice(null)
  }

  function editSlot(slot: ExamSlot): void {
    setDraft({
      id: slot.id,
      examDate: slot.examDate,
      timeSlot: slot.timeSlot,
      classes: slot.config.classes.map((cls) => ({ ...cls })),
      roomIds: [...slot.config.roomIds],
      placementRules: slot.config.placementRules
        ? slot.config.placementRules.map((r) => ({ ...r }))
        : undefined,
      batchSeatRules: slot.config.batchSeatRules
        ? slot.config.batchSeatRules.map((r) => ({ ...r }))
        : undefined
    })
    setSelectedSlotId(slot.id)
    setError(null)
    setNotice(null)
  }

  async function saveDraft(generate: boolean): Promise<void> {
    if (!draft || !selectedSessionId) return
    if (!draft.examDate) return setError('Exam date is required.')
    if (!draft.timeSlot.trim()) return setError('Time slot is required.')
    if (draft.classes.length === 0) return setError('Select at least one class.')
    if (draft.roomIds.length === 0) return setError('Select at least one room.')

    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const saved = await window.phase2.slots.save({
        id: draft.id,
        sessionId: selectedSessionId,
        examDate: draft.examDate,
        timeSlot: draft.timeSlot.trim(),
        config: {
          classes: draft.classes,
          roomIds: draft.roomIds,
          ...(draft.placementRules !== undefined ? { placementRules: draft.placementRules } : {}),
          ...(draft.batchSeatRules !== undefined ? { batchSeatRules: draft.batchSeatRules } : {})
        }
      })
      setSlots(saved.slots)
      setAllocations((prev) => {
        const next = { ...prev }
        delete next[saved.slotId]
        return next
      })
      setSelectedSlotId(saved.slotId)

      if (!generate) {
        setDraft(null)
        setNotice('Slot saved.')
        return
      }

      try {
        const result = await window.phase2.slots.generate(saved.slotId)
        setAllocations((prev) => ({ ...prev, [saved.slotId]: result }))
        setSelectedRoomId(result.rooms[0]?.roomId ?? null)
        setDraft(null)
        setNotice(`Seating generated for ${result.assignedCount} students.`)
      } catch (err) {
        setDraft({ ...draft, id: saved.slotId })
        setError(errorMessage(err))
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function validateConfigForGeneration(config: {
    classes: SlotClassConfig[]
    roomIds: string[]
    placementRules?: PlacementRule[]
    batchSeatRules?: BatchSeatRule[]
  }): StrictCapacityReport | null {
    const roomMap = new Map(rooms.map((room) => [room.id, normalizeRoom(room)]))
    const selectedRooms = config.roomIds
      .map((id) => roomMap.get(id))
      .filter((room): room is Room => Boolean(room))
    if (selectedRooms.length === 0) return null
    const { roster } = resolveUniqueSlotRoster(
      {
        classes: config.classes,
        roomIds: config.roomIds,
        placementRules: config.placementRules,
        batchSeatRules: config.batchSeatRules
      },
      students,
      addDrop,
      academic.sections,
      academic.programs
    )
    const report = checkSlotCapacity(
      selectedRooms,
      roster,
      config.placementRules,
      config.batchSeatRules
    ).report
    return report.valid ? null : report
  }

  async function generateExisting(): Promise<void> {
    if (!selectedSlotId) return
    const slot = slots.find((item) => item.id === selectedSlotId)
    if (slot) {
      const report = validateConfigForGeneration(slot.config)
      if (report) {
        setBlockingIssue({ source: 'existing', report, slotId: selectedSlotId })
        return
      }
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await window.phase2.slots.generate(selectedSlotId)
      setAllocations((prev) => ({ ...prev, [selectedSlotId]: result }))
      setSelectedRoomId(result.rooms[0]?.roomId ?? null)
      const duplicateCount = result.duplicateCount ?? 0
      setNotice(
        `Seating generated for ${result.assignedCount} students.` +
          (duplicateCount > 0
            ? ` ${duplicateCount} duplicate roster entr${duplicateCount === 1 ? 'y was' : 'ies were'} skipped.`
            : '')
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function requestRegenerate(): void {
    if (!selectedSlotId || busy) return
    const slot = slots.find((item) => item.id === selectedSlotId)
    if (slot) {
      const report = validateConfigForGeneration(slot.config)
      if (report) {
        setBlockingIssue({ source: 'existing', report, slotId: selectedSlotId })
        return
      }
    }
    setConfirmRequest({ kind: 'regenerate-slot' })
  }

  function requestRegenerateRoom(roomId: string, roomName: string): void {
    if (!selectedSlotId || busy) return
    setConfirmRequest({ kind: 'regenerate-room', roomId, roomName })
  }

  function requestRegenerateColumn(
    roomId: string,
    roomName: string,
    sectionIndex: number,
    zone: 'frontDynamic' | 'fixed' | 'backDynamic',
    col: number
  ): void {
    if (!selectedSlotId || busy) return
    setConfirmRequest({
      kind: 'regenerate-column',
      roomId,
      roomName,
      sectionIndex,
      zone,
      col
    })
  }

  async function regenerateRoom(roomId: string): Promise<void> {
    if (!selectedSlotId) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await window.phase2.slots.regenerateRoom(selectedSlotId, roomId)
      setAllocations((prev) => ({ ...prev, [selectedSlotId]: result }))
      setSelectedRoomId(roomId)
      setNotice('Room seating regenerated.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function regenerateColumn(
    roomId: string,
    sectionIndex: number,
    zone: 'frontDynamic' | 'fixed' | 'backDynamic',
    col: number
  ): Promise<void> {
    if (!selectedSlotId) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await window.phase2.slots.regenerateColumn(selectedSlotId, roomId, {
        sectionIndex,
        zone,
        col
      })
      setAllocations((prev) => ({ ...prev, [selectedSlotId]: result }))
      setSelectedRoomId(roomId)
      setNotice('Column seating regenerated.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function toggleSeatActive(
    roomId: string,
    seatId: string,
    active: boolean
  ): Promise<void> {
    if (!selectedSlotId) return
    setError(null)
    try {
      const result = await window.phase2.slots.setSeatActive(
        selectedSlotId,
        roomId,
        seatId,
        active
      )
      setAllocations((prev) => ({ ...prev, [result.slotId]: result }))
      setNotice(
        active
          ? 'Seat activated — roll number color restored.'
          : 'Seat deactivated — roll number marked in red in this plan.'
      )
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  function requestDeleteSlot(slot: ExamSlot): void {
    if (busy) return
    setConfirmRequest({ kind: 'delete-slot', slotId: slot.id, timeSlot: slot.timeSlot })
  }

  async function performDeleteSlot(slotId: string): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const list = await window.phase2.slots.delete(slotId)
      setSlots(list)
      setAllocations((prev) => {
        const next = { ...prev }
        delete next[slotId]
        return next
      })
      if (selectedSlotId === slotId) {
        setSelectedRoomId(null)
        setHighlightRegNo(null)
        setResults(null)
      }
      setSelectedSlotId((prev) => (prev === slotId ? (list[0]?.id ?? null) : prev))
      setDraft(null)
      setNotice('Slot deleted.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function runConfirmRequest(): void {
    const request = confirmRequest
    if (!request) return
    setConfirmRequest(null)
    if (request.kind === 'delete-session') {
      void performDeleteSession(request.sessionId)
    } else if (request.kind === 'delete-slot') {
      void performDeleteSlot(request.slotId)
    } else if (request.kind === 'regenerate-room') {
      void regenerateRoom(request.roomId)
    } else if (request.kind === 'regenerate-column') {
      void regenerateColumn(request.roomId, request.sectionIndex, request.zone, request.col)
    } else if (selectedSlotId) {
      void generateExisting()
    }
  }

  async function runSearch(): Promise<void> {
    if (!selectedSessionId) return
    const query = searchQuery.trim()
    if (!query) return
    setSearching(true)
    setError(null)
    try {
      const found = await window.phase2.search.query(
        selectedSessionId,
        query,
        searchScope === 'slot' ? (selectedSlotId ?? undefined) : undefined
      )
      setResults(found)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSearching(false)
    }
  }

  function locate(slotId: string, roomId: string, regNo: string | null): void {
    setDraft(null)
    setSelectedSlotId(slotId)
    setSelectedRoomId(roomId)
    setHighlightRegNo(regNo)
    setNotice(null)
  }

  async function exportPlan(format: 'pdf' | 'word', scope: 'room' | 'slot' | 'session'): Promise<void> {
    if (!selectedSessionId) return
    const generated = Object.values(allocations).sort(
      (a, b) => a.examDate.localeCompare(b.examDate) || a.timeSlot.localeCompare(b.timeSlot)
    )
    if (generated.length === 0 && !allocation) {
      setError('Generate seating first.')
      return
    }

    const ext = format === 'word' ? 'docx' : 'pdf'
    let pages: SlotAllocation[] = generated
    let fileName: string
    if (scope === 'room') {
      if (!allocation || !activeRoom) return
      pages = [{ ...allocation, rooms: [activeRoom] }]
      fileName = `seating-${allocation.examDate}-${activeRoom.roomName}.${ext}`
    } else if (scope === 'slot') {
      if (!allocation) return
      pages = [allocation]
      fileName = `seating-${allocation.examDate}.${ext}`
    } else {
      const session = sessions.find((item) => item.id === selectedSessionId)
      fileName = `seating-${session?.title ?? 'session'}.${ext}`
    }

    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const exportPlanApi =
        format === 'word' ? window.phase2.plan.exportDocx : window.phase2.plan.exportPdf
      const res = await exportPlanApi(pages, fileName.replace(/[^\w.-]+/g, '_'))
      if (res.ok) setNotice(format === 'word' ? 'Word exported.' : 'PDF exported.')
      else if (!res.cancelled)
        setError(res.error ?? (format === 'word' ? 'Word export failed.' : 'PDF export failed.'))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Date Sheet &amp; Seating</h1>
          <p className="text-sm text-slate-600">Sessions, paper groups, rooms and seating plans.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSessionId}
            onChange={(e) => {
              setSelectedSessionId(e.target.value)
              setDraft(null)
            }}
            className="min-w-[240px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-900"
          >
            <option value="">Select session</option>
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.title} ({session.slotCount})
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              setSessionTitle('')
              setSessionModal({ mode: 'create' })
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-950"
          >
            <Plus size={15} /> New Session
          </button>
          {selectedSessionId && (
            <>
              <button
                onClick={() => {
                  const session = sessions.find((item) => item.id === selectedSessionId)
                  setSessionTitle(session?.title ?? '')
                  if (session) setSessionModal({ mode: 'rename', session })
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Rename
              </button>
              <button
                onClick={() => void requestDeleteSession()}
                disabled={busy}
                className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>

      {(error || notice) && (
        <div
          className={`flex items-start gap-2 rounded-lg border px-4 py-2 text-sm ${
            error
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          {error ? (
            <AlertTriangle size={15} className="mt-0.5" />
          ) : (
            <CheckCircle2 size={15} className="mt-0.5" />
          )}
          <span className="flex-1">{error ?? notice}</span>
          <button
            onClick={() => {
              setError(null)
              setNotice(null)
            }}
            className="rounded p-0.5 hover:bg-black/5"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <div className="flex items-center gap-2">
              <CalendarDays size={15} className="text-blue-900" />
              <h2 className="text-sm font-semibold text-slate-900">Date Sheet</h2>
            </div>
            <button
              onClick={newSlot}
              disabled={!selectedSessionId}
              className="inline-flex items-center gap-1 rounded-md bg-blue-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-950 disabled:opacity-50"
            >
              <Plus size={13} /> Add Slot
            </button>
          </div>
          <div className="max-h-[calc(100vh-260px)] overflow-auto p-2">
            {groupedSlots.length === 0 && (
              <p className="px-2 py-8 text-center text-xs text-slate-500">
                {selectedSessionId ? 'No slots yet. Add a slot.' : 'Create or select a session.'}
              </p>
            )}
            {groupedSlots.map(([date, dateSlots]) => (
              <div key={date} className="mb-2">
                <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {formatLongDate(date)}
                </p>
                <div className="space-y-1.5">
                  {dateSlots.map((slot) => {
                    const active = !draft && selectedSlotId === slot.id
                    const generated = Boolean(allocations[slot.id])
                    return (
                      <button
                        key={slot.id}
                        onClick={() => {
                          setDraft(null)
                          setSelectedSlotId(slot.id)
                          setHighlightRegNo(null)
                        }}
                        className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                          active
                            ? 'border-blue-900 bg-blue-50/60'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <Clock size={13} className="text-slate-500" />
                          <span className="flex-1 truncate text-xs font-semibold text-slate-900">
                            {slot.timeSlot}
                          </span>
                          {generated ? (
                            staleSlotIds.has(slot.id) ? (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-amber-500"
                                title="Roster changed — regenerate seating"
                              />
                            ) : (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                                title="Generated"
                              />
                            )
                          ) : (
                            <span
                              className="h-1.5 w-1.5 rounded-full bg-slate-300"
                              title="Not generated"
                            />
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                          <span>{slot.config.classes.length} classes</span>
                          <span>·</span>
                          <span>{slot.config.roomIds.length} rooms</span>
                          <span className="ml-auto inline-flex items-center gap-1">
                            <Pencil
                              size={11}
                              className="text-slate-400 hover:text-slate-700"
                              onClick={(event) => {
                                event.stopPropagation()
                                editSlot(slot)
                              }}
                            />
                            <Trash2
                              size={11}
                              className="text-rose-400 hover:text-rose-700"
                              onClick={(event) => {
                                event.stopPropagation()
                                void requestDeleteSlot(slot)
                              }}
                            />
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="min-w-0">
          {draft ? (
            <SlotEditor
              draft={draft}
              academic={academic}
              rooms={rooms}
              students={students}
              addDrop={addDrop}
              busy={busy}
              onChange={setDraft}
              onSave={() => void saveDraft(false)}
              onGenerate={() => void saveDraft(true)}
              onCancel={() => setDraft(null)}
              onOpenRooms={onOpenRooms}
            />
          ) : !selectedSlot ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
              <CalendarDays size={28} className="mx-auto text-slate-300" />
              <p className="mt-3 text-base font-medium text-slate-800">No slot selected</p>
              <p className="mt-1 text-sm text-slate-500">Add a slot to build the date sheet.</p>
              {selectedSessionId && (
                <button
                  onClick={newSlot}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950"
                >
                  <Plus size={16} /> Add Slot
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">
                        {selectedSlot.timeSlot}
                      </h2>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {formatShortDate(selectedSlot.examDate)}
                      </span>
                      {allocation && (
                        <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                          Generated
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selectedSlot.config.classes.map((cls) => (
                        <span
                          key={cls.sectionId}
                          className="rounded-md bg-slate-100 px-2 py-0.5 text-[12px] font-medium text-slate-700"
                        >
                          {cls.classLabel} · G{cls.paperGroup}
                        </span>
                      ))}
                    </div>
                    {(() => {
                      const batchRules = selectedSlot.config.batchSeatRules ?? []
                      const advancedRules = selectedSlot.config.placementRules ?? []
                      if (batchRules.length === 0 && advancedRules.length === 0) return null
                      return (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                            Placement:
                          </span>
                          {batchRules.map((rule) => (
                            <span
                              key={rule.batchCode}
                              className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200"
                            >
                              Batch {rule.batchCode} →{' '}
                              {rule.area === 'side' ? 'Sides + chairs' : 'Center only'}
                            </span>
                          ))}
                          {groupPlacementRules(advancedRules).map((group) => {
                            const roomLabel = placementRuleRoomLabel(
                              group.roomIds,
                              selectedSlot.config.roomIds,
                              rooms
                            )
                            const scope =
                              group.scopeType === 'room'
                                ? 'All sittings'
                                : `Sitting ${group.sectionIndex ?? 1}`
                            const chair =
                              group.zone === 'fixed'
                                ? ' · Fixed seats'
                                : group.zone === 'frontDynamic'
                                  ? ' · Front chair'
                                  : group.zone === 'backDynamic'
                                    ? ' · Back chair'
                                    : ''
                            return (
                              <span
                                key={group.key}
                                className="rounded-md bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200"
                              >
                                {group.targetKind}: {group.targetValue} · {roomLabel} · {scope}
                                {chair} → {group.position}
                                {group.strict ? ' (strict)' : ''}
                              </span>
                            )
                          })}
                        </div>
                      )
                    })()}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => editSlot(selectedSlot)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Pencil size={13} /> Edit Slot
                    </button>
                    <button
                      onClick={() => void requestDeleteSlot(selectedSlot)}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                </div>

                {!allocation && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                    <p className="text-xs text-slate-600">
                      {selectedSlot.config.classes.length} classes ·{' '}
                      {selectedSlot.config.roomIds.length} rooms · no seating yet.
                    </p>
                    <button
                      onClick={() => void generateExisting()}
                      disabled={busy}
                      className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:opacity-60"
                    >
                      <Users size={15} /> Generate Seating
                    </button>
                  </div>
                )}
              </div>

              {allocation && (
                <>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">Seating View</h3>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                          {allocation.assignedCount} / {allocation.totalStudents} seated
                        </span>
                        {allocation.unassigned.length > 0 && (
                          <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-amber-200">
                            {allocation.unassigned.length} unassigned
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => void requestRegenerate()}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                        >
                          <RefreshCw size={13} /> Regenerate Seating
                        </button>
                        <button
                          onClick={() =>
                            activeRoom && requestRegenerateRoom(activeRoom.roomId, activeRoom.roomName)
                          }
                          disabled={!activeRoom || busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <RefreshCw size={13} /> Regenerate Room
                        </button>
                        <button
                          onClick={() => void exportPlan('pdf', 'room')}
                          disabled={!activeRoom || busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Download size={13} /> Export Room PDF
                        </button>
                        <button
                          onClick={() => void exportPlan('word', 'room')}
                          disabled={!activeRoom || busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                        >
                          <FileText size={13} /> Export Room Word
                        </button>
                        <button
                          onClick={() => void exportPlan('pdf', 'slot')}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Download size={13} /> Export Slot PDF
                        </button>
                        <button
                          onClick={() => void exportPlan('word', 'slot')}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                        >
                          <FileText size={13} /> Export Slot Word
                        </button>
                        <button
                          onClick={() => void exportPlan('pdf', 'session')}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-950 disabled:opacity-50"
                        >
                          <Download size={13} /> Export Session PDF
                        </button>
                        <button
                          onClick={() => void exportPlan('word', 'session')}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-900 bg-white px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-50 disabled:opacity-50"
                        >
                          <FileText size={13} /> Export Session Word
                        </button>
                      </div>
                    </div>

                    {staleAllocation && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        <AlertTriangle size={14} className="shrink-0" />
                        <span className="flex-1">
                          Student or Add/Drop data changed after this seating was generated.
                          Regenerate to apply the new roster.
                        </span>
                        <button
                          onClick={() => void requestRegenerate()}
                          disabled={busy}
                          className="rounded-md bg-amber-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-950 disabled:opacity-50"
                        >
                          Regenerate
                        </button>
                      </div>
                    )}

                    {(allocation.duplicateCount ?? 0) > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
                        <AlertTriangle size={14} className="shrink-0" />
                        <span className="flex-1">
                          {allocation.duplicateCount} duplicate roster entr
                          {(allocation.duplicateCount ?? 0) === 1 ? 'y was' : 'ies were'} skipped
                          because a student can only sit one paper per slot.
                        </span>
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap gap-2">
                      {allocation.rooms.map((room) => {
                        const active = activeRoom?.roomId === room.roomId
                        return (
                          <button
                            key={room.roomId}
                            onClick={() => {
                              setSelectedRoomId(room.roomId)
                              setHighlightRegNo(null)
                            }}
                            className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                              active
                                ? 'border-blue-900 bg-blue-50/70'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <span className="font-semibold text-slate-900">{room.roomName}</span>
                            <span className="ml-2 text-slate-500">
                              {room.assignedCount}/{room.capacity}
                            </span>
                          </button>
                        )
                      })}
                    </div>

                    <div className="mt-4 flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 md:flex-row md:items-center">
                      <div className="relative flex-1">
                        <Search
                          size={15}
                          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void runSearch()
                          }}
                          placeholder="Search class or REG NO"
                          className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-900"
                        />
                      </div>
                      <select
                        value={searchScope}
                        onChange={(e) =>
                          setSearchScope(e.target.value === 'slot' ? 'slot' : 'session')
                        }
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 outline-none focus:border-blue-900"
                      >
                        <option value="session">All Slots</option>
                        <option value="slot">This Slot</option>
                      </select>
                      <button
                        onClick={() => void runSearch()}
                        disabled={searching || !searchQuery.trim()}
                        className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:opacity-50"
                      >
                        {searching ? 'Searching...' : 'Search'}
                      </button>
                    </div>

                    {results && (
                      <div className="mt-3 space-y-2">
                        {results.students.length === 0 && results.classes.length === 0 && (
                          <p className="rounded-lg border border-slate-200 bg-white px-3 py-4 text-center text-xs text-slate-500">
                            No matches in generated plans.
                          </p>
                        )}
                        {results.students.map((student) => (
                          <div
                            key={`${student.slotId}-${student.seatId}`}
                            className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-slate-900">
                                {student.regNo}
                                <span className="ml-2 font-normal text-slate-500">
                                  {student.studentName}
                                </span>
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {student.roomName} · {formatShortDate(student.examDate)} ·{' '}
                                {student.timeSlot} · Sitting {student.sectionIndex} ·{' '}
                                {zoneLabel(student.zone)} · Row {student.row} · Seat {student.col}
                              </p>
                            </div>
                            <button
                              onClick={() => locate(student.slotId, student.roomId, student.regNo)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-950"
                            >
                              <MapPin size={12} /> Locate in Room
                            </button>
                          </div>
                        ))}
                        {results.classes.map((cls) => (
                          <div
                            key={`${cls.slotId}-${cls.roomId}-${cls.classLabel}`}
                            className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-slate-900">
                                {cls.classLabel}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {cls.roomName} · {formatShortDate(cls.examDate)} · {cls.timeSlot} ·{' '}
                                {cls.count} students · {cls.firstRegNo} – {cls.lastRegNo}
                              </p>
                            </div>
                            <button
                              onClick={() => locate(cls.slotId, cls.roomId, null)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <MapPin size={12} /> Open Room
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {activeRoom && (
                    <div className="rounded-xl border border-slate-200 bg-white">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">
                            {activeRoom.roomName}
                          </h3>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                            {activeRoom.assignedCount} / {activeRoom.capacity} seats
                          </span>
                          {activeRoomDeactivatedCount > 0 && (
                            <span className="rounded-md bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
                              {activeRoomDeactivatedCount} deactivated
                            </span>
                          )}
                          {highlightRegNo && (
                            <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-300">
                              Highlight: {highlightRegNo}
                            </span>
                          )}
                        </div>
                        {highlightRegNo && (
                          <button
                            onClick={() => setHighlightRegNo(null)}
                            className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
                          >
                            Clear Highlight
                          </button>
                        )}
                      </div>
                      <div className="overflow-auto p-4">
                        <SeatingRoomView
                          room={activeRoom}
                          highlightRegNo={highlightRegNo}
                          canRegenerate={!busy}
                          onRegenerateColumn={(sectionIndex, zone, col) =>
                            requestRegenerateColumn(
                              activeRoom.roomId,
                              activeRoom.roomName,
                              sectionIndex,
                              zone,
                              col
                            )
                          }
                          canToggleSeats={!busy}
                          onToggleSeatActive={(seatId, nextActive) =>
                            void toggleSeatActive(activeRoom.roomId, seatId, nextActive)
                          }
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2">
                        <p className="text-[11px] text-slate-500">
                          Click a roll number to deactivate or reactivate that seat. Deactivated roll
                          numbers appear red with strikethrough.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 border-t border-slate-200 px-4 py-2">
                        {activeRoom.classCounts.map((item) => (
                          <span
                            key={item.classLabel}
                            className="rounded-md bg-slate-100 px-2 py-0.5 text-[12px] font-medium text-slate-700"
                          >
                            {item.classLabel}: {item.count}
                          </span>
                        ))}
                        {activeRoom.classCounts.length === 0 && (
                          <span className="text-xs text-slate-500">
                            No students seated in this room.
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {sessionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h3 className="text-base font-semibold text-slate-900">
                {sessionModal.mode === 'create' ? 'New Session' : 'Rename Session'}
              </h3>
              <button
                onClick={() => setSessionModal(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5">
              <label className="block text-xs font-medium text-slate-600">
                Session Title
                <input
                  autoFocus
                  value={sessionTitle}
                  onChange={(e) => setSessionTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      if (sessionModal.mode === 'create') void createSession()
                      else void renameSession()
                    }
                  }}
                  placeholder="Mid Semester Examinations Fall-2026"
                  className={`${inputClass} mt-1`}
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                onClick={() => setSessionModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() =>
                  sessionModal.mode === 'create' ? void createSession() : void renameSession()
                }
                disabled={busy || !sessionTitle.trim()}
                className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:opacity-60"
              >
                {busy ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {blockingIssue && !blockingIssue.report.valid && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-amber-200 bg-white shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">Not enough strict seats for this slot</p>
                <p className="mt-1 text-xs text-slate-600">
                  Generation is blocked because strict seating rules cannot be satisfied. Add a room or edit placement rules to continue.
                </p>
              </div>
              <button
                onClick={() => setBlockingIssue(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4">
              {blockingIssue.report.issues.map((issue) => (
                <div key={issue.key} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  <p className="text-sm font-medium text-amber-900">{issue.label}</p>
                  <p className="mt-1 text-xs text-amber-800">
                    Students: {issue.students} · Eligible seats: {issue.seats} · Cannot seat: {issue.shortage}
                  </p>
                  <p className="mt-1 text-xs text-amber-800">
                    Selected rooms: {issue.roomNames.join(', ') || blockingIssue.report.selectedRoomNames.join(', ')}
                  </p>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-4">
              <button
                onClick={() => {
                  setBlockingIssue(null)
                  onOpenRooms()
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Add Room
              </button>
              <button
                onClick={() => {
                  const slotId = blockingIssue.slotId
                  setBlockingIssue(null)
                  const slot = slots.find((item) => item.id === slotId)
                  if (slot) editSlot(slot)
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Edit Placement Rules
              </button>
              <button
                onClick={() => setBlockingIssue(null)}
                className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-900"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="schedule-confirm-title"
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h3 id="schedule-confirm-title" className="text-base font-semibold text-slate-900">
                {confirmRequest.kind === 'delete-slot'
                  ? 'Delete Date Sheet Slot?'
                  : confirmRequest.kind === 'delete-session'
                    ? 'Delete Session?'
                    : confirmRequest.kind === 'regenerate-room'
                      ? 'Regenerate Room?'
                      : confirmRequest.kind === 'regenerate-column'
                          ? 'Regenerate Column?'
                          : 'Regenerate Seating?'}
              </h3>
              <button
                onClick={() => setConfirmRequest(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 text-sm text-slate-600">
              {confirmRequest.kind === 'delete-slot' && (
                <p>
                  Delete the{' '}
                  <span className="font-semibold text-slate-900">{confirmRequest.timeSlot}</span>{' '}
                  slot and its seating plan? This cannot be undone.
                </p>
              )}
              {confirmRequest.kind === 'delete-session' && (
                <p>
                  Delete{' '}
                  <span className="font-semibold text-slate-900">
                    &ldquo;{confirmRequest.title}&rdquo;
                  </span>{' '}
                  and its entire date sheet, including all seating plans? This cannot be undone.
                </p>
              )}
              {confirmRequest.kind === 'regenerate-slot' && (
                <p>
                  Replace the current seating for this slot? Seat assignments will be regenerated
                  from the latest roster.
                </p>
              )}
              {confirmRequest.kind === 'regenerate-room' && (
                <p>
                  Regenerate seating for{' '}
                  <span className="font-semibold text-slate-900">{confirmRequest.roomName}</span>?
                  Only students in this room will be reshuffled.
                </p>
              )}
              {confirmRequest.kind === 'regenerate-column' && (
                <p>
                  Regenerate this column in{' '}
                  <span className="font-semibold text-slate-900">{confirmRequest.roomName}</span>?
                  Only students in the selected column will be reshuffled.
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                onClick={() => setConfirmRequest(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={runConfirmRequest}
                disabled={busy}
                className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 ${
                  confirmRequest.kind === 'delete-slot' || confirmRequest.kind === 'delete-session'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-blue-900 hover:bg-blue-950'
                }`}
              >
                {confirmRequest.kind === 'delete-slot'
                  ? 'Delete Slot'
                  : confirmRequest.kind === 'delete-session'
                    ? 'Delete Session'
                    : confirmRequest.kind === 'regenerate-room'
                      ? 'Regenerate Room'
                      : confirmRequest.kind === 'regenerate-column'
                        ? 'Regenerate Column'
                        : 'Regenerate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default memo(ScheduleTab)
