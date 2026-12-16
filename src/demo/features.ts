// 見本版で src/features.ts の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 本番ではメッセージを止めているが（電気通信事業法の届出を確かめるまで）、見本版はどこにも送らず
// このブラウザの中だけで動くので、メッセージの画面も試せるようにする
export const messagesEnabled: boolean = true
