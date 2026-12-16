import { notifyUnavailable } from '../notice'
import { clientWriteRule } from '../policy'
import { docPaths, onDocsReplaced, readDoc, writeDocs } from '../store'
import { cloneValue, encodeValue, readField, Timestamp, writeField, type DocData } from '../values'
import { FirebaseError } from './app'

// 見本版で firebase/firestore の代わりに使う、ブラウザの中だけで動く小さなデータベース（vite.demo.config.ts で差し替える）。
// 本番の画面が使う機能だけを、本番と同じ呼び方で使えるようにしている。
// - 参照：doc・collection・collectionGroup
// - クエリ：query・where（==・!=・<・<=・>・>=・in・not-in・array-contains・array-contains-any）・orderBy・limit・limitToLast・startAfter
// - 読み書き：getDoc・getDocs・getCountFromServer・setDoc・addDoc・updateDoc（「a.b」の道筋も）・deleteDoc・writeBatch
// - 購読：onSnapshot。本番と同じく、結果が変わったときだけ知らせる
// - 特別な値：serverTimestamp・increment・Timestamp
// データは ../store.ts が持つ。見本版で使えない書き込みは ../policy.ts で決める

export { Timestamp }

const demoDb = { kind: 'demo-db' as const }
type DemoDb = typeof demoDb

function splitPath(path: string): string[] {
  return path.split('/')
}

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function parentPath(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '' : path.slice(0, index)
}

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

export function autoId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => ID_CHARS[byte % ID_CHARS.length]).join('')
}

// ---- 参照とクエリ ----

class DocumentReference {
  readonly path: string
  readonly type = 'document'

  constructor(path: string) {
    this.path = path
  }

  get id(): string {
    return lastSegment(this.path)
  }

  get parent(): CollectionReference {
    return new CollectionReference(parentPath(this.path))
  }
}

class CollectionReference {
  readonly path: string
  readonly type = 'collection'

  constructor(path: string) {
    this.path = path
  }

  get id(): string {
    return lastSegment(this.path)
  }

  get parent(): DocumentReference | null {
    const path = parentPath(this.path)
    return path ? new DocumentReference(path) : null
  }
}

type QuerySource = { collectionPath: string } | { groupId: string }
type Operator = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'not-in' | 'array-contains' | 'array-contains-any'

type QueryConstraint =
  | { kind: 'where', field: string, op: Operator, value: unknown }
  | { kind: 'orderBy', field: string, direction: 'asc' | 'desc' }
  | { kind: 'limit', count: number, fromEnd: boolean }
  | { kind: 'startAfter', path: string }

class Query {
  readonly source: QuerySource
  readonly constraints: readonly QueryConstraint[]
  readonly type = 'query'

  constructor(source: QuerySource, constraints: readonly QueryConstraint[] = []) {
    this.source = source
    this.constraints = constraints
  }
}

function toQuery(target: CollectionReference | Query): Query {
  return target instanceof CollectionReference ? new Query({ collectionPath: target.path }) : target
}

function buildPath(parent: DemoDb | DocumentReference | CollectionReference, segments: string[]): string[] {
  const base = parent instanceof DocumentReference || parent instanceof CollectionReference ? splitPath(parent.path) : []
  return [...base, ...segments.flatMap(splitPath)]
}

export function getFirestore(_app?: unknown): DemoDb {
  return demoDb
}

export function connectFirestoreEmulator(..._args: unknown[]): void {}

export function doc(parent: DemoDb | DocumentReference | CollectionReference, ...segments: string[]): DocumentReference {
  const parts = buildPath(parent, segments)
  // コレクションだけを渡したときは、新しい ID を付ける
  if (parent instanceof CollectionReference && segments.length === 0) parts.push(autoId())
  if (parts.length === 0 || parts.length % 2 !== 0 || parts.some((part) => !part)) {
    throw new Error(`文書の参照が正しくありません：${parts.join('/')}`)
  }
  return new DocumentReference(parts.join('/'))
}

export function collection(parent: DemoDb | DocumentReference | CollectionReference, ...segments: string[]): CollectionReference {
  const parts = buildPath(parent, segments)
  if (parts.length % 2 !== 1 || parts.some((part) => !part)) {
    throw new Error(`コレクションの参照が正しくありません：${parts.join('/')}`)
  }
  return new CollectionReference(parts.join('/'))
}

export function collectionGroup(_db: DemoDb, collectionId: string): Query {
  return new Query({ groupId: collectionId })
}

export function where(field: string, op: Operator, value: unknown): QueryConstraint {
  return { kind: 'where', field, op, value }
}

export function orderBy(field: string, direction: 'asc' | 'desc' = 'asc'): QueryConstraint {
  return { kind: 'orderBy', field, direction }
}

