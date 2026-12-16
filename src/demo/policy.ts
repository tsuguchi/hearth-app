// 見本版の決まり。本番の Security Rules と Workers の役割のうち、画面の動きに関わるものだけを再現する

// 見本版で使う人。開くとすぐ、この人としてログインした状態になる
export const DEMO_UID = 'guest'
// 設定の画面の「メールアドレス」に出す文。見本版のゲストにはメールアドレスがない
export const DEMO_EMAIL_LABEL = 'なし（見本版）'
// この端末のメッセージの鍵の代わり。設定の「メッセージの端末」で「この端末」として出す
export const DEMO_DEVICE_ID = 'demo-this-browser'

// 画面（ブラウザ）からの書き込みの扱い。
// - allow: 本番と同じく書ける
// - notice: 「見本版では使えません」と知らせて、何もしない
// - reject: 書かずに失敗を返す（画面が失敗の文を出す）
export type WriteRule = 'allow' | 'notice' | 'reject'

export function clientWriteRule(segments: readonly string[]): WriteRule {
  // メッセージの端末を外す。見本版では暗号化しないので、端末の登録は見本として並べているだけ
  if (segments[0] === 'users' && segments[2] === 'devices') return 'notice'
  // 通報は運営者に届く仕組みなので送らない。通報の画面（ReportDialog）は、見本版の文で知らせる
  if (segments[0] === 'reports') return 'reject'
  // 全体の設定・招待・写真の記録・投稿の本体は、本番でも Workers だけが書く（見本版では src/demo/api.ts）
  if (segments[0] === 'config' || segments[0] === 'invites' || segments[0] === 'photos') return 'reject'
  if (segments[0] === 'posts' && segments.length === 2) return 'reject'
  return 'allow'
}
