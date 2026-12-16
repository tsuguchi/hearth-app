import '@fontsource/noto-sans-jp/400.css'
import '@fontsource/noto-sans-jp/700.css'
import '@fontsource/zen-maru-gothic/700.css'
import '../index.css'
import './demo.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import App from '../App'
import { AuthProvider } from '../auth/AuthProvider'
import { DemoBanner, DemoNotice } from './DemoBanner'
import { loadSavedPhotos } from './photoStore'
import { startResponder } from './responder'

// 見本版の入り口（vite.demo.config.ts が index.html の /src/main.tsx をここに差し替える）。
// 本番の入り口（src/main.tsx）と同じものを出し、上に案内の帯、下に短い知らせの置き場を足す。
// ログインの画面はなく、開くとすぐ「ゲスト」としてタイムラインが出る（src/demo/firebase/auth.ts）

async function start() {
  // ブラウザに保存した写真の表示用の URL を、画面を出す前に用意する
  await loadSavedPhotos()
  // 架空の利用者の返事（src/demo/responder.ts）
  startResponder()

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <DemoBanner />
      <div className="demo-app">
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </div>
      <DemoNotice />
    </StrictMode>,
  )
}

void start()
