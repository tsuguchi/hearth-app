import type { StoredDevice } from '../../messages/deviceStore'
import { demoDevice } from './demoDevice'

// 見本版で src/messages/deviceStore.ts の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 見本版ではメッセージの鍵を作らず、ブラウザの IndexedDB にも置かない

export type { StoredDevice }

export async function loadDevice(uid: string): Promise<StoredDevice | null> {
  return demoDevice(uid)
}

export async function saveDevice(_device: StoredDevice): Promise<void> {}

export async function deleteDevice(_uid: string): Promise<void> {}

export function deviceLabel(): string {
  return 'このブラウザ'
}
