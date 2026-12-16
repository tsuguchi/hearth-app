import { ALT_MAX, CAPTION_MAX, PHOTO_LIMIT, PHOTOS_PER_POST } from '../posts/types'
import { collection, doc, getDoc, getDocs, getFirestore, query, serverBatch, serverTimestamp, Timestamp, where } from './firebase/firestore'
import { notifyUnavailable } from './notice'
import { deletePhotos, isSeedPhoto, savePhoto, StorageFullError } from './photoStore'
import { DEMO_UID } from './policy'
import { extractTags } from './tags'

// 見本版で src/api.ts の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 本番では Cloudflare Workers（worker/）が受ける API を、ブラウザの中の置き場で同じように処理する。
// サーバーや本物の相手が要るもの（アカウントの削除・招待の作成・運営者の操作）は、見本版では使えない

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string) {
    super(`API: ${status} ${code}`)
    this.status = status
    this.code = code
  }
}

// 見本版では使えない操作のときの code。招待の画面は、見本版の文に差し替えて出す（vite.demo.config.ts の TEXT_SWAPS）
export const UNAVAILABLE_CODE = 'demo_unavailable'

const db = getFirestore()
const FULL_MAX_BYTES = 5 * 1024 * 1024
const THUMB_MAX_BYTES = 1024 * 1024
const MESSAGE_MAX_BYTES = 6 * 1024 * 1024
const MAX_SIDE = 4096

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  return await route(path, (init.method ?? 'GET').toUpperCase(), init.body) as T
}

async function route(path: string, method: string, body: BodyInit | null | undefined): Promise<unknown> {
  if (path === '/api/session' && method === 'POST') return { ok: true }
  if (path === '/api/photos' && method === 'POST') return uploadPhoto(asForm(body))
  if (path === '/api/posts' && method === 'POST') return createPost(asJson(body))
  const post = path.match(/^\/api\/posts\/([^/]+)$/)
  if (post && method === 'DELETE') return deletePost(post[1])
  if (path === '/api/message-photos' && method === 'POST') return uploadMessagePhoto(asForm(body))
  const message = path.match(/^\/api\/conversations\/([^/]+)\/messages\/([^/]+)$/)
  if (message && method === 'DELETE') return deleteMessage(message[1], message[2])
  if (path === '/api/account' && method === 'DELETE') {
    notifyUnavailable()
    throw new ApiError(403, UNAVAILABLE_CODE)
  }
  if (path === '/api/invites' && method === 'GET') return listInvites()
  // 招待のリンクは、ほかの人が登録するためのものなので作らない
  if (path === '/api/invites' && method === 'POST') throw new ApiError(403, UNAVAILABLE_CODE)
  const invite = path.match(/^\/api\/invites\/([^/]+)$/)
  if (invite && method === 'DELETE') return revokeInvite(invite[1])
  // ゲストは運営者ではない
  if (path.startsWith('/api/admin/')) throw new ApiError(403, 'forbidden')
  throw new ApiError(404, 'not_found')
}

function asForm(body: BodyInit | null | undefined): FormData {
  if (!(body instanceof FormData)) throw new ApiError(400, 'invalid_input')
  return body
}

function asJson(body: BodyInit | null | undefined): unknown {
  if (typeof body !== 'string') return null
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

function toInt(value: FormDataEntryValue | null): number {
  return typeof value === 'string' && /^\d{1,5}$/.test(value) ? Number(value) : 0
}

async function photoCount(): Promise<number> {
  return Number((await getDoc(doc(db, 'userPrivate', DEMO_UID))).data()?.photoCount ?? 0)
}

async function store(id: string, blobs: { full: Blob, thumb?: Blob }): Promise<void> {
  try {
    await savePhoto(id, blobs)
  } catch (error) {
    if (error instanceof StorageFullError) throw new ApiError(507, 'storage_full')
    throw error
  }
}

// 写真を受け取る（worker/photos.ts の uploadPhoto と同じ決まり）
async function uploadPhoto(form: FormData): Promise<{ ok: true, id: string, photoCount: number }> {
  const width = toInt(form.get('width'))
  const height = toInt(form.get('height'))
  const full = form.get('full')
  const thumb = form.get('thumb')
  if (form.get('kind') !== 'post') throw new ApiError(400, 'invalid_input')
  if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) throw new ApiError(400, 'invalid_input')
  if (!(full instanceof Blob) || !(thumb instanceof Blob)) throw new ApiError(400, 'invalid_input')
  if (full.size > FULL_MAX_BYTES || thumb.size > THUMB_MAX_BYTES) throw new ApiError(413, 'too_large')
  const count = await photoCount()
  if (count >= PHOTO_LIMIT) throw new ApiError(403, 'photo_limit')

  const id = crypto.randomUUID()
  await store(id, { full, thumb })
  await serverBatch()
    .update(doc(db, 'userPrivate', DEMO_UID), { photoCount: count + 1 })
    .set(doc(db, 'photos', id), { owner: DEMO_UID, kind: 'post', parentId: null, bytes: full.size + thumb.size, width, height, createdAt: serverTimestamp() })
    .commit()
  return { ok: true, id, photoCount: count + 1 }
}

