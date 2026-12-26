import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  GripVertical,
  Search,
  Users,
  X
} from 'lucide-react'
import type {
  AcademicData,
  AddDropRecord,
  BatchSeatArea,
  BatchSeatRule,
  DbStudent,
  PlacementRule,
  SlotClassConfig,
  StudentClassConflict
} from '@shared/types/phase2'
import type { Room } from '@shared/types/room'
import { calculateRoomStats } from '@shared/utils/seatGenerator'
import { normalizeClassLabel } from '@shared/utils/classMatch'
import {
  checkSlotCapacity,
  resolveSlotEnrollment,
  roomCapacity
} from '@shared/utils/phase2'
import {
  groupPlacementRules,
  placementRuleKey,
  placementRuleRoomLabel
} from '@shared/utils/placementRules'
import { normalizeRoom } from '@shared/utils/seatGenerator'
import type { StrictCapacityReport } from '@shared/utils/placementEligibility'

export interface SlotDraft {
  id?: string
  examDate: string
  timeSlot: string
  classes: SlotClassConfig[]
  roomIds: string[]
  /** Advanced per-room / per-sitting strict rules. */
  placementRules?: PlacementRule[]
  /** Simple global batch rules applied to all selected rooms and sittings. */
  batchSeatRules?: BatchSeatRule[]
  /** Slot-level resolution: normalized regNo -> chosen sectionId. */
  studentClassChoices?: Record<string, string>
}

interface Props {
  draft: SlotDraft
  academic: AcademicData
  rooms: Room[]
  students: DbStudent[]
  addDrop: AddDropRecord[]
  busy: boolean
  /** Session-level room fill priority (highest priority first). */
  sessionRoomPriority: string[]
  onChange: (draft: SlotDraft) => void
  onRoomPriorityChange: (roomIds: string[]) => void
  onSave: () => void
  onGenerate: () => void
  onCancel: () => void
  onOpenRooms: () => void
}

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-900'

