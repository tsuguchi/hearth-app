import type { EncryptedMessage, MessageContext } from '../../messages/crypto'
import type { DeviceRecord } from '../../messages/DeviceProvider'
import type { StoredDevice } from '../../messages/deviceStore'
import { processImage } from '../../photos/processImage'
import { api } from '../api'
import { collection, doc, getDoc, getDocs, getFirestore, serverTimestamp, writeBatch } from '../firebase/firestore'
import { notify, STORAGE_FULL_MESSAGE } from '../notice'
import { photoUrl } from '../photoStore'
import { conversationIdFor, plainMessage } from '../seed'
import { DEMO_KEY } from './demoDevice'

// 見本版で src/messages/messaging.ts の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 見本版ではメッセージを暗号化せず、このブラウザの置き場に文のまま入れる（どこにも送らない）。
// 画面（ConversationPage・MessageBubble）は本番のものをそのまま使うので、呼び方と返す形は本番と同じにする

export const MESSAGE_TEXT_MAX = 1000 // F-60
export const MESSAGE_PHOTOS_MAX = 4 // F-60

const db = getFirestore()

export async function listDevices(uid: string): Promise<DeviceRecord[]> {
  const snapshot = await getDocs(collection(db, 'users', uid, 'devices'))
  return snapshot.docs.map((document) => ({ deviceId: document.id, ...document.data() }) as DeviceRecord)
}

// メッセージを送る（見本版では、このブラウザの置き場に入れるだけ）
export async function sendMessage(me: string, _device: StoredDevice, other: string, text: string, files: File[], onProgress: (message: string) => void): Promise<void> {
  const conversationId = conversationIdFor(me, other)
  const conversationRef = doc(db, 'conversations', conversationId)
  const messageRef = doc(collection(conversationRef, 'messages'))
  const existing = await getDoc(conversationRef)

  const photos: { id: string, iv: string }[] = []
  for (const [index, file] of files.entries()) {
    onProgress(`写真を準備しています（${index + 1} / ${files.length}）…`)
    const processed = await processImage(file)
    const form = new FormData()
    form.set('conversationId', conversationId)
    form.set('file', processed.full, 'photo.jpg')
    form.set('thumb', processed.thumb, 'thumb.jpg')
    try {
      const uploaded = await api<{ id: string }>('/api/message-photos', { method: 'POST', body: form })
      photos.push({ id: uploaded.id, iv: '' })
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'storage_full') notify(STORAGE_FULL_MESSAGE)
      throw error
    }
  }

  onProgress('送っています…')
  const batch = writeBatch(db)
  if (existing.exists()) {
    batch.update(conversationRef, { lastMessageAt: serverTimestamp(), [`lastReadAt.${me}`]: serverTimestamp() })
  } else {
    batch.set(conversationRef, {
      members: [me, other].sort(),
      createdAt: serverTimestamp(),
      lastMessageAt: serverTimestamp(),
      lastReadAt: { [me]: serverTimestamp() },
    })
  }
  batch.set(messageRef, { ...plainMessage(me, text, photos), createdAt: serverTimestamp() })
  await batch.commit()
}

// 相手がまだメッセージを一度も開いておらず、鍵（端末）がないとき。見本版では起きない
export class NoRecipientDeviceError extends Error {}

export type DecryptedMessage =
  | { status: 'ok', text: string, verified: boolean, contentKey: CryptoKey, context: MessageContext }
  | { status: 'unreadable' }
  | { status: 'broken' }

// 画面が同じ値を何度も受け取れるよう、メッセージごとに覚えておく（本番と同じ）
const read = new Map<string, Promise<DecryptedMessage>>()

// 見本版のメッセージは暗号化していないので、文をそのまま返す
export function decryptMessage(conversationId: string, messageId: string, message: EncryptedMessage, _device: StoredDevice): Promise<DecryptedMessage> {
  const key = `${conversationId}/${messageId}`
  let pending = read.get(key)
  if (!pending) {
    const text = (message as EncryptedMessage & { text?: unknown }).text
    const context: MessageContext = { conversationId, messageId, sender: message.sender, senderDevice: message.senderDevice }
    pending = Promise.resolve({ status: 'ok', text: typeof text === 'string' ? text : '', verified: true, contentKey: DEMO_KEY, context })
    read.set(key, pending)
  }
  return pending
}

export function decryptedPhotoUrl(photoId: string, _iv: string, _index: number, _contentKey: CryptoKey, _context: MessageContext): Promise<string> {
  return Promise.resolve(photoUrl(photoId, 'full'))
}
