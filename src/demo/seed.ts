import { DEMO_DEVICE_ID, DEMO_UID } from './policy'
import { extractTags } from './tags'
import { Timestamp, type DocData } from './values'

// 見本のデータ。初めて開いたとき（と［最初の状態に戻す］のとき）に置き場へ入れる。
// 日時は、そのときの時刻を基準に「〇分前」「〇日前」で決める。
// 人・場所の名前はすべて架空のもの。写真は scripts/demo/draw_photos.py で描いた風景の絵

const HOUR = 60
const DAY = 24 * HOUR

export type DemoPerson = { uid: string, username: string, displayName: string, bio: string, joinedAgo: number }

export const GUEST_PROFILE: DemoPerson = {
  uid: DEMO_UID,
  username: 'guest',
  displayName: 'ゲスト',
  bio: '見本版を試しています。ここで書いた内容は、このブラウザの中だけに残ります。',
  joinedAgo: 25 * DAY,
}

// 架空の利用者
export const PEOPLE: DemoPerson[] = [
  { uid: 'natsu', username: 'natsu_sky', displayName: 'なつ', bio: '空と海の写真をよく撮ります。夕方の散歩が日課です。', joinedAgo: 30 * DAY },
  { uid: 'haru', username: 'haru_photo', displayName: 'はる', bio: '山歩きのついでに写真を撮っています。', joinedAgo: 29 * DAY },
  { uid: 'aki', username: 'aki_hana', displayName: 'あき', bio: '季節の花や紅葉を追いかけています。', joinedAgo: 21 * DAY },
  { uid: 'fuyu', username: 'fuyu_night', displayName: 'ふゆ', bio: '夜の景色と星空が好きです。', joinedAgo: 18 * DAY },
]

// 見本の写真（src/demo/photos/{ID}.jpg）の大きさと説明（代替テキスト）
export const SEED_PHOTOS: Record<string, { width: number, height: number, alt: string }> = {
  'sunset-sea': { width: 1200, height: 900, alt: '夕日が沈む海。水面に光の道がのびている' },
  'beach-morning': { width: 1200, height: 900, alt: '朝の浜辺。青緑の海に白い波が寄せている' },
  'summer-clouds': { width: 1200, height: 900, alt: '青空に大きな白い雲。下に緑の丘' },
  'mountain-ridge': { width: 1200, height: 800, alt: '青く重なる山並みと、朝のかすんだ空' },
  'misty-hills': { width: 1200, height: 800, alt: '霧に包まれた丘と針葉樹の森。左上に朝日' },
  'snow-mountain': { width: 1200, height: 900, alt: '雪をかぶった大きな山と青空。ふもとに針葉樹の森' },
  'mountain-lake': { width: 1200, height: 900, alt: '雪の残る山と森が、静かな湖に映っている' },
  'flower-field': { width: 1200, height: 900, alt: '黄・白・桃・紫の花が一面に咲く花畑' },
  'autumn-leaves': { width: 1200, height: 900, alt: '見上げたもみじの枝。赤や黄色の葉が光に透けている' },
  'autumn-hill': { width: 1200, height: 800, alt: '赤や橙に色づいた木々が山をおおっている' },
  'night-sea': { width: 1200, height: 900, alt: '満月と星空の下の夜の海。月の光が水面に映っている' },
  'city-lights': { width: 1200, height: 900, alt: '夕暮れの空と、窓の明かりがともる高い建物の並び。手前の水面に光が映る' },
  'starry-sky': { width: 1200, height: 900, alt: '山の稜線の上に広がる星空と天の川' },
  'snow-field': { width: 1200, height: 900, alt: '夕暮れの雪原に立つ葉の落ちた木。遠くに森' },
  'dusk-clouds': { width: 1200, height: 900, alt: '夕焼け雲と、電線ごしに見える家並みの影' },
}

type SeedComment = { author: string, text: string, ago: number }
type SeedPost = { id: string, author: string, photos: string[], caption: string, ago: number, likes: string[], comments: SeedComment[] }

