import { defineConfig } from 'vitest/config'
import { DEMO_ENV, demoSwapPlugin } from './vite.demo.config.ts'

// 見本版のテスト（npm run test:demo）。Firebase を見本用に差し替えて、src/demo の置き場・API・返事の仕組みを動かす。
// Emulator は要らない。本番のテスト（vitest.config.ts、tests/）とは別に走らせる
export default defineConfig({
  // 見本版の組み立てと同じく、.env.local などの設定値を読まない
  ...DEMO_ENV,
  plugins: [demoSwapPlugin()],
  test: {
    include: ['tests-demo/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests-demo/setup.ts'],
    // 置き場（モジュールの中の状態）をファイルごとに分ける
    isolate: true,
  },
})
