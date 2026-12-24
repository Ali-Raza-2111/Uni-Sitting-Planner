import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { Room, RoomApi } from '../shared/types/room'
import type { StudentParseResult } from '../shared/types/student'
import type { Phase2Api } from '../shared/types/phase2'

const roomApi: RoomApi = {
  getAll: () => ipcRenderer.invoke('rooms:getAll'),
  save: (room: Room) => ipcRenderer.invoke('rooms:save', room),
  delete: (roomId: string) => ipcRenderer.invoke('rooms:delete', roomId),
  exportJson: (roomIds?: string[]) => ipcRenderer.invoke('rooms:exportJson', roomIds),
  importJson: () => ipcRenderer.invoke('rooms:importJson')
}

const studentApi = {
  get: () => ipcRenderer.invoke('students:get') as Promise<StudentParseResult | null>,
  save: (data: StudentParseResult) =>
    ipcRenderer.invoke('students:save', data) as Promise<{ ok: boolean }>,
  clear: () => ipcRenderer.invoke('students:clear') as Promise<{ ok: boolean }>
}

const phase2: Phase2Api = {
  academic: {
    get: () => ipcRenderer.invoke('phase2:academic:get'),
    saveBatch: (input) => ipcRenderer.invoke('phase2:academic:saveBatch', input),
    deleteBatch: (id) => ipcRenderer.invoke('phase2:academic:deleteBatch', id),
    saveProgram: (input) => ipcRenderer.invoke('phase2:academic:saveProgram', input),
    deleteProgram: (id) => ipcRenderer.invoke('phase2:academic:deleteProgram', id),
    saveSection: (input) => ipcRenderer.invoke('phase2:academic:saveSection', input),
    deleteSection: (id) => ipcRenderer.invoke('phase2:academic:deleteSection', id),
    saveSubject: (input) => ipcRenderer.invoke('phase2:academic:saveSubject', input),
    deleteSubject: (id) => ipcRenderer.invoke('phase2:academic:deleteSubject', id)
  },
  students: {
    list: () => ipcRenderer.invoke('phase2:students:list'),
    import: (input) => ipcRenderer.invoke('phase2:students:import', input),
    delete: (id) => ipcRenderer.invoke('phase2:students:delete', id),
    getRevision: () => ipcRenderer.invoke('phase2:students:getRevision'),
    listAddDrop: () => ipcRenderer.invoke('phase2:students:listAddDrop'),
    importAddDrop: (input) => ipcRenderer.invoke('phase2:students:importAddDrop', input),
    deleteAddDrop: (id) => ipcRenderer.invoke('phase2:students:deleteAddDrop', id)
  },
  rooms: {
    getAll: () => ipcRenderer.invoke('rooms:getAll'),
    save: (room) => ipcRenderer.invoke('rooms:save', room),
    delete: (roomId) => ipcRenderer.invoke('rooms:delete', roomId),
    exportJson: (roomIds) => ipcRenderer.invoke('rooms:exportJson', roomIds),
    importJson: () => ipcRenderer.invoke('rooms:importJson')
  },
  sessions: {
    list: () => ipcRenderer.invoke('phase2:sessions:list'),
    create: (title) => ipcRenderer.invoke('phase2:sessions:create', title),
    rename: (id, title) => ipcRenderer.invoke('phase2:sessions:rename', id, title),
    delete: (id) => ipcRenderer.invoke('phase2:sessions:delete', id)
  },
  slots: {
    list: (sessionId) => ipcRenderer.invoke('phase2:slots:list', sessionId),
    save: (input) => ipcRenderer.invoke('phase2:slots:save', input),
    delete: (id) => ipcRenderer.invoke('phase2:slots:delete', id),
    generate: (slotId) => ipcRenderer.invoke('phase2:slots:generate', slotId),
    regenerateRoom: (slotId, roomId) =>
      ipcRenderer.invoke('phase2:slots:regenerateRoom', slotId, roomId),
    regenerateColumn: (slotId, roomId, column) =>
      ipcRenderer.invoke('phase2:slots:regenerateColumn', slotId, roomId, column),
    getAllocation: (slotId) => ipcRenderer.invoke('phase2:slots:getAllocation', slotId),
    getAllSessionAllocations: (sessionId) =>
      ipcRenderer.invoke('phase2:slots:getAllSessionAllocations', sessionId),
    listPlanVersions: (sessionId) =>
      ipcRenderer.invoke('phase2:slots:listPlanVersions', sessionId),
    getPlanVersion: (versionId) =>
      ipcRenderer.invoke('phase2:slots:getPlanVersion', versionId),
    setSeatActive: (slotId, roomId, seatId, active) =>
      ipcRenderer.invoke('phase2:slots:setSeatActive', slotId, roomId, seatId, active)
  },
  search: {
    query: (sessionId, query, slotId) =>
      ipcRenderer.invoke('phase2:search:query', sessionId, query, slotId)
  },
  plan: {
    exportPdf: (allocations, defaultName, options) =>
      ipcRenderer.invoke('plan:exportPdf', allocations, defaultName, options),
    exportDocx: (allocations, defaultName, options) =>
      ipcRenderer.invoke('plan:exportDocx', allocations, defaultName, options)
  },
  db: {
    exportDatabase: () => ipcRenderer.invoke('db:export'),
    importDatabase: () => ipcRenderer.invoke('db:import')
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('roomApi', roomApi)
    contextBridge.exposeInMainWorld('studentApi', studentApi)
    contextBridge.exposeInMainWorld('phase2', phase2)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.roomApi = roomApi
  // @ts-ignore (define in dts)
  window.studentApi = studentApi
  // @ts-ignore (define in dts)
  window.phase2 = phase2
}
