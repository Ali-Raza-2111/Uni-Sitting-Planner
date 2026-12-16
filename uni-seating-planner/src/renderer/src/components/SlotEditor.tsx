import { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Search, Users } from 'lucide-react'
import type {
  AcademicData,
  AddDropRecord,
  DbStudent,
  PlacementRule,
  SlotClassConfig
} from '@shared/types/phase2'
import type { Room } from '@shared/types/room'
import { calculateRoomStats } from '@shared/utils/seatGenerator'
import { normalizeClassLabel } from '@shared/utils/classMatch'
import { buildDefaultPlacementRules, resolveClassRoster, roomCapacity } from '@shared/utils/phase2'

export interface SlotDraft {
  id?: string
  examDate: string
  timeSlot: string
  classes: SlotClassConfig[]
  roomIds: string[]
  /** undefined = use default rules (24 sides / 26 center / on-chair). */
  placementRules?: PlacementRule[]
}

interface Props {
  draft: SlotDraft
  academic: AcademicData
  rooms: Room[]
  students: DbStudent[]
  addDrop: AddDropRecord[]
  busy: boolean
  onChange: (draft: SlotDraft) => void
  onSave: () => void
  onGenerate: () => void
  onCancel: () => void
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
  onChange,
  onSave,
  onGenerate,
  onCancel
}: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [ruleTargetKind, setRuleTargetKind] = useState<'batch' | 'program' | 'class'>('batch')
  const [ruleTargetValue, setRuleTargetValue] = useState('')
  const [ruleRoomId, setRuleRoomId] = useState('')
  const [ruleScopeType, setRuleScopeType] = useState<'room' | 'section'>('section')
  const [ruleSectionIndex, setRuleSectionIndex] = useState<number>(1)
  const [rulePosition, setRulePosition] = useState<'side' | 'center' | 'whole'>('side')
  const [ruleZone, setRuleZone] = useState<'' | NonNullable<PlacementRule['zone']>>('')
  const [ruleStrict, setRuleStrict] = useState(true)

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

  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const cls of draft.classes) {
      const roster = resolveClassRoster(
        cls,
        students,
        addDrop,
        academic.sections,
        academic.programs
      )
      map.set(cls.sectionId, roster.length)
    }
    return map
  }, [draft.classes, students, addDrop, academic])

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
  const selectedRooms = useMemo(
    () => rooms.filter((room) => draft.roomIds.includes(room.id)),
    [rooms, draft.roomIds]
  )
  const ruleRoom = useMemo(
    () => selectedRooms.find((r) => r.id === ruleRoomId) ?? selectedRooms[0] ?? null,
    [selectedRooms, ruleRoomId]
  )
  const batchCodes = useMemo(() => {
    const codes = new Set<string>()
    for (const cls of draft.classes) {
      const roster = resolveClassRoster(
        cls,
        students,
        addDrop,
        academic.sections,
        academic.programs
      )
      for (const student of roster) {
        const code = String(student.batchCode ?? '').trim().toLowerCase()
        if (!code) continue
        codes.add(code)
        const prefix = code.split('-')[0]
        if (prefix) codes.add(prefix)
      }
    }
    return [...codes]
  }, [draft.classes, students, addDrop, academic.sections, academic.programs])
  const effectiveRules = useMemo(
    () =>
      draft.placementRules !== undefined
        ? draft.placementRules
        : buildDefaultPlacementRules(selectedRooms, batchCodes),
    [draft.placementRules, selectedRooms, batchCodes]
  )
  const usingDefaultRules = draft.placementRules === undefined

  function addPlacementRule(): void {
    const roomId = (ruleRoomId && selectedRooms.some((r) => r.id === ruleRoomId) ? ruleRoomId : (selectedRooms[0]?.id ?? ''))
    const targetValue = ruleTargetValue.trim()
    if (!roomId || !targetValue) return
    const sectionIndex = ruleScopeType === 'section' ? ruleSectionIndex : undefined
    if (ruleScopeType === 'section' && !sectionIndex) return
    const rule: PlacementRule = {
      targetKind: ruleTargetKind,
      targetValue,
      roomId,
      scopeType: ruleScopeType,
      ...(sectionIndex ? { sectionIndex } : {}),
      ...(ruleZone ? { zone: ruleZone } : {}),
      position: rulePosition,
      strict: ruleStrict
    }
    const exists = effectiveRules.some(
      (r) =>
        r.targetKind === rule.targetKind &&
        r.targetValue.toLowerCase() === rule.targetValue.toLowerCase() &&
        r.roomId === rule.roomId &&
        r.scopeType === rule.scopeType &&
        (r.sectionIndex ?? 0) === (rule.sectionIndex ?? 0) &&
        (r.zone ?? '') === (rule.zone ?? '') &&
        r.position === rule.position &&
        Boolean(r.strict) === Boolean(rule.strict)
    )
    if (exists) return
    onChange({ ...draft, placementRules: [...effectiveRules, rule] })
  }

  function removePlacementRule(index: number): void {
    onChange({ ...draft, placementRules: effectiveRules.filter((_, i) => i !== index) })
  }

  const duplicateRegs = useMemo(() => {
    const seen = new Map<string, number>()
    for (const cls of draft.classes) {
      const roster = resolveClassRoster(
        cls,
        students,
        addDrop,
        academic.sections,
        academic.programs
      )
      for (const student of roster) {
        const key = student.regNo.trim().toLowerCase()
        if (!key) continue
        seen.set(key, (seen.get(key) ?? 0) + 1)
      }
    }
    return [...seen.entries()]
      .filter(([, count]) => count > 1)
      .map(([regNo]) => regNo)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  }, [draft.classes, students, addDrop, academic])

  const capacity = useMemo(() => roomCapacity(selectedRooms), [selectedRooms])
  const shortfall = Math.max(0, rosterCount - capacity)
  const capacityOk = draft.classes.length > 0 && selectedRooms.length > 0 && shortfall === 0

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

  function toggleRoom(roomId: string): void {
    onChange({
      ...draft,
      roomIds: draft.roomIds.includes(roomId)
        ? draft.roomIds.filter((id) => id !== roomId)
        : [...draft.roomIds, roomId]
    })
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
              onClick={onSave}
              disabled={busy}
              className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-60"
            >
              Save Slot
            </button>
            <button
              onClick={onGenerate}
              disabled={busy || !capacityOk}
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
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Seat Placement Rules (Optional)</h3>
                <p className="mt-0.5 text-xs text-slate-500">Place a batch/program/class in a room sitting: side, center, or whole sitting/room.</p>
              </div>
            </div>
            <div className="space-y-3 p-3">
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
                  value={(ruleRoomId && selectedRooms.some((r) => r.id === ruleRoomId) ? ruleRoomId : (selectedRooms[0]?.id ?? ''))}
                  onChange={(e) => { setRuleRoomId(e.target.value); setRuleSectionIndex(1) }}
                  className={inputClass}
                  disabled={selectedRooms.length === 0}
                >
                  <option value="">{selectedRooms.length === 0 ? 'Select rooms first' : 'Select room'}</option>
                  {selectedRooms.map((room) => (
                    <option key={room.id} value={room.id}>{room.name}</option>
                  ))}
                </select>
                <select value={ruleScopeType} onChange={(e) => setRuleScopeType(e.target.value as 'room'|'section')} className={inputClass}>
                  <option value="section">Specific Sitting</option>
                  <option value="room">Whole Room</option>
                </select>
                {ruleScopeType === 'section' && (
                  <select value={String(ruleSectionIndex)} onChange={(e) => setRuleSectionIndex(Number(e.target.value) || 1)} className={inputClass}>
                    {(ruleRoom?.sections ?? []).map((sec) => (
                      <option key={sec.id} value={sec.sectionIndex}>Sitting {sec.sectionIndex}{sec.label ? ` (${sec.label})` : ''}</option>
                    ))}
                    {(ruleRoom?.sections ?? []).length === 0 && <option value="1">Sitting 1</option>}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={ruleStrict}
                    onChange={(e) => setRuleStrict(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  Strict (do not let other students sit here)
                </label>
                <button
                  type="button"
                  onClick={addPlacementRule}
                  disabled={!ruleTargetValue.trim() || selectedRooms.length === 0}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Add Rule
                </button>
              </div>
              {usingDefaultRules && effectiveRules.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800 ring-1 ring-blue-100">
                  <span>Default rules are active: batch 24 → fixed sides + front/back chairs, batch 26 → fixed center (strict).</span>
                  <button type="button" onClick={() => onChange({ ...draft, placementRules: [] })} className="font-medium text-blue-900 underline">
                    Remove defaults
                  </button>
                </div>
              )}
              {effectiveRules.length > 0 ? (
                <div className="flex max-h-[180px] flex-wrap gap-2 overflow-auto">
                  {effectiveRules.map((rule, index) => {
                    const roomName = rooms.find((r) => r.id === rule.roomId)?.name ?? 'Room'
                    const scope = rule.scopeType === 'room' ? 'Whole room' : `Sitting ${rule.sectionIndex ?? 1}`
                    const zoneLabel =
                      rule.zone === 'fixed'
                        ? 'Fixed seats'
                        : rule.zone === 'frontDynamic'
                          ? 'Front chair'
                          : rule.zone === 'backDynamic'
                            ? 'Back chair'
                            : ''
                    return (
                      <span key={`${rule.targetKind}-${rule.targetValue}-${rule.roomId}-${rule.scopeType}-${rule.sectionIndex ?? 0}-${rule.zone ?? ''}-${rule.position}-${index}`} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ${rule.strict ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200' : 'bg-slate-100 text-slate-700'}`}>
                        <span className="font-medium">{rule.targetKind}:</span>
                        <span>{rule.targetValue}</span>
                        <span className="opacity-50">·</span>
                        <span>{roomName}</span>
                        <span className="opacity-50">·</span>
                        <span>{scope}{zoneLabel ? ` · ${zoneLabel}` : ''}</span>
                        <span className="opacity-50">→</span>
                        <span className="capitalize">{rule.position}</span>
                        {rule.strict && <span className="rounded bg-amber-200/70 px-1.5 text-xs font-semibold uppercase">Strict</span>}
                        <button type="button" onClick={() => removePlacementRule(index)} className="ml-1 opacity-60 hover:opacity-100 hover:text-rose-600">×</button>
                      </span>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500">No placement rules. Seating will use normal class-block filling.</p>
              )}
              {!usingDefaultRules && (
                <button
                  type="button"
                  onClick={() => onChange({ ...draft, placementRules: undefined })}
                  className="text-xs font-medium text-slate-500 hover:text-slate-700"
                >
                  Reset to default rules (24 sides / 26 center / on-chair)
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">Rooms</h3>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                {draft.roomIds.length} selected
              </span>
            </div>
            <div className="max-h-[240px] space-y-1 overflow-auto p-2">
              {rooms.map((room) => {
                const stats = calculateRoomStats(room)
                const selected = draft.roomIds.includes(room.id)
                return (
                  <label
                    key={room.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 ${
                      selected
                        ? 'border-blue-900 bg-blue-50/50'
                        : 'border-transparent hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleRoom(room.id)}
                      className="h-3.5 w-3.5 rounded border-slate-300"
                    />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-800">
                      {room.name}
                    </span>
                    <span className="text-xs text-slate-500">{stats.totalCapacity} seats</span>
                  </label>
                )
              })}
              {rooms.length === 0 && (
                <p className="px-3 py-6 text-center text-xs text-slate-500">
                  No rooms saved. Add rooms first.
                </p>
              )}
            </div>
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
                Students: {rosterCount} / Seats: {capacity}
              </p>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {draft.classes.length === 0
                ? 'Select classes first.'
                : selectedRooms.length === 0
                  ? 'Select rooms first.'
                  : capacityOk
                    ? 'Capacity fulfilled.'
                    : `Capacity shortfall: ${shortfall} more seats needed.`}
            </p>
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
            {duplicateRegs.length > 0 && (
              <div className="mt-3 rounded-md border border-amber-200 bg-white px-2.5 py-2 text-xs text-amber-800">
                <span className="font-semibold">{duplicateRegs.length} student(s)</span> appear in
                more than one class in this slot: {duplicateRegs.slice(0, 5).join(', ')}
                {duplicateRegs.length > 5 ? '…' : ''}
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
    </div>
  )
}