// 新しい順
export const SEED_POSTS: SeedPost[] = [
  {
    id: 'post-sunset-sea', author: 'natsu', photos: ['sunset-sea'], ago: 55,
    caption: '海辺の夕焼け。光の道がきれいに出ました。 #夕焼け #海',
    likes: ['aki', 'haru', 'fuyu'],
    comments: [
      { author: 'aki', text: '光の道がまっすぐで、すてきですね。', ago: 48 },
      { author: 'haru', text: '色がとてもきれいです。どこの海ですか？', ago: 40 },
      { author: 'natsu', text: 'ありがとうございます。近所の海岸です。', ago: 31 },
    ],
  },
  {
    id: 'post-mountain-ridge', author: 'haru', photos: ['mountain-ridge', 'misty-hills'], ago: 5 * HOUR,
    caption: '朝いちばんに登った尾根から。2 枚目は下りの途中の霧の森です。 #山 #朝',
    likes: ['natsu', DEMO_UID, 'aki'],
    comments: [
      { author: DEMO_UID, text: '重なった山の色がきれいですね。', ago: 4 * HOUR },
      { author: 'natsu', text: '早起きした甲斐がありましたね。', ago: 3 * HOUR },
    ],
  },
  {
    id: 'post-city-lights', author: 'fuyu', photos: ['city-lights'], ago: 9 * HOUR,
    caption: '仕事帰りに。川沿いから見る街の灯りが好きです。 #夜景',
    likes: ['natsu'],
    comments: [{ author: 'natsu', text: '窓の明かりが星みたい。', ago: 8 * HOUR }],
  },
  {
    id: 'post-autumn-leaves', author: 'aki', photos: ['autumn-leaves'], ago: DAY,
    caption: '見上げたら、もみじが光に透けていました。 #紅葉',
    likes: [DEMO_UID, 'natsu', 'haru', 'fuyu'],
    comments: [{ author: 'haru', text: '赤と黄色の重なりがいいですね。', ago: DAY - 2 * HOUR }],
  },
  {
    id: 'post-dusk-clouds', author: DEMO_UID, photos: ['dusk-clouds'], ago: DAY + 3 * HOUR,
    caption: '帰り道の空。電線ごしの夕焼け雲。 #夕焼け #空',
    likes: ['natsu', 'aki', 'haru'],
    comments: [{ author: 'natsu', text: '電線があるのが、かえって良い雰囲気です。', ago: 18 * HOUR }],
  },
  {
    id: 'post-beach-morning', author: 'natsu', photos: ['beach-morning'], ago: 2 * DAY,
    caption: '朝の浜辺。波の音だけが聞こえていました。 #海 #朝',
    likes: ['haru', 'aki'],
    comments: [],
  },
  {
    id: 'post-starry-sky', author: 'fuyu', photos: ['starry-sky'], ago: 3 * DAY,
    caption: '山の上で、天の川がはっきり見えた夜。 #星空',
    likes: ['haru', DEMO_UID, 'natsu', 'aki'],
    comments: [
      { author: 'aki', text: 'こんなに見えるんですね…！', ago: 3 * DAY - 5 * HOUR },
      { author: 'fuyu', text: '寒かったけれど、待った甲斐がありました。', ago: 3 * DAY - 6 * HOUR },
    ],
  },
  {
    id: 'post-snow-mountain', author: 'haru', photos: ['snow-mountain'], ago: 4 * DAY,
    caption: '雪をかぶった山。空の青さとの対比が気に入っています。 #山 #雪',
    likes: ['natsu', 'fuyu'],
    comments: [],
  },
  {
    id: 'post-autumn-hill', author: 'aki', photos: ['autumn-hill'], ago: 5 * DAY,
    caption: '山いちめんの紅葉。色の重なりを撮りたくて。 #紅葉 #山',
    likes: ['haru'],
    comments: [],
  },
  {
    id: 'post-night-sea', author: 'fuyu', photos: ['night-sea'], ago: 6 * DAY,
    caption: '月の道。風のない夜でした。 #夜 #海',
    likes: ['natsu', 'aki'],
    comments: [{ author: 'natsu', text: '静かな写真ですね。', ago: 6 * DAY - 3 * HOUR }],
  },
  {
    id: 'post-mountain-lake', author: 'haru', photos: ['mountain-lake'], ago: 8 * DAY,
    caption: '湖に映る山。風が止んだ一瞬を待ちました。 #湖 #山',
    likes: ['aki', 'fuyu', DEMO_UID],
    comments: [],
  },
  {
    id: 'post-flower-field', author: 'aki', photos: ['flower-field'], ago: 10 * DAY,
    caption: '花畑の色がにぎやかでした。 #花',
    likes: ['natsu', DEMO_UID],
    comments: [],
  },
  {
    id: 'post-summer-clouds', author: 'natsu', photos: ['summer-clouds'], ago: 12 * DAY,
    caption: '大きな雲がもくもく。 #空',
    likes: ['aki'],
    comments: [],
  },
  {
    id: 'post-snow-field', author: 'fuyu', photos: ['snow-field'], ago: 14 * DAY,
    caption: '雪原の夕暮れ。木の影が長くのびていました。 #雪 #夕焼け',
    likes: ['haru', 'natsu', 'aki'],
    comments: [],
  },
]

