import { readdirSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEMO_UID } from '../src/demo/policy'
import { createSeed, GUEST_PROFILE, PEOPLE, SEED_PHOTOS, SEED_POSTS } from '../src/demo/seed'
import { Timestamp, type DocData } from '../src/demo/values'

const PHOTO_DIR = new URL('../src/demo/photos/', import.meta.url)
const DAY_MS = 24 * 60 * 60 * 1000

// 文書の中の日時を、出てくる順にすべて集める
function timestampsIn(value: unknown): Timestamp[] {
  if (value instanceof Timestamp) return [value]
  if (Array.isArray(value)) return value.flatMap(timestampsIn)
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(timestampsIn)
  return []
}

// JPEG の幅と高さ（SOF の区切りから読む）
function jpegSize(bytes: Uint8Array): { width: number, height: number } {
  let offset = 2
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) throw new Error('JPEG の区切りが見つかりません')
    const marker = bytes[offset + 1]
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3]
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[offset + 5] << 8) | bytes[offset + 6], width: (bytes[offset + 7] << 8) | bytes[offset + 8] }
    }
    offset += 2 + length
  }
  throw new Error('JPEG の大きさが見つかりません')
}

describe('見本のデータの日時', () => {
  const first = new Date('2026-12-16T09:00:00Z')
  const later = new Date('2027-04-02T21:34:56Z')
  const seedA = createSeed(first)
  const seedB = createSeed(later)

  it('開いた時刻を基準にした「〇分前」で決まり、いつ開いても同じ並びになる', () => {
    expect(Object.keys(seedB)).toEqual(Object.keys(seedA))
    for (const path of Object.keys(seedA)) {
      const agoA = timestampsIn(seedA[path]).map((time) => first.getTime() - time.toMillis())
      const agoB = timestampsIn(seedB[path]).map((time) => later.getTime() - time.toMillis())
      expect(agoB, path).toEqual(agoA)
    }
  })

  it('先の日時は、まだ使える招待の期限だけ', () => {
    const future = Object.entries(seedA).flatMap(([path, data]) =>
      Object.entries(data).filter(([, value]) => value instanceof Timestamp && value.toMillis() > first.getTime()).map(([field]) => `${path}.${field}`))
    expect(future).toHaveLength(1)
    expect(future[0]).toMatch(/^invites\/[0-9a-f]{64}\.expiresAt$/)
  })

  it('いちばん新しい投稿は 1 時間ほど前、いちばん古い投稿も 1 か月以内', () => {
    const ages = Object.entries(seedA)
      .filter(([path]) => /^posts\/[^/]+$/.test(path))
      .map(([, data]) => first.getTime() - (data.createdAt as Timestamp).toMillis())
    expect(Math.min(...ages)).toBeLessThanOrEqual(2 * 60 * 60 * 1000)
    expect(Math.max(...ages)).toBeLessThanOrEqual(30 * DAY_MS)
  })
})

