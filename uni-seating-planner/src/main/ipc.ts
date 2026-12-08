import { BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFile } from 'fs/promises'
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
  deleteAlias,
  deleteStudent,
  importAddDrop,
  importStudents,
  listAddDrop,
  listAliases,
  listStudents,
  saveAlias
} from './db/studentRepo'
import { deleteRoom, exportRooms, getAllRooms, importRooms, saveRoom } from './db/roomRepo'
import {
  createSession,
  deleteSession,
  deleteSlot,
  generateSlot,
  getAllocation,
  getAllSessionAllocations,
  listSessions,
  listSlots,
  renameSession,
  saveSlot
} from './db/sessionRepo'
import { searchSession } from './db/searchRepo'
import type {
  AddDropImportInput,
  AliasInput,
  PdfExportResult,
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
      input: { id?: string; batchId: string; programId: string; courseCode: string; courseName: string }
    ) => saveSubject(input)
  )
  ipcMain.handle('phase2:academic:deleteSubject', async (_event, id: string) => deleteSubject(id))

  // Students, add/drop and aliases
  ipcMain.handle('phase2:students:list', async () => listStudents())
  ipcMain.handle('phase2:students:import', async (_event, input: StudentImportInput) =>
    importStudents(input)
  )
  ipcMain.handle('phase2:students:delete', async (_event, id: string) => deleteStudent(id))
  ipcMain.handle('phase2:students:listAddDrop', async () => listAddDrop())
  ipcMain.handle('phase2:students:importAddDrop', async (_event, input: AddDropImportInput) =>
    importAddDrop(input)
  )
  ipcMain.handle('phase2:students:deleteAddDrop', async (_event, id: string) => deleteAddDrop(id))
  ipcMain.handle('phase2:students:listAliases', async () => listAliases())
  ipcMain.handle('phase2:students:saveAlias', async (_event, input: AliasInput) => saveAlias(input))
  ipcMain.handle('phase2:students:deleteAlias', async (_event, id: string) => deleteAlias(id))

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
  ipcMain.handle('phase2:slots:getAllocation', async (_event, slotId: string) =>
    getAllocation(slotId)
  )
  ipcMain.handle('phase2:slots:getAllSessionAllocations', async (_event, sessionId: string) =>
    getAllSessionAllocations(sessionId)
  )

  // Search
  ipcMain.handle('phase2:search:query', async (_event, sessionId: string, query: string, slotId?: string) =>
    searchSession(sessionId, query, slotId)
  )

  // PDF export
  ipcMain.handle('plan:exportPdf', async (_event, html: string, defaultName: string) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Seating Plan PDF',
      defaultPath: defaultName || 'seating-plan.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (canceled || !filePath) return { ok: false, cancelled: true } satisfies PdfExportResult

    const win = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: { sandbox: true }
    })
    try {
      const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
      await win.loadURL(dataUrl)
      const pdf = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        landscape: true,
        preferCSSPageSize: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 }
      })
      await writeFile(filePath, pdf)
      return { ok: true, filePath } satisfies PdfExportResult
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'PDF export failed.'
      } satisfies PdfExportResult
    } finally {
      win.destroy()
    }
  })
}