export function limit(count: number): QueryConstraint {
  return { kind: 'limit', count, fromEnd: false }
}

export function limitToLast(count: number): QueryConstraint {
  return { kind: 'limit', count, fromEnd: true }
}

// 見本版では、前のページの最後の文書（スナップショット）から続きを読む形だけに対応する
export function startAfter(snapshot: DocumentSnapshot): QueryConstraint {
  return { kind: 'startAfter', path: snapshot.ref.path }
}

export function query(base: CollectionReference | Query, ...constraints: QueryConstraint[]): Query {
  const target = toQuery(base)
  return new Query(target.source, [...target.constraints, ...constraints])
}

// ---- 読み取り ----

type SnapshotOptions = { serverTimestamps?: 'estimate' | 'previous' | 'none' }

class DocumentSnapshot {
  readonly ref: DocumentReference
  readonly metadata = { hasPendingWrites: false, fromCache: false }
  readonly #data: DocData | undefined

  constructor(ref: DocumentReference, data: DocData | undefined) {
    this.ref = ref
    this.#data = data
  }

  get id(): string {
    return this.ref.id
  }

  exists(): boolean {
    return this.#data !== undefined
  }

  // 本番の serverTimestamps: 'estimate' などの指定は、見本版では時刻がすぐ決まるので使わない
  data(_options?: SnapshotOptions): DocData | undefined {
    return this.#data === undefined ? undefined : cloneValue(this.#data)
  }

  get(field: string): unknown {
    return this.#data === undefined ? undefined : cloneValue(readField(this.#data, field))
  }
}

class QuerySnapshot {
  readonly docs: DocumentSnapshot[]
  readonly metadata = { hasPendingWrites: false, fromCache: false }

  constructor(docs: DocumentSnapshot[]) {
    this.docs = docs
  }

  get size(): number {
    return this.docs.length
  }

  get empty(): boolean {
    return this.docs.length === 0
  }

  forEach(callback: (snapshot: DocumentSnapshot) => void): void {
    this.docs.forEach(callback)
  }
}

// 並べ替えの順。本番と同じく、null → 真偽 → 数 → 日時 → 文字列 → 配列 → そのほか
function typeRank(value: unknown): number {
  if (value === null || value === undefined) return 0
  if (typeof value === 'boolean') return 1
  if (typeof value === 'number') return 2
  if (value instanceof Timestamp) return 3
  if (typeof value === 'string') return 4
  if (Array.isArray(value)) return 5
  return 6
}

function compareValues(a: unknown, b: unknown): number {
  const rankDifference = typeRank(a) - typeRank(b)
  if (rankDifference !== 0) return rankDifference
  if (a instanceof Timestamp && b instanceof Timestamp) return a.toMillis() - b.toMillis()
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
  return 0
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(encodeValue(a)) === JSON.stringify(encodeValue(b))
}

function matches(data: DocData, constraint: Extract<QueryConstraint, { kind: 'where' }>): boolean {
  const value = readField(data, constraint.field)
  const target = constraint.value
  switch (constraint.op) {
    case '==':
      return sameValue(value, target)
    case '!=':
      return value !== undefined && !sameValue(value, target)
    case 'in':
      return Array.isArray(target) && target.some((item) => sameValue(value, item))
    case 'not-in':
      return value !== undefined && Array.isArray(target) && !target.some((item) => sameValue(value, item))
    case 'array-contains':
      return Array.isArray(value) && value.some((item) => sameValue(item, target))
    case 'array-contains-any':
      return Array.isArray(value) && Array.isArray(target) && value.some((item) => target.some((wanted) => sameValue(item, wanted)))
    default: {
      // 大小の比べ方は、同じ種類の値どうしだけ（本番と同じ）
      if (value === undefined || typeRank(value) !== typeRank(target)) return false
      const order = compareValues(value, target)
      if (constraint.op === '<') return order < 0
      if (constraint.op === '<=') return order <= 0
      if (constraint.op === '>') return order > 0
      return order >= 0
    }
  }
}

function matchesSource(path: string, source: QuerySource): boolean {
  if ('collectionPath' in source) return parentPath(path) === source.collectionPath
  const segments = splitPath(path)
  return segments.length >= 2 && segments[segments.length - 2] === source.groupId
}

