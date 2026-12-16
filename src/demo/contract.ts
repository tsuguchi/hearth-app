import type * as ProductionApi from '../api'
import type * as ProductionFeatures from '../features'
import type * as ProductionDeviceProvider from '../messages/DeviceProvider'
import type * as ProductionDeviceStore from '../messages/deviceStore'
import type * as ProductionMessaging from '../messages/messaging'
import type * as ProductionDeleteAccountPage from '../pages/DeleteAccountPage'
import type * as ProductionPostTypes from '../posts/types'
import type * as DemoApi from './api'
import type * as DemoFeatures from './features'
import type * as DemoDeviceProvider from './messages/DeviceProvider'
import type * as DemoDeviceStore from './messages/deviceStore'
import type * as DemoMessaging from './messages/messaging'
import type * as DemoDeleteAccountPage from './pages/DeleteAccountPage'
import type * as DemoPostTypes from './posts/types'

// 見本版で差し替えるモジュール（vite.demo.config.ts の SWAPPED_FILES）が、本番のモジュールと同じ名前・型の値を
// 外に見せていることを、型の確かめ（tsc -b。npm run build と build:demo の両方で走る）で確かめる。
// 本番のモジュールに値が増えたり型が変わったりして、見本用のものが合わなくなると、ここで型の誤りになる。
// 実行はしない（型だけのファイル）

type Fulfills<Demo extends Production, Production> = [Demo, Production]

export type DemoContracts = [
  Fulfills<typeof DemoApi, typeof ProductionApi>,
  Fulfills<typeof DemoFeatures, typeof ProductionFeatures>,
  Fulfills<typeof DemoPostTypes, typeof ProductionPostTypes>,
  Fulfills<typeof DemoMessaging, typeof ProductionMessaging>,
  Fulfills<typeof DemoDeviceProvider, typeof ProductionDeviceProvider>,
  Fulfills<typeof DemoDeviceStore, typeof ProductionDeviceStore>,
  Fulfills<typeof DemoDeleteAccountPage, typeof ProductionDeleteAccountPage>,
]
