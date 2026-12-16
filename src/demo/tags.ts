// 説明文の「#言葉」をタグとして取り出す。本番の Workers（worker/posts.ts の extractTags）と同じ決まり。
// 見本版は Workers を動かさないので、ここに同じものを置く（tests/demo で、本番と同じ結果になることを確かめる）

const MAX_TAGS = 30
const TAG_MAX = 50

export function extractTags(caption: string): string[] {
  const tags = new Set<string>()
  for (const match of caption.normalize('NFKC').matchAll(/#([^\s#]+)/gu)) {
    const tag = match[1].replace(/[.,!?。、！？」』）)]+$/u, '').toLowerCase()
    if (tag && tag.length <= TAG_MAX) tags.add(tag)
    if (tags.size >= MAX_TAGS) break
  }
  return [...tags]
}