export default function SlotEditor({
  draft,
  academic,
  rooms,
  students,
  addDrop,
  busy,
  sessionRoomPriority,
  onChange,
  onRoomPriorityChange,
  onSave,
  onGenerate,
  onCancel,
  onOpenRooms
}: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [ruleTargetKind, setRuleTargetKind] = useState<'batch' | 'program' | 'class'>('batch')
  const [ruleTargetValue, setRuleTargetValue] = useState('')
  const [ruleRoomId, setRuleRoomId] = useState('')
  const [ruleAllRooms, setRuleAllRooms] = useState(true)
  const [ruleScopeType, setRuleScopeType] = useState<'room' | 'section'>('room')
  const [ruleSectionIndex, setRuleSectionIndex] = useState<number>(1)
  const [rulePosition, setRulePosition] = useState<'side' | 'center' | 'whole'>('side')
  const [ruleZone, setRuleZone] = useState<'' | NonNullable<PlacementRule['zone']>>('')
  const [batchRuleCode, setBatchRuleCode] = useState('')
  const [batchRuleArea, setBatchRuleArea] = useState<BatchSeatArea>('side')
  const [simpleRulesOpen, setSimpleRulesOpen] = useState(true)
  const [advancedRulesOpen, setAdvancedRulesOpen] = useState(false)
  const [roomsOpen, setRoomsOpen] = useState(draft.classes.length > 0)
  const [draggedRoomId, setDraggedRoomId] = useState<string | null>(null)
  const [dragOverRoomId, setDragOverRoomId] = useState<string | null>(null)
  const [blockingReport, setBlockingReport] = useState<StrictCapacityReport | null>(null)
  const [conflictModalOpen, setConflictModalOpen] = useState(false)
  const [conflictSelection, setConflictSelection] = useState<Record<string, string>>({})
  const rulesRef = useRef<HTMLDivElement | null>(null)

  const sectionRows = useMemo(() => {
    const programMap = new Map(academic.programs.map((program) => [program.id, program]))
    const batchMap = new Map(academic.batches.map((batch) => [batch.id, batch]))
    return academic.sections
      .map((section) => {
        const program = programMap.get(section.programId)
        const batch = program ? batchMap.get(program.batchId) : undefined
        return { section, program, batch }
      })
      .filter(({ section, program, batch }) => {
        if (!query.trim()) return true
        const q = query.trim().toLowerCase()
        return (
          section.classLabel.toLowerCase().includes(q) ||
          (program?.programName ?? '').toLowerCase().includes(q) ||
          (batch?.batchCode ?? '').toLowerCase().includes(q)
        )
      })
  }, [academic, query])

  // Effective slot enrollment with per-student class choices applied.
  const enrollment = useMemo(
    () =>
      resolveSlotEnrollment(
        {
          classes: draft.classes,
          roomIds: draft.roomIds,
          ...(draft.studentClassChoices !== undefined
            ? { studentClassChoices: draft.studentClassChoices }
            : {})
        },
        students,
        addDrop,
        academic.sections,
        academic.programs
      ),
    [draft.classes, draft.roomIds, draft.studentClassChoices, students, addDrop, academic]
  )

  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const cls of draft.classes) {
      map.set(cls.sectionId, enrollment.rostersBySectionId[cls.sectionId]?.length ?? 0)
    }
    return map
  }, [draft.classes, enrollment])

  const rosterCount = useMemo(
    () => draft.classes.reduce((sum, cls) => sum + (counts.get(cls.sectionId) ?? 0), 0),
    [draft.classes, counts]
  )

  const batchOptions = useMemo(
    () =>
      [...new Set(academic.batches.map((b) => b.batchCode.trim()).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true })
      ),
    [academic.batches]
  )
  const programOptions = useMemo(
    () =>
      [...new Set(academic.programs.map((p) => p.programName.trim()).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b)
      ),
    [academic.programs]
  )
  const classOptions = useMemo(
    () =>
      [...new Set(academic.sections.map((s) => s.classLabel.trim()).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true })
      ),
    [academic.sections]
  )
  const selectedRooms = useMemo(() => {
    const byId = new Map(rooms.map((room) => [room.id, room]))
    return draft.roomIds
      .map((id) => byId.get(id))
      .filter((room): room is Room => Boolean(room))
  }, [rooms, draft.roomIds])
  const unselectedRooms = useMemo(
    () => rooms.filter((room) => !draft.roomIds.includes(room.id)),
    [rooms, draft.roomIds]
  )
  const ruleRoom = useMemo(
    () => selectedRooms.find((r) => r.id === ruleRoomId) ?? selectedRooms[0] ?? null,
    [selectedRooms, ruleRoomId]
  )
  const ruleTargetRooms = useMemo(
    () => (ruleAllRooms ? selectedRooms : ruleRoom ? [ruleRoom] : []),
    [ruleAllRooms, selectedRooms, ruleRoom]
  )
  const ruleSittingIndexes = useMemo(
    () =>
      [
        ...new Set(
          ruleTargetRooms.flatMap((room) =>
            (room.sections ?? []).map((section) => section.sectionIndex)
          )
        )
      ].sort((a, b) => a - b),
    [ruleTargetRooms]
  )
  const effectiveRuleSectionIndex = ruleSittingIndexes.includes(ruleSectionIndex)
    ? ruleSectionIndex
    : (ruleSittingIndexes[0] ?? 1)
  const ruleExpansionCount =
    ruleScopeType === 'room'
      ? ruleTargetRooms.length
      : ruleTargetRooms.filter((room) =>
          (room.sections ?? []).some(
            (section) => section.sectionIndex === effectiveRuleSectionIndex
          )
        ).length
  const batchCodes = useMemo(() => {
    const codes = new Set<string>()
    for (const student of enrollment.uniqueRoster) {
      const code = String(student.batchCode ?? '').trim().toLowerCase()
      if (!code) continue
      codes.add(code)
      const prefix = code.split('-')[0]
      if (prefix) codes.add(prefix)
    }
    return [...codes]
  }, [enrollment])
  const batchRuleOptions = useMemo(() => {
    const codes = new Set(batchOptions)
    for (const code of batchCodes) {
      const trimmed = code.trim()
      if (trimmed) codes.add(trimmed)
    }
    return [...codes].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  }, [batchOptions, batchCodes])
  const advancedRules = useMemo(() => draft.placementRules ?? [], [draft.placementRules])
  const batchSeatRules = useMemo(() => draft.batchSeatRules ?? [], [draft.batchSeatRules])
  const groupedRules = useMemo(() => groupPlacementRules(advancedRules), [advancedRules])

  function batchRuleKey(code: string): string {
    return code.trim().toLowerCase()
  }

  function areaOwner(area: BatchSeatArea, excludeBatchCode?: string): BatchSeatRule | undefined {
    const exclude = excludeBatchCode ? batchRuleKey(excludeBatchCode) : ''
    return batchSeatRules.find(
      (rule) => rule.area === area && batchRuleKey(rule.batchCode) !== exclude
    )
  }

  function addBatchSeatRule(): void {
    const batchCode = batchRuleCode.trim()
    if (!batchCode) return
    if (areaOwner(batchRuleArea, batchCode)) return
    const key = batchRuleKey(batchCode)
    const others = batchSeatRules.filter((rule) => batchRuleKey(rule.batchCode) !== key)
    onChange({
      ...draft,
      batchSeatRules: [...others, { batchCode, area: batchRuleArea }]
    })
    setBatchRuleCode('')
  }

  function updateBatchSeatRuleArea(batchCode: string, area: BatchSeatArea): void {
    if (areaOwner(area, batchCode)) return
    onChange({
      ...draft,
      batchSeatRules: batchSeatRules.map((rule) =>
        rule.batchCode === batchCode ? { ...rule, area } : rule
      )
    })
  }

  function removeBatchSeatRule(batchCode: string): void {
    onChange({
      ...draft,
      batchSeatRules: batchSeatRules.filter((rule) => rule.batchCode !== batchCode)
    })
  }

  function addPlacementRule(): void {
    const targetValue = ruleTargetValue.trim()
    if (!targetValue || ruleTargetRooms.length === 0) return
    const sectionIndex =
      ruleScopeType === 'section' ? effectiveRuleSectionIndex : undefined
    if (ruleScopeType === 'section' && ruleSittingIndexes.length === 0) return

    const base: Omit<PlacementRule, 'roomId'> = {
      targetKind: ruleTargetKind,
      targetValue,
      scopeType: ruleScopeType,
      ...(sectionIndex ? { sectionIndex } : {}),
      ...(ruleZone ? { zone: ruleZone } : {}),
      position: rulePosition,
      strict: true
    }
    const existingKeys = new Set(advancedRules.map((rule) => placementRuleKey(rule, true)))
    const additions: PlacementRule[] = []
    for (const room of ruleTargetRooms) {
      if (
        ruleScopeType === 'section' &&
        !(room.sections ?? []).some(
          (section) => section.sectionIndex === effectiveRuleSectionIndex
        )
      ) {
        continue
      }
      const rule: PlacementRule = { ...base, roomId: room.id }
      const key = placementRuleKey(rule, true)
      if (existingKeys.has(key)) continue
      existingKeys.add(key)
      additions.push(rule)
    }
    if (additions.length === 0) return
    onChange({ ...draft, placementRules: [...advancedRules, ...additions] })
  }

  function removePlacementRuleGroup(indices: number[]): void {
    const remove = new Set(indices)
    onChange({
      ...draft,
      placementRules: advancedRules.filter((_, index) => !remove.has(index))
    })
  }

  const conflicts = enrollment.conflicts
  const unresolvedConflicts = enrollment.unresolved

  function applyConflictChoices(next: Record<string, string>): void {
    onChange({ ...draft, studentClassChoices: { ...draft.studentClassChoices, ...next } })
  }

  function openConflictModal(): void {
    const initial: Record<string, string> = {}
    for (const conflict of conflicts) {
      if (conflict.chosenSectionId) initial[conflict.normalizedRegNo] = conflict.chosenSectionId
    }
    setConflictSelection(initial)
    setConflictModalOpen(true)
  }

  function confirmConflictChoices(): void {
    applyConflictChoices(conflictSelection)
    setConflictModalOpen(false)
  }

  const capacity = useMemo(() => roomCapacity(selectedRooms), [selectedRooms])
  const shortfall = Math.max(0, rosterCount - capacity)

  const strictValidation = useMemo(() => {
    if (draft.classes.length === 0 || selectedRooms.length === 0) {
      return { report: null as StrictCapacityReport | null, rosterCount: 0 }
    }
    const roster = enrollment.uniqueRoster
    const report = checkSlotCapacity(
      selectedRooms.map((room) => normalizeRoom(room)),
      roster,
      draft.placementRules,
      draft.batchSeatRules
    ).report
    return { report, rosterCount: roster.length }
  }, [draft.classes, draft.placementRules, draft.batchSeatRules, enrollment, selectedRooms])

  const strictReport = strictValidation.report
  const hasUnresolvedConflicts = unresolvedConflicts.length > 0
  const capacityOk =
    draft.classes.length > 0 &&
    selectedRooms.length > 0 &&
    shortfall === 0 &&
    !hasUnresolvedConflicts &&
    (strictReport?.valid ?? false)

  const activeBlockingReport =
    blockingReport && strictReport && !strictReport.valid ? strictReport : null

  function toggleSection(sectionId: string): void {
    const existing = draft.classes.find((cls) => cls.sectionId === sectionId)
    if (existing) {
      onChange({ ...draft, classes: draft.classes.filter((cls) => cls.sectionId !== sectionId) })
      return
    }
    const section = academic.sections.find((item) => item.id === sectionId)
    if (!section) return
    const subjects = academic.subjects.filter((subject) => subject.programId === section.programId)
    if (subjects.length === 0) {
      window.alert('Add a subject to this program first.')
      return
    }
    const subject = subjects[0]
    const sibling = draft.classes.find((cls) => cls.subjectName === subject.courseName)
    const group =
      sibling?.paperGroup ?? Math.max(1, ...draft.classes.map((cls) => cls.paperGroup + 1), 1)
    setRoomsOpen(true)
    onChange({
      ...draft,
      classes: [
        ...draft.classes,
        {
          sectionId: section.id,
          classLabel: section.classLabel,
          subjectId: subject.id,
          subjectName: subject.courseName,
          courseCode: subject.courseCode,
          paperGroup: group
        }
      ]
    })
  }

  function updateClass(sectionId: string, patch: Partial<SlotClassConfig>): void {
    onChange({
      ...draft,
      classes: draft.classes.map((cls) =>
        cls.sectionId === sectionId ? { ...cls, ...patch } : cls
      )
    })
  }

  function changeSubject(sectionId: string, subjectId: string): void {
    const section = academic.sections.find((item) => item.id === sectionId)
    if (!section) return
    const subject = academic.subjects.find((item) => item.id === subjectId)
    if (!subject) return
    const sibling = draft.classes.find(
      (cls) => cls.sectionId !== sectionId && cls.subjectName === subject.courseName
    )
    updateClass(sectionId, {
      subjectId: subject.id,
      subjectName: subject.courseName,
      courseCode: subject.courseCode,
      paperGroup:
        sibling?.paperGroup ??
        draft.classes.find((cls) => cls.sectionId === sectionId)?.paperGroup ??
        1
    })
  }

  function autoGroups(): void {
    const map = new Map<string, number>()
    let next = 1
    for (const cls of draft.classes) {
      const key = normalizeClassLabel(cls.subjectName || cls.courseCode)
      if (!map.has(key)) map.set(key, next++)
    }
    onChange({
      ...draft,
      classes: draft.classes.map((cls) => ({
        ...cls,
        paperGroup: map.get(normalizeClassLabel(cls.subjectName || cls.courseCode)) ?? 1
      }))
    })
  }

  function applyRoomSelection(nextRoomIds: string[], reorder: boolean): void {
    const known = new Set(rooms.map((room) => room.id))
    let priority = sessionRoomPriority.filter((id) => known.has(id))
    if (reorder) {
      const selected = new Set(nextRoomIds)
      priority = [...nextRoomIds, ...priority.filter((id) => !selected.has(id))]
    } else {
      const missing = nextRoomIds.filter((id) => !priority.includes(id))
      priority = [...priority, ...missing]
    }
    const priorityIndex = new Map(priority.map((id, index) => [id, index]))
    const ordered = [...nextRoomIds].sort(
      (a, b) =>
        (priorityIndex.get(a) ?? Number.MAX_SAFE_INTEGER) -
        (priorityIndex.get(b) ?? Number.MAX_SAFE_INTEGER)
    )
    onChange({ ...draft, roomIds: ordered })
    onRoomPriorityChange(priority)
  }

  function toggleRoom(roomId: string): void {
    if (draft.roomIds.includes(roomId)) {
      applyRoomSelection(
        draft.roomIds.filter((id) => id !== roomId),
        false
      )
      return
    }
    applyRoomSelection([...draft.roomIds, roomId], false)
  }

  function moveSelectedRoom(sourceId: string, targetId: string): void {
    if (sourceId === targetId) return
    const from = draft.roomIds.indexOf(sourceId)
    const to = draft.roomIds.indexOf(targetId)
    if (from < 0 || to < 0) return
    const next = [...draft.roomIds]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    applyRoomSelection(next, true)
  }

  const saved = Boolean(draft.id)

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[180px_260px_minmax(0,1fr)]">
          <label className="text-xs font-medium text-slate-600">
            Exam Date
            <input
              type="date"
              value={draft.examDate}
              onChange={(e) => onChange({ ...draft, examDate: e.target.value })}
              className={`${inputClass} mt-1`}
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            Time Slot
            <input
              value={draft.timeSlot}
              onChange={(e) => onChange({ ...draft, timeSlot: e.target.value })}
              placeholder="09:00 to 10:30 AM"
              className={`${inputClass} mt-1`}
            />
          </label>
          <div className="flex items-end justify-end gap-2">
            <button
              onClick={onCancel}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                if (hasUnresolvedConflicts) {
                  openConflictModal()
                  return
                }
                onSave()
              }}
              disabled={busy}
              className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-60"
            >
              Save Slot
            </button>
            <button
              onClick={() => {
                if (draft.classes.length === 0 || draft.roomIds.length === 0) {
                  onGenerate()
                  return
                }
                if (hasUnresolvedConflicts) {
                  openConflictModal()
                  return
                }
                const report = strictValidation.report
                if (report && !report.valid) {
                  setBlockingReport(report)
                  return
                }
                onGenerate()
              }}
              disabled={busy || draft.classes.length === 0 || draft.roomIds.length === 0}
              className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Generate Seating
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-900">Classes</h3>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
              {draft.classes.length} selected
            </span>
            <div className="relative ml-auto min-w-[200px]">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find class"
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs outline-none focus:border-blue-900"
              />
            </div>
            <button
              onClick={autoGroups}
              disabled={draft.classes.length === 0}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Auto Groups
            </button>
          </div>
          <div className="max-h-[430px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600">
                <tr>
                  <th className="w-8 px-2 py-2" />
                  <th className="px-2 py-2">Class</th>
                  <th className="px-2 py-2">Program</th>
                  <th className="px-2 py-2">Subject</th>
                  <th className="w-16 px-2 py-2">Group</th>
                  <th className="w-14 px-2 py-2">Count</th>
                </tr>
              </thead>
              <tbody>
                {sectionRows.map(({ section, program, batch }) => {
                  const selected = draft.classes.find((cls) => cls.sectionId === section.id)
                  const subjects = academic.subjects.filter(
                    (subject) => subject.programId === section.programId
                  )
                  return (
                    <tr key={section.id} className="border-t border-slate-100">
                      <td className="px-2 py-1.5 align-top">
                        <input
                          type="checkbox"
                          checked={Boolean(selected)}
                          onChange={() => toggleSection(section.id)}
                          className="mt-1 h-3.5 w-3.5 rounded border-slate-300"
                        />
                      </td>
                      <td className="px-2 py-1.5 align-top">
                        <p className="font-medium text-slate-900">{section.classLabel}</p>
                        <p className="text-[12px] text-slate-500">
                          {batch?.batchCode ?? '—'} · Section {section.sectionName}
                        </p>
                      </td>
                      <td className="px-2 py-1.5 align-top text-slate-600">
                        {program?.programName ?? '—'}
                      </td>
                      <td className="px-2 py-1.5 align-top">
                        {selected ? (
                          <select
                            value={selected.subjectId}
                            onChange={(e) => changeSubject(section.id, e.target.value)}
                            className="w-full min-w-[150px] rounded-md border border-slate-300 px-2 py-1 text-xs"
                          >
                            {subjects.map((subject) => (
                              <option key={subject.id} value={subject.id}>
                                {subject.courseCode} — {subject.courseName}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 align-top">
                        {selected ? (
                          <input
                            type="number"
                            min={1}
                            value={selected.paperGroup}
                            onChange={(e) =>
                              updateClass(section.id, {
                                paperGroup: Math.max(1, Math.floor(Number(e.target.value) || 1))
                              })
                            }
                            className="w-14 rounded-md border border-slate-300 px-2 py-1 text-xs"
                          />
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 align-top font-medium text-slate-700">
                        {selected ? (counts.get(section.id) ?? 0) : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {sectionRows.length === 0 && (
              <p className="px-4 py-8 text-center text-xs text-slate-500">
                No sections found. Create sections in Academic Setup.
              </p>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div ref={rulesRef} className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">Seat Placement Rules</h3>
            </div>
            <div className="space-y-2 p-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setSimpleRulesOpen((value) => !value)}
                  className="flex w-full items-center justify-between px-3 py-2.5 text-left"
                >
                  <span className="text-xs font-semibold text-slate-800">Simple batch rules</span>
                  <ChevronDown
                    size={15}
                    className={`text-slate-500 transition-transform ${simpleRulesOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {simpleRulesOpen && (
                  <div className="space-y-2 border-t border-slate-200 p-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <select
                        value={batchRuleCode}
                        onChange={(e) => setBatchRuleCode(e.target.value)}
                        className={`${inputClass} max-w-[150px]`}
                      >
                        <option value="">Select batch</option>
                        {batchRuleOptions.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                      </select>
                      {(() => {
                        const sideOwner = areaOwner('side', batchRuleCode)
                        const centerOwner = areaOwner('center', batchRuleCode)
                        const sideDisabled = Boolean(sideOwner)
                        const centerDisabled = Boolean(centerOwner)
                        const areaDisabled = Boolean(areaOwner(batchRuleArea, batchRuleCode))
                        return (
                          <>
                            <label
                              title={sideOwner ? `Used by batch ${sideOwner.batchCode}` : undefined}
                              className={`inline-flex items-center gap-1.5 text-xs ${
                                sideDisabled ? 'cursor-not-allowed text-slate-400' : 'text-slate-700'
                              }`}
                            >
                              <input
                                type="radio"
                                name="simple-batch-area"
                                checked={batchRuleArea === 'side'}
                                disabled={sideDisabled}
                                onChange={() => setBatchRuleArea('side')}
                                className="h-3.5 w-3.5"
                              />
                              Side + Front/Back chairs
                            </label>
                            <label
                              title={centerOwner ? `Used by batch ${centerOwner.batchCode}` : undefined}
                              className={`inline-flex items-center gap-1.5 text-xs ${
                                centerDisabled ? 'cursor-not-allowed text-slate-400' : 'text-slate-700'
                              }`}
                            >
                              <input
                                type="radio"
                                name="simple-batch-area"
                                checked={batchRuleArea === 'center'}
                                disabled={centerDisabled}
                                onChange={() => setBatchRuleArea('center')}
                                className="h-3.5 w-3.5"
                              />
                              Center only
                            </label>
                            <button
                              type="button"
                              onClick={addBatchSeatRule}
                              disabled={!batchRuleCode.trim() || areaDisabled}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              Add batch rule
                            </button>
                          </>
                        )
                      })()}
                    </div>
                    {batchSeatRules.length > 0 && (
                      <div className="space-y-1">
                        {batchSeatRules.map((rule, index) => {
                          const sideOwner = areaOwner('side', rule.batchCode)
                          const centerOwner = areaOwner('center', rule.batchCode)
                          const sideDisabled = Boolean(sideOwner)
                          const centerDisabled = Boolean(centerOwner)
                          return (
                            <div
                              key={rule.batchCode}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200"
                            >
                              <span className="font-medium text-slate-800">Batch {rule.batchCode}</span>
                              <div className="flex items-center gap-2.5">
                                <label
                                  title={sideOwner ? `Used by batch ${sideOwner.batchCode}` : undefined}
                                  className={`inline-flex items-center gap-1 ${
                                    sideDisabled ? 'cursor-not-allowed text-slate-400' : 'text-slate-600'
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name={`batch-rule-${index}-${rule.batchCode}`}
                                    checked={rule.area === 'side'}
                                    disabled={sideDisabled}
                                    onChange={() => updateBatchSeatRuleArea(rule.batchCode, 'side')}
                                    className="h-3.5 w-3.5"
                                  />
                                  Side + chairs
                                </label>
                                <label
                                  title={centerOwner ? `Used by batch ${centerOwner.batchCode}` : undefined}
                                  className={`inline-flex items-center gap-1 ${
                                    centerDisabled ? 'cursor-not-allowed text-slate-400' : 'text-slate-600'
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name={`batch-rule-${index}-${rule.batchCode}`}
                                    checked={rule.area === 'center'}
                                    disabled={centerDisabled}
                                    onChange={() => updateBatchSeatRuleArea(rule.batchCode, 'center')}
                                    className="h-3.5 w-3.5"
                                  />
                                  Center only
                                </label>
                                <button
                                  type="button"
                                  onClick={() => removeBatchSeatRule(rule.batchCode)}
                                  aria-label={`Remove batch ${rule.batchCode} rule`}
                                  className="text-slate-400 hover:text-rose-600"
                                >
                                  ×
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() => setAdvancedRulesOpen((value) => !value)}
                  className="flex w-full items-center justify-between px-3 py-2.5 text-left"
                >
                  <span className="text-xs font-semibold text-slate-800">
                    Advanced rules
                    {groupedRules.length > 0 && (
                      <span className="ml-1 font-normal text-slate-500">({groupedRules.length})</span>
                    )}
                  </span>
                  <ChevronDown
                    size={15}
                    className={`text-slate-500 transition-transform ${advancedRulesOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {advancedRulesOpen && (
                  <div className="space-y-2 border-t border-slate-200 p-3">
                    <div className="grid grid-cols-2 gap-2">
                      <select value={ruleTargetKind} onChange={(e) => { setRuleTargetKind(e.target.value as 'batch'|'program'|'class'); setRuleTargetValue('') }} className={inputClass}>
                        <option value="batch">Batch</option>
                        <option value="program">Program</option>
                        <option value="class">Class</option>
                      </select>
                      <select value={ruleTargetValue} onChange={(e) => setRuleTargetValue(e.target.value)} className={inputClass}>
                        <option value="">Select {ruleTargetKind}</option>
                        {(ruleTargetKind === 'batch' ? batchOptions : ruleTargetKind === 'program' ? programOptions : classOptions).map((v) => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                      <select
                        value={ruleAllRooms ? '__all__' : (ruleRoomId && selectedRooms.some((r) => r.id === ruleRoomId) ? ruleRoomId : (selectedRooms[0]?.id ?? ''))}
                        onChange={(e) => {
                          if (e.target.value === '__all__') {
                            setRuleAllRooms(true)
                            return
                          }
                          setRuleAllRooms(false)
                          setRuleRoomId(e.target.value)
                          setRuleSectionIndex(1)
                        }}
                        className={inputClass}
                        disabled={selectedRooms.length === 0}
                      >
                        <option value="__all__">{selectedRooms.length === 0 ? 'Select rooms first' : `All selected rooms (${selectedRooms.length})`}</option>
                        {selectedRooms.map((room) => (
                          <option key={room.id} value={room.id}>{room.name}</option>
                        ))}
                      </select>
                      <select value={ruleScopeType} onChange={(e) => setRuleScopeType(e.target.value as 'room'|'section')} className={inputClass}>
                        <option value="room">All sittings</option>
                        <option value="section">Specific sitting</option>
                      </select>
                      {ruleScopeType === 'section' && (
                        <select value={String(effectiveRuleSectionIndex)} onChange={(e) => setRuleSectionIndex(Number(e.target.value) || 1)} className={inputClass}>
                          {ruleSittingIndexes.map((sectionIndex) => (
                            <option key={sectionIndex} value={sectionIndex}>Sitting {sectionIndex}</option>
                          ))}
                          {ruleSittingIndexes.length === 0 && <option value="1">Sitting 1</option>}
                        </select>
                      )}
                      <select value={rulePosition} onChange={(e) => setRulePosition(e.target.value as 'side'|'center'|'whole')} className={inputClass}>
                        <option value="side">Side columns</option>
                        <option value="center">Center columns</option>
                        <option value="whole">Whole (all seats)</option>
                      </select>
                      <select value={ruleZone} onChange={(e) => setRuleZone(e.target.value as '' | NonNullable<PlacementRule['zone']>)} className={inputClass}>
                        <option value="">All zones</option>
                        <option value="fixed">Fixed seats</option>
                        <option value="frontDynamic">Front chairs</option>
                        <option value="backDynamic">Back chairs</option>
                      </select>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={addPlacementRule}
                        disabled={!ruleTargetValue.trim() || ruleExpansionCount === 0}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Add rule{ruleExpansionCount > 1 ? ` · ${ruleExpansionCount} rooms` : ''}
                      </button>
                    </div>
                    {groupedRules.length > 0 && (
                      <div className="max-h-[180px] space-y-1 overflow-auto">
                        {groupedRules.map((group) => {
                          const roomLabel = placementRuleRoomLabel(
                            group.roomIds,
                            selectedRooms.map((room) => room.id),
                            rooms
                          )
                          const scope = group.scopeType === 'room' ? 'All sittings' : `Sitting ${group.sectionIndex ?? 1}`
                          const zoneLabel =
                            group.zone === 'fixed'
                              ? 'Fixed seats'
                              : group.zone === 'frontDynamic'
                                ? 'Front chair'
                                : group.zone === 'backDynamic'
                                  ? 'Back chair'
                                  : ''
                          return (
                            <div
                              key={group.key}
                              className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                            >
                              <span className="min-w-0 truncate">
                                <span className="font-medium capitalize">{group.targetKind} {group.targetValue}</span>
                                <span className="text-slate-400"> · </span>{roomLabel}
                                <span className="text-slate-400"> · </span>{scope}{zoneLabel ? ` · ${zoneLabel}` : ''}
                                <span className="text-slate-400"> → </span><span className="capitalize">{group.position}</span>
                                {group.strict && <span className="ml-1 text-[10px] font-semibold uppercase text-amber-700">strict</span>}
                              </span>
                              <button
                                type="button"
                                onClick={() => removePlacementRuleGroup(group.indices)}
                                aria-label="Remove rule"
                                className="text-slate-400 hover:text-rose-600"
                              >
                                ×
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setRoomsOpen((value) => !value)}
              className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left ${
                roomsOpen ? 'border-b border-slate-200' : ''
              }`}
            >
              <span className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Rooms</h3>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                  {draft.roomIds.length} selected
                </span>
              </span>
              <ChevronDown
                size={15}
                className={`text-slate-500 transition-transform ${roomsOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {roomsOpen && (
              <div className="max-h-[280px] space-y-1 overflow-auto p-2">
                {selectedRooms.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                      Priority — drag to reorder
                    </p>
                    {selectedRooms.map((room, index) => {
                      const stats = calculateRoomStats(room)
                      const isDragging = draggedRoomId === room.id
                      const isOver = dragOverRoomId === room.id && draggedRoomId !== room.id
                      return (
                        <div
                          key={room.id}
                          draggable
                          onDragStart={(event) => {
                            setDraggedRoomId(room.id)
                            event.dataTransfer.effectAllowed = 'move'
                            event.dataTransfer.setData('text/plain', room.id)
                          }}
                          onDragOver={(event) => {
                            event.preventDefault()
                            event.dataTransfer.dropEffect = 'move'
                            setDragOverRoomId(room.id)
                          }}
                          onDrop={(event) => {
                            event.preventDefault()
                            const source =
                              draggedRoomId || event.dataTransfer.getData('text/plain')
                            if (source) moveSelectedRoom(source, room.id)
                            setDraggedRoomId(null)
                            setDragOverRoomId(null)
                          }}
                          onDragEnd={() => {
                            setDraggedRoomId(null)
                            setDragOverRoomId(null)
                          }}
                          className={`flex items-center gap-2 rounded-lg border px-2 py-2 ${
                            isOver
                              ? 'border-blue-900 bg-blue-100'
                              : 'border-blue-900 bg-blue-50/50'
                          } ${isDragging ? 'opacity-50' : ''}`}
                        >
                          <GripVertical
                            size={14}
                            className="shrink-0 cursor-grab text-slate-400"
                          />
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-900 text-[11px] font-semibold text-white">
                            {index + 1}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-800">
                            {room.name}
                          </span>
                          <span className="text-xs text-slate-500">
                            {stats.totalCapacity} seats
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleRoom(room.id)}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            aria-label={`Remove ${room.name}`}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
                {unselectedRooms.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {selectedRooms.length > 0 && (
                      <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                        Add rooms
                      </p>
                    )}
                    {unselectedRooms.map((room) => {
                      const stats = calculateRoomStats(room)
                      return (
                        <label
                          key={room.id}
                          className="flex cursor-pointer items-center gap-3 rounded-lg border border-transparent px-3 py-2 hover:bg-slate-50"
                        >
                          <input
                            type="checkbox"
                            checked={false}
                            onChange={() => toggleRoom(room.id)}
                            className="h-3.5 w-3.5 rounded border-slate-300"
                          />
                          <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-800">
                            {room.name}
                          </span>
                          <span className="text-xs text-slate-500">
                            {stats.totalCapacity} seats
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
                {rooms.length === 0 && (
                  <p className="px-3 py-6 text-center text-xs text-slate-500">
                    No rooms saved. Add rooms first.
                  </p>
                )}
              </div>
            )}
          </div>

          <div
            className={`rounded-xl border px-4 py-3 ${
              draft.classes.length === 0 || selectedRooms.length === 0
                ? 'border-slate-200 bg-white'
                : capacityOk
                  ? 'border-emerald-200 bg-emerald-50'
                  : 'border-amber-200 bg-amber-50'
            }`}
          >
            <div className="flex items-center gap-2">
              {draft.classes.length === 0 || selectedRooms.length === 0 ? (
                <Users size={18} className="text-slate-400" />
              ) : capacityOk ? (
                <CheckCircle2 size={18} className="text-emerald-600" />
              ) : (
                <AlertTriangle size={18} className="text-amber-600" />
              )}
              <p className="text-sm font-semibold text-slate-800">
                Students: {strictReport?.totalStudents ?? rosterCount} / Seats: {capacity}
              </p>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {draft.classes.length === 0
                ? 'Select classes first.'
                : selectedRooms.length === 0
                  ? 'Select rooms first.'
                  : hasUnresolvedConflicts
                    ? `${unresolvedConflicts.length} student(s) appear in more than one class — resolve which exam each will sit.`
                    : strictReport && !strictReport.valid
                      ? `Generation blocked: ${strictReport.unseated} student(s) cannot be seated under strict rules.`
                      : shortfall > 0
                        ? `Capacity shortfall: ${shortfall} more seats needed.`
                        : 'Capacity fulfilled.'}
            </p>
            {strictReport && !strictReport.valid && (
              <div className="mt-2 space-y-1">
                {strictReport.issues.slice(0, 4).map((issue) => (
                  <p key={issue.key} className="text-[11px] text-amber-900">
                    <span className="font-semibold">{issue.label}:</span> {issue.students} students, {issue.seats} eligible seats, {issue.shortage} cannot be seated.
                  </p>
                ))}
              </div>
            )}
            {draft.classes.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {draft.classes.map((cls) => (
                  <span
                    key={cls.sectionId}
                    className="rounded-md bg-white px-2 py-0.5 text-[12px] font-medium text-slate-700 ring-1 ring-slate-200"
                  >
                    {cls.classLabel} · G{cls.paperGroup} · {counts.get(cls.sectionId) ?? 0}
                  </span>
                ))}
              </div>
            )}
            {conflicts.length > 0 && (
              <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>
                    <span className="font-semibold">
                      {unresolvedConflicts.length > 0
                        ? `${unresolvedConflicts.length} student(s)`
                        : `${conflicts.length} student(s)`}
                    </span>{' '}
                    appear in more than one class in this slot
                    {unresolvedConflicts.length === 0 && ' — all resolved.'}
                    {unresolvedConflicts.length > 0 && (
                      <span className="font-medium">. Select which exam each will sit.</span>
                    )}
                  </p>
                  <span className="flex gap-2">
                    {unresolvedConflicts.length === 0 && (
                      <button
                        type="button"
                        onClick={openConflictModal}
                        className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        Edit choices
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={openConflictModal}
                      className="rounded-md bg-blue-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-950"
                    >
                      {unresolvedConflicts.length > 0
                        ? `Resolve ${unresolvedConflicts.length === 1 ? 'Student' : 'Students'} (${unresolvedConflicts.length})`
                        : `View ${conflicts.length === 1 ? 'Student' : `Students`} (${conflicts.length})`}
                    </button>
                  </span>
                </div>
                {unresolvedConflicts.length > 0 && (
                  <p className="mt-1 text-[11px] text-amber-800">
                    Unresolved: {unresolvedConflicts.map((c) => c.regNo).slice(0, 5).join(', ')}
                    {unresolvedConflicts.length > 5 ? '…' : ''}
                  </p>
                )}
              </div>
            )}
          </div>

          {saved && (
            <p className="text-right text-xs text-slate-500">
              Editing an existing slot replaces its generated seating.
            </p>
          )}
        </div>
      </div>

      {activeBlockingReport && (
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
                onClick={() => setBlockingReport(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4">
              {activeBlockingReport.issues.map((issue) => (
                <div key={issue.key} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  <p className="text-sm font-medium text-amber-900">{issue.label}</p>
                  <p className="mt-1 text-xs text-amber-800">
                    Students: {issue.students} · Eligible seats: {issue.seats} · Cannot seat: {issue.shortage}
                  </p>
                  <p className="mt-1 text-xs text-amber-800">
                    Selected rooms: {issue.roomNames.join(', ') || activeBlockingReport.selectedRoomNames.join(', ')}
                  </p>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-4">
              <button
                onClick={() => {
                  setBlockingReport(null)
                  onOpenRooms()
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Add Room
              </button>
              <button
                onClick={() => {
                  setBlockingReport(null)
                  rulesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Edit Placement Rules
              </button>
              <button
                onClick={() => setBlockingReport(null)}
                className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-900"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {conflictModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Resolve student class conflicts"
            className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Resolve student class conflicts
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  These students appear in more than one selected class. A student cannot sit two
                  exams in the same slot — pick the single exam each will take.
                </p>
              </div>
              <button
                onClick={() => setConflictModalOpen(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {conflicts.map((conflict) => (
                <ConflictRow
                  key={conflict.normalizedRegNo}
                  conflict={conflict}
                  selected={conflictSelection[conflict.normalizedRegNo] ?? ''}
                  onSelect={(sectionId) =>
                    setConflictSelection((prev) => ({
                      ...prev,
                      [conflict.normalizedRegNo]: sectionId
                    }))
                  }
                />
              ))}
              {conflicts.length === 0 && (
                <p className="py-6 text-center text-sm text-slate-500">
                  No conflicts remaining.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-4">
              <p className="text-xs text-slate-500">
                {(() => {
                  const picked = conflicts.filter(
                    (c) => (conflictSelection[c.normalizedRegNo] ?? '') !== ''
                  ).length
                  return picked === conflicts.length
                    ? 'All students have a selected exam.'
                    : `${picked}/${conflicts.length} students resolved — select an exam for each.`
                })()}
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setConflictModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmConflictChoices}
                  disabled={
                    conflicts.some((c) => (conflictSelection[c.normalizedRegNo] ?? '') === '')
                  }
                  className="rounded-lg bg-blue-900 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Apply Choices
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function ConflictRow({
  conflict,
  selected,
  onSelect
}: {
  conflict: StudentClassConflict
  selected: string
  onSelect: (sectionId: string) => void
}): React.JSX.Element {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
      <p className="text-sm font-semibold text-slate-900">
        {conflict.regNo}
        <span className="ml-2 font-normal text-slate-600">{conflict.studentName}</span>
      </p>
      <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">
        Choose which exam this student will sit
      </p>
      <div className="mt-2 space-y-1.5">
        {conflict.options.map((option) => (
          <label
            key={option.sectionId}
            className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 transition ${
              selected === option.sectionId
                ? 'border-blue-900 bg-blue-50'
                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
            }`}
          >
            <input
              type="radio"
              name={`conflict-${conflict.normalizedRegNo}`}
              checked={selected === option.sectionId}
              onChange={() => onSelect(option.sectionId)}
              className="mt-1 h-3.5 w-3.5 accent-blue-900"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-slate-900">
                {option.classLabel} — {option.subjectName}
                {option.courseCode ? (
                  <span className="ml-1 font-mono text-[11px] text-slate-500">
                    ({option.courseCode})
                  </span>
                ) : null}
              </span>
              <span className="mt-0.5 block text-xs text-slate-600">
                Paper Group {option.paperGroup} · Batch {option.batchCode || '-'} ·{' '}
                {option.isHomeSection
                  ? 'Home class'
                  : option.viaAddDrop
                    ? 'Added via Add/Drop'
                    : 'Enrolled'}
              </span>
            </span>
          </label>
        ))}
      </div>
    </div>
  )
}
