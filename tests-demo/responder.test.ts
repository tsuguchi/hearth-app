import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { api } from '../src/demo/api'
import { doc, getFirestore, serverBatch, setDoc, serverTimestamp, type Timestamp } from '../src/demo/firebase/firestore'
import { demoDevice } from '../src/demo/messages/demoDevice'
import { sendMessage } from '../src/demo/messages/messaging'
import { memoryPhotoBackend, usePhotoBackend } from '../src/demo/photoStore'
import { COMMENT_THANKS, MESSAGE_REPLIES, POST_COMMENTS, processDue, setResponderRandom, startResponder, stopResponder } from '../src/demo/responder'
import { docPaths, readDoc, restoreSeed, STORAGE_KEY } from '../src/demo/store'
// 本番の画面が使う書き込み（Firebase は見本用に差し替わる。vitest.demo.config.ts）
import { addComment, follow, unfollow } from '../src/social/actions'

const db = getFirestore()
const MINUTE = 60_000

// 架空の利用者の書き込みが、置き場に入り終わるまで待つ
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const planned = () => docPaths().filter((path) => path.startsWith('demoResponses/')).map((path) => readDoc(path)!)
const paths = (pattern: RegExp) => docPaths().filter((path) => pattern.test(path))

async function postPhoto(caption: string): Promise<string> {
  const form = new FormData()
  form.set('kind', 'post')
  form.set('width', '800')
  form.set('height', '600')
  form.set('full', new Blob([new Uint8Array(100)]), 'full.jpg')
  form.set('thumb', new Blob([new Uint8Array(50)]), 'thumb.jpg')
  const { id: photoId } = await api<{ id: string }>('/api/photos', { method: 'POST', body: form })
  const { id } = await api<{ id: string }>('/api/posts', { method: 'POST', body: JSON.stringify({ caption, photos: [{ id: photoId, alt: '' }] }) })
  await settle()
  return id
}

beforeEach(() => {
  stopResponder()
  restoreSeed()
  usePhotoBackend(memoryPhotoBackend())
  setResponderRandom(() => 0)
  startResponder()
})

afterAll(() => {
  stopResponder()
})

describe('ゲストの投稿への反応', () => {
  it('少しあと（4〜8 秒後）に、フォロワーのいいねが届き、通知も出る', async () => {
    const start = Date.now()
    const postId = await postPhoto('今日の空')
    const first = planned().find((plan) => plan.kind === 'like')!
    expect(first.dueAt).toBeGreaterThanOrEqual(start + 4000)
    expect(first.dueAt).toBeLessThanOrEqual(Date.now() + 8000)

    // 時刻が来るまでは何も起きない
    await processDue(Date.now())
    expect(paths(new RegExp(`^posts/${postId}/likes/`))).toHaveLength(0)

    await processDue(Date.now() + MINUTE)
    const likers = paths(new RegExp(`^posts/${postId}/likes/`)).map((path) => path.split('/').at(-1))
    expect(likers.length).toBeGreaterThanOrEqual(1)
    for (const uid of likers) {
      expect(['natsu', 'haru', 'aki']).toContain(uid)
      expect(readDoc(`users/guest/notifications/like_${postId}_${uid}`)).toMatchObject({ type: 'like', actor: uid, postId })
    }
    const comments = paths(new RegExp(`^posts/${postId}/comments/`)).map((path) => readDoc(path)!)
    expect(comments).toHaveLength(1)
    expect(POST_COMMENTS).toContain(comments[0].text)
    expect(planned()).toHaveLength(0)
  })

  it('毎回ではない：乱数しだいで、いいね 1 件だけのこともある', async () => {
    setResponderRandom(() => 0.99)
    const postId = await postPhoto('今日の海')
    await processDue(Date.now() + MINUTE)
    expect(paths(new RegExp(`^posts/${postId}/likes/`))).toHaveLength(1)
    expect(paths(new RegExp(`^posts/${postId}/comments/`))).toHaveLength(0)
  })

  it('予定は置き場に保存されるので、読み込み直しても届く。最初の状態に戻すと消える', async () => {
    await postPhoto('保存の確かめ')
    const saved = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY)!) as { docs: Record<string, unknown> }
    expect(Object.keys(saved.docs).some((path) => path.startsWith('demoResponses/'))).toBe(true)
    restoreSeed()
    expect(planned()).toHaveLength(0)
  })

  it('ブロックした人からは届かない', async () => {
    const postId = await postPhoto('ブロックの確かめ')
    const actors = [...new Set(planned().map((plan) => plan.actor as string))]
    for (const uid of actors) await setDoc(doc(db, 'users', 'guest', 'blocks', uid), { createdAt: serverTimestamp() })
    await processDue(Date.now() + MINUTE)
    expect(paths(new RegExp(`^posts/${postId}/(likes|comments)/`))).toHaveLength(0)
    expect(planned()).toHaveLength(0)
  })

  it('ほかのタブが作った予定は、そのタブが行わなかったときだけ、少し遅れて行う', async () => {
    const dueAt = Date.now() + 5000
    await serverBatch().set(doc(db, 'demoResponses', 'from-other-tab'), { kind: 'like', actor: 'fuyu', postId: 'post-dusk-clouds', dueAt, tab: 'other-tab' }).commit()
    await processDue(dueAt + 1000)
    expect(readDoc('posts/post-dusk-clouds/likes/fuyu')).toBeUndefined()
    await processDue(dueAt + 6000)
    expect(readDoc('posts/post-dusk-clouds/likes/fuyu')).toBeDefined()
    expect(readDoc('users/guest/notifications/like_post-dusk-clouds_fuyu')).toMatchObject({ type: 'like', actor: 'fuyu' })
    expect(planned()).toHaveLength(0)
  })

  it('消した投稿には届かない', async () => {
    const postId = await postPhoto('消す投稿')
    await api(`/api/posts/${postId}`, { method: 'DELETE' })
    await processDue(Date.now() + MINUTE)
    expect(paths(new RegExp(`^posts/${postId}`))).toHaveLength(0)
    expect(paths(new RegExp(`^users/guest/notifications/.*${postId}`))).toHaveLength(0)
  })
})

