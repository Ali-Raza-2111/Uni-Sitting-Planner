import { dialog, ipcMain } from 'electron'
import { writeFile } from 'fs/promises'
import { buildOfficialPdf } from './pdf/officialPdf'
import { buildOfficialDocx } from './pdf/officialDocx'
import {
  deleteBatch,
  deleteProgram,
  deleteSection,
  deleteSubject,
  getAcademicData,
  saveBatch,
  saveProgram,
  saveSection,
  saveSubject
} from './db/academicRepo'
import {
  deleteAddDrop,
  deleteStudent,
  importAddDrop,
  importStudents,
  listAddDrop,
  listStudents
} from './db/studentRepo'
import { deleteRoom, exportRooms, getAllRooms, importRooms, saveRoom } from './db/roomRepo'
import {
  exportDatabaseTo,
  getRosterRevision,
  importDatabaseFrom,
  validateDatabaseFile
} from './db/database'
import {
  createSession,
  deleteSession,
  deleteSlot,
  generateSlot,
  getAllocation,
  getAllSessionAllocations,
  getSessionPlanVersion,
  listSessionPlanVersions,
  listSessions,
  listSlots,
  regenerateSlotColumn,
  regenerateSlotRoom,
  renameSession,
  saveSlot,
  setSeatActive
} from './db/sessionRepo'
import { searchSession } from './db/searchRepo'
import type {
  AddDropImportInput,
  PdfExportOptions,
  PdfExportResult,
  SlotAllocation,
  SlotInput,
  StudentImportInput
} from '../shared/types/phase2'
import { clearStudents, getSavedStudents, saveStudents } from './storage/studentStore'
import type { Room } from '../shared/types/room'
import type { StudentParseResult } from '../shared/types/student'

