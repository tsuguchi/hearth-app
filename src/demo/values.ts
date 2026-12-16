// 見本の置き場に入れる値の扱い。日時の型と、写し・保存の形への変換

export type DocData = Record<string, unknown>

// 日時。本番の Timestamp（firebase/firestore）のうち、アプリが使うものを同じ名前で持つ
export class Timestamp {
  readonly #millis: number

  constructor(seconds: number, nanoseconds: number) {
    this.#millis = seconds * 1000 + Math.floor(nanoseconds / 1e6)
  }

  static now(): Timestamp {
    return Timestamp.fromMillis(Date.now())
  }

  static fromDate(date: Date): Timestamp {
    return Timestamp.fromMillis(date.getTime())
  }

  static fromMillis(millis: number): Timestamp {
    const seconds = Math.floor(millis / 1000)
    return new Timestamp(seconds, (millis - seconds * 1000) * 1e6)
  }

  get seconds(): number {
    return Math.floor(this.#millis / 1000)
  }

  get nanoseconds(): number {
    return (this.#millis - this.seconds * 1000) * 1e6
  }

  toMillis(): number {
    return this.#millis
  }

  toDate(): Date {
    return new Date(this.#millis)
  }

  isEqual(other: Timestamp): boolean {
    return other instanceof Timestamp && other.toMillis() === this.#millis
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

// 置き場の値を、呼び出し側が書き換えても影響しないように写す。日時は書き換えられないので、そのまま使う
export function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneValue) as T
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)])) as T
  }
  return value
}

// localStorage に保存する形（JSON）にする。日時は { __ts: ミリ秒 } にする
export function encodeValue(value: unknown): unknown {
  if (value instanceof Timestamp) return { __ts: value.toMillis() }
  if (Array.isArray(value)) return value.map(encodeValue)
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeValue(item)]))
  }
  return value
}

export function decodeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeValue)
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
    if (keys.length === 1 && keys[0] === '__ts' && typeof value.__ts === 'number') return Timestamp.fromMillis(value.__ts)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeValue(item)]))
  }
  return value
}

// 「a.b」のような項目の道筋で値を読む
export function readField(data: DocData, path: string): unknown {
  let current: unknown = data
  for (const key of path.split('.')) {
    if (!isPlainObject(current)) return undefined
    current = current[key]
  }
  return current
}

// 「a.b」のような項目の道筋で値を書く。途中の入れ物がなければ作る
export function writeField(data: DocData, path: string, value: unknown): void {
  const keys = path.split('.')
  let current: Record<string, unknown> = data
  for (const key of keys.slice(0, -1)) {
    const next = current[key]
    current[key] = isPlainObject(next) ? { ...next } : {}
    current = current[key] as Record<string, unknown>
  }
  current[keys.at(-1)!] = value
}