// フォロー（する人 → される人）と、その日時（何分前）
const FOLLOWS: [string, string, number][] = [
  [DEMO_UID, 'natsu', 24 * DAY], [DEMO_UID, 'haru', 24 * DAY], [DEMO_UID, 'aki', 20 * DAY],
  ['natsu', DEMO_UID, 24 * DAY], ['natsu', 'haru', 29 * DAY], ['natsu', 'aki', 20 * DAY], ['natsu', 'fuyu', 17 * DAY],
  ['haru', DEMO_UID, 23 * DAY], ['haru', 'natsu', 29 * DAY], ['haru', 'fuyu', 16 * DAY],
  ['aki', DEMO_UID, 21 * DAY], ['aki', 'natsu', 20 * DAY], ['aki', 'haru', 20 * DAY], ['aki', 'fuyu', 15 * DAY],
  ['fuyu', 'natsu', 17 * DAY], ['fuyu', 'haru', 16 * DAY],
]

type SeedMessage = { sender: string, text: string, ago: number, photos?: string[] }

const CONVERSATIONS: { other: string, readAgo: number, messages: SeedMessage[] }[] = [
  {
    // 最後のメッセージを、まだ読んでいない
    other: 'natsu', readAgo: DAY,
    messages: [
      { sender: 'natsu', text: 'こんにちは。今度の週末、海辺まで写真を撮りに行きませんか？', ago: 2 * DAY },
      { sender: DEMO_UID, text: 'いいですね、ぜひ行きたいです。', ago: 2 * DAY - 10 },
      { sender: 'natsu', text: 'では土曜の朝にしましょう。朝の光がきれいな時間に。', ago: DAY + 2 * HOUR },
      { sender: 'natsu', text: '天気がよさそうなので、楽しみにしています。', ago: 3 * HOUR },
    ],
  },
  {
    other: 'haru', readAgo: 4 * DAY - 30,
    messages: [
      { sender: DEMO_UID, text: '雪山の写真、どこで撮ったんですか？', ago: 4 * DAY },
      { sender: 'haru', text: '少し遠くの山です。展望台からの景色をどうぞ。', ago: 4 * DAY - 20, photos: ['snow-mountain'] },
      { sender: DEMO_UID, text: 'ありがとうございます。きれいですね！', ago: 4 * DAY - 30 },
    ],
  },
]

// 見本版のメッセージの文書。本番は暗号化した中身（ct など）を持つが、見本版は暗号化せずに text に入れる
export function plainMessage(sender: string, text: string, photos: { id: string, iv: string }[]): DocData {
  return { v: 1, sender, senderDevice: 'demo', epk: '', keys: {}, iv: '', ct: '', photos, sig: '', text }
}

export function conversationIdFor(a: string, b: string): string {
  return [a, b].sort().join('_')
}

const hexId = (n: number) => n.toString(16).padStart(64, '0')

