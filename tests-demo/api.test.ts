import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { api, ApiError, UNAVAILABLE_CODE } from '../src/demo/api'
import { getDocs, collection, getFirestore } from '../src/demo/firebase/firestore'
import { subscribeNotice, UNAVAILABLE_MESSAGE } from '../src/demo/notice'
import { memoryPhotoBackend, photoUrl, type PhotoBackend, usePhotoBackend } from '../src/demo/photoStore'
import { readDoc, restoreSeed } from '../src/demo/store'

const db = getFirestore()

function photoForm(fields: Record<string, string> = {}): FormData {
  const form = new FormData()
  form.set('kind', 'post')
  form.set('width', '800')
  form.set('height', '600')
  form.set('full', new Blob([new Uint8Array(2000)], { type: 'image/jpeg' }), 'full.jpg')
  form.set('thumb', new Blob([new Uint8Array(500)], { type: 'image/jpeg' }), 'thumb.jpg')
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  return form
}

async function uploadPhoto(): Promise<string> {
  const result = await api<{ id: string }>('/api/photos', { method: 'POST', body: photoForm() })
  return result.id
}

const photoCount = () => readDoc('userPrivate/guest')?.photoCount

let notices: string[] = []
let stopNotices = () => {}

beforeEach(() => {
  usePhotoBackend(memoryPhotoBackend())
  notices = []
  stopNotices = subscribeNotice((message) => notices.push(message))
})

afterEach(() => {
  stopNotices()
  restoreSeed()
})

describe('写真と投稿', () => {
  it('写真を受け取ってブラウザに置き、投稿を作るとタグも付く', async () => {
    const before = photoCount() as number
    const id = await uploadPhoto()
    expect(photoCount()).toBe(before + 1)
    expect(photoUrl(id, 'thumb')).toMatch(/^blob:/)
    expect(readDoc(`photos/${id}`)).toMatchObject({ owner: 'guest', kind: 'post', parentId: null, width: 800, height: 600 })

    const { id: postId } = await api<{ id: string }>('/api/posts', { method: 'POST', body: JSON.stringify({ caption: ' 散歩の写真 #夕焼け #ＳＫＹ ', photos: [{ id, alt: '夕方の空' }] }) })
    expect(readDoc(`posts/${postId}`)).toMatchObject({
      author: 'guest', caption: '散歩の写真 #夕焼け #ＳＫＹ', tags: ['夕焼け', 'sky'], hidden: false,
      photos: [{ id, width: 800, height: 600, alt: '夕方の空' }],
    })
    expect(readDoc(`photos/${id}`)?.parentId).toBe(postId)
  })

  it('使い終わった写真や、ほかの人の写真では投稿を作れない', async () => {
    const id = await uploadPhoto()
    await api('/api/posts', { method: 'POST', body: JSON.stringify({ caption: '', photos: [{ id, alt: '' }] }) })
    await expect(api('/api/posts', { method: 'POST', body: JSON.stringify({ caption: '', photos: [{ id, alt: '' }] }) }))
      .rejects.toMatchObject({ status: 400, code: 'invalid_photos' })
    await expect(api('/api/posts', { method: 'POST', body: JSON.stringify({ caption: '', photos: [{ id: 'sunset-sea', alt: '' }] }) }))
      .rejects.toMatchObject({ status: 400, code: 'invalid_photos' })
  })

  it('ブラウザに保存できる量を超えたら 507 storage_full を返し、何も残さない', async () => {
    const full: PhotoBackend = {
      ...memoryPhotoBackend(),
      put: async () => {
        throw new DOMException('保存できる量を超えました', 'QuotaExceededError')
      },
    }
    usePhotoBackend(full)
    const before = photoCount()
    const error = await api('/api/photos', { method: 'POST', body: photoForm() }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 507, code: 'storage_full' })
    expect(photoCount()).toBe(before)
    const photos = await getDocs(collection(db, 'photos'))
    expect(photos.docs.every((item) => item.data()?.parentId !== null)).toBe(true)
  })

  it('ほかの理由で保存できないときは、開いている間だけ表示する', async () => {
    usePhotoBackend({
      ...memoryPhotoBackend(),
      put: async () => {
        throw new DOMException('使えません', 'InvalidStateError')
      },
    })
    const id = await uploadPhoto()
    expect(photoUrl(id, 'full')).toMatch(/^blob:/)
  })

  it('写真の大きさの決まりは本番と同じ', async () => {
    await expect(api('/api/photos', { method: 'POST', body: photoForm({ width: '5000' }) })).rejects.toMatchObject({ status: 400, code: 'invalid_input' })
    await expect(api('/api/photos', { method: 'POST', body: photoForm({ kind: 'icon' }) })).rejects.toMatchObject({ status: 400, code: 'invalid_input' })
  })

  it('自分の投稿を消すと、いいね・コメント・写真も消える。ほかの人の投稿は消せない', async () => {
    const before = photoCount() as number
    const id = await uploadPhoto()
    const { id: postId } = await api<{ id: string }>('/api/posts', { method: 'POST', body: JSON.stringify({ caption: 'テスト', photos: [{ id, alt: '' }] }) })
    await api(`/api/posts/${postId}`, { method: 'DELETE' })
    expect(readDoc(`posts/${postId}`)).toBeUndefined()
    expect(readDoc(`photos/${id}`)).toBeUndefined()
    expect(photoCount()).toBe(before)
    expect(photoUrl(id, 'full')).toMatch(/^data:image\/svg\+xml/)

    // 見本のゲストの投稿（いいねとコメントつき）
    expect(readDoc('posts/post-dusk-clouds/likes/natsu')).toBeDefined()
    await api('/api/posts/post-dusk-clouds', { method: 'DELETE' })
    expect(readDoc('posts/post-dusk-clouds')).toBeUndefined()
    expect(readDoc('posts/post-dusk-clouds/likes/natsu')).toBeUndefined()
    expect((await getDocs(collection(db, 'posts', 'post-dusk-clouds', 'comments'))).docs).toHaveLength(0)
    // 見本の写真（書き出しに含めた絵）は、ほかで使っていても見えたまま
    expect(photoUrl('dusk-clouds', 'full')).not.toMatch(/^data:/)

    await expect(api('/api/posts/post-sunset-sea', { method: 'DELETE' })).rejects.toMatchObject({ status: 403, code: 'forbidden' })
  })
})

