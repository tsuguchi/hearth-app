import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addDoc, collection, deleteDoc, doc, getCountFromServer, getDocs, getFirestore, limit, onSnapshot, orderBy, query, serverTimestamp,
  type QuerySnapshot, Timestamp, UnavailableWriteError, updateDoc, where, writeBatch,
} from '../src/demo/firebase/firestore'
import { subscribeNotice, UNAVAILABLE_MESSAGE } from '../src/demo/notice'
import { readDoc, restoreSeed } from '../src/demo/store'
import { extractTags } from '../src/demo/tags'
// 本番の画面が使う書き込み（Firebase は見本用に差し替わる。vitest.demo.config.ts）
import { addComment, follow, like } from '../src/social/actions'

const db = getFirestore()

afterEach(() => {
  restoreSeed()
})

describe('見本の Firestore（読み出し）', () => {
  it('タイムラインと同じ条件で、新しい順に読める', async () => {
    const snapshot = await getDocs(query(collection(db, 'posts'), where('hidden', '==', false), orderBy('createdAt', 'desc'), limit(3)))
    expect(snapshot.size).toBe(3)
    const times = snapshot.docs.map((item) => (item.data()!.createdAt as Timestamp).toMillis())
    expect([...times].sort((a, b) => b - a)).toEqual(times)
    expect(snapshot.docs[0].id).toBe('post-sunset-sea')
  })

  it('数を数えられ、購読すると書き込みのたびに新しい結果が届く', async () => {
    const likes = collection(db, 'posts', 'post-sunset-sea', 'likes')
    expect((await getCountFromServer(likes)).data().count).toBe(3)
    const seen: number[] = []
    const stop = onSnapshot(likes, (snapshot: QuerySnapshot) => seen.push(snapshot.size))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await like('guest', 'post-sunset-sea', 'natsu')
    await new Promise((resolve) => setTimeout(resolve, 0))
    stop()
    expect(seen).toEqual([3, 4])
  })
})

describe('見本の Firestore（画面からの書き込み）', () => {
  it('本番の画面と同じ書き込みで、いいね・フォロー・コメントと相手への通知ができる', async () => {
    await like('guest', 'post-sunset-sea', 'natsu')
    expect(readDoc('posts/post-sunset-sea/likes/guest')?.createdAt).toBeInstanceOf(Timestamp)
    expect(readDoc('users/natsu/notifications/like_post-sunset-sea_guest')).toMatchObject({ type: 'like', actor: 'guest', postId: 'post-sunset-sea' })
    await follow('guest', 'fuyu')
    expect(readDoc('follows/guest_fuyu')).toMatchObject({ follower: 'guest', followee: 'fuyu' })
    await addComment('guest', 'post-sunset-sea', 'natsu', 'すてきです')
    const comments = await getDocs(query(collection(db, 'posts', 'post-sunset-sea', 'comments'), where('author', '==', 'guest')))
    expect(comments.docs.map((item) => item.data()!.text)).toEqual(['すてきです'])
  })

  it('項目の道筋（lastReadAt.guest）で更新できる', async () => {
    await updateDoc(doc(db, 'conversations', 'guest_natsu'), { 'lastReadAt.guest': serverTimestamp() })
    const lastReadAt = readDoc('conversations/guest_natsu')!.lastReadAt as Record<string, Timestamp>
    expect(Object.keys(lastReadAt).sort()).toEqual(['guest', 'natsu'])
    expect(Date.now() - lastReadAt.guest.toMillis()).toBeLessThan(5000)
  })

  it('通報は送らずに失敗を返す（画面は見本版の文を出す）', async () => {
    await expect(addDoc(collection(db, 'reports'), { reporter: 'guest' })).rejects.toBeInstanceOf(UnavailableWriteError)
    expect((await getDocs(collection(db, 'reports'))).size).toBe(0)
  })

  it('端末を外すと「見本版では使えません」と知らせ、何も変えない', async () => {
    const notices: string[] = []
    const stop = subscribeNotice((message) => notices.push(message))
    await deleteDoc(doc(db, 'users', 'guest', 'devices', 'demo-phone'))
    stop()
    expect(notices).toEqual([UNAVAILABLE_MESSAGE])
    expect(readDoc('users/guest/devices/demo-phone')).toBeDefined()
  })

  it('投稿の本体・写真の記録・招待は、画面からは書けない（本番では Workers だけが書く）', async () => {
    const batch = writeBatch(db).set(doc(db, 'posts', 'x'), { author: 'guest' })
    await expect(batch.commit()).rejects.toBeInstanceOf(UnavailableWriteError)
    await expect(updateDoc(doc(db, 'invites', '0'.repeat(64)), { revokedAt: null })).rejects.toBeInstanceOf(UnavailableWriteError)
    expect(readDoc('posts/x')).toBeUndefined()
  })

  it('まとめた書き込みは、途中で失敗したらどれも反映しない', async () => {
    const batch = writeBatch(db)
      .set(doc(db, 'posts', 'post-sunset-sea', 'likes', 'guest'), { createdAt: serverTimestamp() })
      .update(doc(db, 'users', 'nobody'), { bio: '' })
    await expect(batch.commit()).rejects.toThrow()
    expect(readDoc('posts/post-sunset-sea/likes/guest')).toBeUndefined()
  })
})

describe('タグ', () => {
  it('本番の Workers（worker/posts.ts）と同じ決まりで取り出す', () => {
    const body = (source: string) => source.match(/export function extractTags[\s\S]*?\n}\n/)?.[0]
    const constants = (source: string) => source.match(/^const (MAX_TAGS|TAG_MAX) = \d+$/gm)
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const worker = read('../worker/posts.ts')
    const demo = read('../src/demo/tags.ts')
    expect(body(demo)).toBeTruthy()
    expect(body(demo)).toBe(body(worker))
    expect(constants(demo)).toEqual(constants(worker))
    expect(extractTags('#夕焼け、#ＳＫＹ！ #sky #a#b')).toEqual(['夕焼け', 'sky', 'a', 'b'])
  })
})
