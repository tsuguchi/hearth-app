// 見本版で src/posts/types.ts の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 型と決まりの値は本番のものをそのまま使い、写真の URL だけを見本版の置き場（photoStore.ts）に向ける
export * from '../../posts/types'
export { photoUrl } from '../photoStore'
