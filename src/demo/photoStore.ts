// 見本版の写真の置き場（本番の R2 と /photos/{ID}/{full|thumb} の代わり）。
// - 見本のデータの写真（src/demo/photos/*.jpg、scripts/demo/draw_photos.py で描いた風景の絵）は、書き出しに含める静的なファイル
// - ゲストが投稿した写真は、ブラウザの IndexedDB に置き、画面を開いたときに表示用の URL（blob:）にする

type Variant = 'full' | 'thumb'

const SEED_FILES = import.meta.glob('./photos/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>

function seedUrl(id: string, variant: Variant): string | undefined {
  return SEED_FILES[`./photos/${id}${variant === 'thumb' ? '-thumb' : ''}.jpg`]
}

export function isSeedPhoto(id: string): boolean {
  return seedUrl(id, 'full') !== undefined
}

// 置き場から消えた写真の代わりに出す絵
const MISSING = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="400" height="300" fill="#e4dbd1"/>'
  + '<text x="200" y="155" font-size="18" text-anchor="middle" fill="#6b5f57" font-family="sans-serif">写真を読み込めません</text></svg>',
)}`

const objectUrls = new Map<string, string>()

// 本番の photoUrl（src/posts/types.ts）の代わり
export function photoUrl(id: string, variant: Variant): string {
  return objectUrls.get(`${id}/${variant}`) ?? objectUrls.get(`${id}/full`) ?? seedUrl(id, variant) ?? MISSING
}

// ---- 置き場（IndexedDB。テストではメモリのものに替える） ----

export interface PhotoBackend {
  put(entries: [string, Blob][]): Promise<void>
  getAll(): Promise<[string, Blob][]>
  remove(keys: string[]): Promise<void>
  clear(): Promise<void>
}

const DB_NAME = 'hearth-demo'
const STORE = 'photos'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function inTransaction(mode: IDBTransactionMode, action: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode)
      action(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve()
      // 保存できる量を超えたときは、ここに QuotaExceededError が来る
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

const indexedDbBackend: PhotoBackend = {
  put: (entries) => inTransaction('readwrite', (store) => entries.forEach(([key, blob]) => store.put(blob, key))),
  async getAll() {
    const entries: [string, Blob][] = []
    await inTransaction('readonly', (store) => {
      const request = store.openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        entries.push([String(cursor.key), cursor.value as Blob])
        cursor.continue()
      }
    })
    return entries
  },
  remove: (keys) => inTransaction('readwrite', (store) => keys.forEach((key) => store.delete(key))),
  clear: () => new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(DB_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  }),
}

export function memoryPhotoBackend(): PhotoBackend {
  const items = new Map<string, Blob>()
  return {
    async put(entries) {
      for (const [key, blob] of entries) items.set(key, blob)
    },
    async getAll() {
      return [...items]
    },
    async remove(keys) {
      for (const key of keys) items.delete(key)
    },
    async clear() {
      items.clear()
    },
  }
}

let backend: PhotoBackend = typeof indexedDB === 'undefined' ? memoryPhotoBackend() : indexedDbBackend

// テストで、置き場を替える
export function usePhotoBackend(next: PhotoBackend): void {
  backend = next
}

// ブラウザに保存できる量を超えた
export class StorageFullError extends Error {}

function isQuotaError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')
}

// 写真を保存し、表示用の URL を用意する。保存できる量を超えたときは StorageFullError を投げる。
// IndexedDB が使えないブラウザでは、開いている間だけ見られる（読み込み直すと消える）
export async function savePhoto(id: string, blobs: { full: Blob, thumb?: Blob }): Promise<void> {
  const entries: [string, Blob][] = [[`${id}/full`, blobs.full]]
  if (blobs.thumb) entries.push([`${id}/thumb`, blobs.thumb])
  try {
    await backend.put(entries)
  } catch (error) {
    if (isQuotaError(error)) throw new StorageFullError()
    console.warn('写真をブラウザに保存できませんでした。開いている間だけ表示します', error)
  }
  for (const [key, blob] of entries) objectUrls.set(key, URL.createObjectURL(blob))
}

export async function deletePhotos(ids: string[]): Promise<void> {
  const keys = ids.flatMap((id) => [`${id}/full`, `${id}/thumb`])
  for (const key of keys) {
    const url = objectUrls.get(key)
    if (url) URL.revokeObjectURL(url)
    objectUrls.delete(key)
  }
  await backend.remove(keys).catch(() => {})
}

// 画面を出す前に、保存してある写真の表示用の URL を用意する
export async function loadSavedPhotos(): Promise<void> {
  try {
    for (const [key, blob] of await backend.getAll()) {
      if (!objectUrls.has(key)) objectUrls.set(key, URL.createObjectURL(blob))
    }
  } catch (error) {
    console.warn('保存した写真を読み込めませんでした', error)
  }
}

export async function clearPhotos(): Promise<void> {
  for (const url of objectUrls.values()) URL.revokeObjectURL(url)
  objectUrls.clear()
  await backend.clear()
}
