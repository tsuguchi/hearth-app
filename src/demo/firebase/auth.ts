import { notifyUnavailable } from '../notice'
import { DEMO_EMAIL_LABEL, DEMO_UID } from '../policy'
import { FirebaseError } from './app'

// 見本版で firebase/auth の代わりに使うもの（vite.demo.config.ts で差し替える）。
// 開くとすぐ「ゲスト」としてログインした状態（メールアドレスの確認済み・利用者の印つき）になる。
// ログアウト・パスワードの確認・メールの送信は、見本版では使えない

// 本番の User のうち、アプリが使う項目だけを持つ
const GUEST = {
  uid: DEMO_UID,
  displayName: 'ゲスト',
  email: DEMO_EMAIL_LABEL,
  emailVerified: true,
  photoURL: null,
  async getIdToken(_forceRefresh?: boolean): Promise<string> {
    return 'demo'
  },
  async getIdTokenResult(_forceRefresh?: boolean): Promise<{ claims: Record<string, unknown> }> {
    // 利用者の印（member）はあり、運営者の印（admin）はない。運営者の画面は出さない
    return { claims: { member: true } }
  },
  async reload(): Promise<void> {},
}

type DemoUser = typeof GUEST

const demoAuth: { currentUser: DemoUser, languageCode: string | null } = { currentUser: GUEST, languageCode: null }

export function getAuth(_app?: unknown): typeof demoAuth {
  return demoAuth
}

export function connectAuthEmulator(..._args: unknown[]): void {}

function announce(next: (user: DemoUser) => void): () => void {
  let active = true
  // 本番と同じく、ログインの状態はあとから知らせる
  queueMicrotask(() => {
    if (active) next(GUEST)
  })
  return () => {
    active = false
  }
}

export function onIdTokenChanged(_auth: unknown, next: (user: DemoUser) => void): () => void {
  return announce(next)
}

export function onAuthStateChanged(_auth: unknown, next: (user: DemoUser) => void): () => void {
  return announce(next)
}

function unavailable(): FirebaseError {
  notifyUnavailable()
  return new FirebaseError('auth/operation-not-allowed', '見本版では使えません')
}

// ログアウトは見本版では使えない。知らせを出し、ログインしたままにする
export async function signOut(_auth: unknown): Promise<void> {
  notifyUnavailable()
}

export async function signInWithEmailAndPassword(..._args: unknown[]): Promise<never> {
  throw unavailable()
}

export async function reauthenticateWithCredential(..._args: unknown[]): Promise<never> {
  throw unavailable()
}

export async function sendEmailVerification(..._args: unknown[]): Promise<void> {
  notifyUnavailable()
}

export async function sendPasswordResetEmail(..._args: unknown[]): Promise<void> {
  notifyUnavailable()
}

export const EmailAuthProvider = {
  credential(email: string, _password: string): { providerId: string, email: string } {
    return { providerId: 'password', email }
  },
}