export function createSeed(now: Date): Record<string, DocData> {
  const docs: Record<string, DocData> = {}
  // 「〇分前」の日時（負の数なら〇分後）
  const at = (minutesAgo: number) => Timestamp.fromMillis(now.getTime() - minutesAgo * 60_000)

  docs['config/app'] = { memberCap: 50, memberCount: PEOPLE.length + 1, invitesEnabled: true, invitesBlocked: [], messagesEnabled: true }

  for (const person of [GUEST_PROFILE, ...PEOPLE]) {
    docs[`users/${person.uid}`] = {
      username: person.username, displayName: person.displayName, bio: person.bio, iconPhotoId: null, status: 'active', createdAt: at(person.joinedAgo),
    }
    docs[`usernames/${person.username}`] = { uid: person.uid }
  }

  let guestPhotos = 0
  const notify = (id: string, data: DocData) => {
    docs[`users/${DEMO_UID}/notifications/${id}`] = data
  }

  for (const post of SEED_POSTS) {
    docs[`posts/${post.id}`] = {
      author: post.author,
      caption: post.caption,
      tags: extractTags(post.caption),
      photos: post.photos.map((id) => ({ id, ...SEED_PHOTOS[id] })),
      hidden: false,
      createdAt: at(post.ago),
      updatedAt: at(post.ago),
    }
    if (post.author === DEMO_UID) {
      guestPhotos += post.photos.length
      for (const id of post.photos) {
        docs[`photos/${id}`] = { owner: DEMO_UID, kind: 'post', parentId: post.id, bytes: 0, width: SEED_PHOTOS[id].width, height: SEED_PHOTOS[id].height, createdAt: at(post.ago) }
      }
    }
    post.likes.forEach((uid, index) => {
      // いいねは、投稿の少しあとから順に
      const likedAgo = post.ago - Math.min(post.ago - 1, (index + 1) * Math.max(3, Math.floor(post.ago / 6)))
      docs[`posts/${post.id}/likes/${uid}`] = { createdAt: at(likedAgo) }
      if (post.author === DEMO_UID && uid !== DEMO_UID) notify(`like_${post.id}_${uid}`, { type: 'like', actor: uid, postId: post.id, createdAt: at(likedAgo) })
    })
    post.comments.forEach((comment, index) => {
      const commentId = `${post.id}-c${index + 1}`
      docs[`posts/${post.id}/comments/${commentId}`] = { author: comment.author, text: comment.text, createdAt: at(comment.ago) }
      if (post.author === DEMO_UID && comment.author !== DEMO_UID) {
        notify(`comment_${commentId}`, { type: 'comment', actor: comment.author, postId: post.id, commentId, createdAt: at(comment.ago) })
      }
    })
  }

  for (const [follower, followee, ago] of FOLLOWS) {
    docs[`follows/${follower}_${followee}`] = { follower, followee, createdAt: at(ago) }
    if (followee === DEMO_UID) notify(`follow_${follower}`, { type: 'follow', actor: follower, createdAt: at(ago) })
  }

  // ゲストの招待で、あきさんが登録した
  docs[`invites/${hexId(1)}`] = { createdBy: DEMO_UID, createdAt: at(22 * DAY), expiresAt: at(15 * DAY), usedBy: 'aki', usedAt: at(21 * DAY), revokedAt: null }
  docs[`invites/${hexId(2)}`] = { createdBy: DEMO_UID, createdAt: at(12 * DAY), expiresAt: at(5 * DAY), usedBy: null, usedAt: null, revokedAt: null }
  docs[`invites/${hexId(3)}`] = { createdBy: DEMO_UID, createdAt: at(DAY), expiresAt: at(-6 * DAY), usedBy: null, usedAt: null, revokedAt: null }
  notify('inviteUsed_aki', { type: 'inviteUsed', actor: 'aki', createdAt: at(21 * DAY) })

  for (const conversation of CONVERSATIONS) {
    const id = conversationIdFor(DEMO_UID, conversation.other)
    const last = conversation.messages.at(-1)!
    docs[`conversations/${id}`] = {
      members: [DEMO_UID, conversation.other].sort(),
      createdAt: at(conversation.messages[0].ago),
      lastMessageAt: at(last.ago),
      lastReadAt: { [DEMO_UID]: at(conversation.readAgo), [conversation.other]: at(last.ago) },
    }
    conversation.messages.forEach((message, index) => {
      const photos = (message.photos ?? []).map((photoId) => ({ id: photoId, iv: '' }))
      docs[`conversations/${id}/messages/${conversation.other}-m${index + 1}`] = { ...plainMessage(message.sender, message.text, photos), createdAt: at(message.ago) }
    })
  }

  // メッセージの端末の一覧（設定の画面）。見本版では暗号化しないので、見本として並べているだけ
  docs[`users/${DEMO_UID}/devices/${DEMO_DEVICE_ID}`] = { encPublicKey: {}, signPublicKey: {}, label: 'このブラウザ', createdAt: at(24 * DAY), lastSeenAt: at(0) }
  docs[`users/${DEMO_UID}/devices/demo-phone`] = { encPublicKey: {}, signPublicKey: {}, label: 'Safari・iPhone・iPad', createdAt: at(23 * DAY), lastSeenAt: at(2 * DAY) }

  docs[`userPrivate/${DEMO_UID}`] = { photoCount: guestPhotos, invitedBy: 'natsu', lastReadNotificationsAt: at(22 * HOUR) }

  return docs
}
