import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, normalizePath, type Plugin } from 'vite'

// 見本版（ログインなしで試せる版）の設定。npm run dev:demo・build:demo で使う。
// 本番の設定（vite.config.ts）とソースは変えずに、組み立てるときに次のものを差し替える：
// - Firebase のパッケージ → src/demo/firebase/（ブラウザの中だけで動く置き場。どこにも通信しない）
// - サーバー（Workers）や端末の鍵を使うモジュール → src/demo/ の同じ名前のもの
// - 画面の文のうち、本番の仕組み（暗号化・通報の送り先など）を説明しているもの → 見本版の説明
// Workers（worker/）は組み立てない。書き出しは画面のファイルだけ（dist-demo/）

const fromRoot = (path: string) => normalizePath(fileURLToPath(new URL(path, import.meta.url)))
// Windows では、同じファイルでもドライブ名の大文字・小文字が違って届くことがあるので、そろえて比べる
const comparable = (path: string) => (process.platform === 'win32' ? path.toLowerCase() : path)
const DEMO_DIR = comparable(fromRoot('./src/demo/'))

// パッケージ → 見本用のファイル
const PACKAGE_SWAPS: Record<string, string> = {
  'firebase/app': fromRoot('./src/demo/firebase/app.ts'),
  'firebase/auth': fromRoot('./src/demo/firebase/auth.ts'),
  'firebase/firestore': fromRoot('./src/demo/firebase/firestore.ts'),
}

// 本番のファイル（src/ からの道筋。拡張子なし）→ 見本用のファイル（src/demo/ の同じ道筋）。
// 呼ぶ側に見せる名前と型は同じにする（src/demo/contract.ts で確かめる）
const SWAPPED_FILES = {
  'api': 'ts', // Workers の API の代わりに、ブラウザの中で処理する
  'features': 'ts', // 見本版ではメッセージを使えるようにする
  'posts/types': 'ts', // 写真の URL を、ブラウザに置いた写真・見本の絵にする
  'messages/messaging': 'ts', // メッセージを暗号化せずに置く
  'messages/DeviceProvider': 'tsx', // 端末の鍵を作らない
  'messages/deviceStore': 'ts', // 端末の鍵を IndexedDB に置かない
  'pages/DeleteAccountPage': 'tsx', // 削除のボタンで「見本版では使えません」と知らせる
} as const

const FILE_SWAPS = new Map(Object.entries(SWAPPED_FILES).map(([path, extension]) => [comparable(fromRoot(`./src/${path}`)), fromRoot(`./src/demo/${path}.${extension}`)]))

// 利用規約とプライバシーポリシー（LegalPage が ?raw で読み込む文書）→ 見本版の説明（src/demo/legal/）。
// 本番の文書は、本番のサーバーと外部のサービスでの扱いを説明しているため
const DOCUMENT_SWAPS = new Map(['TERMS.md', 'PRIVACY_POLICY.md'].map((name) => [comparable(fromRoot(`./${name}`)), fromRoot(`./src/demo/legal/${name}`)]))

// 画面の文の差し替え。本番のファイルに from がちょうど 1 回あることを確かめ、なければ組み立てを止める
// （本番の文が変わったのに、見本版で古い説明が残らないようにするため）
type TextSwap = { file: string, from: string, to: string }
const TEXT_SWAPS: TextSwap[] = [
  {
    file: 'src/pages/MessagesPage.tsx',
    from: 'メッセージは暗号化され、あなたと相手の端末でしか読めません。運営者にも読めません。',
    to: '本物のハースでは、メッセージは端末で暗号化され、運営者にも読めません。見本版では暗号化せず、このブラウザの中だけに保存します。',
  },
  {
    file: 'src/pages/ConversationPage.tsx',
    from: 'メッセージは、送る前にこの端末で暗号化します。読めるのは {otherName}さんとあなたの端末だけで、運営者にも読めません。',
    to: '見本版では、メッセージを暗号化せず、このブラウザの中だけに保存します。{otherName}さんは架空の利用者で、ときどき決まった短い返事が届きます。',
  },
  {
    file: 'src/pages/ConversationPage.tsx',
    from: "setProgress('暗号化しています…')",
    to: "setProgress('送る準備をしています…')",
  },
  {
    file: 'src/pages/DevicesPage.tsx',
    from: 'メッセージは、ここに並んでいる端末に向けて暗号化します。端末ごとに鍵があり、新しい端末では、それより前のメッセージは読めません。使わなくなった端末は外してください。',
    to: '本物のハースでは、メッセージをここに並んでいる端末に向けて暗号化します。見本版では暗号化しないため、一覧は見本です。端末を外す操作は使えません。',
  },
  {
    file: 'src/social/ReportDialog.tsx',
    from: 'メッセージは暗号化されていて、運営者には読めません。通報すると、この内容だけが運営者に送られます。',
    to: '本物のハースでは、通報すると、この内容だけが運営者に送られます。見本版では、通報はどこにも送られません。',
  },
  {
    file: 'src/social/ReportDialog.tsx',
    from: "setFailure('送れませんでした。もう一度お試しください。')",
    to: "setFailure('見本版では使えません。通報はどこにも送られません。')",
  },
  {
    file: 'src/pages/InvitesPage.tsx',
    from: 'const REASONS: Record<string, string> = {',
    to: "const REASONS: Record<string, string> = {\n  demo_unavailable: '見本版では使えません。招待のリンクは作れません。',",
  },
  {
    file: 'src/pages/NewPostPage.tsx',
    from: "    case 'photo_limit':",
    to: "    case 'storage_full':\n      return 'このブラウザに保存できる量を超えたため、投稿できませんでした。上の帯の［最初の状態に戻す］で空きを作れます。'\n    case 'photo_limit':",
  },
  {
    file: 'src/pages/NewPostPage.tsx',
    from: '写真は送る前にこの端末の中で縮め、撮影場所などの情報を取り除きます。',
    to: '写真はこの端末の中で縮め、撮影場所などの情報を取り除いてから、このブラウザに保存します。',
  },
  {
    file: 'src/components/AppShell.tsx',
    from: 'document.title = `${title}｜ハース`',
    to: 'document.title = `${title}｜ハース（見本版）`',
  },
  {
    file: 'src/pages/LegalPage.tsx',
    from: 'document.title = `${title}｜ハース`',
    to: 'document.title = `${title}｜ハース（見本版）`',
  },
]