describe('メッセージへの返事', () => {
  const conversation = () => readDoc('conversations/guest_natsu')!
  const fromNatsu = () => paths(/^conversations\/guest_natsu\/messages\//).map((path) => readDoc(path)!).filter((message) => message.sender === 'natsu')

  it('5〜9 秒後に相手から短い返事が届き、読んでいない印が付く', async () => {
    const before = fromNatsu().length
    await sendMessage('guest', demoDevice('guest'), 'natsu', 'こんにちは！', [], () => {})
    await settle()
    const plan = planned()[0]
    expect(plan).toMatchObject({ kind: 'reply', actor: 'natsu', conversationId: 'guest_natsu' })
    expect(plan.dueAt as number).toBeGreaterThanOrEqual(Date.now() + 4000)

    await processDue(Date.now() + MINUTE)
    const replies = fromNatsu()
    expect(replies).toHaveLength(before + 1)
    expect(MESSAGE_REPLIES).toContain(replies.at(-1)!.text)
    const { lastMessageAt, lastReadAt } = conversation() as { lastMessageAt: Timestamp, lastReadAt: Record<string, Timestamp> }
    expect(lastMessageAt.toMillis()).toBeGreaterThan(lastReadAt.guest.toMillis() - 1)
    expect(lastReadAt.natsu.toMillis()).toBe(lastMessageAt.toMillis())
  })

  it('続けて送っても、返事は 1 分に 1 回まで', async () => {
    const before = fromNatsu().length
    await sendMessage('guest', demoDevice('guest'), 'natsu', '1 通目', [], () => {})
    await sendMessage('guest', demoDevice('guest'), 'natsu', '2 通目', [], () => {})
    await settle()
    await processDue(Date.now() + MINUTE)
    await sendMessage('guest', demoDevice('guest'), 'natsu', '3 通目', [], () => {})
    await settle()
    await processDue(Date.now() + MINUTE)
    expect(fromNatsu()).toHaveLength(before + 1)
  })

  it('新しく始めたやり取りにも返事が届く', async () => {
    await sendMessage('guest', demoDevice('guest'), 'fuyu', 'はじめまして', [], () => {})
    await settle()
    await processDue(Date.now() + MINUTE)
    const messages = paths(/^conversations\/fuyu_guest\/messages\//).map((path) => readDoc(path)!)
    expect(messages.map((message) => message.sender).sort()).toEqual(['fuyu', 'guest'])
  })
})

describe('フォローとコメントへの反応', () => {
  it('フォローを返していない人をフォローすると、フォローが返ってくる', async () => {
    await follow('guest', 'fuyu')
    await settle()
    await processDue(Date.now() + MINUTE)
    expect(readDoc('follows/fuyu_guest')).toMatchObject({ follower: 'fuyu', followee: 'guest' })
    expect(readDoc('users/guest/notifications/follow_fuyu')).toMatchObject({ type: 'follow', actor: 'fuyu' })
  })

  it('もうフォローし合っている人なら、何も起きない', async () => {
    await unfollow('guest', 'natsu')
    await follow('guest', 'natsu')
    await settle()
    expect(planned()).toHaveLength(0)
  })

  it('ほかの人の投稿にコメントすると、ときどき投稿した人からお礼のコメントが届く', async () => {
    const byNatsu = () => paths(/^posts\/post-sunset-sea\/comments\//).map((path) => readDoc(path)!).filter((comment) => comment.author === 'natsu')
    const before = byNatsu().length
    await addComment('guest', 'post-sunset-sea', 'natsu', 'すてきです')
    await settle()
    await processDue(Date.now() + MINUTE)
    const thanks = byNatsu().filter((comment) => COMMENT_THANKS.includes(comment.text as string))
    expect(byNatsu()).toHaveLength(before + 1)
    expect(thanks).toHaveLength(1)

    setResponderRandom(() => 0.99)
    await addComment('guest', 'post-flower-field', 'aki', 'きれい')
    await settle()
    expect(planned()).toHaveLength(0)
  })
})
