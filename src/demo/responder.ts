import { autoId, type CommittedChange, doc, getFirestore, onCommitted, serverBatch, serverTimestamp } from './firebase/firestore'
import { DEMO_UID } from './policy'
import { plainMessage } from './seed'
import { docPaths, onDocsReplaced, readDoc } from './store'
import type { DocData } from './values'

// 架空の利用者の返事。ゲストが投稿・メッセージ・フォロー・コメントをすると、少しあとに
// 架空の利用者の誰かが、用意した短い文の中から返事やいいねを返す（本物の人はいない。どこにも送らない）。
// 毎回ではなく控えめにする：
// - 投稿 → フォロワーの 1 人がいいね（4〜8 秒後）。ときどき、もう 1 人のいいねとコメントも
// - メッセージ → 相手が返事（5〜9 秒後）。同じ相手からの返事は 1 分に 1 回まで
// - フォロー → まだフォローしていない相手なら、フォローを返す（5〜10 秒後）
// - ほかの人の投稿へのコメント → ときどき、投稿した人がお礼のコメント（6〜12 秒後）
// 予定は置き場（demoResponses）に入れておくので、途中で読み込み直しても、開いたときに届く。
// 同じブラウザでいくつかのタブを開いているときは、予定を作ったタブが行う（同じ返事が 2 回届かないように）。
// 作ったタブが閉じられていたら、ほかのタブが少し遅れて行う

const QUEUE = 'demoResponses'
const REPLY_COOLDOWN_MS = 60_000
const HANDOVER_MS = 5_000

export const POST_COMMENTS = ['すてきな写真ですね。', '色がきれいです！', 'この景色、見てみたいです。', '空気まで伝わってくるようです。', 'いい瞬間ですね。']
export const MESSAGE_REPLIES = ['メッセージありがとうございます！', 'いいですね。また写真を見せてください。', '了解です。楽しみにしています。', 'なるほど、そうだったんですね。', 'こちらこそ、ありがとうございます。']
export const COMMENT_THANKS = ['ありがとうございます！うれしいです。', '見てくれてありがとうございます。', 'そう言ってもらえてうれしいです。']

type Plan = (
  | { kind: 'like', actor: string, postId: string, dueAt: number }
  | { kind: 'comment', actor: string, postId: string, text: string, dueAt: number }
  | { kind: 'follow', actor: string, dueAt: number }
  | { kind: 'reply', actor: string, conversationId: string, text: string, dueAt: number }
) & { tab?: string }

const db = getFirestore()
// このタブ（このページを開いている間）の印
const TAB_ID = autoId()
let random: () => number = Math.random

// テストで、乱数を決まったものにする
export function setResponderRandom(next: () => number): void {
  random = next
}

const later = (from: number, lowSeconds: number, highSeconds: number) => from + (lowSeconds + (highSeconds - lowSeconds) * random()) * 1000
const pick = <T>(items: readonly T[]) => items[Math.min(items.length - 1, Math.floor(random() * items.length))]

function shuffled<T>(items: readonly T[]): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

function isBlocked(uid: string): boolean {
  return readDoc(`users/${DEMO_UID}/blocks/${uid}`) !== undefined
}

// このタブで行う時刻。ほかのタブが作った予定は、少し遅れて行う
const startAt = (plan: Plan) => (plan.tab === TAB_ID ? plan.dueAt : plan.dueAt + HANDOVER_MS)

function queued(): (Plan & { id: string })[] {
  return docPaths()
    .filter((path) => path.startsWith(`${QUEUE}/`))
    .map((path) => ({ id: path.slice(QUEUE.length + 1), ...readDoc(path) }) as Plan & { id: string })
    .sort((a, b) => startAt(a) - startAt(b))
}

// ゲストをフォローしている人（ブロックした人を除く）
function followers(): string[] {
  return docPaths()
    .filter((path) => path.startsWith('follows/'))
    .map((path) => readDoc(path)!)
    .filter((follow) => follow.followee === DEMO_UID && typeof follow.follower === 'string' && !isBlocked(follow.follower))
    .map((follow) => follow.follower as string)
    .sort()
}

const lastReply = new Map<string, number>()

function plansFor(change: CommittedChange, now: number): Plan[] {
  const { path, before, after } = change
  // 新しくできた文書だけを見る
  if (!after || before) return []
  const segments = path.split('/')

  if (segments[0] === 'posts' && segments.length === 2 && after.author === DEMO_UID) {
    const fans = shuffled(followers())
    if (fans.length === 0) return []
    const plans: Plan[] = [{ kind: 'like', actor: fans[0], postId: segments[1], dueAt: later(now, 4, 8) }]
    if (fans[1] && random() < 0.6) plans.push({ kind: 'like', actor: fans[1], postId: segments[1], dueAt: later(now, 10, 16) })
    if (random() < 0.5) plans.push({ kind: 'comment', actor: fans[0], postId: segments[1], text: pick(POST_COMMENTS), dueAt: later(now, 12, 20) })
    return plans
  }

  if (segments[0] === 'conversations' && segments[2] === 'messages' && after.sender === DEMO_UID) {
    const conversationId = segments[1]
    const other = conversationId.split('_').find((uid) => uid !== DEMO_UID)
    if (!other || isBlocked(other) || readDoc(`users/${other}`) === undefined) return []
    if (queued().some((plan) => plan.kind === 'reply' && plan.conversationId === conversationId)) return []
    if (now - (lastReply.get(conversationId) ?? 0) < REPLY_COOLDOWN_MS) return []
    lastReply.set(conversationId, now)
    return [{ kind: 'reply', actor: other, conversationId, text: pick(MESSAGE_REPLIES), dueAt: later(now, 5, 9) }]
  }

  if (segments[0] === 'follows' && after.follower === DEMO_UID && typeof after.followee === 'string') {
    const target = after.followee
    if (isBlocked(target) || readDoc(`follows/${target}_${DEMO_UID}`) !== undefined) return []
    if (queued().some((plan) => plan.kind === 'follow' && plan.actor === target)) return []
    return [{ kind: 'follow', actor: target, dueAt: later(now, 5, 10) }]
  }

  if (segments[0] === 'posts' && segments[2] === 'comments' && after.author === DEMO_UID) {
    const author = readDoc(`posts/${segments[1]}`)?.author
    if (typeof author !== 'string' || author === DEMO_UID || isBlocked(author) || random() >= 0.5) return []
    if (queued().some((plan) => plan.kind === 'comment' && plan.postId === segments[1])) return []
    return [{ kind: 'comment', actor: author, postId: segments[1], text: pick(COMMENT_THANKS), dueAt: later(now, 6, 12) }]
  }
  return []
}