describe('招待', () => {
  it('一覧は見本の記録を出し、新しい招待は作れない（見本版では使えません）', async () => {
    const list = await api<{ invites: { id: string, status: string }[], canInvite: boolean }>('/api/invites')
    expect(list.invites.map((invite) => invite.status)).toEqual(['open', 'expired', 'used'])
    await expect(api('/api/invites', { method: 'POST' })).rejects.toMatchObject({ status: 403, code: UNAVAILABLE_CODE })
  })

  it('使われる前の招待は取り消せる。使われた招待は取り消せない', async () => {
    const list = await api<{ invites: { id: string, status: string }[] }>('/api/invites')
    const open = list.invites.find((invite) => invite.status === 'open')!
    const used = list.invites.find((invite) => invite.status === 'used')!
    await api(`/api/invites/${open.id}`, { method: 'DELETE' })
    const after = await api<{ invites: { id: string, status: string }[] }>('/api/invites')
    expect(after.invites.find((invite) => invite.id === open.id)?.status).toBe('revoked')
    await expect(api(`/api/invites/${used.id}`, { method: 'DELETE' })).rejects.toMatchObject({ status: 409, code: 'not_open' })
  })
})

describe('見本版では使えない操作', () => {
  it('アカウントの削除は、知らせを出して失敗を返す', async () => {
    await expect(api('/api/account', { method: 'DELETE' })).rejects.toMatchObject({ status: 403, code: UNAVAILABLE_CODE })
    expect(notices).toEqual([UNAVAILABLE_MESSAGE])
    expect(readDoc('users/guest')).toBeDefined()
  })

  it('運営者の操作はできない', async () => {
    await expect(api('/api/admin/users/natsu/suspend', { method: 'POST' })).rejects.toMatchObject({ status: 403, code: 'forbidden' })
  })
})
