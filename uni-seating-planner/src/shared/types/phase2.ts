import type { Room } from './room'

export interface Batch {
  id: string
  batchCode: string
  title: string
  createdAt: string
}

export interface Program {
  id: string
  batchId: string
  programCode: string
  programName: string
  createdAt: string
}

export interface AcademicSection {
  id: string
  programId: string
  sectionName: string
  classLabel: string
  createdAt: string
}

export interface Subject {
  id: string
  batchId: string
  programId: string
  courseCode: string
  courseName: string
  createdAt: string
}

export interface AcademicData {
  batches: Batch[]
  programs: Program[]
  sections: AcademicSection[]
  subjects: Subject[]
}

export interface DbStudent {
  id: string
  regNo: string
  name: string
  batchId: string
  programId: string
  sectionId: string
  classLabel: string
  batchCode: string
  programName: string
  createdAt: string
}

export interface StudentImportRow {
  regNo: string
  name: string
}

export interface StudentImportInput {
  batchId: string
  programId: string
  sectionId: string
  rows: StudentImportRow[]
}

export interface StudentImportResult {
  imported: number
  skipped: number
  total: number
}

export type AddDropAction = 'ADD' | 'DROP'

export interface AddDropRecord {
  id: string
  regNo: string
  studentName: string
  courseCode: string
  subjectName: string
  targetClassLabel: string
  actionType: AddDropAction
  sourceBatchHint: string
  isRepeat: boolean
  createdAt: string
  mappedSectionId: string | null
  mappedClassLabel: string | null
}

export interface AddDropAlias {
  id: string
  alias: string
  sectionId: string
  classLabel: string
  createdAt: string
}

export interface AddDropImportInput {
  records: Array<{
    regNo: string
    studentName: string
    courseCode: string
    subjectName: string
    targetClassLabel: string
    actionType: AddDropAction
    sourceBatchHint: string
    isRepeat: boolean
  }>
}

export interface AliasInput {
  alias: string
  sectionId: string
}

export interface SlotClassConfig {
  sectionId: string
  classLabel: string
  subjectId: string
  subjectName: string
  courseCode: string
  paperGroup: number
}

export interface SlotConfig {
  classes: SlotClassConfig[]
  roomIds: string[]
}

export interface ExamSession {
  id: string
  title: string
  createdAt: string
  slotCount: number
}

export interface ExamSlot {
  id: string
  sessionId: string
  examDate: string
  timeSlot: string
  config: SlotConfig
  createdAt: string
  updatedAt: string
}

export interface SlotInput {
  id?: string
  sessionId: string
  examDate: string
  timeSlot: string
  config: SlotConfig
}

export interface RosterStudent {
  regNo: string
  name: string
  sectionId: string
  classLabel: string
  subjectName: string
  courseCode: string
  paperGroup: number
  isRepeatAdd: boolean
  batchCode: string
  programName: string
}

export type AllocationZone = 'frontDynamic' | 'fixed' | 'backDynamic'

export interface SeatAssignment {
  seatId: string
  benchId: string
  sectionIndex: number
  zone: AllocationZone
  row: number
  col: number
  student: RosterStudent | null
}

export interface ClassCount {
  classLabel: string
  count: number
}

export interface RoomSeating {
  roomId: string
  roomName: string
  room: Room
  seats: SeatAssignment[]
  assignedCount: number
  capacity: number
  classCounts: ClassCount[]
}

export interface SlotAllocation {
  slotId: string
  sessionId: string
  examDate: string
  timeSlot: string
  config: SlotConfig
  rooms: RoomSeating[]
  totalStudents: number
  assignedCount: number
  unassigned: RosterStudent[]
  generatedAt: string
}

export interface SeatSearchResult {
  slotId: string
  sessionId: string
  examDate: string
  timeSlot: string
  roomId: string
  roomName: string
  regNo: string
  studentName: string
  classLabel: string
  subjectName: string
  sectionIndex: number
  zone: AllocationZone
  row: number
  col: number
  seatId: string
}

export interface ClassSearchResult {
  classLabel: string
  sectionId: string
  slotId: string
  examDate: string
  timeSlot: string
  roomId: string
  roomName: string
  count: number
  firstRegNo: string
  lastRegNo: string
}

export interface SearchResults {
  students: SeatSearchResult[]
  classes: ClassSearchResult[]
}

export interface RoomMutationResult {
  rooms: Room[]
}

export interface AcademicMutationResult {
  data: AcademicData
}

export interface IdResult {
  ok: boolean
}

export interface PdfExportResult {
  ok: boolean
  cancelled?: boolean
  filePath?: string
  error?: string
}

export interface Phase2Api {
  academic: {
    get: () => Promise<AcademicData>
    saveBatch: (input: { id?: string; batchCode: string; title: string }) => Promise<AcademicData>
    deleteBatch: (id: string) => Promise<AcademicData>
    saveProgram: (input: {
      id?: string
      batchId: string
      programCode: string
      programName: string
    }) => Promise<AcademicData>
    deleteProgram: (id: string) => Promise<AcademicData>
    saveSection: (input: {
      id?: string
      programId: string
      sectionName: string
      classLabel: string
    }) => Promise<AcademicData>
    deleteSection: (id: string) => Promise<AcademicData>
    saveSubject: (input: {
      id?: string
      batchId: string
      programId: string
      courseCode: string
      courseName: string
    }) => Promise<AcademicData>
    deleteSubject: (id: string) => Promise<AcademicData>
  }
  students: {
    list: () => Promise<DbStudent[]>
    import: (input: StudentImportInput) => Promise<StudentImportResult>
    delete: (id: string) => Promise<IdResult>
    listAddDrop: () => Promise<AddDropRecord[]>
    importAddDrop: (input: AddDropImportInput) => Promise<StudentImportResult>
    deleteAddDrop: (id: string) => Promise<IdResult>
    listAliases: () => Promise<AddDropAlias[]>
    saveAlias: (input: AliasInput) => Promise<AddDropAlias[]>
    deleteAlias: (id: string) => Promise<AddDropAlias[]>
  }
  rooms: {
    getAll: () => Promise<Room[]>
    save: (room: Room) => Promise<Room[]>
    delete: (roomId: string) => Promise<Room[]>
    exportJson: (
      roomIds?: string[]
    ) => Promise<{ ok: boolean; filePath?: string; count?: number; cancelled?: boolean }>
    importJson: () => Promise<{
      ok: boolean
      result?: { imported: number; skipped: number; total: number; mode: 'merge' | 'replace' }
      cancelled?: boolean
      error?: string
    }>
  }
  sessions: {
    list: () => Promise<ExamSession[]>
    create: (title: string) => Promise<ExamSession[]>
    rename: (id: string, title: string) => Promise<ExamSession[]>
    delete: (id: string) => Promise<ExamSession[]>
  }
  slots: {
    list: (sessionId: string) => Promise<ExamSlot[]>
    save: (input: SlotInput) => Promise<{ slots: ExamSlot[]; slotId: string }>
    delete: (id: string) => Promise<ExamSlot[]>
    generate: (slotId: string) => Promise<SlotAllocation>
    getAllocation: (slotId: string) => Promise<SlotAllocation | null>
    getAllSessionAllocations: (sessionId: string) => Promise<SlotAllocation[]>
  }
  search: {
    query: (sessionId: string, query: string, slotId?: string) => Promise<SearchResults>
  }
  plan: {
    exportPdf: (html: string, defaultName: string) => Promise<PdfExportResult>
  }
}
