import type { FormEvent } from 'react'
import { ACCOUNT_DELETED_KEY, DeleteAccountPage as ProductionDeleteAccountPage } from '../../pages/DeleteAccountPage'
import { notifyUnavailable } from '../notice'

// 見本版で src/pages/DeleteAccountPage.tsx の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 画面（消えるものの説明とボタン）は本番のまま見せ、「アカウントを削除する」を押したら「見本版では使えません」と知らせる

export { ACCOUNT_DELETED_KEY }

function stop(event: FormEvent) {
  // 本番の画面の送信（パスワードの確認と削除）より先に受け取り、そこで止める
  event.preventDefault()
  event.stopPropagation()
  notifyUnavailable()
}

export function DeleteAccountPage({ uid }: { uid: string }) {
  return (
    <div style={{ display: 'contents' }} onSubmitCapture={stop}>
      <ProductionDeleteAccountPage uid={uid} />
    </div>
  )
}
