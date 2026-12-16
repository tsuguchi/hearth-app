import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { subscribeNotice } from './notice'
import { resetDemo } from './reset'

// 見本版の案内の帯。どの画面でもいちばん上に、ふつうの流れで置く（画面に固定しない・閉じるボタンはない）。
// 帯の高さは、文字の折り返しで変わるので、測って CSS の変数 --demo-banner-height にする。
// 「画面の高さ − 帯の高さ」を数字で決め打ちしない（demo.css が使う）

export const BANNER_TEXT = '見本版です。入力した内容はこのブラウザの中だけに保存され、どこにも送られません。'
export const RESET_CONFIRM_TEXT = '入力した内容を消して、見本の状態に戻します。よろしいですか？'

export function DemoBanner() {
  const banner = useRef<HTMLDivElement>(null)
  const [resetting, setResetting] = useState(false)

  useLayoutEffect(() => {
    const element = banner.current
    if (!element) return
    const root = document.documentElement
    const measure = () => root.style.setProperty('--demo-banner-height', `${element.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--demo-banner-height')
    }
  }, [])

  async function reset() {
    if (resetting || !window.confirm(RESET_CONFIRM_TEXT)) return
    setResetting(true)
    await resetDemo()
  }

  return (
    <div ref={banner} className="demo-banner" role="region" aria-label="見本版のお知らせ">
      <div className="demo-banner__inner">
        <p className="demo-banner__text">{BANNER_TEXT}</p>
        <button type="button" className="demo-banner__reset" onClick={() => void reset()} aria-disabled={resetting || undefined}>
          {resetting ? '戻しています…' : '最初の状態に戻す'}
        </button>
      </div>
    </div>
  )
}

const NOTICE_MS = 3500

// 「見本版では使えません」などの短い知らせ。画面の下に少しの間だけ出す
export function DemoNotice() {
  const [notice, setNotice] = useState<{ message: string, id: number } | null>(null)
  const counter = useRef(0)

  useEffect(() => subscribeNotice((message) => {
    counter.current += 1
    setNotice({ message, id: counter.current })
  }), [])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  // 読み上げで伝わるよう、知らせの置き場（role="status"）はいつも置いておき、中身だけを変える
  return (
    <div className="demo-notice" role="status">
      {notice && <p key={notice.id} className="demo-notice__body">{notice.message}</p>}
    </div>
  )
}
