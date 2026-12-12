import { Component, useCallback, useEffect, useMemo, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { Database, GraduationCap, LayoutGrid, Users } from 'lucide-react'
import universityLogo from './assets/university-logo.png'
import type { Room } from '@shared/types/room'
import type { AcademicData, AddDropRecord, DbStudent } from '@shared/types/phase2'
import { normalizeRoom } from '@shared/utils/seatGenerator'
import { errorMessage } from './lib/errors'
import AcademicSetup from './components/AcademicSetup'
import StudentsTab from './components/StudentsTab'
import RoomsTab from './components/RoomsTab'
import ScheduleTab from './components/ScheduleTab'

type TabId = 'academic' | 'students' | 'rooms' | 'schedule'

const TABS: Array<{ id: TabId; label: string; icon: typeof GraduationCap }> = [
  { id: 'academic', label: '1. Academic Setup', icon: GraduationCap },
  { id: 'students', label: '2. Students & Add/Drop', icon: Users },
  { id: 'rooms', label: '3. Rooms', icon: LayoutGrid },
  { id: 'schedule', label: '4. Date Sheet & Seating', icon: Database }
]

const EMPTY_ACADEMIC: AcademicData = { batches: [], programs: [], sections: [], subjects: [] }

class TabErrorBoundary extends Component<
  { name: string; children: ReactNode },
  { error: string | null }
> {
  constructor(props: { name: string; children: ReactNode }) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: error instanceof Error ? error.message : String(error) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[${this.props.name}] render error`, error, info)
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-semibold">Something went wrong in {this.props.name}.</p>
          <p className="mt-1 text-xs break-words">{this.state.error}</p>
          <button
            onClick={() => this.setState({ error: null })}
            className="mt-3 rounded-md border border-rose-300 px-3 py-1.5 text-xs font-semibold hover:bg-rose-100"
          >
            Try again
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function App(): React.JSX.Element {
  const [tab, setTab] = useState<TabId>('academic')
  const [academic, setAcademic] = useState<AcademicData>(EMPTY_ACADEMIC)
  const [students, setStudents] = useState<DbStudent[]>([])
  const [addDrop, setAddDrop] = useState<AddDropRecord[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [rosterRevision, setRosterRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      setLoading(true)
      try {
        const [academicData, studentList, addDropList, roomList, revision] =
          await Promise.all([
            window.phase2.academic.get(),
            window.phase2.students.list(),
            window.phase2.students.listAddDrop(),
            window.phase2.rooms.getAll(),
            window.phase2.students.getRevision()
          ])
        setAcademic(academicData)
        setStudents(studentList)
        setAddDrop(addDropList)
        setRooms(roomList.map((room) => normalizeRoom(room)))
        setRosterRevision(revision)
      } catch (err) {
        setNotice(errorMessage(err))
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  const refreshStudents = useCallback(async (): Promise<void> => {
    try {
      const [studentList, addDropList, revision] = await Promise.all([
        window.phase2.students.list(),
        window.phase2.students.listAddDrop(),
        window.phase2.students.getRevision()
      ])
      setStudents(studentList)
      setAddDrop(addDropList)
      setRosterRevision(revision)
    } catch (err) {
      setNotice(errorMessage(err))
    }
  }, [])

  const handleAcademicChange = useCallback(
    (data: AcademicData): void => {
      setAcademic(data)
      void refreshStudents()
    },
    [refreshStudents]
  )

  async function refreshRooms(): Promise<void> {
    try {
      const roomList = await window.phase2.rooms.getAll()
      setRooms(roomList.map((room) => normalizeRoom(room)))
    } catch (err) {
      setNotice(errorMessage(err))
    }
  }

  async function saveRoom(room: Room): Promise<void> {
    const list = await window.phase2.rooms.save(normalizeRoom(room))
    setRooms(list.map((item) => normalizeRoom(item)))
  }

  async function deleteRoom(id: string): Promise<void> {
    const list = await window.phase2.rooms.delete(id)
    setRooms(list.map((item) => normalizeRoom(item)))
  }

  const classCount = useMemo(() => academic.sections.length, [academic.sections])
  const studentCount = students.length

  return (
    <div className="relative flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900">
      <div
        className="pointer-events-none fixed inset-0 z-0 flex select-none items-center justify-center"
        aria-hidden="true"
      >
        <img
          src={universityLogo}
          alt=""
          className="h-[min(58vh,520px)] w-[min(58vh,520px)] object-contain opacity-[0.035]"
        />
      </div>

      <header className="relative z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-center gap-3">
            <img
              src={universityLogo}
              alt="University logo"
              className="h-11 w-auto object-contain"
            />
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-slate-900">
                University Sitting Planner
              </h1>
              <p className="text-xs text-slate-500">Academic registry and exam seating</p>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5">
            {TABS.map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-blue-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <Icon size={13} />
                  {item.label}
                </button>
              )
            })}
          </nav>

          <div className="hidden min-w-[180px] text-right text-[11px] text-slate-500 md:block">
            <p>
              <span className="font-semibold text-slate-700">{studentCount}</span> students
            </p>
            <p>
              <span className="font-semibold text-slate-700">{classCount}</span> classes ·{' '}
              <span className="font-semibold text-slate-700">{rooms.length}</span> rooms
            </p>
          </div>
        </div>
      </header>

      <main className="relative z-10 min-h-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-[1600px] p-5">
          {notice && (
            <div className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-800">
              <span>{notice}</span>
              <button
                onClick={() => setNotice(null)}
                className="rounded px-1 text-xs font-semibold hover:bg-sky-100"
              >
                Dismiss
              </button>
            </div>
          )}

          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              Loading workspace...
            </div>
          ) : (
            <>
              <div className={tab === 'academic' ? '' : 'hidden'}>
                <TabErrorBoundary name="Academic Setup">
                  <AcademicSetup data={academic} onChange={handleAcademicChange} />
                </TabErrorBoundary>
              </div>
              <div className={tab === 'students' ? '' : 'hidden'}>
                <TabErrorBoundary name="Students & Add/Drop">
                  <StudentsTab
                    academic={academic}
                    students={students}
                    addDrop={addDrop}
                    onRefresh={refreshStudents}
                  />
                </TabErrorBoundary>
              </div>
              <div className={tab === 'rooms' ? '' : 'hidden'}>
                <TabErrorBoundary name="Rooms">
                  <RoomsTab
                    rooms={rooms}
                    loading={false}
                    onSaveRoom={saveRoom}
                    onDeleteRoom={deleteRoom}
                    onRefresh={() => void refreshRooms()}
                  />
                </TabErrorBoundary>
              </div>
              <div className={tab === 'schedule' ? '' : 'hidden'}>
                <TabErrorBoundary name="Date Sheet & Seating">
                  <ScheduleTab
                    academic={academic}
                    students={students}
                    addDrop={addDrop}
                    rooms={rooms}
                    rosterRevision={rosterRevision}
                  />
                </TabErrorBoundary>
              </div>
            </>
          )}
        </div>
      </main>

      <footer className="relative z-10 border-t border-slate-200 bg-white px-5 py-2">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 text-[11px] text-slate-500">
          <span>SQLite workspace</span>
          <span>
            {academic.batches.length} batches · {academic.programs.length} programs ·{' '}
            {addDrop.length} add/drop records
          </span>
        </div>
      </footer>
    </div>
  )
}

export default App
