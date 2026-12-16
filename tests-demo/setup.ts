// 見本版のテストの準備。Node には localStorage・sessionStorage がないので、メモリの中のものを置く。
// （src/demo/store.ts は、読み込んだときに localStorage から置き場を読む）

export class MemoryStorage implements Storage {
  #items = new Map<string, string>()
  // 保存できる量を超えたときの試しに使う。true のあいだ setItem が QuotaExceededError を投げる
  full = false

  get length(): number {
    return this.#items.size
  }

  clear(): void {
    this.#items.clear()
  }

  getItem(key: string): string | null {
    return this.#items.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.#items.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.#items.delete(key)
  }

  setItem(key: string, value: string): void {
    if (this.full) throw new DOMException('保存できる量を超えました', 'QuotaExceededError')
    this.#items.set(key, String(value))
  }
}

Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true, writable: true })
Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true, writable: true })
