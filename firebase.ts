import { getApp, getApps, initializeApp } from 'firebase/app'
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth'
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore'
import firebaseConfig from './firebase-applet-config.json'

export const ADMIN_EMAIL = 'tahamerzelkad100@gmail.com'

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig)
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId)
export const auth = getAuth(app)

setPersistence(auth, browserLocalPersistence).catch(() => {})

const chatGoogleProvider = new GoogleAuthProvider()
chatGoogleProvider.setCustomParameters({ prompt: 'select_account' })

const REDIRECT_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
])

export async function signInWithGoogle() {
  try {
    return await signInWithPopup(auth, chatGoogleProvider)
  } catch (err: any) {
    const code = typeof err?.code === 'string' ? err.code : ''
    if (REDIRECT_FALLBACK_CODES.has(code)) {
      await signInWithRedirect(auth, chatGoogleProvider)
      return null
    }
    throw err
  }
}

export async function signInWithGoogleRedirect() {
  return signInWithRedirect(auth, chatGoogleProvider)
}

export async function completeGoogleRedirect() {
  return getRedirectResult(auth)
}

export function formatAuthError(err: unknown, lang: 'ar' | 'en'): string {
  const code = typeof (err as any)?.code === 'string' ? (err as any).code : ''
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return lang === 'ar'
      ? 'تم إغلاق نافذة تسجيل الدخول قبل إتمامها. أعد المحاولة أو استعمل الزر البديل.'
      : 'Sign-in window was closed. Please try again or use redirect sign-in.'
  }
  if (code === 'auth/popup-blocked') {
    return lang === 'ar'
      ? 'المتصفح منع النافذة المنبثقة. اضغط على زر تسجيل الدخول البديل بالأسفل.'
      : 'Popup was blocked by your browser. Tap the redirect sign-in button below.'
  }
  if (code === 'auth/network-request-failed') {
    return lang === 'ar'
      ? 'تعذر الاتصال بالإنترنت. تحقق من الشبكة ثم أعد المحاولة.'
      : 'Network error. Please check your connection and try again.'
  }
  if (code === 'auth/unauthorized-domain') {
    return lang === 'ar'
      ? 'هذا الرابط غير مضاف في إعدادات النطاقات المسموحة في Firebase.'
      : 'This domain is not authorized in Firebase Authentication settings.'
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return lang === 'ar'
      ? 'هذا الحساب مسجّل بطريقة دخول مختلفة.'
      : 'An account already exists with a different sign-in method.'
  }
  if (code === 'auth/too-many-requests') {
    return lang === 'ar'
      ? 'محاولات كثيرة متتالية. انتظر دقيقة ثم أعد المحاولة.'
      : 'Too many attempts. Please wait a minute and try again.'
  }
  return lang === 'ar'
    ? `فشل تسجيل الدخول${code ? ` (${code})` : ''}. أعد المحاولة أو استعمل الدخول البديل.`
    : `Sign-in failed${code ? ` (${code})` : ''}. Try again or use redirect sign-in.`
}

export async function signOutFirebase() {
  return signOut(auth)
}

export function isVerifiedAdmin(user: { email?: string | null; emailVerified?: boolean } | null | undefined): boolean {
  return Boolean(user && user.emailVerified === true && user.email === ADMIN_EMAIL)
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string
  operationType: OperationType
  path: string | null
  authInfo: {
    userId?: string | null
    email?: string | null
    emailVerified?: boolean | null
    isAnonymous?: boolean | null
    tenantId?: string | null
    providerInfo?: {
      providerId?: string | null
      email?: string | null
    }[]
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  }
  console.error('Firestore Error:', JSON.stringify(errInfo))
  throw new Error(JSON.stringify(errInfo))
}

export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'))
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.')
    }
  }
}

testConnection()
