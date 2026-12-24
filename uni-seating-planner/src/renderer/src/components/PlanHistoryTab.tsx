import { useEffect, useState } from 'react'
import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  History,
  RefreshCw,
  Users
} from 'lucide-react'
import type {
  ExamSession,
  SessionPlanVersion,
  SessionPlanVersionSummary
} from '@shared/types/phase2'
import { formatLongDate } from '@shared/utils/phase2'
import { errorMessage } from '../lib/errors'
import SeatingRoomView from './SeatingRoomView'

interface Props {
  active: boolean
  onOpenSchedule?: () => void
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso || '—'
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

function formatSessionDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

function PlanHistoryTab({ active, onOpenSchedule }: Props): React.JSX.Element {
  const [sessions, setSessions] = useState<ExamSession[]>([])
  const [selectedSessionId, setSelectedSessionId] = useState('')
  const [planCounts, setPlanCounts] = useState<Record<string, number>>({})
  const [versions, setVersions] = useState<SessionPlanVersionSummary[]>([])
  const [details, setDetails] = useState<Record<string, SessionPlanVersion>>({})
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [loadingVersions, setLoadingVersions] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [exportingKey, setExportingKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    if (!active) return
    let cancelled = false
    setLoadingSessions(true)
    void (async () => {
      try {
        const list = await window.phase2.sessions.list()
        if (cancelled) return
        setSessions(list)
        setSelectedSessionId((prev) =>
          list.some((item) => item.id === prev) ? prev : (list[0]?.id ?? '')
        )
        const counts = await Promise.all(
          list.map(async (session) => {
            try {
              const saved = await window.phase2.slots.listPlanVersions(session.id)
              return [session.id, saved.length] as const
            } catch {
              return [session.id, 0] as const
            }
          })
        )
        if (cancelled) return
        setPlanCounts(Object.fromEntries(counts))
      } catch (err) {
        if (!cancelled) setError(errorMessage(err))
      } finally {
        if (!cancelled) setLoadingSessions(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [active, refreshKey])

  useEffect(() => {
    if (!active || !selectedSessionId) {
      setVersions([])
      setDetails({})
      setExpanded({})
      return
    }
    let cancelled = false
    setLoadingVersions(true)
    setError(null)
    void (async () => {
      try {
        const list = await window.phase2.slots.listPlanVersions(selectedSessionId)
        const loaded = await Promise.all(
          list.map((version) => window.phase2.slots.getPlanVersion(version.id))
        )
        if (cancelled) return
        const map: Record<string, SessionPlanVersion> = {}
        for (const detail of loaded) {
          if (detail) map[detail.id] = detail
        }
        setVersions(list)
        setDetails(map)
        setExpanded({})
        setPlanCounts((prev) => ({ ...prev, [selectedSessionId]: list.length }))
      } catch (err) {
        if (!cancelled) {
          setError(errorMessage(err))
          setVersions([])
          setDetails({})
        }
      } finally {
        if (!cancelled) setLoadingVersions(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [active, selectedSessionId, refreshKey])

  const selectedSession = sessions.find((session) => session.id === selectedSessionId) ?? null

  function toggleExpanded(versionId: string): void {
    setExpanded((prev) => ({ ...prev, [versionId]: !prev[versionId] }))
  }

  async function exportVersion(
    version: SessionPlanVersionSummary,
    format: 'pdf' | 'word'
  ): Promise<void> {
    const detail = details[version.id]
    if (!detail || detail.allocations.length === 0) return
    const session = sessions.find((item) => item.id === version.sessionId)
    const stamp = String(version.generatedAt || new Date().toISOString())
      .replace(/[:.]/g, '-')
      .slice(0, 19)
    const ext = format === 'word' ? 'docx' : 'pdf'
    const fileName = `seating-plan-${session?.title ?? 'session'}-${stamp}.${ext}`.replace(
      /[^\w.-]+/g,
      '_'
    )
    const key = `${version.id}:${format}`
    setExportingKey(key)
    setError(null)
    setNotice(null)
    try {
      const exportPlanApi =
        format === 'word' ? window.phase2.plan.exportDocx : window.phase2.plan.exportPdf
      const res = await exportPlanApi(detail.allocations, fileName)
      if (res.ok) setNotice(format === 'word' ? 'Word exported.' : 'PDF exported.')
      else if (!res.cancelled)
        setError(res.error ?? (format === 'word' ? 'Word export failed.' : 'PDF export failed.'))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setExportingKey(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-blue-50 p-2 text-blue-900">
            <History size={20} />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-slate-900">
              Seating Plan History
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Session-wise saved seating plans. The latest three generated plans are kept for each
              session.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setRefreshKey((key) => key + 1)}
          disabled={loadingSessions || loadingVersions}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={14} className={loadingSessions || loadingVersions ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded px-1 text-xs font-semibold hover:bg-rose-100"
          >
            Dismiss
          </button>
        </div>
      )}
      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded px-1 text-xs font-semibold hover:bg-emerald-100"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="h-fit rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between px-1">
            <h3 className="text-sm font-semibold text-slate-900">Exam Sessions</h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
              {sessions.length}
            </span>
          </div>
          {loadingSessions && sessions.length === 0 ? (
            <p className="px-1 py-6 text-center text-xs text-slate-500">Loading sessions...</p>
          ) : sessions.length === 0 ? (
            <div className="px-1 py-6 text-center">
              <p className="text-xs text-slate-500">No exam sessions created yet.</p>
              {onOpenSchedule && (
                <button
                  type="button"
                  onClick={onOpenSchedule}
                  className="mt-2 rounded-lg bg-blue-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  Go to Date Sheet & Seating
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              {sessions.map((session) => {
                const selected = session.id === selectedSessionId
                return (
                  <button
                    key={session.id}
                    type="button"
                    onClick={() => setSelectedSessionId(session.id)}
                    className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                      selected
                        ? 'border-blue-900 bg-blue-900 text-white'
                        : 'border-transparent bg-slate-50 text-slate-700 hover:border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <p className="truncate text-sm font-semibold">{session.title}</p>
                    <div
                      className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${
                        selected ? 'text-blue-100' : 'text-slate-500'
                      }`}
                    >
                      <span>{session.slotCount} slot{session.slotCount === 1 ? '' : 's'}</span>
                      <span>·</span>
                      <span>{planCounts[session.id] ?? 0} saved plan{planCounts[session.id] === 1 ? '' : 's'}</span>
                      {session.createdAt && (
                        <>
                          <span>·</span>
                          <span>{formatSessionDate(session.createdAt)}</span>
                        </>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </aside>

        <section className="min-w-0">
          {!selectedSession ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              Select an exam session to view its saved seating plans.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">{selectedSession.title}</h3>
                  <p className="text-xs text-slate-500">
                    {selectedSession.slotCount} exam slot{selectedSession.slotCount === 1 ? '' : 's'}
                    {selectedSession.createdAt ? ` · Created ${formatSessionDate(selectedSession.createdAt)}` : ''}
                  </p>
                </div>
                <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-900 ring-1 ring-blue-200">
                  {versions.length} / 3 plans saved
                </span>
              </div>

              {loadingVersions ? (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                  Loading saved seating plans...
                </div>
              ) : versions.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
                  <CalendarDays size={24} className="mx-auto text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-700">
                    No seating plans saved for this session yet.
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Generate seating from Date Sheet & Seating and it will appear here automatically.
                  </p>
                  {onOpenSchedule && (
                    <button
                      type="button"
                      onClick={onOpenSchedule}
                      className="mt-3 rounded-lg bg-blue-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                    >
                      Go to Date Sheet & Seating
                    </button>
                  )}
                </div>
              ) : (
                versions.map((version, index) => {
                  const detail = details[version.id]
                  const isOpen = Boolean(expanded[version.id])
                  return (
                    <article
                      key={version.id}
                      className="rounded-xl border border-slate-200 bg-white p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-semibold text-slate-900">
                              Plan {index + 1}
                            </h4>
                            {index === 0 && (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                                Latest
                              </span>
                            )}
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              Saved {formatTimestamp(version.generatedAt)}
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <CalendarDays size={13} />
                              {version.slotCount} slot{version.slotCount === 1 ? '' : 's'}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Users size={13} />
                              {version.assignedCount} student{version.assignedCount === 1 ? '' : 's'} seated
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleExpanded(version.id)}
                            disabled={!detail}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            {isOpen ? 'Hide Seating Plan' : 'View Seating Plan'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void exportVersion(version, 'pdf')}
                            disabled={!detail || exportingKey !== null}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Download size={14} />
                            {exportingKey === `${version.id}:pdf` ? 'Exporting...' : 'Export PDF'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void exportVersion(version, 'word')}
                            disabled={!detail || exportingKey !== null}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-900 bg-white px-3 py-1.5 text-xs font-semibold text-blue-900 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <FileText size={14} />
                            {exportingKey === `${version.id}:word` ? 'Exporting...' : 'Export Word'}
                          </button>
                        </div>
                      </div>

                      {detail ? (
                        <div className="mt-3 space-y-2">
                          {detail.allocations.map((allocation) => (
                            <div
                              key={allocation.slotId}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-xs font-semibold text-slate-800">
                                  {formatLongDate(allocation.examDate)}
                                  <span className="font-normal text-slate-500">
                                    {' '}
                                    · {allocation.timeSlot}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-600">
                                  {allocation.assignedCount} / {allocation.totalStudents} seated
                                  {allocation.unassigned.length > 0
                                    ? ` · ${allocation.unassigned.length} unassigned`
                                    : ''}
                                </div>
                              </div>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {allocation.rooms.map((room) => (
                                  <span
                                    key={room.roomId}
                                    className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200"
                                  >
                                    {room.roomName || 'Room'} · {room.assignedCount}/{room.capacity}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-3 text-xs text-slate-500">Loading plan details...</p>
                      )}

                      {isOpen && detail && (
                        <div className="mt-4 space-y-5 border-t border-slate-200 pt-4">
                          {detail.allocations.map((allocation) => (
                            <div key={`detail-${allocation.slotId}`}>
                              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                                <span>{formatLongDate(allocation.examDate)}</span>
                                <span className="text-xs font-normal text-slate-500">
                                  {allocation.timeSlot}
                                </span>
                              </div>
                              <div className="space-y-3">
                                {allocation.rooms.map((room) => (
                                  <div
                                    key={`${allocation.slotId}-${room.roomId}`}
                                    className="rounded-lg border border-slate-200 p-3"
                                  >
                                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                      <h5 className="text-sm font-semibold text-slate-900">
                                        {room.roomName || 'Room'}
                                      </h5>
                                      <span className="text-xs text-slate-500">
                                        {room.assignedCount} / {room.capacity} seats
                                      </span>
                                    </div>
                                    <div className="max-h-[420px] overflow-auto rounded-md border border-slate-100 bg-white p-2">
                                      <SeatingRoomView room={room} highlightRegNo={null} />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  )
                })
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

export default PlanHistoryTab