function handleChanges(changes: CommittedChange[]): void {
  const now = Date.now()
  const plans = changes.flatMap((change) => plansFor(change, now))
  if (plans.length === 0) return
  const batch = serverBatch()
  for (const plan of plans) batch.set(doc(db, QUEUE, autoId()), { ...plan, tab: TAB_ID })
  void batch.commit().then(reschedule)
}

// 予定の時刻が来たものを行う。相手の投稿ややり取りが消えていたり、ブロックしていたりしたら、何もせずに予定を消す
async function perform(plan: Plan & { id: string }): Promise<void> {
  // ほかのタブがもう行った
  if (readDoc(`${QUEUE}/${plan.id}`) === undefined) return
  const batch = serverBatch().delete(doc(db, QUEUE, plan.id))
  const notifyGuest = (id: string, data: DocData) => batch.set(doc(db, 'users', DEMO_UID, 'notifications', id), { ...data, actor: plan.actor, createdAt: serverTimestamp() })
  const blocked = isBlocked(plan.actor)

  if (plan.kind === 'like' || plan.kind === 'comment') {
    const post = readDoc(`posts/${plan.postId}`)
    if (post && !blocked) {
      if (plan.kind === 'like' && readDoc(`posts/${plan.postId}/likes/${plan.actor}`) === undefined) {
        batch.set(doc(db, 'posts', plan.postId, 'likes', plan.actor), { createdAt: serverTimestamp() })
        if (post.author === DEMO_UID) notifyGuest(`like_${plan.postId}_${plan.actor}`, { type: 'like', postId: plan.postId })
      }
      if (plan.kind === 'comment') {
        const commentId = autoId()
        batch.set(doc(db, 'posts', plan.postId, 'comments', commentId), { author: plan.actor, text: plan.text, createdAt: serverTimestamp() })
        if (post.author === DEMO_UID) notifyGuest(`comment_${commentId}`, { type: 'comment', postId: plan.postId, commentId })
      }
    }
  }

  if (plan.kind === 'follow' && !blocked && readDoc(`follows/${plan.actor}_${DEMO_UID}`) === undefined) {
    batch.set(doc(db, 'follows', `${plan.actor}_${DEMO_UID}`), { follower: plan.actor, followee: DEMO_UID, createdAt: serverTimestamp() })
    notifyGuest(`follow_${plan.actor}`, { type: 'follow' })
  }

  if (plan.kind === 'reply' && !blocked && readDoc(`conversations/${plan.conversationId}`) !== undefined) {
    batch.set(doc(db, 'conversations', plan.conversationId, 'messages', autoId()), { ...plainMessage(plan.actor, plan.text, []), createdAt: serverTimestamp() })
    batch.update(doc(db, 'conversations', plan.conversationId), { lastMessageAt: serverTimestamp(), [`lastReadAt.${plan.actor}`]: serverTimestamp() })
  }

  await batch.commit()
}

let running = false
let timer: ReturnType<typeof setTimeout> | null = null
let work: Promise<void> = Promise.resolve()

function reschedule(): void {
  if (timer) clearTimeout(timer)
  timer = null
  if (!running) return
  const next = queued()[0]
  if (!next) return
  timer = setTimeout(() => void processDue(), Math.max(0, startAt(next) - Date.now()))
}

// 時刻が来た予定を、古い順に行う（同時に 2 回走らないよう、順番に並べる）
export function processDue(now = Date.now()): Promise<void> {
  work = work.then(async () => {
    for (const plan of queued().filter((item) => startAt(item) <= now)) {
      try {
        await perform(plan)
      } catch (error) {
        // 行えなかった予定は捨てる（何度もやり直さない）
        console.error(error)
        await serverBatch().delete(doc(db, QUEUE, plan.id)).commit().catch(() => {})
      }
    }
  })
  return work.then(reschedule)
}

let stopListening: (() => void)[] = []

export function startResponder(): void {
  if (running) return
  running = true
  stopListening = [onCommitted(handleChanges), onDocsReplaced(reschedule)]
  void processDue()
}

export function stopResponder(): void {
  running = false
  for (const stop of stopListening) stop()
  stopListening = []
  reschedule()
  lastReply.clear()
}