// 投稿を作る（worker/posts.ts の createPost と同じ決まり）
async function createPost(body: unknown): Promise<{ ok: true, id: string }> {
  const { caption, photos } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  if (typeof caption !== 'string' || caption.length > CAPTION_MAX) throw new ApiError(400, 'invalid_input')
  if (!Array.isArray(photos) || photos.length < 1 || photos.length > PHOTOS_PER_POST) throw new ApiError(400, 'invalid_input')
  const input = photos.map((photo) => (typeof photo === 'object' && photo !== null ? photo : {}) as Record<string, unknown>)
  if (input.some((photo) => typeof photo.id !== 'string' || typeof photo.alt !== 'string' || photo.alt.length > ALT_MAX)) {
    throw new ApiError(400, 'invalid_input')
  }
  const ids = input.map((photo) => photo.id as string)
  if (new Set(ids).size !== ids.length) throw new ApiError(400, 'invalid_input')

  // 自分が送った、まだどこにも使っていない投稿用の写真だけを使える
  const records = await Promise.all(ids.map((id) => getDoc(doc(db, 'photos', id))))
  const usable = records.every((record) => {
    const data = record.data()
    return data && data.owner === DEMO_UID && data.kind === 'post' && data.parentId === null
  })
  if (!usable) throw new ApiError(400, 'invalid_photos')

  const id = crypto.randomUUID()
  const text = caption.trim()
  const batch = serverBatch().set(doc(db, 'posts', id), {
    author: DEMO_UID,
    caption: text,
    tags: extractTags(text),
    photos: input.map((photo, index) => ({
      id: photo.id,
      width: records[index].data()!.width,
      height: records[index].data()!.height,
      alt: (photo.alt as string).trim(),
    })),
    hidden: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  for (const photoId of ids) batch.update(doc(db, 'photos', photoId), { parentId: id })
  await batch.commit()
  return { ok: true, id }
}

// 投稿を消す（worker/posts.ts の deletePost と同じ。コメント・いいね・写真も一緒に消す）
async function deletePost(postId: string): Promise<{ ok: true }> {
  const post = (await getDoc(doc(db, 'posts', postId))).data()
  if (!post) throw new ApiError(404, 'not_found')
  if (post.author !== DEMO_UID) throw new ApiError(403, 'forbidden')
  const [comments, likes] = await Promise.all([
    getDocs(collection(db, 'posts', postId, 'comments')),
    getDocs(collection(db, 'posts', postId, 'likes')),
  ])
  const photoIds = (post.photos as { id: string }[]).map((photo) => photo.id)
  const batch = serverBatch().delete(doc(db, 'posts', postId))
  for (const id of photoIds) batch.delete(doc(db, 'photos', id))
  for (const item of [...comments.docs, ...likes.docs]) batch.delete(item.ref)
  batch.update(doc(db, 'userPrivate', DEMO_UID), { photoCount: Math.max(0, (await photoCount()) - photoIds.length) })
  await batch.commit()
  await deletePhotos(photoIds.filter((id) => !isSeedPhoto(id)))
  return { ok: true }
}

function membersOf(conversationId: string): string[] | null {
  const members = conversationId.split('_')
  return members.length === 2 && members.includes(DEMO_UID) ? members : null
}

// メッセージの写真を受け取る。見本版では暗号化しないので、縮めた写真をそのまま置く
async function uploadMessagePhoto(form: FormData): Promise<{ ok: true, id: string, photoCount: number }> {
  const conversationId = form.get('conversationId')
  const file = form.get('file')
  const thumb = form.get('thumb')
  if (typeof conversationId !== 'string' || !(file instanceof Blob) || file.size === 0) throw new ApiError(400, 'invalid_input')
  if (!membersOf(conversationId)) throw new ApiError(403, 'forbidden')
  if (file.size > MESSAGE_MAX_BYTES) throw new ApiError(413, 'too_large')
  const count = await photoCount()
  if (count >= PHOTO_LIMIT) throw new ApiError(403, 'photo_limit')

  const id = crypto.randomUUID()
  await store(id, { full: file, thumb: thumb instanceof Blob ? thumb : undefined })
  await serverBatch()
    .update(doc(db, 'userPrivate', DEMO_UID), { photoCount: count + 1 })
    .set(doc(db, 'photos', id), { owner: DEMO_UID, kind: 'message', parentId: conversationId, bytes: file.size, width: null, height: null, createdAt: serverTimestamp() })
    .commit()
  return { ok: true, id, photoCount: count + 1 }
}

// 送ったメッセージを取り消す（worker/messages.ts の deleteMessage と同じ。送った人だけ）
async function deleteMessage(conversationId: string, messageId: string): Promise<{ ok: true }> {
  if (!membersOf(conversationId)) throw new ApiError(404, 'not_found')
  const ref = doc(db, 'conversations', conversationId, 'messages', messageId)
  const message = (await getDoc(ref)).data()
  if (!message) throw new ApiError(404, 'not_found')
  if (message.sender !== DEMO_UID) throw new ApiError(403, 'forbidden')
  const photoIds = (Array.isArray(message.photos) ? message.photos as { id: unknown }[] : [])
    .map((photo) => photo.id)
    .filter((id): id is string => typeof id === 'string')
  const batch = serverBatch().delete(ref)
  for (const id of photoIds) batch.delete(doc(db, 'photos', id))
  if (photoIds.length > 0) batch.update(doc(db, 'userPrivate', DEMO_UID), { photoCount: Math.max(0, (await photoCount()) - photoIds.length) })
  await batch.commit()
  await deletePhotos(photoIds.filter((id) => !isSeedPhoto(id)))
  return { ok: true }
}

type InviteStatus = 'open' | 'used' | 'expired' | 'revoked'

function inviteStatus(fields: Record<string, unknown>, now: number): InviteStatus {
  if (fields.revokedAt) return 'revoked'
  if (fields.usedBy) return 'used'
  if (!(fields.expiresAt instanceof Timestamp) || fields.expiresAt.toMillis() <= now) return 'expired'
  return 'open'
}

const iso = (value: unknown) => (value instanceof Timestamp ? value.toDate().toISOString() : null)

// 自分の招待の一覧（worker/invites.ts の listMyInvites と同じ形）。見本の記録を出す
async function listInvites(): Promise<unknown> {
  const now = Date.now()
  const snapshot = await getDocs(query(collection(db, 'invites'), where('createdBy', '==', DEMO_UID)))
  const invites = snapshot.docs
    .map((item) => {
      const fields = item.data()!
      return {
        id: item.id,
        status: inviteStatus(fields, now),
        createdAt: iso(fields.createdAt),
        expiresAt: iso(fields.expiresAt),
        usedBy: typeof fields.usedBy === 'string' ? fields.usedBy : null,
        usedAt: iso(fields.usedAt),
      }
    })
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
  return { ok: true, invites, canInvite: true, reason: null }
}

// 使われる前の招待を取り消す（worker/invites.ts の revokeInvite と同じ）。自分の記録の中だけで済むので、見本版でも使える
async function revokeInvite(id: string): Promise<{ ok: true }> {
  const ref = doc(db, 'invites', id)
  const invite = (await getDoc(ref)).data()
  if (!invite) throw new ApiError(404, 'not_found')
  if (invite.createdBy !== DEMO_UID) throw new ApiError(403, 'forbidden')
  if (inviteStatus(invite, Date.now()) !== 'open') throw new ApiError(409, 'not_open')
  await serverBatch().update(ref, { revokedAt: serverTimestamp() }).commit()
  return { ok: true }
}
