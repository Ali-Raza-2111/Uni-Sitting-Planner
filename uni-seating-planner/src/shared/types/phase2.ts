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
  warnings?: string[]
  warningCount?: number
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
  seq: number
  mappedSectionId: string | null
  mappedClassLabel: string | null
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

export interface SlotClassConfig {
  sectionId: string
  classLabel: string
  subjectId: string
  subjectName: string
  courseCode: string
  paperGroup: number
}

export type PlacementTargetKind = 'batch' | 'program' | 'class' | 'all'
export type PlacementPosition = 'side' | 'center' | 'whole'
export type PlacementScopeType = 'room' | 'section'
export type BatchSeatArea = 'side' | 'center'

/**
 * Simple global batch rule. Applies strictly to all selected rooms and all
 * sittings. `side` allows fixed sides plus front/back chairs; `center` allows
 * fixed center seats only (never front/back chairs).
 */
export interface BatchSeatRule {
  batchCode: string
  area: BatchSeatArea
}

export interface PlacementRule {
  targetKind: PlacementTargetKind
  targetValue: string
  roomId: string
  scopeType: PlacementScopeType
  sectionIndex?: number
  /** Optional zone filter (fixed / frontDynamic / backDynamic). */
  zone?: AllocationZone
  position: PlacementPosition
  /** Hard rule: only matching students may occupy these seats. */
  strict?: boolean
}

export interface SlotConfig {
  classes: SlotClassConfig[]
  roomIds: string[]
  /** Advanced per-room / per-sitting placement rules (strict). */
  placementRules?: PlacementRule[]
  /** Simplified all-room batch rules (strict). */
  batchSeatRules?: BatchSeatRule[]
  /**
   * Slot-level resolution for students appearing in more than one selected
   * class. Maps normalized registration number -> chosen sectionId. The same
   * student cannot sit two exams in one slot, so the user must pick one class.
   */
  studentClassChoices?: Record<string, string>
  /** Marks configs saved with the configurable rules format (v2). */
  placementRulesVersion?: number
}

/** One class a conflicted student appears in, with the details needed to pick which exam they sit. */
export interface StudentConflictOption {
  sectionId: string
  classLabel: string
  subjectName: string
  courseCode: string
  paperGroup: number
  batchCode: string
  /** True when this class is the student's home section. */
  isHomeSection: boolean
  /** True when the student is in this class through an add/drop ADD record. */
  viaAddDrop: boolean
}

/** A student that appears in more than one selected class in a slot. */
export interface StudentClassConflict {
  regNo: string
  /** Normalized registration number (lookup key for studentClassChoices). */
  normalizedRegNo: string
  studentName: string
  options: StudentConflictOption[]
  /** Valid saved choice for this student, if any. */
  chosenSectionId: string | null
}

/** Slot rosters after add/drop records and per-student class choices are applied. */
export interface SlotEnrollment {
  /** Effective roster per class sectionId (choices applied). */
  rostersBySectionId: Record<string, RosterStudent[]>
  /** Deduplicated roster used for seating generation. */
  uniqueRoster: RosterStudent[]
  conflicts: StudentClassConflict[]
  /** Conflicts with no valid saved choice. */
  unresolved: StudentClassConflict[]
  duplicateCount: number
}

export interface ExamSession {
  id: string
  title: string
  createdAt: string
  slotCount: number
  /** Session-level room fill priority (highest priority first). */
  roomPriority: string[]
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
  blocked?: boolean
  /** False when the seat/student has been manually deactivated in the seating view. */
  active?: boolean
  student: RosterStudent | null
}

export interface SeatColumnKey {
  sectionIndex: number
  zone: AllocationZone
  col: number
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
  rosterRevision?: number
  duplicateCount?: number
}

export interface SessionPlanVersionSummary {
  id: string
  sessionId: string
  generatedAt: string
  slotCount: number
  assignedCount: number
}

export interface SessionPlanVersion extends SessionPlanVersionSummary {
  allocations: SlotAllocation[]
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

export interface PdfExportOptions {
  markRepeat?: boolean
}

export interface DatabaseCounts {
  batches: number
  programs: number
  sections: number
  subjects: number
  students: number
  addDrop: number
  rooms: number
  sessions: number
  slots: number
  allocations: number
}

export interface DatabaseExportResult {
  ok: boolean
  cancelled?: boolean
  filePath?: string
  error?: string
}

export interface DatabaseImportResult {
  ok: boolean
  cancelled?: boolean
  backupPath?: string
  counts?: DatabaseCounts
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
    getRevision: () => Promise<number>
    listAddDrop: () => Promise<AddDropRecord[]>
    importAddDrop: (input: AddDropImportInput) => Promise<StudentImportResult>
    deleteAddDrop: (id: string) => Promise<IdResult>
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
    setRoomPriority: (id: string, roomIds: string[]) => Promise<ExamSession[]>
  }
  slots: {
    list: (sessionId: string) => Promise<ExamSlot[]>
    save: (input: SlotInput) => Promise<{ slots: ExamSlot[]; slotId: string }>
    delete: (id: string) => Promise<ExamSlot[]>
    generate: (slotId: string) => Promise<SlotAllocation>
    regenerateRoom: (slotId: string, roomId: string) => Promise<SlotAllocation>
    regenerateColumn: (slotId: string, roomId: string, column: SeatColumnKey) => Promise<SlotAllocation>
    getAllocation: (slotId: string) => Promise<SlotAllocation | null>
    getAllSessionAllocations: (sessionId: string) => Promise<SlotAllocation[]>
    listPlanVersions: (sessionId: string) => Promise<SessionPlanVersionSummary[]>
    getPlanVersion: (versionId: string) => Promise<SessionPlanVersion | null>
    setSeatActive: (
      slotId: string,
      roomId: string,
      seatId: string,
      active: boolean
    ) => Promise<SlotAllocation>
  }
  search: {
    query: (sessionId: string, query: string, slotId?: string) => Promise<SearchResults>
  }
  plan: {
    exportPdf: (
      allocations: SlotAllocation[],
      defaultName: string,
      options?: PdfExportOptions
    ) => Promise<PdfExportResult>
  }
  db: {
    exportDatabase: () => Promise<DatabaseExportResult>
    importDatabase: () => Promise<DatabaseImportResult>
  }
}
