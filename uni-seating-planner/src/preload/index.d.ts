import { ElectronAPI } from '@electron-toolkit/preload'
import type { RoomApi } from '../shared/types/room'
import type { StudentParseResult } from '../shared/types/student'
import type { Phase2Api } from '../shared/types/phase2'

export interface StudentApi {
  get: () => Promise<StudentParseResult | null>
  save: (data: StudentParseResult) => Promise<{ ok: boolean }>
  clear: () => Promise<{ ok: boolean }>
}

export interface PlanApi {
  exportPdf: (
    html: string,
    defaultName: string
  ) => Promise<{ ok: boolean; cancelled?: boolean; filePath?: string; error?: string }>
}

declare global {
  interface Window {
    electron: ElectronAPI
    roomApi: RoomApi
    studentApi: StudentApi
    planApi: PlanApi
    phase2: Phase2Api
  }
}