describe('見本のデータの中身', () => {
  const now = new Date()
  const seed = createSeed(now)
  const paths = Object.keys(seed)
  const uids = new Set([GUEST_PROFILE.uid, ...PEOPLE.map((person) => person.uid)])

  it('人は、ゲストと架空の 4 人だけ', () => {
    const users = paths.filter((path) => /^users\/[^/]+$/.test(path)).map((path) => seed[path].displayName)
    expect(users.sort()).toEqual(['あき', 'ゲスト', 'なつ', 'はる', 'ふゆ'].sort())
  })

  it('投稿・いいね・コメント・フォロー・通知は、いる人だけを指す', () => {
    const actors = paths.flatMap((path) => {
      const data: DocData = seed[path]
      if (/^posts\/[^/]+$/.test(path) || /\/comments\//.test(path)) return [data.author]
      if (/\/likes\//.test(path)) return [path.split('/').at(-1)]
      if (path.startsWith('follows/')) return [data.follower, data.followee]
      if (/\/notifications\//.test(path)) return [data.actor]
      return []
    })
    expect(actors.length).toBeGreaterThan(50)
    for (const actor of actors) expect(uids.has(actor as string), String(actor)).toBe(true)
  })

  it('どの画面にも見本がある（タイムライン・通知・メッセージ・招待・端末）', () => {
    const count = (pattern: RegExp) => paths.filter((path) => pattern.test(path)).length
    expect(count(/^posts\/[^/]+$/)).toBe(SEED_POSTS.length)
    expect(SEED_POSTS.some((post) => post.author === DEMO_UID)).toBe(true)
    expect(count(/^users\/guest\/notifications\//)).toBeGreaterThanOrEqual(5)
    expect(count(/^conversations\/[^/]+$/)).toBe(2)
    expect(count(/^conversations\/[^/]+\/messages\//)).toBeGreaterThanOrEqual(5)
    expect(count(/^invites\//)).toBe(3)
    expect(count(/^users\/guest\/devices\//)).toBe(2)
  })

  it('ゲストには、まだ読んでいない通知とメッセージがある', () => {
    const lastRead = (seed['userPrivate/guest'].lastReadNotificationsAt as Timestamp).toMillis()
    const unread = paths.filter((path) => path.startsWith('users/guest/notifications/') && (seed[path].createdAt as Timestamp).toMillis() > lastRead)
    expect(unread.length).toBeGreaterThan(0)
    const unreadConversations = paths
      .filter((path) => /^conversations\/[^/]+$/.test(path))
      .filter((path) => (seed[path].lastMessageAt as Timestamp).toMillis() > ((seed[path].lastReadAt as Record<string, Timestamp>)[DEMO_UID]).toMillis())
    expect(unreadConversations).toHaveLength(1)
  })

  it('ゲストの写真の枚数は、ゲストの投稿の写真の数と合う', () => {
    const photos = SEED_POSTS.filter((post) => post.author === DEMO_UID).flatMap((post) => post.photos)
    expect(seed['userPrivate/guest'].photoCount).toBe(photos.length)
  })
})

describe('見本の写真', () => {
  const files = readdirSync(PHOTO_DIR).filter((name) => name.endsWith('.jpg'))

  it('どの写真にも本体と縮小版があり、大きさが SEED_PHOTOS と合う', () => {
    expect(files.sort()).toEqual(Object.keys(SEED_PHOTOS).flatMap((id) => [`${id}.jpg`, `${id}-thumb.jpg`]).sort())
    for (const [id, { width, height }] of Object.entries(SEED_PHOTOS)) {
      expect(jpegSize(readFileSync(new URL(`${id}.jpg`, PHOTO_DIR))), id).toEqual({ width, height })
      const thumb = jpegSize(readFileSync(new URL(`${id}-thumb.jpg`, PHOTO_DIR)))
      expect(Math.max(thumb.width, thumb.height), id).toBe(480)
      expect(Math.abs(thumb.width / thumb.height - width / height), id).toBeLessThan(0.01)
    }
  })

  it('12〜20 枚で、合わせて 3 MB 以下', () => {
    expect(Object.keys(SEED_PHOTOS).length).toBeGreaterThanOrEqual(12)
    expect(Object.keys(SEED_PHOTOS).length).toBeLessThanOrEqual(20)
    const total = files.reduce((sum, name) => sum + statSync(new URL(name, PHOTO_DIR)).size, 0)
    expect(total).toBeLessThanOrEqual(3 * 1024 * 1024)
  })

  it('投稿とメッセージで使う写真は、どれも SEED_PHOTOS にある', () => {
    const seed = createSeed(new Date())
    const used = Object.entries(seed).flatMap(([path, data]) => {
      if (/^posts\/[^/]+$/.test(path) || /\/messages\//.test(path)) return (data.photos as { id: string }[]).map((photo) => photo.id)
      return []
    })
    expect(used.length).toBeGreaterThan(0)
    for (const id of used) expect(Object.hasOwn(SEED_PHOTOS, id), id).toBe(true)
  })
})