export function registerIpc(): void {
  // Rooms (Phase 1 API preserved, backed by SQLite)
  ipcMain.handle('rooms:getAll', async () => getAllRooms())
  ipcMain.handle('rooms:save', async (_event, room: Room) => saveRoom(room))
  ipcMain.handle('rooms:delete', async (_event, roomId: string) => deleteRoom(roomId))
  ipcMain.handle('rooms:exportJson', async (_event, roomIds?: string[]) => exportRooms(roomIds))
  ipcMain.handle('rooms:importJson', async () => importRooms())

  // Full database backup/restore
  ipcMain.handle('db:export', async () => {
    const date = new Date().toISOString().slice(0, 10)
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Database',
      defaultPath: `university-seating-backup-${date}.db`,
      filters: [{ name: 'SQLite Database', extensions: ['db'] }]
    })
    if (canceled || !filePath) return { ok: false, cancelled: true }
    try {
      await exportDatabaseTo(filePath)
      return { ok: true, filePath }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Database export failed.'
      }
    }
  })

  ipcMain.handle('db:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Import Database',
      properties: ['openFile'],
      filters: [{ name: 'SQLite Database', extensions: ['db'] }]
    })
    if (canceled || filePaths.length === 0) return { ok: false, cancelled: true }

    const validation = validateDatabaseFile(filePaths[0])
    if (!validation.ok) {
      return { ok: false, error: validation.error || 'The selected file is not a valid database.' }
    }
    const counts = validation.counts
    const choice = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Replace current data', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Import Database',
      message: 'Replace all current data with the selected database?',
      detail:
        'This replaces ALL data on this computer (academic setup, students, add/drop, rooms, date sheets and seating plans). ' +
        'A safety copy of the current database will be kept.\n\n' +
        (counts
          ? `Selected database: ${counts.students} students, ${counts.rooms} rooms, ${counts.sections} sections, ${counts.subjects} subjects, ${counts.addDrop} add/drop records.`
          : '')
    })
    if (choice.response !== 0) return { ok: false, cancelled: true }

    try {
      const result = await importDatabaseFrom(filePaths[0])
      return { ok: true, backupPath: result.backupPath, counts: result.counts }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Database import failed.'
      }
    }
  })

  // Legacy student store (Phase 1 file kept for compatibility)
  ipcMain.handle('students:get', async () => getSavedStudents())
  ipcMain.handle('students:save', async (_event, data: StudentParseResult) => {
    await saveStudents(data)
    return { ok: true }
  })
  ipcMain.handle('students:clear', async () => {
    await clearStudents()
    return { ok: true }
  })

  // Academic registry
  ipcMain.handle('phase2:academic:get', async () => getAcademicData())
  ipcMain.handle(
    'phase2:academic:saveBatch',
    async (_event, input: { id?: string; batchCode: string; title: string }) => saveBatch(input)
  )
  ipcMain.handle('phase2:academic:deleteBatch', async (_event, id: string) => deleteBatch(id))
  ipcMain.handle(
    'phase2:academic:saveProgram',
    async (
      _event,
      input: { id?: string; batchId: string; programCode: string; programName: string }
    ) => saveProgram(input)
  )
  ipcMain.handle('phase2:academic:deleteProgram', async (_event, id: string) => deleteProgram(id))
  ipcMain.handle(
    'phase2:academic:saveSection',
    async (
      _event,
      input: { id?: string; programId: string; sectionName: string; classLabel: string }
    ) => saveSection(input)
  )
  ipcMain.handle('phase2:academic:deleteSection', async (_event, id: string) => deleteSection(id))
  ipcMain.handle(
    'phase2:academic:saveSubject',
    async (
      _event,
      input: {
        id?: string
        batchId: string
        programId: string
        courseCode: string
        courseName: string
      }
    ) => saveSubject(input)
  )
  ipcMain.handle('phase2:academic:deleteSubject', async (_event, id: string) => deleteSubject(id))

  // Students, add/drop and aliases
  ipcMain.handle('phase2:students:list', async () => listStudents())
  ipcMain.handle('phase2:students:import', async (_event, input: StudentImportInput) =>
    importStudents(input)
  )
  ipcMain.handle('phase2:students:delete', async (_event, id: string) => deleteStudent(id))
  ipcMain.handle('phase2:students:getRevision', async () => getRosterRevision())
  ipcMain.handle('phase2:students:listAddDrop', async () => listAddDrop())
  ipcMain.handle('phase2:students:importAddDrop', async (_event, input: AddDropImportInput) =>
    importAddDrop(input)
  )
  ipcMain.handle('phase2:students:deleteAddDrop', async (_event, id: string) => deleteAddDrop(id))

  // Sessions and date sheet slots
  ipcMain.handle('phase2:sessions:list', async () => listSessions())
  ipcMain.handle('phase2:sessions:create', async (_event, title: string) => createSession(title))
  ipcMain.handle('phase2:sessions:rename', async (_event, id: string, title: string) =>
    renameSession(id, title)
  )
  ipcMain.handle('phase2:sessions:delete', async (_event, id: string) => deleteSession(id))
  ipcMain.handle('phase2:slots:list', async (_event, sessionId: string) => listSlots(sessionId))
  ipcMain.handle('phase2:slots:save', async (_event, input: SlotInput) => saveSlot(input))
  ipcMain.handle('phase2:slots:delete', async (_event, id: string) => deleteSlot(id))
  ipcMain.handle('phase2:slots:generate', async (_event, slotId: string) => generateSlot(slotId))
  ipcMain.handle('phase2:slots:regenerateRoom', async (_event, slotId: string, roomId: string) =>
    regenerateSlotRoom(slotId, roomId)
  )
  ipcMain.handle(
    'phase2:slots:regenerateColumn',
    async (
      _event,
      slotId: string,
      roomId: string,
      column: { sectionIndex: number; zone: 'frontDynamic' | 'fixed' | 'backDynamic'; col: number }
    ) => regenerateSlotColumn(slotId, roomId, column)
  )
  ipcMain.handle('phase2:slots:getAllocation', async (_event, slotId: string) =>
    getAllocation(slotId)
  )
  ipcMain.handle('phase2:slots:getAllSessionAllocations', async (_event, sessionId: string) =>
    getAllSessionAllocations(sessionId)
  )
  ipcMain.handle('phase2:slots:listPlanVersions', async (_event, sessionId: string) =>
    listSessionPlanVersions(sessionId)
  )
  ipcMain.handle('phase2:slots:getPlanVersion', async (_event, versionId: string) =>
    getSessionPlanVersion(versionId)
  )
  ipcMain.handle(
    'phase2:slots:setSeatActive',
    async (_event, slotId: string, roomId: string, seatId: string, active: boolean) =>
      setSeatActive(slotId, roomId, seatId, active)
  )

  // Search
  ipcMain.handle(
    'phase2:search:query',
    async (_event, sessionId: string, query: string, slotId?: string) =>
      searchSession(sessionId, query, slotId)
  )

  // PDF export (official seating plan format, one page per room)
  ipcMain.handle(
    'plan:exportPdf',
    async (
      _event,
      allocations: SlotAllocation[],
      defaultName: string,
      options?: PdfExportOptions
    ) => {
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Export Seating Plan PDF',
        defaultPath: defaultName || 'seating-plan.pdf',
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (canceled || !filePath) return { ok: false, cancelled: true } satisfies PdfExportResult

      try {
        const pdf = await buildOfficialPdf(Array.isArray(allocations) ? allocations : [], {
          markRepeat: options?.markRepeat === true
        })
        await writeFile(filePath, pdf)
        return { ok: true, filePath } satisfies PdfExportResult
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'PDF export failed.'
        } satisfies PdfExportResult
      }
    }
  )

  // Word export (real .docx tables, one section/page per room)
  ipcMain.handle(
    'plan:exportDocx',
    async (
      _event,
      allocations: SlotAllocation[],
      defaultName: string,
      options?: PdfExportOptions
    ) => {
      const fallbackName = defaultName || 'seating-plan.docx'
      const wordName = /\.docx$/i.test(fallbackName)
        ? fallbackName
        : fallbackName.replace(/\.pdf$/i, '') + '.docx'
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Export Seating Plan Word',
        defaultPath: wordName,
        filters: [{ name: 'Word Document', extensions: ['docx'] }]
      })
      if (canceled || !filePath) return { ok: false, cancelled: true } satisfies PdfExportResult

      try {
        const docx = await buildOfficialDocx(Array.isArray(allocations) ? allocations : [], {
          markRepeat: options?.markRepeat === true
        })
        await writeFile(filePath, docx)
        return { ok: true, filePath } satisfies PdfExportResult
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Word export failed.'
        } satisfies PdfExportResult
      }
    }
  )
}
