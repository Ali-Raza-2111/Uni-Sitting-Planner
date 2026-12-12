import { useMemo, useState } from 'react'
import { Pencil, Plus, Trash2, X } from 'lucide-react'
import type { AcademicData, AcademicSection, Batch, Program, Subject } from '@shared/types/phase2'
import { errorMessage } from '../lib/errors'

interface Props {
  data: AcademicData
  onChange: (data: AcademicData) => void
}

type ModalState =
  | { kind: 'batch'; batch?: Batch }
  | { kind: 'program'; program?: Program }
  | { kind: 'section'; section?: AcademicSection }
  | { kind: 'subject'; subject?: Subject }
  | null

function Panel({
  title,
  count,
  actionLabel,
  onAdd,
  children
}: {
  title: string
  count: number
  actionLabel: string
  onAdd: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
            {count}
          </span>
        </div>
        <button
          onClick={onAdd}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-950"
        >
          <Plus size={14} /> {actionLabel}
        </button>
      </header>
      <div className="max-h-[360px] overflow-auto p-2">{children}</div>
    </section>
  )
}

function Row({
  title,
  subtitle,
  onEdit,
  onDelete
}: {
  title: string
  subtitle?: string
  onEdit: () => void
  onDelete: () => void
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-slate-50">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-slate-900">{title}</p>
        {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
      </div>
      <button
        onClick={onEdit}
        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
        title="Edit"
      >
        <Pencil size={14} />
      </button>
      <button
        onClick={onDelete}
        className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50"
        title="Delete"
      >
        <Trash2 size={14} />
      </button>
    </div>
  )
}

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-900'

export default function AcademicSetup({ data, onChange }: Props): React.JSX.Element {
  const [batchId, setSelectedBatchId] = useState<string>('')
  const [programId, setSelectedProgramId] = useState<string>('')
  const [modal, setModal] = useState<ModalState>(null)
  const [saving, setSaving] = useState(false)

  const selectedBatchId = data.batches.some((batch) => batch.id === batchId)
    ? batchId
    : (data.batches[0]?.id ?? '')

  const programs = useMemo(
    () => data.programs.filter((p) => p.batchId === selectedBatchId),
    [data.programs, selectedBatchId]
  )

  const selectedProgramId = programs.some((program) => program.id === programId)
    ? programId
    : (programs[0]?.id ?? '')

  const sections = useMemo(
    () => data.sections.filter((s) => s.programId === selectedProgramId),
    [data.sections, selectedProgramId]
  )
  const subjects = useMemo(
    () => data.subjects.filter((s) => s.programId === selectedProgramId),
    [data.subjects, selectedProgramId]
  )

  async function run(action: () => Promise<AcademicData>): Promise<boolean> {
    setSaving(true)
    try {
      onChange(await action())
      return true
    } catch (err) {
      window.alert(errorMessage(err))
      return false
    } finally {
      setSaving(false)
    }
  }

  function confirmDelete(label: string, action: () => Promise<AcademicData>): void {
    if (!window.confirm(`Delete ${label}?`)) return
    void run(action)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Academic Setup</h1>
          <p className="text-sm text-slate-600">Batches, programs, sections and subjects.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="text-xs font-medium text-slate-600">
            Batch
            <select
              value={selectedBatchId}
              onChange={(e) => setSelectedBatchId(e.target.value)}
              className={`${inputClass} mt-1 min-w-[160px]`}
            >
              <option value="">Select batch</option>
              {data.batches.map((batch) => (
                <option key={batch.id} value={batch.id}>
                  {batch.batchCode} — {batch.title || 'Batch'}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-600">
            Program
            <select
              value={selectedProgramId}
              onChange={(e) => setSelectedProgramId(e.target.value)}
              className={`${inputClass} mt-1 min-w-[180px]`}
            >
              <option value="">Select program</option>
              {programs.map((program) => (
                <option key={program.id} value={program.id}>
                  {program.programName} ({program.programCode})
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel
          title="Batches"
          count={data.batches.length}
          actionLabel="Add Batch"
          onAdd={() => setModal({ kind: 'batch' })}
        >
          {data.batches.length === 0 && <Empty text="No batches yet." />}
          {data.batches.map((batch) => (
            <Row
              key={batch.id}
              title={batch.batchCode}
              subtitle={batch.title}
              onEdit={() => setModal({ kind: 'batch', batch })}
              onDelete={() =>
                confirmDelete(`batch ${batch.batchCode}`, () =>
                  window.phase2.academic.deleteBatch(batch.id)
                )
              }
            />
          ))}
        </Panel>

        <Panel
          title="Programs"
          count={programs.length}
          actionLabel="Add Program"
          onAdd={() => {
            if (data.batches.length === 0) return window.alert('Create a batch first.')
            setModal({ kind: 'program' })
          }}
        >
          {programs.length === 0 && <Empty text="No programs in this batch." />}
          {programs.map((program) => (
            <Row
              key={program.id}
              title={program.programName}
              subtitle={program.programCode}
              onEdit={() => setModal({ kind: 'program', program })}
              onDelete={() =>
                confirmDelete(`program ${program.programName}`, () =>
                  window.phase2.academic.deleteProgram(program.id)
                )
              }
            />
          ))}
        </Panel>

        <Panel
          title="Sections"
          count={sections.length}
          actionLabel="Add Section"
          onAdd={() => {
            if (data.batches.length === 0) return window.alert('Create a batch first.')
            if (data.programs.length === 0) return window.alert('Create a program first.')
            setModal({ kind: 'section' })
          }}
        >
          {sections.length === 0 && <Empty text="No sections in this program." />}
          {sections.map((section) => (
            <Row
              key={section.id}
              title={section.classLabel}
              subtitle={`Section ${section.sectionName}`}
              onEdit={() => setModal({ kind: 'section', section })}
              onDelete={() =>
                confirmDelete(`section ${section.classLabel}`, () =>
                  window.phase2.academic.deleteSection(section.id)
                )
              }
            />
          ))}
        </Panel>

        <Panel
          title="Subjects"
          count={subjects.length}
          actionLabel="Add Subject"
          onAdd={() => {
            if (data.batches.length === 0) return window.alert('Create a batch first.')
            if (data.programs.length === 0) return window.alert('Create a program first.')
            setModal({ kind: 'subject' })
          }}
        >
          {subjects.length === 0 && <Empty text="No subjects in this program." />}
          {subjects.map((subject) => (
            <Row
              key={subject.id}
              title={subject.courseName}
              subtitle={subject.courseCode}
              onEdit={() => setModal({ kind: 'subject', subject })}
              onDelete={() =>
                confirmDelete(`subject ${subject.courseCode}`, () =>
                  window.phase2.academic.deleteSubject(subject.id)
                )
              }
            />
          ))}
        </Panel>
      </div>

      {modal && (
        <FormModal
          modal={modal}
          academic={data}
          batchId={selectedBatchId}
          programId={selectedProgramId}
          saving={saving}
          onClose={() => setModal(null)}
          onSubmit={async (payload) => {
            let next: AcademicData
            if (modal.kind === 'batch') {
              next = await window.phase2.academic.saveBatch(payload as never)
            } else if (modal.kind === 'program') {
              next = await window.phase2.academic.saveProgram(payload as never)
            } else if (modal.kind === 'section') {
              next = await window.phase2.academic.saveSection(payload as never)
            } else {
              next = await window.phase2.academic.saveSubject(payload as never)
            }
            if (next) {
              onChange(next)
              setModal(null)
            }
          }}
        />
      )}
    </div>
  )
}

function Empty({ text }: { text: string }): React.JSX.Element {
  return <p className="px-2 py-6 text-center text-xs text-slate-500">{text}</p>
}

function FormModal({
  modal,
  academic,
  batchId,
  programId,
  saving,
  onClose,
  onSubmit
}: {
  modal: Exclude<ModalState, null>
  academic: AcademicData
  batchId: string
  programId: string
  saving: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}): React.JSX.Element {
  const editing = Boolean(
    modal.kind === 'batch'
      ? modal.batch
      : modal.kind === 'program'
        ? modal.program
        : modal.kind === 'section'
          ? modal.section
          : modal.subject
  )

  const initialBatchId =
    modal.kind === 'program'
      ? (modal.program?.batchId ?? batchId)
      : modal.kind === 'section'
        ? (academic.programs.find((p) => p.id === (modal.section?.programId ?? programId))?.batchId ??
          batchId)
        : modal.kind === 'subject'
          ? (modal.subject?.batchId ?? batchId)
          : batchId

  const initialProgramId =
    modal.kind === 'section'
      ? (modal.section?.programId ?? programId)
      : modal.kind === 'subject'
        ? (modal.subject?.programId ?? programId)
        : programId

  const [selectedBatchId, setSelectedBatchId] = useState(initialBatchId)
  const [selectedProgramId, setSelectedProgramId] = useState(initialProgramId)
  const [selectedSectionId, setSelectedSectionId] = useState('')

  const batchOptions = academic.batches
  const programOptions = useMemo(
    () => academic.programs.filter((p) => !selectedBatchId || p.batchId === selectedBatchId),
    [academic.programs, selectedBatchId]
  )
  const sectionOptions = useMemo(
    () => academic.sections.filter((s) => !selectedProgramId || s.programId === selectedProgramId),
    [academic.sections, selectedProgramId]
  )

  const resolvedProgramId =
    programOptions.some((p) => p.id === selectedProgramId)
      ? selectedProgramId
      : (programOptions[0]?.id ?? '')
  const resolvedSectionId =
    sectionOptions.some((s) => s.id === selectedSectionId)
      ? selectedSectionId
      : (sectionOptions[0]?.id ?? '')

  const [batchForm, setBatchForm] = useState({
    batchCode: modal.kind === 'batch' ? (modal.batch?.batchCode ?? '') : '',
    title: modal.kind === 'batch' ? (modal.batch?.title ?? '') : ''
  })
  const [programForm, setProgramForm] = useState({
    programCode: modal.kind === 'program' ? (modal.program?.programCode ?? '') : '',
    programName: modal.kind === 'program' ? (modal.program?.programName ?? '') : ''
  })
  const [sectionForm, setSectionForm] = useState({
    sectionName: modal.kind === 'section' ? (modal.section?.sectionName ?? '') : '',
    classLabel: modal.kind === 'section' ? (modal.section?.classLabel ?? '') : ''
  })
  const [subjectForm, setSubjectForm] = useState({
    courseCode: modal.kind === 'subject' ? (modal.subject?.courseCode ?? '') : '',
    courseName: modal.kind === 'subject' ? (modal.subject?.courseName ?? '') : ''
  })

  const title =
    modal.kind === 'batch'
      ? editing
        ? 'Edit Batch'
        : 'Add Batch'
      : modal.kind === 'program'
        ? editing
          ? 'Edit Program'
          : 'Add Program'
        : modal.kind === 'section'
          ? editing
            ? 'Edit Section'
            : 'Add Section'
          : editing
            ? 'Edit Subject'
            : 'Add Subject'

  function submit(): void {
    let payload: Record<string, unknown>
    if (modal.kind === 'batch') {
      payload = {
        id: modal.batch?.id,
        batchCode: batchForm.batchCode,
        title: batchForm.title
      }
    } else if (modal.kind === 'program') {
      const chosenBatchId = selectedBatchId || modal.program?.batchId || batchId
      if (!chosenBatchId) {
        window.alert('Select a batch.')
        return
      }
      payload = {
        id: modal.program?.id,
        batchId: chosenBatchId,
        programCode: programForm.programCode,
        programName: programForm.programName
      }
    } else if (modal.kind === 'section') {
      const chosenProgramId = resolvedProgramId || modal.section?.programId || programId
      if (!selectedBatchId) {
        window.alert('Select a batch.')
        return
      }
      if (!chosenProgramId) {
        window.alert('Select a program.')
        return
      }
      payload = {
        id: modal.section?.id,
        programId: chosenProgramId,
        sectionName: sectionForm.sectionName,
        classLabel: sectionForm.classLabel
      }
    } else {
      const chosenProgramId = resolvedProgramId || modal.subject?.programId || programId
      const chosenBatchId =
        selectedBatchId ||
        academic.programs.find((p) => p.id === chosenProgramId)?.batchId ||
        modal.subject?.batchId ||
        batchId
      if (!chosenBatchId) {
        window.alert('Select a batch.')
        return
      }
      if (!chosenProgramId) {
        window.alert('Select a program.')
        return
      }
      // Section dropdown is UI convenience only; subject is saved at batch+program level.
      payload = {
        id: modal.subject?.id,
        batchId: chosenBatchId,
        programId: chosenProgramId,
        courseCode: subjectForm.courseCode,
        courseName: subjectForm.courseName
      }
    }
    void onSubmit(payload).catch((err) => window.alert(errorMessage(err)))
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>
        <div className="space-y-3 p-5">
          {modal.kind === 'batch' && (
            <>
              <Field label="Batch Code">
                <input
                  autoFocus
                  value={batchForm.batchCode}
                  onChange={(e) => setBatchForm({ ...batchForm, batchCode: e.target.value })}
                  placeholder="24"
                  className={inputClass}
                />
              </Field>
              <Field label="Title">
                <input
                  value={batchForm.title}
                  onChange={(e) => setBatchForm({ ...batchForm, title: e.target.value })}
                  placeholder="Fall 2024"
                  className={inputClass}
                />
              </Field>
            </>
          )}

          {modal.kind === 'program' && (
            <>
              <Field label="Batch">
                <select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select batch</option>
                  {batchOptions.map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.batchCode} — {batch.title || 'Batch'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Program Code">
                <input
                  autoFocus
                  value={programForm.programCode}
                  onChange={(e) => setProgramForm({ ...programForm, programCode: e.target.value })}
                  placeholder="CS"
                  className={inputClass}
                />
              </Field>
              <Field label="Program Name">
                <input
                  value={programForm.programName}
                  onChange={(e) => setProgramForm({ ...programForm, programName: e.target.value })}
                  placeholder="BSCS"
                  className={inputClass}
                />
              </Field>
            </>
          )}

          {modal.kind === 'section' && (
            <>
              <Field label="Batch">
                <select
                  value={selectedBatchId}
                  onChange={(e) => {
                    const nextBatchId = e.target.value
                    setSelectedBatchId(nextBatchId)
                    const firstProgram = academic.programs.find((p) => p.batchId === nextBatchId)
                    setSelectedProgramId(firstProgram?.id ?? '')
                  }}
                  className={inputClass}
                >
                  <option value="">Select batch</option>
                  {batchOptions.map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.batchCode} — {batch.title || 'Batch'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Program">
                <select
                  value={resolvedProgramId}
                  onChange={(e) => setSelectedProgramId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select program</option>
                  {programOptions.map((program) => (
                    <option key={program.id} value={program.id}>
                      {program.programName} ({program.programCode})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Section Name">
                <input
                  autoFocus
                  value={sectionForm.sectionName}
                  onChange={(e) => setSectionForm({ ...sectionForm, sectionName: e.target.value })}
                  placeholder="A"
                  className={inputClass}
                />
              </Field>
              <Field label="Class Label">
                <input
                  value={sectionForm.classLabel}
                  onChange={(e) => setSectionForm({ ...sectionForm, classLabel: e.target.value })}
                  placeholder="BSCS 5th (A)"
                  className={inputClass}
                />
              </Field>
            </>
          )}

          {modal.kind === 'subject' && (
            <>
              <Field label="Batch">
                <select
                  value={selectedBatchId}
                  onChange={(e) => {
                    const nextBatchId = e.target.value
                    setSelectedBatchId(nextBatchId)
                    const firstProgram = academic.programs.find((p) => p.batchId === nextBatchId)
                    setSelectedProgramId(firstProgram?.id ?? '')
                    setSelectedSectionId('')
                  }}
                  className={inputClass}
                >
                  <option value="">Select batch</option>
                  {batchOptions.map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.batchCode} — {batch.title || 'Batch'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Program">
                <select
                  value={resolvedProgramId}
                  onChange={(e) => {
                    setSelectedProgramId(e.target.value)
                    setSelectedSectionId('')
                  }}
                  className={inputClass}
                >
                  <option value="">Select program</option>
                  {programOptions.map((program) => (
                    <option key={program.id} value={program.id}>
                      {program.programName} ({program.programCode})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Section (context only)">
                <select
                  value={resolvedSectionId}
                  onChange={(e) => setSelectedSectionId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select section (optional)</option>
                  {sectionOptions.map((section) => (
                    <option key={section.id} value={section.id}>
                      {section.classLabel}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  Subject is saved for the selected program (shared across its sections).
                </p>
              </Field>
              <Field label="Course Code">
                <input
                  autoFocus
                  value={subjectForm.courseCode}
                  onChange={(e) => setSubjectForm({ ...subjectForm, courseCode: e.target.value })}
                  placeholder="CSE-3080"
                  className={inputClass}
                />
              </Field>
              <Field label="Course Name">
                <input
                  value={subjectForm.courseName}
                  onChange={(e) => setSubjectForm({ ...subjectForm, courseName: e.target.value })}
                  placeholder="Embedded IoT Systems"
                  className={inputClass}
                />
              </Field>
            </>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={saving}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-950 disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <label className="block text-xs font-medium text-slate-600">
      {label}
      <div className="mt-1">{children}</div>
    </label>
  )
}