function runQuery(target: Query): QuerySnapshot {
  const filters = target.constraints.filter((constraint) => constraint.kind === 'where')
  const orders = target.constraints.filter((constraint) => constraint.kind === 'orderBy')
  const lastDirection = orders.at(-1)?.direction ?? 'asc'

  let entries = docPaths()
    .filter((path) => matchesSource(path, target.source))
    .map((path) => [path, readDoc(path)!] as const)
    .filter(([, data]) => filters.every((filter) => matches(data, filter)))
    // 本番と同じく、並べ替えに使う項目がない文書は結果に入れない
    .filter(([, data]) => orders.every((order) => readField(data, order.field) !== undefined))
    .sort(([pathA, dataA], [pathB, dataB]) => {
      for (const order of orders) {
        const result = compareValues(readField(dataA, order.field), readField(dataB, order.field))
        if (result !== 0) return order.direction === 'desc' ? -result : result
      }
      // 同じ値のときは文書のパスの順
      const byPath = pathA < pathB ? -1 : pathA > pathB ? 1 : 0
      return lastDirection === 'desc' ? -byPath : byPath
    })

  for (const constraint of target.constraints) {
    if (constraint.kind === 'startAfter') {
      const index = entries.findIndex(([path]) => path === constraint.path)
      entries = index < 0 ? entries : entries.slice(index + 1)
    }
    if (constraint.kind === 'limit') {
      entries = constraint.fromEnd ? entries.slice(Math.max(0, entries.length - constraint.count)) : entries.slice(0, constraint.count)
    }
  }

  return new QuerySnapshot(entries.map(([path, data]) => new DocumentSnapshot(new DocumentReference(path), data)))
}

function readDocument(ref: DocumentReference): DocumentSnapshot {
  return new DocumentSnapshot(ref, readDoc(ref.path))
}

export async function getDoc(ref: DocumentReference): Promise<DocumentSnapshot> {
  return readDocument(ref)
}

export async function getDocs(target: CollectionReference | Query): Promise<QuerySnapshot> {
  return runQuery(toQuery(target))
}

export async function getCountFromServer(target: CollectionReference | Query): Promise<{ data: () => { count: number } }> {
  const count = runQuery(toQuery(target)).size
  return { data: () => ({ count }) }
}

// ---- 書き込み ----

class FieldSentinel {
  readonly kind: 'serverTimestamp' | 'increment'
  readonly amount: number

  constructor(kind: 'serverTimestamp' | 'increment', amount = 0) {
    this.kind = kind
    this.amount = amount
  }
}

export function serverTimestamp(): FieldSentinel {
  return new FieldSentinel('serverTimestamp')
}

export function increment(amount: number): FieldSentinel {
  return new FieldSentinel('increment', amount)
}

type Write =
  | { op: 'set', path: string, data: DocData, merge: boolean }
  | { op: 'update', path: string, data: DocData }
  | { op: 'delete', path: string }

function resolveValue(value: unknown, previous: unknown, now: Timestamp): unknown {
  if (!(value instanceof FieldSentinel)) return cloneValue(value)
  if (value.kind === 'serverTimestamp') return now
  return (typeof previous === 'number' ? previous : 0) + value.amount
}

// 書き込みのあとに呼ぶもの（架空の利用者の返事を用意する responder.ts が使う）
export type CommittedChange = { path: string, before: DocData | undefined, after: DocData | undefined }
const commitListeners = new Set<(changes: CommittedChange[]) => void>()

export function onCommitted(listener: (changes: CommittedChange[]) => void): () => void {
  commitListeners.add(listener)
  return () => {
    commitListeners.delete(listener)
  }
}

export class UnavailableWriteError extends FirebaseError {
  constructor() {
    super('demo/unavailable', '見本版では使えません')
  }
}

// 書き込みをまとめて反映する。途中で失敗したら、どれも反映しない。
// trusted は、本番では Workers が行う書き込み（見本版では src/demo/api.ts と responder.ts）
async function commitWrites(writes: readonly Write[], trusted: boolean): Promise<void> {
  if (!trusted) {
    const rules = writes.map((write) => clientWriteRule(splitPath(write.path)))
    if (rules.includes('reject')) throw new UnavailableWriteError()
    if (rules.includes('notice')) {
      notifyUnavailable()
      return
    }
  }

  const now = Timestamp.now()
  const changes = new Map<string, DocData | null>()
  const current = (path: string) => (changes.has(path) ? changes.get(path) ?? undefined : readDoc(path))
  const before = new Map<string, DocData | undefined>()

  for (const write of writes) {
    if (!before.has(write.path)) before.set(write.path, readDoc(write.path))
    if (write.op === 'delete') {
      changes.set(write.path, null)
      continue
    }
    const existing = current(write.path)
    if (write.op === 'update' && !existing) throw new FirebaseError('not-found', `更新する文書がありません：${write.path}`)
    const next: DocData = write.op === 'update' || write.merge ? cloneValue(existing ?? {}) : {}
    for (const [field, value] of Object.entries(write.data)) {
      // update では「a.b」は項目の道筋（本番と同じ）。set ではそのままの名前
      if (write.op === 'update') writeField(next, field, resolveValue(value, readField(existing ?? {}, field), now))
      else next[field] = resolveValue(value, existing?.[field], now)
    }
    changes.set(write.path, next)
  }

  writeDocs(changes)
  await notifyListeners()
  const committed = [...changes].map(([path, after]) => ({ path, before: before.get(path), after: after ?? undefined }))
  for (const listener of commitListeners) {
    try {
      listener(committed)
    } catch (error) {
      console.error(error)
    }
  }
}

