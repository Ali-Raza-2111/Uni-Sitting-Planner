import { ElectronAPI } from '@electron-toolkit/preload'
import type { RoomApi } from '../shared/types/room'
import type { StudentParseResult } from '../shared/types/student'
import type { Phase2Api } from '../shared/types/phase2'

export interface StudentApi {
  get: () => Promise<StudentParseResult | null>
  save: (data: StudentParseResult) => Promise<{ ok: boolean }>
  clear: () => Promise<{ ok: boolean }>
}

declare global {
  interface Window {
    electron: ElectronAPI
    roomApi: RoomApi
    studentApi: StudentApi
    phase2: Phase2Api
  }
}