const TEXT_SWAPS_BY_FILE = new Map<string, TextSwap[]>()
for (const swap of TEXT_SWAPS) {
  const key = comparable(fromRoot(`./${swap.file}`))
  TEXT_SWAPS_BY_FILE.set(key, [...(TEXT_SWAPS_BY_FILE.get(key) ?? []), swap])
}

export function demoSwapPlugin(): Plugin {
  for (const target of [...Object.values(PACKAGE_SWAPS), ...FILE_SWAPS.values(), ...DOCUMENT_SWAPS.values()]) {
    if (!existsSync(target)) throw new Error(`見本用のファイルがありません：${target}`)
  }
  let building = false
  const applied = new Set<TextSwap>()

  return {
    name: 'hearth-demo-swap',
    enforce: 'pre',
    configResolved(config) {
      building = config.command === 'build'
    },
    resolveId(source, importer) {
      if (Object.hasOwn(PACKAGE_SWAPS, source)) return PACKAGE_SWAPS[source]
      if (!importer || !source.startsWith('.')) return null
      const importerPath = normalizePath(importer.split('?')[0])
      // 見本用のファイルは、本番のファイルを読み込んで包むことがあるので、差し替えない
      if (comparable(importerPath).startsWith(DEMO_DIR)) return null
      const [path, query] = source.split('?')
      const target = comparable(normalizePath(resolve(dirname(importerPath), path)))
      const document = DOCUMENT_SWAPS.get(target)
      if (document) return query === undefined ? document : `${document}?${query}`
      return FILE_SWAPS.get(target.replace(/\.tsx?$/, '')) ?? null
    },
    transform(code, id) {
      const swaps = TEXT_SWAPS_BY_FILE.get(comparable(normalizePath(id.split('?')[0])))
      if (!swaps) return null
      let next = code
      for (const swap of swaps) {
        const count = next.split(swap.from).length - 1
        if (count !== 1) this.error(`見本版の文の差し替え：${swap.file} に「${swap.from}」が ${count} 回あります（1 回のはず）`)
        next = next.replace(swap.from, () => swap.to)
        applied.add(swap)
      }
      return { code: next, map: null }
    },
    buildEnd(error) {
      if (!building || error) return
      const missed = TEXT_SWAPS.filter((swap) => !applied.has(swap))
      if (missed.length > 0) this.error(`見本版の文の差し替えをしていないファイルがあります：${missed.map((swap) => swap.file).join('、')}`)
    },
    // 入り口を見本版のもの（案内の帯つき）にする。Vite が index.html の読み込みを書き出す前に差し替える
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        for (const expected of ['/src/main.tsx', '<title>ハース</title>']) {
          if (!html.includes(expected)) throw new Error(`index.html に ${expected} が見つかりません`)
        }
        return html.replace('/src/main.tsx', '/src/demo/main.tsx').replace('<title>ハース</title>', '<title>ハース（見本版）</title>')
      },
    },
  }
}

// 本番の .env.local などの設定値（VITE_FIREBASE_* など）を見本版に入れない
export const DEMO_ENV = {
  // 見本用のフォルダには .env のファイルを置かないので、設定値は読み込まれない
  envDir: fromRoot('./src/demo'),
  envPrefix: 'HEARTH_DEMO_',
}

export default defineConfig({
  plugins: [demoSwapPlugin(), react(), tailwindcss()],
  ...DEMO_ENV,
  // 本番の public/_headers（Firebase への通信を許す CSP）の代わりに、見本版のもの
  publicDir: fromRoot('./src/demo/public'),
  server: { port: 5311, strictPort: true },
  preview: { port: 5311, strictPort: true },
  build: { outDir: 'dist-demo', emptyOutDir: true },
})
