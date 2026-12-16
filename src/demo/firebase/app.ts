// 見本版で firebase/app の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 本番のコードが使う FirebaseError と initializeApp だけを持つ

// 本番の FirebaseError と同じく、原因を code に持つ（画面は instanceof と code だけを見る）
class DemoError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
    this.name = 'DemoError'
  }
}

export { DemoError as FirebaseError }

export function initializeApp(_options?: unknown): { name: string } {
  return { name: 'demo' }
}