export async function setDoc(ref: DocumentReference, data: DocData, options?: { merge?: boolean }): Promise<void> {
  await commitWrites([{ op: 'set', path: ref.path, data, merge: options?.merge === true }], false)
}

export async function addDoc(parent: CollectionReference, data: DocData): Promise<DocumentReference> {
  const ref = doc(parent)
  await setDoc(ref, data)
  return ref
}

export async function updateDoc(ref: DocumentReference, data: DocData): Promise<void> {
  await commitWrites([{ op: 'update', path: ref.path, data }], false)
}

export async function deleteDoc(ref: DocumentReference): Promise<void> {
  await commitWrites([{ op: 'delete', path: ref.path }], false)
}

class WriteBatch {
  readonly #writes: Write[] = []
  readonly #trusted: boolean

  constructor(trusted: boolean) {
    this.#trusted = trusted
  }

  set(ref: DocumentReference, data: DocData, options?: { merge?: boolean }): this {
    this.#writes.push({ op: 'set', path: ref.path, data, merge: options?.merge === true })
    return this
  }

  update(ref: DocumentReference, data: DocData): this {
    this.#writes.push({ op: 'update', path: ref.path, data })
    return this
  }

  delete(ref: DocumentReference): this {
    this.#writes.push({ op: 'delete', path: ref.path })
    return this
  }

  async commit(): Promise<void> {
    await commitWrites(this.#writes, this.#trusted)
  }
}

export function writeBatch(_db: DemoDb): WriteBatch {
  return new WriteBatch(false)
}

// 本番では Workers が行う書き込み（見本版では src/demo/api.ts と responder.ts が使う）
export function serverBatch(): WriteBatch {
  return new WriteBatch(true)
}

// ---- 購読 ----

type Snapshot = DocumentSnapshot | QuerySnapshot

interface Listener {
  target: DocumentReference | Query
  next: (snapshot: Snapshot) => void
  error?: (error: Error) => void
  // 前回知らせた結果。同じなら知らせない
  lastKey: string | null
}

const listeners = new Set<Listener>()

function snapshotKey(snapshot: Snapshot): string {
  const entries = snapshot instanceof DocumentSnapshot
    ? [[snapshot.ref.path, snapshot.exists() ? encodeValue(snapshot.data()) : null]]
    : snapshot.docs.map((item) => [item.ref.path, encodeValue(item.data())])
  return JSON.stringify(entries)
}

function deliver(listener: Listener): void {
  if (!listeners.has(listener)) return
  let snapshot: Snapshot
  try {
    snapshot = listener.target instanceof DocumentReference ? readDocument(listener.target) : runQuery(listener.target)
  } catch (error) {
    listeners.delete(listener)
    listener.error?.(error as Error)
    return
  }
  const key = snapshotKey(snapshot)
  if (key === listener.lastKey) return
  listener.lastKey = key
  try {
    listener.next(snapshot)
  } catch (error) {
    console.error(error)
  }
}

// 書き込みのあと、すべての購読に新しい結果を知らせる。書き込みの完了より先に知らせるのは本番と同じ
function notifyListeners(): Promise<void> {
  return new Promise((resolve) => {
    queueMicrotask(() => {
      // 知らせている間に購読が増えたり減ったりしても、その時点の購読だけに知らせる
      for (const listener of Array.from(listeners)) deliver(listener)
      resolve()
    })
  })
}

onDocsReplaced(() => {
  void notifyListeners()
})

type SnapshotCallback = (snapshot: Snapshot) => void
type ErrorCallback = (error: Error) => void

// onSnapshot(参照, 次の結果, エラー) と onSnapshot(参照, オプション, 次の結果, エラー) の両方に対応する
export function onSnapshot(target: DocumentReference | CollectionReference | Query, ...args: unknown[]): () => void {
  const callbacks = args.filter((arg) => typeof arg === 'function') as [SnapshotCallback, ErrorCallback?]
  const listener: Listener = {
    target: target instanceof DocumentReference ? target : toQuery(target),
    next: callbacks[0],
    error: callbacks[1],
    lastKey: null,
  }
  listeners.add(listener)
  // 本番と同じく、最初の結果もあとから知らせる
  queueMicrotask(() => deliver(listener))
  return () => {
    listeners.delete(listener)
  }
}

export type { CollectionReference, DocumentReference, DocumentSnapshot, Query, QuerySnapshot, QueryConstraint, WriteBatch }
export type { DocumentSnapshot as QueryDocumentSnapshot }
