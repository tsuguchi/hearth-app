import { clearPhotos } from './photoStore'
import { stopResponder } from './responder'
import { forgetSaved } from './store'

// 帯の［最初の状態に戻す］。入力した内容（置き場・写真・画面の設定）を消し、最初の画面から読み込み直す。
// 読み込み直すと、見本のデータが入った状態で始まる

// 本番の画面が localStorage・sessionStorage に置く設定（タイムラインの表示の切り替えなど）は「hearth.」で始まる
const APP_KEY_PREFIX = 'hearth.'

function clearAppKeys(storage: Storage | undefined): void {
  if (!storage) return
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => key?.startsWith(APP_KEY_PREFIX) === true)
  for (const key of keys) storage.removeItem(key)
}

export async function clearDemoData(): Promise<void> {
  stopResponder()
  forgetSaved()
  try {
    clearAppKeys(globalThis.localStorage)
    clearAppKeys(globalThis.sessionStorage)
  } catch {
    // ブラウザの設定で使えないときは、消すものもない
  }
  await clearPhotos().catch(() => {})
}

export async function resetDemo(): Promise<void> {
  await clearDemoData()
  window.location.assign('/')
}
