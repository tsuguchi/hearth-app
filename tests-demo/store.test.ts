import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MemoryStorage } from './setup'

// 見本のデータを入れる時刻を決めておく（最初の状態に戻したときと比べるため）
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-16T09:00:00Z'))
})

const { STORAGE_KEY, docPaths, readDoc, restoreSeed, writeDocs } = await import('../src/demo/store')
const { encodeValue } = await import('../src/demo/values')
const { STORAGE_FULL_MESSAGE, subscribeNotice } = await import('../src/demo/notice')
const { clearDemoData } = await import('../src/demo/reset')
const { memoryPhotoBackend, photoUrl, savePhoto, usePhotoBackend } = await import('../src/demo/photoStore')

const local = globalThis.localStorage as MemoryStorage
const session = globalThis.sessionStorage as MemoryStorage

function snapshot(): Record<string, unknown> {
  return Object.fromEntries(docPaths().sort().map((path) => [path, encodeValue(readDoc(path))]))
}

function saved(): { v: number, docs: Record<string, unknown> } {
  return JSON.parse(local.getItem(STORAGE_KEY)!)
}

const initial = snapshot()

afterEach(() => {
  local.full = false
  restoreSeed()
})

describe('見本の置き場', () => {
  it('はじめて開いたとき、見本のデータを入れて localStorage に保存する', () => {
    expect(docPaths().length).toBeGreaterThan(100)
    expect(saved().v).toBe(1)
    expect(Object.keys(saved().docs).sort()).toEqual(Object.keys(initial))
  })

  it('書き込んだ内容は保存され、読み込み直しても残る', async () => {
    writeDocs(new Map([['posts/new-one', { author: 'guest', caption: '新しい投稿' }], ['posts/post-sunset-sea', null]]))
    expect(saved().docs['posts/new-one']).toEqual({ author: 'guest', caption: '新しい投稿' })
    expect(saved().docs['posts/post-sunset-sea']).toBeUndefined()

    vi.resetModules()
    const reloaded = await import('../src/demo/store')
    expect(reloaded.readDoc('posts/new-one')).toEqual({ author: 'guest', caption: '新しい投稿' })
    expect(reloaded.readDoc('posts/post-sunset-sea')).toBeUndefined()
  })

  it('最初の状態に戻すと、見本のデータだけの状態になる', () => {
    writeDocs(new Map([['posts/new-one', { author: 'guest' }], ['users/natsu', null]]))
    restoreSeed()
    expect(snapshot()).toEqual(initial)
    expect(Object.keys(saved().docs).sort()).toEqual(Object.keys(initial))
  })

  it('保存できる量を超えても止まらず、知らせは 1 回だけ出す', () => {
    const notices: string[] = []
    const stop = subscribeNotice((message) => notices.push(message))
    local.full = true
    expect(writeDocs(new Map([['posts/a', { author: 'guest' }]]))).toBe(false)
    expect(writeDocs(new Map([['posts/b', { author: 'guest' }]]))).toBe(false)
    // 画面の中（メモリ）では書き込んだ状態のまま続ける
    expect(readDoc('posts/b')).toEqual({ author: 'guest' })
    expect(notices).toEqual([STORAGE_FULL_MESSAGE])
    local.full = false
    expect(writeDocs(new Map([['posts/c', { author: 'guest' }]]))).toBe(true)
    expect(saved().docs['posts/c']).toBeTruthy()
    stop()
  })
})

describe('［最初の状態に戻す］', () => {
  it('置き場・写真・画面の設定（hearth.〜）を消し、ほかのサイトの値は残す。読み込み直すと見本の状態で始まる', async () => {
    usePhotoBackend(memoryPhotoBackend())
    await savePhoto('guest-photo', { full: new Blob(['full']), thumb: new Blob(['thumb']) })
    expect(photoUrl('guest-photo', 'thumb')).toMatch(/^blob:/)
    writeDocs(new Map([['posts/new-one', { author: 'guest' }]]))
    local.setItem('hearth.timeline', 'following')
    local.setItem('other-app', 'keep')
    session.setItem('hearth.accountDeleted', '1')

    await clearDemoData()
    expect(local.getItem(STORAGE_KEY)).toBeNull()
    expect(local.getItem('hearth.timeline')).toBeNull()
    expect(session.getItem('hearth.accountDeleted')).toBeNull()
    expect(local.getItem('other-app')).toBe('keep')
    expect(photoUrl('guest-photo', 'thumb')).toMatch(/^data:image\/svg\+xml/)

    // 読み込み直すまでの間に書き込みがあっても、保存しない（読み込み直したときに元に戻らないように）
    writeDocs(new Map([['posts/late', { author: 'guest' }]]))
    expect(local.getItem(STORAGE_KEY)).toBeNull()

    vi.resetModules()
    const reloaded = await import('../src/demo/store')
    expect(reloaded.readDoc('posts/new-one')).toBeUndefined()
    expect(reloaded.readDoc('posts/late')).toBeUndefined()
    expect(reloaded.docPaths().sort()).toEqual(Object.keys(initial))
  })
})
