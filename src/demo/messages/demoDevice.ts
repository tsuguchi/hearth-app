import type { StoredDevice } from '../../messages/deviceStore'
import { DEMO_DEVICE_ID } from '../policy'

// 見本版の「この端末」。見本版ではメッセージを暗号化しないので、鍵は形だけのもの（使わない）
export const DEMO_KEY: CryptoKey = { algorithm: { name: 'none' }, extractable: false, type: 'secret', usages: [] }

export function demoDevice(uid: string): StoredDevice {
  // createdAt を 0 にして、「この端末では、これより前のメッセージは読めません」の知らせを出さない
  return { uid, deviceId: DEMO_DEVICE_ID, encryptionPrivateKey: DEMO_KEY, signingPrivateKey: DEMO_KEY, createdAt: 0 }
}
