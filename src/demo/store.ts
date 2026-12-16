import { notify, STORAGE_FULL_MESSAGE } from './notice'
import { createSeed } from './seed'
import { decodeValue, encodeValue, type DocData } from './values'

// 見本版のデータの置き場。文書のパスと中身の組をメモリに持ち、書き込むたびに localStorage に保存する。
// サーバーには何も送らない。写真の画像は大きいので、別の置き場（photoStore.ts、IndexedDB）に置く

export const STORAGE_KEY = 'hearth-demo:v1'
const FORMAT_VERSION = 1

type Docs = Map<string, DocData>

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // ブラウザの設定で使えないときは、メモリだけで動かす（再読み込みで見本の状態に戻る）
    return null
  }
}

function readSaved(): Docs | null {
  const raw = storage()?.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const saved = JSON.parse(raw) as { v?: unknown, docs?: unknown }
    if (saved.v !== FORMAT_VERSION || typeof saved.docs !== 'object' || saved.docs === null) return null
    return new Map(Object.entries(saved.docs).map(([path, data]) => [path, decodeValue(data) as DocData]))
  } catch {
    return null
  }
}

// 保存できる量を超えたことは、1 回だけ知らせる（書き込むたびに出すとうるさいため）
let warnedFull = false
// ［最初の状態に戻す］で保存を消したあと、読み込み直すまでの間は保存しない（途中の書き込みで元に戻らないように）
let saving = true

function save(target: Docs): boolean {
  if (!saving) return true
  try {
    const saved = { v: FORMAT_VERSION, docs: Object.fromEntries([...target].map(([path, data]) => [path, encodeValue(data)])) }
    storage()?.setItem(STORAGE_KEY, JSON.stringify(saved))
    warnedFull = false
    return true
  } catch (error) {
    // 画面は落とさない。メモリの中では書き込んだ状態のまま続ける
    console.warn('見本のデータを保存できませんでした', error)
    if (!warnedFull) notify(STORAGE_FULL_MESSAGE)
    warnedFull = true
    return false
  }
}

function seeded(): Docs {
  const fresh = new Map(Object.entries(createSeed(new Date())))
  save(fresh)
  return fresh
}

let docs: Docs = readSaved() ?? seeded()
const replacedListeners = new Set<() => void>()

function replaceAll(next: Docs): void {
  docs = next
  for (const listener of replacedListeners) listener()
}

export function readDoc(path: string): DocData | undefined {
  return docs.get(path)
}

export function docPaths(): string[] {
  return [...docs.keys()]
}

// まとめて書き込む。null は削除。保存できたかどうかを返す（書き込み自体はメモリに反映する）
export function writeDocs(changes: ReadonlyMap<string, DocData | null>): boolean {
  for (const [path, data] of changes) {
    if (data === null) docs.delete(path)
    else docs.set(path, data)
  }
  return save(docs)
}

// 置き場の中身がまるごと入れ替わったとき（見本の状態に戻した・ほかのタブで変わった）に知らせる
export function onDocsReplaced(listener: () => void): () => void {
  replacedListeners.add(listener)
  return () => {
    replacedListeners.delete(listener)
  }
}

// 入力した内容を消して、見本の状態に戻す（画面は読み込み直さない。テストと、帯の［最初の状態に戻す］が使う）
export function restoreSeed(): void {
  saving = true
  storage()?.removeItem(STORAGE_KEY)
  replaceAll(seeded())
}

// 置き場の保存を消し、読み込み直すまで保存をやめる。読み込み直すと、見本のデータが入った状態で始まる
export function forgetSaved(): void {
  saving = false
  storage()?.removeItem(STORAGE_KEY)
}

// 同じブラウザのほかのタブで変えた内容を、このタブにも反映する
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY || event.newValue === null) return
    const saved = readSaved()
    if (saved) replaceAll(saved)
  })
}
