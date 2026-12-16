import { createContext, type ReactNode, useContext, useMemo } from 'react'
import type { StoredDevice } from '../../messages/deviceStore'
import { demoDevice } from './demoDevice'

// 見本版で src/messages/DeviceProvider.tsx の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 見本版ではメッセージを暗号化しないので、端末の鍵は用意せず、いつも「使える」状態にする

export type { DeviceRecord } from '../../messages/DeviceProvider'

type DeviceState =
  | { status: 'loading' }
  | { status: 'ready', device: StoredDevice, isNew: boolean, persisted: boolean }
  | { status: 'error' }

type DeviceContextValue = { state: DeviceState, ensure: () => void, acknowledgeNew: () => void }

const DeviceContext = createContext<DeviceContextValue | null>(null)

const nothing = () => {}

export function DeviceProvider({ me, children }: { me: string, children: ReactNode }) {
  // persisted: true にして、「ブラウザがデータを消すことがあります」の知らせ（鍵が消えるおそれ）を出さない
  const value = useMemo<DeviceContextValue>(
    () => ({ state: { status: 'ready', device: demoDevice(me), isNew: false, persisted: true }, ensure: nothing, acknowledgeNew: nothing }),
    [me],
  )
  return <DeviceContext value={value}>{children}</DeviceContext>
}

export function useDevice(): DeviceContextValue {
  const value = useContext(DeviceContext)
  if (!value) throw new Error('DeviceProvider の中で使ってください')
  return value
}
