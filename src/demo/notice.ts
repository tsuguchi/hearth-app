// 見本版の短い知らせ。案内の帯（DemoBanner）が画面の下に出す

export const UNAVAILABLE_MESSAGE = '見本版では使えません'
export const STORAGE_FULL_MESSAGE = 'このブラウザに保存できる量を超えたため、保存できませんでした。上の帯の［最初の状態に戻す］で空きを作れます。'

type NoticeListener = (message: string) => void

const listeners = new Set<NoticeListener>()

export function notify(message: string): void {
  for (const listener of listeners) listener(message)
}

// サーバーや本物の相手が要る操作（ログアウト・アカウントの削除・端末の管理など）を押したとき
export function notifyUnavailable(): void {
  notify(UNAVAILABLE_MESSAGE)
}

export function subscribeNotice(listener: NoticeListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
