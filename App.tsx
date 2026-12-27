import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import type { User } from 'firebase/auth'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import {
  auth,
  completeGoogleRedirect,
  db,
  formatAuthError,
  handleFirestoreError,
  isVerifiedAdmin,
  OperationType,
  signInWithGoogle,
  signInWithGoogleRedirect,
  signOutFirebase,
} from './firebase'
import {
  ANIM,
  dict,
  extractInviteToken,
  isGroupAdmin,
  isSafeMedia,
  lsGet,
  lsJson,
  lsSet,
  QUICK_REACTIONS,
  STATUS_PRESETS,
  STICKERS,
  tsToIso,
  uploadMediaFile,
} from './lib'
import type { AdminNotification, CallRecord, Chat, Msg, Profile, StatusItem } from './lib'
import { DriveModal } from './DriveModal'
import type { DriveFile } from './drive'
import { AdminPanel } from './AdminPanel'
import { GroupSettingsModal } from './GroupSettingsModal'
import { JoinInviteModal } from './JoinInviteModal'
import { StatusCreatorModal, StatusViewerModal } from './StatusModal'
import { AudioBubble } from './AudioBubble'
import CallModal from './CallModal'
import type { ActiveCallSession } from './CallModal'
import { PWAInstallButton } from './PWAInstall'
import {
  BackIcon,
  CameraIcon,
  ChatsIcon,
  DoubleCheckIcon,
  GroupsIcon,
  LinkIcon,
  LogoMark,
  MicIcon,
  MoreIcon,
  NewChatFabIcon,
  PhoneIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  SettingsIcon,
  ShieldIcon,
  SmileIcon,
  UpdatesIcon,
  VerifiedIcon,
  VideoIcon,
} from './icons'

const GENERAL_ID = 'general'
const PENDING_INVITE_KEY = 'whatschat_pending_invite'

type K = keyof typeof dict.en
type Lang = 'ar' | 'en'
type NavTab = 'chats' | 'updates' | 'communities' | 'calls' | 'settings'
type ChatSubTab = 'all' | 'groups' | 'unread'
type Wallpaper = 'doodle' | 'emerald' | 'sand' | 'plain' | 'custom'
type WallpaperDim = 0 | 20 | 40 | 60

const WALLPAPER_CLASS: Record<Wallpaper, string> = {
  doodle: 'chat-bg',
  emerald: 'salam-wall-emerald',
  sand: 'salam-wall-sand',
  plain: 'salam-wall-plain',
  custom: 'bg-[#0b141a]',
}

const WALLPAPER_DIM_CLASS: Record<WallpaperDim, string> = {
  0: 'bg-transparent',
  20: 'bg-black/20',
  40: 'bg-black/40',
  60: 'bg-black/60',
}

async function compressWallpaperImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('NOT_IMAGE')
  }
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('LOAD_FAILED'))
      el.src = objectUrl
    })
    const encode = (maxSide: number, quality: number) => {
      const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
      const w = Math.max(1, Math.round((img.naturalWidth || 1) * ratio))
      const h = Math.max(1, Math.round((img.naturalHeight || 1) * ratio))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('NO_CANVAS')
      ctx.drawImage(img, 0, 0, w, h)
      return canvas.toDataURL('image/jpeg', quality)
    }
    let out = encode(1280, 0.78)
    if (out.length > 1600000) {
      out = encode(960, 0.55)
    }
    return out
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

type Ctx = {
  t: (k: K) => string
  lang: Lang
  setLang: (l: Lang) => void
  dark: boolean
  setDark: (d: boolean) => void
  wallpaper: Wallpaper
  setWallpaper: (w: Wallpaper) => void
  customWallpaper: string
  setCustomWallpaper: (dataUrl: string) => boolean
  customWallpaperDim: WallpaperDim
  setCustomWallpaperDim: (dim: WallpaperDim) => void
  toast: (msg: string) => void
}
const C = createContext<Ctx>(null as unknown as Ctx)
const useC = () => useContext(C)

const inp = 'rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#2a3942] px-3 py-2 outline-none focus:border-wa'
const btn = 'rounded-full bg-wa text-white px-5 py-2.5 font-semibold disabled:opacity-50 shadow-sm hover:bg-wad transition'
const fmt = (s: string, lang: string, o: Intl.DateTimeFormatOptions) => {
  if (!s) return ''
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(lang, o)
}
const snip = (m?: Msg, voiceLabel = 'Voice message') =>
  !m
    ? ''
    : m.kind === 'text'
      ? m.body || ''
      : m.kind === 'sticker'
        ? '🎭 ' + (m.body || '')
        : m.kind === 'audio'
          ? '🎤 ' + (m.body || voiceLabel)
          : ({ image: '🖼️', video: '🎬', file: '📎' } as Record<string, string>)[m.kind] + ' ' + (m.body || '')
const isOnlineRecent = (lastSeenIso: string) => {
  if (!lastSeenIso) return false
  const ts = new Date(lastSeenIso).getTime()
  return !Number.isNaN(ts) && Date.now() - ts < 5 * 60 * 1000
}

function makeDocId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)
}

function playMessageChime() {
  try {
    if (lsGet('sound', '1') === '0') return
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(660, ctx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08)
    gain.gain.setValueAtTime(0.05, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.18)
    setTimeout(() => { ctx.close().catch(() => {}) }, 300)
  } catch {}
}

function mapProfile(id: string, d: any): Profile {
  return {
    id,
    username: typeof d?.username === 'string' && d.username ? d.username : 'user',
    avatar_url: typeof d?.avatar_url === 'string' ? d.avatar_url : '',
    about: typeof d?.about === 'string' ? d.about : '',
    banned: Boolean(d?.banned),
    deleted: Boolean(d?.deleted),
    last_seen: tsToIso(d?.last_seen),
    createdAt: tsToIso(d?.createdAt),
  }
}

function mapChat(id: string, d: any, lastRead = ''): Chat {
  return {
    id,
    is_group: Boolean(d?.is_group),
    name: typeof d?.name === 'string' ? d.name : '',
    description: typeof d?.description === 'string' ? d.description : '',
    avatar_url: typeof d?.avatar_url === 'string' ? d.avatar_url : '',
    created_by: typeof d?.created_by === 'string' ? d.created_by : '',
    memberIds: Array.isArray(d?.memberIds) ? d.memberIds.filter((x: unknown): x is string => typeof x === 'string') : [],
    adminIds: Array.isArray(d?.adminIds) ? d.adminIds.filter((x: unknown): x is string => typeof x === 'string') : [],
    onlyAdminsSend: Boolean(d?.onlyAdminsSend),
    onlyAdminsEditInfo: Boolean(d?.onlyAdminsEditInfo),
    inviteEnabled: Boolean(d?.inviteEnabled),
    inviteToken: typeof d?.inviteToken === 'string' ? d.inviteToken : '',
    pinnedMessageId: typeof d?.pinnedMessageId === 'string' ? d.pinnedMessageId : '',
    pinnedMessageText: typeof d?.pinnedMessageText === 'string' ? d.pinnedMessageText : '',
    last_message_text: typeof d?.last_message_text === 'string' ? d.last_message_text : '',
    last_message_sender: typeof d?.last_message_sender === 'string' ? d.last_message_sender : '',
    last_message_at: tsToIso(d?.last_message_at),
    last_read: lastRead,
  }
}

function mapReactions(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) {
      const uids = v.filter((x): x is string => typeof x === 'string')
      if (uids.length > 0) out[k] = uids
    }
  }
  return out
}

function mapMsg(id: string, d: any, cid: string): Msg {
  return {
    id,
    conversation_id: cid,
    sender_id: typeof d?.sender_id === 'string' ? d.sender_id : '',
    sender_name: typeof d?.sender_name === 'string' ? d.sender_name : '',
    kind: (['text', 'image', 'video', 'file', 'sticker', 'audio'].includes(d?.kind) ? d.kind : 'text') as Msg['kind'],
    body: typeof d?.body === 'string' ? d.body : '',
    media_url: typeof d?.media_url === 'string' ? d.media_url : '',
    reply_to: typeof d?.reply_to === 'string' ? d.reply_to : '',
    mentions: Array.isArray(d?.mentions) ? d.mentions.filter((x: unknown): x is string => typeof x === 'string') : [],
    edited: Boolean(d?.edited),
    edited_at: tsToIso(d?.edited_at),
    forwarded: Boolean(d?.forwarded),
    reactions: mapReactions(d?.reactions),
    created_at: tsToIso(d?.created_at),
  }
}

const Av = ({ n, u, s = 44 }: { n: string; u?: string | null; s?: number }) =>
  u && isSafeMedia(u)
    ? <img src={u} alt="" className="rounded-full object-cover shrink-0 bg-gray-200 dark:bg-gray-700" style={{ width: s, height: s }} />
    : <div className="rounded-full bg-wa text-white grid place-items-center shrink-0 font-bold" style={{ width: s, height: s, fontSize: Math.max(12, Math.round(s * 0.4)) }}>{(n || '?')[0].toUpperCase()}</div>

const Modal = ({ children, onClose }: { children: ReactNode; onClose: () => void }) =>
  <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] grid place-items-center p-4" onClick={onClose}>
    <div className="w-full max-w-md max-h-[90vh] overflow-auto rounded-2xl bg-white dark:bg-[#202c33] p-4 space-y-3 shadow-2xl" onClick={e => e.stopPropagation()}>{children}</div>
  </div>

function GoogleButton({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="gsi-material-button w-full" disabled={disabled} onClick={onClick}>
      <div className="gsi-material-button-state" />
      <div className="gsi-material-button-content-wrapper">
        <div className="gsi-material-button-icon">
          <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style={{ display: 'block' }}>
            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            <path fill="none" d="M0 0h48v48H0z" />
          </svg>
        </div>
        <span className="gsi-material-button-contents">{label}</span>
        <span style={{ display: 'none' }}>{label}</span>
      </div>
    </button>
  )
}

function readInitialInviteToken(): string {
  if (typeof window === 'undefined') return ''
  try {
    const params = new URLSearchParams(window.location.search)
    const raw = params.get('join')
    if (raw) {
      const clean = extractInviteToken(raw)
      if (clean) {
        sessionStorage.setItem(PENDING_INVITE_KEY, clean)
        params.delete('join')
        const nextSearch = params.toString()
        window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? '?' + nextSearch : ''}${window.location.hash}`)
        return clean
      }
    }
    return sessionStorage.getItem(PENDING_INVITE_KEY) || ''
  } catch {
    return ''
  }
}

export default function App() {
  const [fbUser, setFbUser] = useState<User | null | undefined>(undefined)
  const [lang, setLang] = useState<Lang>(() => (lsGet('lang', 'ar') === 'en' ? 'en' : 'ar'))
  const [dark, setDark] = useState(() => lsGet('dark') === '1')
  const [customWallpaper, setCustomWallpaperState] = useState<string>(() => {
    const raw = lsGet('custom_wallpaper', '')
    return raw.startsWith('data:image/') ? raw : ''
  })
  const [customWallpaperDim, setCustomWallpaperDim] = useState<WallpaperDim>(() => {
    const n = Number(lsGet('custom_wallpaper_dim', '20'))
    return n === 0 || n === 20 || n === 40 || n === 60 ? n : 20
  })
  const [wallpaper, setWallpaper] = useState<Wallpaper>(() => {
    const saved = lsGet('wallpaper', 'doodle')
    if (saved === 'custom') {
      const raw = lsGet('custom_wallpaper', '')
      return raw.startsWith('data:image/') ? 'custom' : 'doodle'
    }
    return saved === 'emerald' || saved === 'sand' || saved === 'plain' ? saved : 'doodle'
  })

  const setCustomWallpaper = useCallback((dataUrl: string): boolean => {
    if (!dataUrl) {
      try { localStorage.removeItem('custom_wallpaper') } catch {}
      setCustomWallpaperState('')
      return true
    }
    try {
      localStorage.setItem('custom_wallpaper', dataUrl)
      setCustomWallpaperState(dataUrl)
      return true
    } catch {
      return false
    }
  }, [])
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const toast = useCallback((msg: string) => {
    setToastMsg(msg)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToastMsg(null), 4000)
  }, [])

  useEffect(() => {
    readInitialInviteToken()
    completeGoogleRedirect().catch(err => {
      const code = typeof (err as any)?.code === 'string' ? (err as any).code : ''
      if (code && code !== 'auth/no-current-user') {
        toast(formatAuthError(err, lang))
      }
    })
    const unsub = onAuthStateChanged(auth, u => setFbUser(u))
    return () => {
      unsub()
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [lang, toast])

  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
    document.documentElement.lang = lang
    lsSet('lang', lang)
  }, [lang])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    lsSet('dark', dark ? '1' : '0')
  }, [dark])

  useEffect(() => {
    lsSet('wallpaper', wallpaper)
  }, [wallpaper])

  useEffect(() => {
    lsSet('custom_wallpaper_dim', String(customWallpaperDim))
  }, [customWallpaperDim])

  const v: Ctx = {
    t: k => dict[lang][k],
    lang,
    setLang,
    dark,
    setDark,
    wallpaper,
    setWallpaper,
    customWallpaper,
    setCustomWallpaper,
    customWallpaperDim,
    setCustomWallpaperDim,
    toast,
  }
  return (
    <C.Provider value={v}>
      {fbUser === undefined
        ? (
          <div className="h-[100dvh] grid place-items-center chat-bg">
            <div className="flex flex-col items-center gap-3">
              <LogoMark className="w-16 h-16" />
              <span className="font-bold text-[#075E54] dark:text-[#25d366] text-xl">Salam</span>
            </div>
          </div>
        )
        : fbUser
          ? <Main key={fbUser.uid} fbUser={fbUser} />
          : <Auth />}
      {toastMsg && (
        <div className="fixed bottom-20 sm:bottom-5 inset-x-4 sm:inset-x-auto sm:end-5 z-[80] max-w-sm rounded-2xl bg-[#111b21] text-white px-4 py-3 shadow-xl flex items-center justify-between gap-3 text-sm border border-[#128C7E]/40">
          <span>{toastMsg}</span>
          <button type="button" onClick={() => setToastMsg(null)} className="text-gray-400 hover:text-white shrink-0">✕</button>
        </div>
      )}
    </C.Provider>
  )
}

function Auth() {
  const { t, lang, setLang, dark, setDark } = useC()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const hasInvite = Boolean(typeof window !== 'undefined' && sessionStorage.getItem(PENDING_INVITE_KEY))

  const handleGoogle = async () => {
    setBusy(true); setMsg('')
    try {
      await signInWithGoogle()
    } catch (err) {
      setMsg(formatAuthError(err, lang))
    } finally {
      setBusy(false)
    }
  }

  const handleRedirect = async () => {
    setBusy(true); setMsg('')
    try {
      await signInWithGoogleRedirect()
    } catch (err) {
      setMsg(formatAuthError(err, lang))
      setBusy(false)
    }
  }

  return (
    <div className="h-[100dvh] grid place-items-center p-4 chat-bg">
      <div className="w-full max-w-sm bg-white dark:bg-[#202c33] rounded-3xl shadow-xl overflow-hidden border border-gray-100 dark:border-gray-700">
        <div className="bg-[#075E54] px-6 py-7 text-white text-center space-y-2 relative">
          <div className="absolute top-3 end-3 flex items-center gap-2 text-xs">
            <PWAInstallButton lang={lang} />
            <button type="button" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} className="px-2 py-1 rounded-full bg-white/15 font-bold">
              {lang === 'ar' ? 'EN' : 'ع'}
            </button>
            <button type="button" onClick={() => setDark(!dark)} className="px-2 py-1 rounded-full bg-white/15">
              {dark ? '☀️' : '🌙'}
            </button>
          </div>
          <div className="mx-auto w-16 h-16 rounded-2xl bg-white grid place-items-center shadow-md">
            <LogoMark className="w-11 h-11" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight pt-1">Salam</h1>
          <p className="text-xs text-white/85">{t('appTagline')}</p>
        </div>
        <div className="p-6 space-y-3 text-center">
          {hasInvite && (
            <p className="text-xs rounded-xl bg-[#128C7E]/10 text-[#075E54] dark:text-[#25d366] font-semibold px-3 py-2">
              🔗 {lang === 'ar' ? 'سجّل الدخول للانضمام إلى المجموعة عبر رابط الدعوة.' : 'Sign in to join the group via your invite link.'}
            </p>
          )}
          {msg && <p className="text-xs rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 px-3 py-2">{msg}</p>}
          <GoogleButton label={busy ? t('signingIn') : t('googleSignIn')} disabled={busy} onClick={handleGoogle} />
          <button
            type="button"
            disabled={busy}
            onClick={handleRedirect}
            className="w-full py-2.5 rounded-full border border-gray-200 dark:border-gray-700 text-xs font-semibold text-[#075E54] dark:text-[#25d366] hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50 transition"
          >
            {lang === 'ar' ? 'مشكلة في الدخول؟ جرّب الدخول البديل' : 'Trouble signing in? Use redirect sign-in'}
          </button>
        </div>
      </div>
    </div>
  )
}

type Row = { c: Chat; name: string; avatar: string; o?: Profile; lastText: string; lastAt: string; unread: boolean; muted: boolean }

function Main({ fbUser }: { fbUser: User }) {
  const uid = fbUser.uid
  const isAdmin = isVerifiedAdmin(fbUser)
  const { t, lang, setLang, dark, setDark, toast } = useC()

  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState('')
  const [bootAttempt, setBootAttempt] = useState(0)
  const [me, setMe] = useState<Profile | null>(null)
  const [banReason, setBanReason] = useState('')
  const [users, setUsers] = useState<Profile[]>([])
  const [generalChat, setGeneralChat] = useState<Chat | null>(null)
  const [privateChats, setPrivateChats] = useState<Chat[]>([])
  const [statuses, setStatuses] = useState<StatusItem[]>([])
  const [callsSent, setCallsSent] = useState<CallRecord[]>([])
  const [callsRecv, setCallsRecv] = useState<CallRecord[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [navTab, setNavTab] = useState<NavTab>('chats')
  const [chatSub, setChatSub] = useState<ChatSubTab>('all')
  const [showTopSearch, setShowTopSearch] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const [q, setQ] = useState('')
  const [modal, setModal] = useState<'new' | 'drive' | 'admin' | 'groupSettings' | 'newStatus' | null>(null)
  const [viewStatus, setViewStatus] = useState<StatusItem | null>(null)
  const [inviteToken, setInviteToken] = useState<string | null>(() => readInitialInviteToken() || null)
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null)
  const [groupCallPicker, setGroupCallPicker] = useState<{ chat: Chat; preferredType: 'voice' | 'video' } | null>(null)
  const [notifications, setNotifications] = useState<AdminNotification[]>([])
  const [mutedIds, setMutedIds] = useState<string[]>(() => lsJson<string[]>('muted_chats', []))
  const [lastReadMap, setLastReadMap] = useState<Record<string, string>>(() => lsJson<Record<string, string>>('last_read_map', {}))

  const seenNotifIds = useRef<Set<string> | null>(null)
  const handledCallIdsRef = useRef<Set<string>>(new Set())
  const toastRef = useRef(toast)
  toastRef.current = toast
  const activeRef = useRef<string | null>(active)
  activeRef.current = active

  const markChatRead = useCallback((cid: string, iso?: string) => {
    const val = iso || new Date().toISOString()
    setLastReadMap(prev => {
      if (prev[cid] && prev[cid] >= val) return prev
      const next = { ...prev, [cid]: val }
      lsSet('last_read_map', JSON.stringify(next))
      return next
    })
  }, [])

  const toggleMuteChat = useCallback((cid: string) => {
    setMutedIds(prev => {
      const next = prev.includes(cid) ? prev.filter(x => x !== cid) : [...prev, cid]
      lsSet('muted_chats', JSON.stringify(next))
      return next
    })
  }, [])

  // 1. Bootstrap user, private record, general chat
  useEffect(() => {
    let alive = true
    setBooting(true)
    setBootError('')
    const init = async () => {
      const userRef = doc(db, 'users', uid)
      const userSnap = await getDoc(userRef)

      if (!userSnap.exists()) {
        const rawName = (fbUser.displayName || fbUser.email?.split('@')[0] || 'user').trim().replace(/\s+/g, '_').slice(0, 40)
        const safeName = rawName || 'user'
        const safeAvatar = fbUser.photoURL && isSafeMedia(fbUser.photoURL) ? fbUser.photoURL.slice(0, 1000) : ''

        await setDoc(userRef, {
          uid,
          username: safeName,
          avatar_url: safeAvatar,
          about: '',
          banned: false,
          deleted: false,
          last_seen: serverTimestamp(),
          createdAt: serverTimestamp(),
        })

        try {
          await setDoc(doc(db, 'user_private', uid), {
            uid,
            email: (fbUser.email || '').slice(0, 160),
            banReason: '',
            createdAt: serverTimestamp(),
          })
        } catch {}

        if (!isAdmin) {
          try {
            await setDoc(doc(db, 'admin_notifications', uid), {
              id: uid,
              type: 'new_user',
              userUid: uid,
              username: safeName,
              userEmail: (fbUser.email || '').slice(0, 160),
              read: false,
              createdAt: serverTimestamp(),
            })
          } catch {}
        }
      } else {
        const existing = mapProfile(userSnap.id, userSnap.data())
        if (!existing.banned && !existing.deleted) {
          updateDoc(userRef, { last_seen: serverTimestamp() }).catch(() => {})
        } else {
          if (alive) setMe(existing)
          if (alive) setBooting(false)
          return
        }
      }

      try {
        const genRef = doc(db, 'conversations', GENERAL_ID)
        const genSnap = await getDoc(genRef)
        if (!genSnap.exists()) {
          await setDoc(genRef, {
            id: GENERAL_ID,
            is_group: true,
            name: 'WhatsChat 👋',
            description: '',
            avatar_url: '',
            created_by: uid,
            memberIds: [],
            adminIds: [],
            onlyAdminsSend: false,
            onlyAdminsEditInfo: false,
            inviteEnabled: false,
            inviteToken: '',
            pinnedMessageId: '',
            pinnedMessageText: '',
            last_message_text: '',
            last_message_sender: '',
            last_message_at: serverTimestamp(),
            createdAt: serverTimestamp(),
          })
        }

        const memRef = doc(db, 'conversations', GENERAL_ID, 'members', uid)
        const memSnap = await getDoc(memRef)
        if (!memSnap.exists()) {
          await setDoc(memRef, {
            user_id: uid,
            conversation_id: GENERAL_ID,
            role: 'member',
            last_read: serverTimestamp(),
          })
        }
      } catch {}

      if (alive) setBooting(false)
    }

    init().catch(err => {
      const msg = err?.message || 'Setup failed'
      if (alive) {
        setBootError(msg)
        toastRef.current(msg)
        setBooting(false)
      }
    })

    return () => { alive = false }
  }, [uid, fbUser.displayName, fbUser.email, fbUser.photoURL, isAdmin, bootAttempt])

  // 2. Own profile listener (instant kick if banned/deleted)
  useEffect(() => {
    return onSnapshot(doc(db, 'users', uid), snap => {
      if (snap.exists()) setMe(mapProfile(snap.id, snap.data()))
    }, () => {})
  }, [uid])

  useEffect(() => {
    if (!me?.banned || me?.deleted) return
    getDoc(doc(db, 'user_private', uid)).then(s => {
      if (s.exists() && typeof s.data()?.banReason === 'string') setBanReason(s.data().banReason)
    }).catch(() => {})
  }, [me?.banned, me?.deleted, uid])

  const isAccountActive = Boolean(me && !me.banned && !me.deleted)

  // 3. Users listener
  useEffect(() => {
    if (!isAccountActive) return
    return onSnapshot(query(collection(db, 'users'), limit(100)), snap => {
      setUsers(snap.docs.map(d => mapProfile(d.id, d.data())))
    }, err => { handleFirestoreError(err, OperationType.LIST, 'users') })
  }, [isAccountActive])

  // 4. Conversations listener
  useEffect(() => {
    if (!isAccountActive) return
    const unsubGen = onSnapshot(doc(db, 'conversations', GENERAL_ID), snap => {
      if (snap.exists()) setGeneralChat(mapChat(snap.id, snap.data()))
    }, () => {})
    const unsubChats = onSnapshot(
      query(collection(db, 'conversations'), where('memberIds', 'array-contains', uid), limit(50)),
      snap => setPrivateChats(snap.docs.filter(d => d.id !== GENERAL_ID).map(d => mapChat(d.id, d.data()))),
      err => { handleFirestoreError(err, OperationType.LIST, 'conversations') }
    )
    return () => { unsubGen(); unsubChats() }
  }, [isAccountActive, uid])

  // 5. Statuses listener
  useEffect(() => {
    if (!isAccountActive) return
    return onSnapshot(
      query(collection(db, 'statuses'), orderBy('createdAt', 'desc'), limit(40)),
      snap => {
        setStatuses(snap.docs.map(d => {
          const x = d.data()
          return {
            id: d.id,
            uid: String(x.uid || ''),
            username: String(x.username || 'user'),
            userAvatar: String(x.userAvatar || ''),
            kind: x.kind === 'image' ? 'image' : 'text',
            text: String(x.text || ''),
            bgColor: String(x.bgColor || '#008069'),
            media_url: String(x.media_url || ''),
            createdAt: tsToIso(x.createdAt),
          }
        }))
      },
      () => {}
    )
  }, [isAccountActive])

  // 6. Call logs listeners (sent + received)
  useEffect(() => {
    if (!isAccountActive) return
    const mapCall = (id: string, x: any): CallRecord => ({
      id,
      callerUid: String(x.callerUid || ''),
      callerName: String(x.callerName || ''),
      callerAvatar: String(x.callerAvatar || ''),
      calleeUid: String(x.calleeUid || ''),
      calleeName: String(x.calleeName || ''),
      calleeAvatar: String(x.calleeAvatar || ''),
      conversationId: String(x.conversationId || ''),
      callType: x.callType === 'video' ? 'video' : x.callType === 'group' ? 'group' : 'voice',
      status: x.status === 'ringing' || x.status === 'accepted' || x.status === 'declined' || x.status === 'ended' || x.status === 'missed' ? x.status : undefined,
      offer: typeof x.offer === 'string' ? x.offer : undefined,
      answer: typeof x.answer === 'string' ? x.answer : undefined,
      endedAt: tsToIso(x.endedAt),
      createdAt: tsToIso(x.createdAt),
    })
    const u1 = onSnapshot(query(collection(db, 'calls'), where('callerUid', '==', uid), limit(30)), s => {
      setCallsSent(s.docs.map(d => mapCall(d.id, d.data())))
    }, () => {})
    const u2 = onSnapshot(query(collection(db, 'calls'), where('calleeUid', '==', uid), limit(30)), s => {
      setCallsRecv(s.docs.map(d => mapCall(d.id, d.data())))
    }, () => {})
    return () => { u1(); u2() }
  }, [isAccountActive, uid])

  // 7. Admin-only new signup notifications
  useEffect(() => {
    if (!isAdmin || !isAccountActive) return
    return onSnapshot(
      query(collection(db, 'admin_notifications'), orderBy('createdAt', 'desc'), limit(50)),
      snap => {
        const items: AdminNotification[] = snap.docs.map(d => {
          const data = d.data()
          return {
            id: d.id,
            type: 'new_user',
            userUid: typeof data.userUid === 'string' ? data.userUid : d.id,
            username: typeof data.username === 'string' ? data.username : 'user',
            userEmail: typeof data.userEmail === 'string' ? data.userEmail : '',
            read: Boolean(data.read),
            createdAt: tsToIso(data.createdAt),
          }
        })
        if (seenNotifIds.current !== null) {
          items.filter(n => !seenNotifIds.current!.has(n.id) && !n.read).forEach(n => {
            const msg = `${t('newSignupToast')} ${n.username}${n.userEmail ? ` (${n.userEmail})` : ''}`
            toastRef.current(msg)
            playMessageChime()
            try {
              if (lsGet('notif') !== '0' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                new Notification(t('adminPanel'), { body: msg })
              }
            } catch {}
          })
        }
        seenNotifIds.current = new Set(items.map(n => n.id))
        setNotifications(items)
      },
      err => { handleFirestoreError(err, OperationType.LIST, 'admin_notifications') }
    )
  }, [isAdmin, isAccountActive, t])

  const unreadAlertsCount = notifications.filter(n => !n.read).length

  const callsList = useMemo(() => {
    const map = new Map<string, CallRecord>()
    callsSent.forEach(c => map.set(c.id, c))
    callsRecv.forEach(c => map.set(c.id, c))
    return Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
  }, [callsSent, callsRecv])

  const openChat = useCallback((cid: string) => {
    setActive(cid)
    markChatRead(cid, new Date().toISOString())
  }, [markChatRead])

  // Listen for real incoming WebRTC ringing calls
  useEffect(() => {
    if (!isAccountActive || !me || activeCall) return
    const now = Date.now()
    const ringing = callsRecv
      .filter(c => {
        if (c.status !== 'ringing') return false
        if (c.callType !== 'voice' && c.callType !== 'video') return false
        if (!c.offer) return false
        if (handledCallIdsRef.current.has(c.id)) return false
        const createdMs = c.createdAt ? Date.parse(c.createdAt) : now
        return Number.isFinite(createdMs) ? (now - createdMs) < 90000 : true
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    if (ringing.length > 0) {
      const incoming = ringing[0]
      handledCallIdsRef.current.add(incoming.id)
      setActiveCall({ mode: 'incoming', call: incoming })
    }
  }, [callsRecv, isAccountActive, me, activeCall])

  const initiateCall = useCallback((opts: { calleeUid: string; calleeName: string; calleeAvatar: string; conversationId: string; type: 'voice' | 'video' | 'group' }) => {
    if (!me) return
    if (opts.type === 'group' || !opts.calleeUid || opts.calleeUid === uid) {
      toast(lang === 'ar' ? 'اختر عضواً من المجموعة للاتصال به مباشرة.' : 'Select a group member to call directly.')
      return
    }
    if (activeCall) return
    const callId = makeDocId()
    handledCallIdsRef.current.add(callId)
    setActiveCall({
      mode: 'outgoing',
      callId,
      calleeUid: opts.calleeUid,
      calleeName: opts.calleeName,
      calleeAvatar: opts.calleeAvatar,
      conversationId: opts.conversationId,
      callType: opts.type,
    })
  }, [me, uid, activeCall, lang, toast])

  const startOrOpenDM = useCallback(async (targetUid: string) => {
    if (!targetUid || targetUid === uid) return
    const existing = privateChats.find(
      c => !c.is_group && c.memberIds.length === 2 && c.memberIds.includes(uid) && c.memberIds.includes(targetUid)
    )
    if (existing) { openChat(existing.id); setNavTab('chats'); return }
    const cid = makeDocId()
    const batch = writeBatch(db)
    batch.set(doc(db, 'conversations', cid), {
      id: cid, is_group: false, name: '', description: '', avatar_url: '',
      created_by: uid, memberIds: [uid, targetUid], adminIds: [],
      onlyAdminsSend: false, onlyAdminsEditInfo: false, inviteEnabled: false, inviteToken: '',
      pinnedMessageId: '', pinnedMessageText: '',
      last_message_text: '', last_message_sender: '', last_message_at: serverTimestamp(), createdAt: serverTimestamp(),
    })
    batch.set(doc(db, 'conversations', cid, 'members', uid), { user_id: uid, conversation_id: cid, role: 'admin', last_read: serverTimestamp() })
    batch.set(doc(db, 'conversations', cid, 'members', targetUid), { user_id: targetUid, conversation_id: cid, role: 'member', last_read: serverTimestamp() })
    try {
      await batch.commit()
      openChat(cid)
      setNavTab('chats')
    } catch (err: any) {
      toastRef.current(err?.message || 'Failed to start chat')
    }
  }, [uid, privateChats, openChat])

  const usersById = useMemo(() => {
    const m = new Map<string, Profile>()
    users.forEach(u => m.set(u.id, u))
    return m
  }, [users])

  const chats = useMemo(() => {
    const list: Chat[] = []
    if (generalChat) list.push(generalChat)
    privateChats.forEach(c => list.push(c))
    return list
  }, [generalChat, privateChats])

  const rows: Row[] = useMemo(() => {
    return chats
      .map(c => {
        const otherId = c.is_group ? '' : c.memberIds.find(id => id !== uid) || ''
        const o = otherId ? usersById.get(otherId) : undefined
        const name = c.is_group ? c.name || t('generalChat') : o?.username || '?'
        const avatar = c.is_group ? c.avatar_url : o?.avatar_url || ''
        const lr = lastReadMap[c.id] || ''
        const unread = Boolean(c.id !== active && c.last_message_at && c.last_message_sender && c.last_message_sender !== uid && (!lr || c.last_message_at > lr))
        const muted = mutedIds.includes(c.id)
        return { c, name, avatar, o, lastText: c.last_message_text, lastAt: c.last_message_at, unread, muted }
      })
      .sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || ''))
  }, [chats, uid, usersById, t, lastReadMap, active, mutedIds])

  const ql = q.trim().toLowerCase()
  const shown = rows.filter(r => {
    if (chatSub === 'groups' && !r.c.is_group) return false
    if (chatSub === 'unread' && !r.unread) return false
    return !ql || r.name.toLowerCase().includes(ql) || r.lastText.toLowerCase().includes(ql)
  })
  const groupsOnly = rows.filter(r => r.c.is_group)
  const channelsOnly = rows.filter(r => r.c.is_group && (r.c.id === GENERAL_ID || r.c.onlyAdminsSend))
  const unreadChatsCount = rows.filter(r => r.unread).length
  const cur = rows.find(r => r.c.id === active)

  const myLatestStatus = statuses.find(s => s.uid === uid)
  const otherStatuses = useMemo(() => {
    const seen = new Set<string>()
    return statuses.filter(s => {
      if (s.uid === uid || seen.has(s.uid)) return false
      seen.add(s.uid)
      return true
    })
  }, [statuses, uid])

  const storyUsers = useMemo(() => {
    return users.filter(u => u.id !== uid && !u.deleted && !u.banned).slice(0, 14)
  }, [users, uid])

  const closeInviteModal = () => {
    try { sessionStorage.removeItem(PENDING_INVITE_KEY) } catch {}
    setInviteToken(null)
  }

  if (booting) {
    return (
      <div className="h-[100dvh] grid place-items-center chat-bg">
        <div className="flex flex-col items-center gap-3">
          <LogoMark className="w-14 h-14" />
          <span className="text-sm text-gray-500">{t('loading')}</span>
        </div>
      </div>
    )
  }

  if (bootError && !me) {
    return (
      <div className="h-[100dvh] grid place-items-center p-4 chat-bg">
        <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#202c33] shadow-xl p-6 text-center space-y-3">
          <h2 className="text-lg font-extrabold text-[#075E54] dark:text-[#25d366]">
            {lang === 'ar' ? 'تعذر إكمال تسجيل الدخول' : 'Could not finish sign-in'}
          </h2>
          <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
            {lang === 'ar'
              ? 'حدث خطأ أثناء تحميل حسابك. تحقق من الاتصال ثم اضغط إعادة المحاولة.'
              : 'There was a problem loading your account. Check your connection and try again.'}
          </p>
          <p className="text-[11px] text-red-500 break-words">{bootError}</p>
          <div className="flex gap-2 pt-1">
            <button type="button" className={btn + ' flex-1'} onClick={() => setBootAttempt(n => n + 1)}>
              {lang === 'ar' ? 'إعادة المحاولة' : 'Retry'}
            </button>
            <button
              type="button"
              className="flex-1 rounded-full border border-gray-300 dark:border-gray-600 px-4 py-2.5 text-sm font-semibold"
              onClick={() => signOutFirebase()}
            >
              {t('logout')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (me?.deleted) {
    return (
      <div className="h-[100dvh] grid place-items-center p-4 chat-bg">
        <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#202c33] shadow-xl p-6 text-center space-y-3">
          <div className="text-5xl">🗑️</div>
          <h2 className="text-xl font-bold text-red-600 dark:text-red-400">{t('deletedTitle')}</h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">{t('deletedDesc')}</p>
          <button type="button" className={btn + ' w-full'} onClick={() => signOutFirebase()}>{t('logout')}</button>
        </div>
      </div>
    )
  }

  if (me?.banned) {
    return (
      <div className="h-[100dvh] grid place-items-center p-4 chat-bg">
        <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#202c33] shadow-xl p-6 text-center space-y-3">
          <div className="text-5xl">🚫</div>
          <h2 className="text-xl font-bold text-red-600 dark:text-red-400">{t('bannedTitle')}</h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">{t('bannedDesc')}</p>
          {banReason && <p className="text-xs rounded-xl bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 p-2">{t('banReason')}: {banReason}</p>}
          <button type="button" className={btn + ' w-full'} onClick={() => signOutFirebase()}>{t('logout')}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="h-[100dvh] overflow-hidden flex bg-white dark:bg-[#111b21]">
      {/* Left Navigation Sidebar / Mobile Main Screen */}
      <aside className={`${active ? 'hidden md:flex' : 'flex'} relative w-full md:w-[400px] shrink-0 flex-col border-e border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111b21]`}>
        {/* Emerald Salam Header */}
        <header className="relative flex items-center justify-between gap-2 px-4 py-3 bg-[#075E54] dark:bg-[#202c33] text-white shrink-0 shadow-sm">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-full bg-white grid place-items-center shrink-0 shadow-sm">
              <LogoMark className="w-5 h-5" />
            </div>
            <span className="font-extrabold text-[21px] tracking-tight truncate">Salam</span>
          </div>
          <div className="flex items-center gap-0.5 text-white">
            {isAdmin && (
              <button type="button" onClick={() => setModal('admin')} title={t('adminPanel')} className="relative p-2 rounded-full hover:bg-white/10">
                <ShieldIcon className="w-5 h-5" />
                {unreadAlertsCount > 0 && (
                  <span className="absolute top-0.5 end-0.5 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold grid place-items-center">
                    {unreadAlertsCount}
                  </span>
                )}
              </button>
            )}
            <button type="button" onClick={() => { setShowTopSearch(s => !s); if (navTab !== 'chats') setNavTab('chats') }} title={t('search')} className="p-2 rounded-full hover:bg-white/10">
              <SearchIcon className="w-5 h-5" />
            </button>
            <button type="button" onClick={() => setModal('newStatus')} title={t('myStatus')} className="p-2 rounded-full hover:bg-white/10">
              <CameraIcon className="w-5 h-5" />
            </button>
            <div className="relative">
              <button type="button" onClick={() => setShowMenu(m => !m)} className="p-2 rounded-full hover:bg-white/10">
                <MoreIcon className="w-5 h-5" />
              </button>
              {showMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowMenu(false)} />
                  <div className="absolute end-0 top-full mt-1 z-40 w-48 rounded-2xl bg-white dark:bg-[#2a3942] text-[#111b21] dark:text-[#e9edef] shadow-xl border border-gray-100 dark:border-gray-700 py-1.5 text-sm">
                    <button type="button" onClick={() => { setShowMenu(false); setModal('new') }} className="w-full px-4 py-2 text-start hover:bg-gray-100 dark:hover:bg-white/5">{t('newchat')} / {t('joinByLink')}</button>
                    <button type="button" onClick={() => { setShowMenu(false); setModal('drive') }} className="w-full px-4 py-2 text-start hover:bg-gray-100 dark:hover:bg-white/5">📁 {t('drive')}</button>
                    <button type="button" onClick={() => { setShowMenu(false); setDark(!dark) }} className="w-full px-4 py-2 text-start hover:bg-gray-100 dark:hover:bg-white/5">{dark ? '☀️' : '🌙'} {t('dark')}</button>
                    <button type="button" onClick={() => { setShowMenu(false); setLang(lang === 'ar' ? 'en' : 'ar') }} className="w-full px-4 py-2 text-start hover:bg-gray-100 dark:hover:bg-white/5">🌐 {lang === 'ar' ? 'English' : 'العربية'}</button>
                    <button type="button" onClick={() => { setShowMenu(false); setNavTab('settings') }} className="w-full px-4 py-2 text-start hover:bg-gray-100 dark:hover:bg-white/5">⚙️ {t('settings')}</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable Tab Content */}
        <div className="flex-1 overflow-auto pb-20">
          {navTab === 'chats' && (
            <>
              {showTopSearch && (
                <div className="px-3 pt-2 pb-1 bg-white dark:bg-[#111b21]">
                  <input
                    autoFocus
                    className={inp + ' w-full !rounded-full !bg-[#f0f2f5] dark:!bg-[#202c33] !border-0 text-sm'}
                    placeholder={t('search')}
                    value={q}
                    onChange={e => setQ(e.target.value)}
                  />
                </div>
              )}

              {/* Horizontal Stories Avatar Strip matching mockup */}
              <div className="flex items-start gap-3 overflow-x-auto no-scrollbar px-4 py-3 bg-white dark:bg-[#111b21] border-b border-gray-100 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => myLatestStatus ? setViewStatus(myLatestStatus) : setModal('newStatus')}
                  className="flex flex-col items-center gap-1 shrink-0 w-16"
                >
                  <div className="relative">
                    <div className={myLatestStatus ? 'status-ring' : 'status-ring-muted'}>
                      <div className="bg-white dark:bg-[#111b21] rounded-full p-[1.5px]">
                        <Av n={me?.username || ''} u={me?.avatar_url} s={48} />
                      </div>
                    </div>
                    <span
                      onClick={e => { e.stopPropagation(); setModal('newStatus') }}
                      className="absolute -bottom-0.5 -end-0.5 w-5 h-5 rounded-full bg-wa text-white border-2 border-white dark:border-[#111b21] grid place-items-center"
                    >
                      <PlusIcon className="w-3 h-3" />
                    </span>
                  </div>
                  <span className="text-[11px] font-medium truncate w-full text-center">{t('you')}</span>
                </button>
                {storyUsers.map(u => {
                  const st = otherStatuses.find(s => s.uid === u.id)
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => st ? setViewStatus(st) : startOrOpenDM(u.id)}
                      className="flex flex-col items-center gap-1 shrink-0 w-16"
                    >
                      <div className={st ? 'status-ring' : 'relative'}>
                        <div className="bg-white dark:bg-[#111b21] rounded-full p-[1.5px]">
                          <Av n={u.username} u={u.avatar_url} s={48} />
                        </div>
                        {!st && isOnlineRecent(u.last_seen) && (
                          <span className="absolute bottom-0.5 end-0.5 w-3 h-3 rounded-full bg-wabright border-2 border-white dark:border-[#111b21]" />
                        )}
                      </div>
                      <span className="text-[11px] text-gray-600 dark:text-gray-300 truncate w-full text-center">{u.username}</span>
                    </button>
                  )
                })}
              </div>

              {/* Clean Filter Chips: All, Unread, Groups */}
              <div className="flex items-center gap-2 px-3.5 py-2.5 bg-white dark:bg-[#111b21] border-b border-gray-100 dark:border-gray-800">
                {([
                  ['all', lang === 'ar' ? 'الكل' : 'All'],
                  ['unread', lang === 'ar' ? 'غير مقروءة' : 'Unread'],
                  ['groups', t('tabGroups')],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setChatSub(key)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                      chatSub === key
                        ? 'bg-[#075E54] dark:bg-[#00a884] text-white'
                        : 'bg-[#f0f2f5] dark:bg-[#202c33] text-[#54656f] dark:text-[#aebac1] hover:bg-gray-200 dark:hover:bg-[#2a3942]'
                    }`}
                  >
                    {label}
                    {key === 'unread' && unreadChatsCount > 0 ? ` (${unreadChatsCount})` : ''}
                  </button>
                ))}
              </div>

              {/* Clean Chat List */}
              <div>
                {shown.length === 0 && <p className="p-8 text-center text-gray-500 text-sm">{t('nores')}</p>}
                {shown.map(r => (
                  <button
                    key={r.c.id}
                    type="button"
                    onClick={() => openChat(r.c.id)}
                    className={`w-full flex items-center gap-3 px-4 py-3 text-start hover:bg-[#f5f6f6] dark:hover:bg-[#202c33] transition border-b border-gray-50 dark:border-gray-800/50 ${r.c.id === active ? 'bg-[#f0f2f5] dark:bg-[#2a3942]' : ''}`}
                  >
                    <div className="relative shrink-0">
                      <Av n={r.name} u={r.avatar} s={50} />
                      {!r.c.is_group && r.o && isOnlineRecent(r.o.last_seen) && (
                        <span className="absolute bottom-0 end-0 w-3 h-3 rounded-full bg-wabright border-2 border-white dark:border-[#111b21]" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-center gap-2">
                        <span className="font-bold text-[15px] text-[#111b21] dark:text-[#e9edef] truncate flex items-center gap-1">
                          {r.name}
                          {r.c.onlyAdminsSend && <VerifiedIcon className="w-3.5 h-3.5 shrink-0" />}
                        </span>
                        {r.lastAt && (
                          <span className={`text-[11px] shrink-0 ${r.unread ? 'text-wa2 font-bold' : 'text-gray-400'}`}>
                            {fmt(r.lastAt, lang, { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <div className="text-[13px] text-gray-500 dark:text-gray-400 truncate flex items-center gap-1">
                          {r.c.last_message_sender === uid && r.lastText && <DoubleCheckIcon className="w-3.5 h-3.5 text-sky-500 shrink-0" blue />}
                          <span className="truncate">{r.lastText || (r.c.is_group ? r.c.description || `${r.c.memberIds.length || users.length} ${t('members')}` : r.o?.about || '')}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {r.muted && <span className="text-xs text-gray-400">🔕</span>}
                          {r.unread && (
                            <span className="w-5 h-5 rounded-full bg-wa2 text-white text-[11px] font-bold grid place-items-center">1</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}

          {/* Tab 2: Updates & Status */}
          {navTab === 'updates' && (
            <div className="p-4 space-y-5">
              {/* My Status Card */}
              <button
                type="button"
                onClick={() => myLatestStatus ? setViewStatus(myLatestStatus) : setModal('newStatus')}
                className="w-full flex items-center gap-3 p-2 -mx-2 rounded-2xl hover:bg-gray-50 dark:hover:bg-[#202c33] text-start"
              >
                <div className="relative">
                  <div className={myLatestStatus ? 'status-ring' : ''}>
                    <Av n={me?.username || ''} u={me?.avatar_url} s={54} />
                  </div>
                  <span
                    onClick={e => { e.stopPropagation(); setModal('newStatus') }}
                    className="absolute -bottom-0.5 -end-0.5 w-6 h-6 rounded-full bg-wa text-white border-2 border-white dark:border-[#111b21] grid place-items-center"
                  >
                    <PlusIcon className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-base">{t('myStatus')}</div>
                  <div className="text-xs text-gray-500 truncate">{myLatestStatus ? myLatestStatus.text || t('recentUpdates') : t('myStatusSub')}</div>
                </div>
              </button>

              {/* Recent Updates Strip */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300">{t('recentUpdates')}</h3>
                {otherStatuses.length === 0 ? (
                  <p className="text-xs text-gray-400 py-3">{t('noStatuses')}</p>
                ) : (
                  <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                    {otherStatuses.map(st => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setViewStatus(st)}
                        className="flex flex-col items-center gap-1 shrink-0 w-18"
                      >
                        <div className="status-ring">
                          <div className="bg-white dark:bg-[#111b21] rounded-full p-[2px]">
                            <Av n={st.username} u={st.userAvatar} s={56} />
                          </div>
                        </div>
                        <span className="text-xs font-medium truncate max-w-[70px]">{st.username}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Channels List */}
              <div className="space-y-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300">{t('channels')}</h3>
                {channelsOnly.map(r => (
                  <div key={r.c.id} className="flex items-center gap-3 py-1">
                    <Av n={r.name} u={r.avatar} s={48} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1 font-bold text-sm truncate">
                        <span className="truncate">{r.name}</span>
                        <VerifiedIcon className="w-4 h-4 shrink-0" />
                      </div>
                      <div className="text-xs text-gray-500 truncate">{r.c.description || r.lastText || t('generalChat')}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => { openChat(r.c.id); setNavTab('chats') }}
                      className="px-4 py-1.5 rounded-full border border-wa text-wa dark:border-wa2 dark:text-wa2 text-xs font-bold hover:bg-wa/10 shrink-0"
                    >
                      {t('follow')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tab 3: Communities & Groups */}
          {navTab === 'communities' && (
            <div>
              <div className="flex items-center border-b border-gray-200 dark:border-gray-800 text-xs font-semibold">
                <button type="button" onClick={() => { setNavTab('chats'); setChatSub('groups') }} className="flex-1 flex flex-col items-center gap-0.5 py-2.5 border-b-[2.5px] border-transparent text-gray-500">
                  <GroupsIcon className="w-5 h-5" /><span>{t('tabGroups')}</span>
                </button>
                <button type="button" onClick={() => setNavTab('calls')} className="flex-1 flex flex-col items-center gap-0.5 py-2.5 border-b-[2.5px] border-transparent text-gray-500">
                  <PhoneIcon className="w-5 h-5" /><span>{t('tabCalls')}</span>
                </button>
                <button type="button" className="flex-1 flex flex-col items-center gap-0.5 py-2.5 border-b-[2.5px] border-wa text-wa dark:text-wa2">
                  <GroupsIcon className="w-5 h-5" /><span>{t('tabCommunities')}</span>
                </button>
              </div>
              <div className="p-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setModal('new')}
                  className="w-full flex items-center gap-3 p-3 rounded-2xl bg-[#f0f4f2] dark:bg-[#202c33] hover:bg-wa/10 transition text-start"
                >
                  <div className="w-11 h-11 rounded-2xl bg-wa text-white grid place-items-center shrink-0">
                    <PlusIcon className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="font-bold text-sm">{t('newchat')} / {t('joinByLink')}</div>
                    <div className="text-xs text-gray-500">{t('groupname')}</div>
                  </div>
                </button>
                {groupsOnly.length === 0 ? (
                  <p className="text-center text-gray-500 text-sm py-8">{t('noCommunities')}</p>
                ) : (
                  groupsOnly.map(r => (
                    <button
                      key={r.c.id}
                      type="button"
                      onClick={() => { openChat(r.c.id); setNavTab('chats') }}
                      className="w-full flex items-center gap-3 p-2 rounded-2xl hover:bg-gray-50 dark:hover:bg-[#202c33] text-start border-b border-gray-50 dark:border-gray-800/50"
                    >
                      <Av n={r.name} u={r.avatar} s={48} />
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-sm truncate flex items-center gap-1">
                          {r.name}
                          {r.c.onlyAdminsSend && <VerifiedIcon className="w-3.5 h-3.5 shrink-0" />}
                        </div>
                        <div className="text-xs text-gray-500 truncate">
                          {r.c.description || `${r.c.id === GENERAL_ID ? users.length : r.c.memberIds.length} ${t('members')}`}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Tab 4: Calls */}
          {navTab === 'calls' && (
            <div>
              <div className="flex items-center border-b border-gray-200 dark:border-gray-800 text-xs font-semibold">
                <button type="button" onClick={() => { setNavTab('chats'); setChatSub('groups') }} className="flex-1 flex flex-col items-center gap-0.5 py-2.5 border-b-[2.5px] border-transparent text-gray-500">
                  <GroupsIcon className="w-5 h-5" /><span>{t('tabGroups')}</span>
                </button>
                <button type="button" className="flex-1 flex flex-col items-center gap-0.5 py-2.5 border-b-[2.5px] border-wa text-wa dark:text-wa2">
                  <PhoneIcon className="w-5 h-5" /><span>{t('tabCalls')}</span>
                </button>
                <button type="button" onClick={() => setNavTab('communities')} className="flex-1 flex flex-col items-center gap-0.5 py-2.5 border-b-[2.5px] border-transparent text-gray-500">
                  <GroupsIcon className="w-5 h-5" /><span>{t('tabCommunities')}</span>
                </button>
              </div>
              <div className="p-4 space-y-4">
                <button
                  type="button"
                  onClick={async () => {
                    const url = window.location.origin + window.location.pathname
                    try { await navigator.clipboard.writeText(url); toast(t('copied')) } catch { toast(url) }
                  }}
                  className="w-full flex items-center gap-3 text-start"
                >
                  <div className="w-11 h-11 rounded-full bg-wa/15 text-wa grid place-items-center shrink-0">
                    <LinkIcon className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold text-sm">{t('createCallLink')}</div>
                    <div className="text-xs text-gray-500">{t('createCallLinkSub')}</div>
                  </div>
                </button>

                <div className="space-y-3 pt-2">
                  <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300">{t('callLog')}</h3>
                  {callsList.length === 0 ? (
                    <p className="text-xs text-gray-400 text-center py-8">{t('noCalls')}</p>
                  ) : (
                    callsList.map(call => {
                      const outgoing = call.callerUid === uid
                      const peerName = outgoing ? call.calleeName : call.callerName
                      const peerAvatar = outgoing ? call.calleeAvatar : call.callerAvatar
                      const peerUid = outgoing ? call.calleeUid : call.callerUid
                      const isMissedOrDeclined = !outgoing && (call.status === 'missed' || call.status === 'declined')
                      const label = call.callType === 'group'
                        ? t('groupCall')
                        : call.callType === 'video'
                          ? (outgoing ? t('outgoingVideo') : t('incomingVideo'))
                          : (outgoing ? t('outgoingVoice') : t('incomingVoice'))
                      const statusSuffix = call.status === 'missed'
                        ? (lang === 'ar' ? ' · فائتة' : ' · Missed')
                        : call.status === 'declined'
                          ? (lang === 'ar' ? ' · مرفوضة' : ' · Declined')
                          : ''
                      return (
                        <div key={call.id} className="flex items-center gap-3">
                          <Av n={peerName} u={peerAvatar} s={46} />
                          <div className="flex-1 min-w-0">
                            <div className={`font-bold text-sm truncate ${isMissedOrDeclined ? 'text-red-500' : ''}`}>{peerName}</div>
                            <div className="text-xs text-gray-500 flex items-center gap-1 flex-wrap">
                              <span className={isMissedOrDeclined ? 'text-red-500' : outgoing ? 'text-wa2' : 'text-[#075E54]'}>{outgoing ? '↗' : '↙'}</span>
                              <span>{label}{statusSuffix}</span>
                              {call.createdAt && <span>· {fmt(call.createdAt, lang, { hour: '2-digit', minute: '2-digit' })}</span>}
                            </div>
                          </div>
                          {call.callType !== 'group' && peerUid && peerUid !== uid && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                title={lang === 'ar' ? 'مكالمة صوتية' : 'Voice call'}
                                onClick={() => initiateCall({ calleeUid: peerUid, calleeName: peerName, calleeAvatar: peerAvatar, conversationId: call.conversationId, type: 'voice' })}
                                className="p-2 rounded-full text-wa hover:bg-wa/10"
                              >
                                <PhoneIcon className="w-5 h-5" />
                              </button>
                              <button
                                type="button"
                                title={lang === 'ar' ? 'مكالمة صوت + فيديو' : 'Video call'}
                                onClick={() => initiateCall({ calleeUid: peerUid, calleeName: peerName, calleeAvatar: peerAvatar, conversationId: call.conversationId, type: 'video' })}
                                className="p-2 rounded-full text-wa hover:bg-wa/10"
                              >
                                <VideoIcon className="w-5 h-5" />
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Tab 5: Settings */}
          {navTab === 'settings' && me && (
            <SettingsPanel
              me={me}
              isAdmin={isAdmin}
              unreadAlerts={unreadAlertsCount}
              onOpenAdmin={() => setModal('admin')}
              onOpenDrive={() => setModal('drive')}
            />
          )}
        </div>

        {/* Floating Action Button matching mockup */}
        {(navTab === 'chats' || navTab === 'updates' || navTab === 'calls') && (
          <button
            type="button"
            onClick={() => navTab === 'updates' ? setModal('newStatus') : setModal('new')}
            title={navTab === 'updates' ? t('myStatus') : t('newchat')}
            className="absolute bottom-20 end-4 z-20 w-14 h-14 rounded-2xl bg-wa text-white shadow-lg grid place-items-center hover:bg-wad transition"
          >
            {navTab === 'updates' ? <CameraIcon className="w-6 h-6" /> : navTab === 'calls' ? <PhoneIcon className="w-6 h-6" /> : <NewChatFabIcon className="w-6 h-6" />}
          </button>
        )}

        {/* Crisp 5-item Bottom Navigation Bar matching mockup */}
        <nav className="absolute bottom-0 inset-x-0 z-20 h-16 bg-white dark:bg-[#202c33] border-t border-gray-200 dark:border-gray-800 flex items-center justify-around px-1">
          {([
            ['chats', t('navChats'), <ChatsIcon key="c" className="w-6 h-6" filled={navTab === 'chats'} />],
            ['updates', t('navUpdates'), <UpdatesIcon key="u" className="w-6 h-6" />],
            ['communities', t('navCommunities'), <GroupsIcon key="g" className="w-6 h-6" />],
            ['calls', t('navCalls'), <PhoneIcon key="p" className="w-6 h-6" />],
            ['settings', t('navSettings'), <SettingsIcon key="s" className="w-6 h-6" />],
          ] as const).map(([key, label, icon]) => {
            const activeTab = navTab === key
            return (
              <button
                key={key}
                type="button"
                onClick={() => setNavTab(key)}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] transition ${
                  activeTab ? 'text-wa dark:text-wa2 font-bold' : 'text-gray-500 dark:text-gray-400 font-medium'
                }`}
              >
                <div className={`px-3 py-0.5 rounded-full ${activeTab ? 'bg-wa/10' : ''}`}>
                  {icon}
                </div>
                <span className="truncate max-w-full">{label}</span>
              </button>
            )
          })}
        </nav>
      </aside>

      {/* Main Chat Room Pane */}
      <main className={`${active ? 'flex' : 'hidden md:flex'} flex-1 min-w-0`}>
        {cur && me ? (
          <ChatView
            key={cur.c.id}
            r={cur}
            uid={uid}
            me={me}
            isAdmin={isAdmin}
            usersById={usersById}
            chats={rows}
            onToggleMute={() => toggleMuteChat(cur.c.id)}
            onOpenGroupSettings={() => setModal('groupSettings')}
            onCall={type => {
              if (cur.c.is_group) {
                setGroupCallPicker({ chat: cur.c, preferredType: type })
              } else if (cur.o?.id) {
                initiateCall({
                  calleeUid: cur.o.id,
                  calleeName: cur.name,
                  calleeAvatar: cur.avatar,
                  conversationId: cur.c.id,
                  type,
                })
              }
            }}
            onReadLatest={iso => { if (activeRef.current === cur.c.id) markChatRead(cur.c.id, iso) }}
            onIncomingSound={() => { if (!cur.muted) playMessageChime() }}
            onBack={() => setActive(null)}
            onOpenDrive={() => setModal('drive')}
          />
        ) : (
          <div className="flex-1 grid place-items-center chat-bg p-6">
            <div className="text-center space-y-3 bg-white/90 dark:bg-[#202c33]/90 backdrop-blur px-8 py-8 rounded-3xl shadow-sm border border-gray-100 dark:border-gray-700 max-w-sm">
              <div className="mx-auto w-16 h-16 rounded-2xl bg-[#075E54] text-white grid place-items-center">
                <LogoMark className="w-10 h-10" />
              </div>
              <h2 className="font-extrabold text-xl text-[#075E54] dark:text-[#25d366]">Salam</h2>
              <p className="text-sm text-gray-500 dark:text-gray-300">{t('empty')}</p>
              <button
                type="button"
                onClick={() => setModal('new')}
                className={btn + ' inline-flex items-center gap-2 text-sm'}
              >
                <PlusIcon className="w-4 h-4" />
                <span>{t('newchat')}</span>
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Modals */}
      {modal === 'new' && (
        <NewChat
          uid={uid}
          users={users.filter(u => u.id !== uid && !u.deleted)}
          privateChats={privateChats}
          onClose={() => setModal(null)}
          onDone={id => { setModal(null); openChat(id); setNavTab('chats') }}
          onOpenInvite={tok => { setModal(null); setInviteToken(tok) }}
        />
      )}
      {modal === 'newStatus' && me && (
        <StatusCreatorModal lang={lang} me={me} onToast={toast} onClose={() => setModal(null)} />
      )}
      {viewStatus && (
        <StatusViewerModal
          lang={lang}
          item={viewStatus}
          canDelete={viewStatus.uid === uid || isAdmin}
          onDelete={() => setViewStatus(null)}
          onClose={() => setViewStatus(null)}
        />
      )}
      {modal === 'groupSettings' && cur?.c.is_group && (
        <GroupSettingsModal
          lang={lang}
          chat={cur.c}
          myUid={uid}
          isGlobalAdmin={isAdmin}
          users={users}
          usersById={usersById}
          isMuted={cur.muted}
          onToggleMute={() => toggleMuteChat(cur.c.id)}
          onToast={toast}
          onLeftOrDeleted={() => { setModal(null); setActive(null) }}
          onClose={() => setModal(null)}
        />
      )}
      {inviteToken && isAccountActive && (
        <JoinInviteModal
          lang={lang}
          token={inviteToken}
          uid={uid}
          myChatIds={chats.map(c => c.id)}
          onJoined={cid => { closeInviteModal(); openChat(cid); setNavTab('chats') }}
          onClose={closeInviteModal}
        />
      )}
      {modal === 'admin' && isAdmin && (
        <AdminPanel
          lang={lang}
          myUid={uid}
          users={users}
          notifications={notifications}
          onStartChat={startOrOpenDM}
          onToast={toast}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'drive' && (
        <DriveModal
          lang={lang}
          canShareToChat={!!active && !!me && (!cur?.c.onlyAdminsSend || isGroupAdmin(cur.c, uid, isAdmin))}
          onClose={() => setModal(null)}
          onShareFile={async (f: DriveFile) => {
            if (!active || !me) return
            const msgId = makeDocId()
            const link = f.webViewLink && isSafeMedia(f.webViewLink) ? f.webViewLink.slice(0, 2000) : ''
            const body = (link ? f.name : `📁 ${f.name}`).slice(0, 4000)
            const kind: Msg['kind'] = link ? 'file' : 'text'
            try {
              const batch = writeBatch(db)
              batch.set(doc(db, 'conversations', active, 'messages', msgId), {
                id: msgId, conversation_id: active, sender_id: uid, sender_name: me.username.slice(0, 40),
                kind, body, media_url: link, reply_to: '', mentions: [], created_at: serverTimestamp(),
              })
              batch.update(doc(db, 'conversations', active), {
                last_message_text: (`📎 ${body}`).slice(0, 200),
                last_message_sender: uid,
                last_message_at: serverTimestamp(),
              })
              await batch.commit()
              setModal(null)
            } catch (e: any) {
              toast(e?.message || 'Failed to share file')
            }
          }}
        />
      )}
      {groupCallPicker && (
        <Modal onClose={() => setGroupCallPicker(null)}>
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-700 pb-2">
              <h3 className="font-bold text-base text-[#075E54] dark:text-[#25d366]">
                {lang === 'ar' ? 'اختر شخصاً للاتصال' : 'Choose a member to call'}
              </h3>
              <button type="button" onClick={() => setGroupCallPicker(null)} className="w-8 h-8 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 grid place-items-center">✕</button>
            </div>
            <div className="space-y-2 max-h-80 overflow-y-auto">
            {users
              .filter(u => u.id !== uid && !u.deleted && !u.banned && (groupCallPicker.chat.id === GENERAL_ID || groupCallPicker.chat.memberIds.includes(u.id)))
              .map(u => (
                <div key={u.id} className="flex items-center gap-3 p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#182229]">
                  <Av n={u.username} u={u.avatar_url} s={40} />
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm truncate">{u.username}</div>
                    <div className="text-[11px] text-gray-500 truncate">
                      {isOnlineRecent(u.last_seen) ? t('online') : u.about}
                    </div>
                  </div>
                  <button
                    type="button"
                    title={lang === 'ar' ? 'صوت فقط' : 'Voice only'}
                    onClick={() => {
                      const cid = groupCallPicker.chat.id
                      setGroupCallPicker(null)
                      initiateCall({ calleeUid: u.id, calleeName: u.username, calleeAvatar: u.avatar_url, conversationId: cid, type: 'voice' })
                    }}
                    className={`p-2 rounded-full transition ${groupCallPicker.preferredType === 'voice' ? 'bg-[#075E54] text-white' : 'text-[#075E54] dark:text-[#25d366] hover:bg-wa/10'}`}
                  >
                    <PhoneIcon className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    title={lang === 'ar' ? 'صوت + كاميرا' : 'Voice + Video'}
                    onClick={() => {
                      const cid = groupCallPicker.chat.id
                      setGroupCallPicker(null)
                      initiateCall({ calleeUid: u.id, calleeName: u.username, calleeAvatar: u.avatar_url, conversationId: cid, type: 'video' })
                    }}
                    className={`p-2 rounded-full transition ${groupCallPicker.preferredType === 'video' ? 'bg-[#075E54] text-white' : 'text-[#075E54] dark:text-[#25d366] hover:bg-wa/10'}`}
                  >
                    <VideoIcon className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </Modal>
      )}
      {activeCall && me && (
        <CallModal
          key={activeCall.mode === 'outgoing' ? activeCall.callId : activeCall.call.id}
          lang={lang}
          me={me}
          session={activeCall}
          onClose={() => setActiveCall(null)}
        />
      )}
    </div>
  )
}

function ChatView({
  r,
  uid,
  me,
  isAdmin,
  usersById,
  chats,
  onToggleMute,
  onOpenGroupSettings,
  onCall,
  onReadLatest,
  onIncomingSound,
  onBack,
  onOpenDrive,
}: {
  r: Row
  uid: string
  me: Profile
  isAdmin: boolean
  usersById: Map<string, Profile>
  chats: Row[]
  onToggleMute: () => void
  onOpenGroupSettings: () => void
  onCall: (type: 'voice' | 'video') => void
  onReadLatest: (iso: string) => void
  onIncomingSound: () => void
  onBack: () => void
  onOpenDrive: () => void
}) {
  const { t, lang, wallpaper, customWallpaper, customWallpaperDim, toast } = useC()
  const usingCustomWall = wallpaper === 'custom' && customWallpaper.startsWith('data:image/')
  const { c, o } = r
  const amGroupAdmin = isGroupAdmin(c, uid, isAdmin)
  const canSend = !c.is_group || !c.onlyAdminsSend || amGroupAdmin
  const canPin = !c.is_group || amGroupAdmin || !c.onlyAdminsEditInfo

  const [list, setList] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [reply, setReply] = useState<Msg | null>(null)
  const [editing, setEditing] = useState<Msg | null>(null)
  const [forwarding, setForwarding] = useState<Msg | null>(null)
  const [reactFor, setReactFor] = useState<string | null>(null)
  const [pick, setPick] = useState(false)
  const [showAttach, setShowAttach] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [searchQ, setSearchQ] = useState('')
  const [recording, setRecording] = useState(false)
  const [recSec, setRecSec] = useState(0)
  const [busy, setBusy] = useState(false)
  const [prof, setProf] = useState<Profile | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<Msg | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const imgRef = useRef<HTMLInputElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pressStartRef = useRef<{ x: number; y: number } | null>(null)
  const initialLoadRef = useRef(true)
  const prevCountRef = useRef(0)

  const cancelLongPress = useCallback(() => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current)
      pressTimerRef.current = undefined
    }
    pressStartRef.current = null
  }, [])

  const startLongPress = useCallback((m: Msg, e: React.PointerEvent) => {
    const tag = (e.target as HTMLElement | null)?.closest('button, a, video, audio')
    if (tag) return
    cancelLongPress()
    pressStartRef.current = { x: e.clientX, y: e.clientY }
    pressTimerRef.current = setTimeout(() => {
      pressTimerRef.current = undefined
      pressStartRef.current = null
      try { navigator.vibrate?.(18) } catch {}
      setActionMsg(m)
      setReactFor(null)
    }, 450)
  }, [cancelLongPress])

  const moveLongPress = useCallback((e: React.PointerEvent) => {
    const st = pressStartRef.current
    if (!st) return
    if (Math.abs(e.clientX - st.x) > 10 || Math.abs(e.clientY - st.y) > 10) {
      cancelLongPress()
    }
  }, [cancelLongPress])

  useEffect(() => {
    initialLoadRef.current = true
    prevCountRef.current = 0
    return onSnapshot(
      query(collection(db, 'conversations', c.id, 'messages'), orderBy('created_at', 'desc'), limit(100)),
      snap => {
        const items = snap.docs.map(d => mapMsg(d.id, d.data(), c.id)).reverse()
        setList(items)
        if (items.length > 0) {
          const newest = items[items.length - 1]
          if (newest.created_at) onReadLatest(newest.created_at)
          if (!initialLoadRef.current && items.length > prevCountRef.current && newest.sender_id !== uid) {
            onIncomingSound()
          }
        }
        prevCountRef.current = items.length
        initialLoadRef.current = false
      },
      err => { handleFirestoreError(err, OperationType.LIST, `conversations/${c.id}/messages`) }
    )
  }, [c.id, uid, onReadLatest, onIncomingSound])

  useEffect(() => {
    if (!showSearch) end.current?.scrollIntoView({ behavior: 'smooth' })
  }, [list.length, showSearch])

  useEffect(() => {
    return () => {
      if (recTimerRef.current) clearInterval(recTimerRef.current)
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
      recorderRef.current?.stream?.getTracks().forEach(tr => tr.stop())
    }
  }, [])

  const groupMembers = useMemo(() => {
    if (!c.is_group) return []
    if (c.id === GENERAL_ID) return Array.from(usersById.values()).filter(u => !u.deleted)
    return c.memberIds.map(id => usersById.get(id)).filter((x): x is Profile => Boolean(x))
  }, [c.id, c.is_group, c.memberIds, usersById])

  const send = async (p: { kind: Msg['kind']; body?: string; media_url?: string; forwarded?: boolean; targetChatId?: string }): Promise<boolean> => {
    const targetCid = p.targetChatId || c.id
    const body = (p.body || '').slice(0, 4000)
    const mediaUrl = p.media_url && isSafeMedia(p.media_url) ? p.media_url.slice(0, 2000) : ''
    if (p.kind === 'text' && !body.trim()) return false

    const toks = new Set(body.match(/@[^\s@]+/g)?.map(s => s.slice(1)))
    const mentions = !p.targetChatId && c.is_group
      ? groupMembers.filter(m => toks.has(m.username)).map(m => m.id).slice(0, 10)
      : []

    const msgId = makeDocId()
    const msgPreview = snip({
      id: msgId, conversation_id: targetCid, sender_id: uid, sender_name: me.username,
      kind: p.kind, body, media_url: mediaUrl, reply_to: '', mentions,
      edited: false, edited_at: '', forwarded: Boolean(p.forwarded), reactions: {}, created_at: '',
    }, t('voiceMessage')).slice(0, 200)

    try {
      const batch = writeBatch(db)
      batch.set(doc(db, 'conversations', targetCid, 'messages', msgId), {
        id: msgId, conversation_id: targetCid, sender_id: uid, sender_name: me.username.slice(0, 40),
        kind: p.kind, body, media_url: mediaUrl,
        reply_to: p.targetChatId ? '' : reply?.id || '',
        mentions, forwarded: Boolean(p.forwarded), created_at: serverTimestamp(),
      })
      batch.update(doc(db, 'conversations', targetCid), {
        last_message_text: msgPreview,
        last_message_sender: uid,
        last_message_at: serverTimestamp(),
      })
      await batch.commit()
      if (!p.targetChatId) setReply(null)
      return true
    } catch (e: any) {
      toast(e?.message || 'Failed to send message')
      return false
    }
  }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    const b = text.trim()
    if (!b || busy || !canSend) return
    if (editing) {
      setBusy(true)
      try {
        await updateDoc(doc(db, 'conversations', c.id, 'messages', editing.id), {
          body: b.slice(0, 4000), edited: true, edited_at: serverTimestamp(),
        })
        setEditing(null); setText('')
      } catch (err: any) { toast(err?.message || 'Failed to edit message') }
      finally { setBusy(false) }
      return
    }
    setText('')
    const ok = await send({ kind: 'text', body: b })
    if (!ok) setText(b)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && lsGet('enter_send', '1') !== '0') {
      e.preventDefault()
      submit()
    }
  }

  const onFile = async (f?: File) => {
    if (!f || !canSend) return
    setShowAttach(false)
    if (f.size > 25e6) { toast(t('filetoolarge')); return }
    setBusy(true)
    try {
      const url = await uploadMediaFile(f, f.name)
      const isImg = f.type.startsWith('image') || /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(f.name)
      const isVid = f.type.startsWith('video') || /\.(mp4|webm|mov)$/i.test(f.name)
      const isAud = f.type.startsWith('audio') || /\.(mp3|wav|ogg|m4a|aac)$/i.test(f.name)
      await send({ kind: isImg ? 'image' : isVid ? 'video' : isAud ? 'audio' : 'file', media_url: url, body: f.name })
    } catch (e: any) { toast(e?.message || 'Upload failed') }
    finally { setBusy(false) }
  }

  const startOrStopRecording = async () => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop()
      setRecording(false)
      if (recTimerRef.current) clearInterval(recTimerRef.current)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast(lang === 'ar' ? 'التسجيل الصوتي غير مدعوم في هذا المتصفح.' : 'Voice recording is not supported on this browser.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mr = new MediaRecorder(stream)
      chunksRef.current = []
      mr.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data) }
      mr.onstop = async () => {
        stream.getTracks().forEach(tr => tr.stop())
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' })
        if (blob.size < 300) return
        setBusy(true)
        try {
          const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'
          const url = await uploadMediaFile(blob, `voice-${Date.now()}.${ext}`)
          await send({ kind: 'audio', media_url: url, body: t('voiceMessage') })
        } catch (err: any) { toast(err?.message || 'Upload failed') }
        finally { setBusy(false) }
      }
      recorderRef.current = mr
      mr.start()
      setRecording(true)
      setRecSec(0)
      recTimerRef.current = setInterval(() => setRecSec(s => s + 1), 1000)
    } catch {
      toast(lang === 'ar' ? 'تعذّر الوصول للميكروفون.' : 'Could not access microphone.')
    }
  }

  const toggleReaction = async (m: Msg, emoji: string) => {
    setReactFor(null)
    const nextReactions: Record<string, string[]> = { ...m.reactions }
    const existing = nextReactions[emoji] || []
    if (existing.includes(uid)) {
      const filtered = existing.filter(x => x !== uid)
      if (filtered.length === 0) delete nextReactions[emoji]
      else nextReactions[emoji] = filtered
    } else {
      if (!nextReactions[emoji] && Object.keys(nextReactions).length >= 10) return
      nextReactions[emoji] = [...existing, uid]
    }
    try { await updateDoc(doc(db, 'conversations', c.id, 'messages', m.id), { reactions: nextReactions }) } catch {}
  }

  const togglePin = async (m?: Msg) => {
    if (!canPin) return
    try {
      await updateDoc(doc(db, 'conversations', c.id), {
        pinnedMessageId: m ? m.id : '',
        pinnedMessageText: m ? snip(m, t('voiceMessage')).slice(0, 200) : '',
      })
    } catch {}
  }

  const copyMsg = async (txt: string) => {
    try { await navigator.clipboard.writeText(txt); toast(t('copied')) } catch { toast(txt) }
  }

  const jump = (id: string) => {
    const el = document.getElementById('m-' + id)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el?.classList.add('flash')
    setTimeout(() => el?.classList.remove('flash'), 1300)
  }

  const remove = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'conversations', c.id, 'messages', id))
      if (c.pinnedMessageId === id && canPin) await togglePin(undefined)
    } catch {}
  }

  const rich = (s: string) =>
    s.split(/(@[^\s@]+)/g).map((p, i) => {
      const u = p[0] === '@' ? groupMembers.find(x => x.username === p.slice(1)) : undefined
      return u ? <button type="button" key={i} onClick={() => setProf(u)} className="text-sky-600 dark:text-sky-400 font-semibold">{p}</button> : p
    })

  const mm = c.is_group ? text.match(/(?:^|\s)@([^\s@]*)$/) : null
  const cands = mm ? groupMembers.filter(m => m.id !== uid && m.username.toLowerCase().startsWith(mm[1].toLowerCase())).slice(0, 6) : []

  const searchNeedle = searchQ.trim().toLowerCase()
  const displayed = showSearch && searchNeedle
    ? list.filter(m => (m.body || '').toLowerCase().includes(searchNeedle) || (m.sender_name || '').toLowerCase().includes(searchNeedle))
    : list

  const status = c.is_group
    ? `${groupMembers.length} ${t('members')}${c.description ? ' · ' + c.description : ''}`
    : o
      ? isOnlineRecent(o.last_seen) ? t('online') : `${t('lastseen')} ${fmt(o.last_seen, lang, { dateStyle: 'short', timeStyle: 'short' })}`
      : ''

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      {/* Solid Emerald Salam Header */}
      <header className="flex items-center justify-between gap-2 px-2.5 py-2.5 bg-[#075E54] dark:bg-[#202c33] text-white shadow-sm shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button type="button" className="md:hidden p-1.5 rounded-full hover:bg-white/10 ltr:rotate-0 rtl:rotate-180" onClick={onBack}>
            <BackIcon className="w-5 h-5" />
          </button>
          <button type="button" className="flex items-center gap-2.5 min-w-0 text-start flex-1" onClick={() => (c.is_group ? onOpenGroupSettings() : o && setProf(o))}>
            <Av n={r.name} u={r.avatar} s={38} />
            <div className="min-w-0">
              <div className="font-bold text-[15px] leading-tight truncate flex items-center gap-1">
                {r.name}
                {c.onlyAdminsSend && <span className="text-xs">🔒</span>}
              </div>
              <div className="text-[11px] text-white/80 truncate">{status}</div>
            </div>
          </button>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button type="button" onClick={() => onCall('voice')} className="p-2 rounded-full hover:bg-white/10"><PhoneIcon className="w-5 h-5" /></button>
          <button type="button" onClick={() => onCall('video')} className="p-2 rounded-full hover:bg-white/10"><VideoIcon className="w-5 h-5" /></button>
          <button type="button" title={t('searchInChat')} onClick={() => { setShowSearch(s => !s); setSearchQ('') }} className="p-2 rounded-full hover:bg-white/10"><SearchIcon className="w-5 h-5" /></button>
          {c.is_group ? (
            <button type="button" title={t('groupSettings')} onClick={onOpenGroupSettings} className="p-2 rounded-full hover:bg-white/10"><MoreIcon className="w-5 h-5" /></button>
          ) : (
            <button type="button" title={r.muted ? t('unmuteChat') : t('muteChat')} onClick={onToggleMute} className="p-2 rounded-full hover:bg-white/10 text-sm">{r.muted ? '🔕' : '🔔'}</button>
          )}
        </div>
      </header>

      {showSearch && (
        <div className="flex items-center gap-2 px-3 py-2 bg-white dark:bg-[#111b21] border-b border-gray-200 dark:border-gray-700 text-sm">
          <input autoFocus className={inp + ' flex-1 !py-1.5 text-sm !rounded-full'} placeholder={t('searchInChat')} value={searchQ} onChange={e => setSearchQ(e.target.value)} />
          {searchNeedle && <span className="text-xs text-gray-500 shrink-0">{displayed.length}</span>}
          <button type="button" onClick={() => { setShowSearch(false); setSearchQ('') }} className="text-gray-500">✕</button>
        </div>
      )}

      {c.pinnedMessageId && c.pinnedMessageText && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-white dark:bg-[#182229] border-b border-gray-200 dark:border-gray-700 text-xs">
          <button type="button" onClick={() => jump(c.pinnedMessageId)} className="flex items-center gap-2 min-w-0 flex-1 text-start">
            <span>📌</span>
            <span className="font-bold text-wa dark:text-wa2 shrink-0">{t('pinnedMsg')}:</span>
            <span className="truncate text-gray-600 dark:text-gray-300">{c.pinnedMessageText}</span>
          </button>
          {canPin && <button type="button" onClick={() => togglePin(undefined)} className="text-gray-400">✕</button>}
        </div>
      )}

      {/* Chat Messages + Composer Wrapper with Selected or Custom Photo Wallpaper */}
      <div className={`relative flex-1 min-h-0 flex flex-col ${usingCustomWall ? 'bg-[#0b141a]' : WALLPAPER_CLASS[wallpaper]}`}>
        {usingCustomWall && (
          <>
            <img
              src={customWallpaper}
              alt=""
              className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
            />
            <div className={`absolute inset-0 pointer-events-none ${WALLPAPER_DIM_CLASS[customWallpaperDim]}`} />
          </>
        )}

      {/* Chat Messages Area */}
      <div className="relative z-10 flex-1 overflow-auto py-3 space-y-1" onClick={() => { if (reactFor) setReactFor(null); if (showAttach) setShowAttach(false) }}>
        <div className="flex justify-center pb-2">
          <span className="px-3.5 py-1 rounded-full bg-white/85 dark:bg-[#182229] text-[11px] font-semibold text-gray-600 dark:text-gray-300 shadow-sm">
            {t('today')}
          </span>
        </div>

        {displayed.length === 0 && showSearch && <p className="text-center text-gray-500 text-sm py-8">{t('nores')}</p>}

        {displayed.map(m => {
          const mine = m.sender_id === uid
          const senderProf = usersById.get(m.sender_id)
          const sp = senderProf?.username || m.sender_name || '?'
          const rp = m.reply_to ? list.find(x => x.id === m.reply_to) : undefined
          const st = m.kind === 'sticker'
          const reactionEntries = Object.entries(m.reactions)
          const isSelected = actionMsg?.id === m.id
          return (
            <div key={m.id} id={'m-' + m.id} className={`flex flex-col px-3 py-0.5 ${mine ? 'items-end' : 'items-start'} ${isSelected ? 'bg-[#128C7E]/15 rounded-xl' : ''} transition-colors`}>
              <div
                onPointerDown={e => startLongPress(m, e)}
                onPointerMove={moveLongPress}
                onPointerUp={cancelLongPress}
                onPointerCancel={cancelLongPress}
                onPointerLeave={cancelLongPress}
                onContextMenu={e => {
                  e.preventDefault()
                  cancelLongPress()
                  setActionMsg(m)
                  setReactFor(null)
                }}
                onDoubleClick={() => canSend && setReply(m)}
                className={`relative max-w-[82%] md:max-w-[66%] rounded-2xl px-2.5 py-1.5 select-none sm:select-text ${
                  st ? '' : 'shadow-[0_1px_1px_rgba(0,0,0,0.08)] ' + (mine ? 'bg-wabubble dark:bg-wad rounded-se-sm' : 'bg-white dark:bg-[#202c33] rounded-ss-sm')
                } ${isSelected ? 'ring-2 ring-[#128C7E]' : ''}`}
              >
                {m.forwarded && <div className="text-[10px] italic text-gray-500 mb-0.5">↪️ {t('forwarded')}</div>}
                {c.is_group && !mine && <div className="text-xs font-bold text-wa dark:text-wa2 mb-0.5">{sp}</div>}
                {rp && (
                  <button type="button" onClick={() => jump(rp.id)} className="block w-full text-start border-s-4 border-wa bg-black/5 dark:bg-white/10 rounded-lg p-1.5 mb-1 text-xs">
                    <b className="text-wa dark:text-wa2">{usersById.get(rp.sender_id)?.username || rp.sender_name}</b>
                    <div className="truncate">{snip(rp, t('voiceMessage'))}</div>
                  </button>
                )}
                {m.kind === 'image' && m.media_url && isSafeMedia(m.media_url) && (
                  <img src={m.media_url} alt="" className="rounded-xl max-h-72 cursor-pointer object-cover" onClick={() => setPreviewUrl(m.media_url)} />
                )}
                {m.kind === 'video' && m.media_url && isSafeMedia(m.media_url) && (
                  <video src={m.media_url} controls className="rounded-xl max-h-72" />
                )}
                {m.kind === 'audio' && m.media_url && isSafeMedia(m.media_url) && (
                  <AudioBubble src={m.media_url} avatarUrl={senderProf?.avatar_url} senderName={sp} mine={mine} />
                )}
                {m.kind === 'file' && m.media_url && isSafeMedia(m.media_url) && (
                  <a href={m.media_url} download={m.body || 'file'} target="_blank" rel="noopener noreferrer" className="underline break-all text-sm">
                    📎 {m.body}
                  </a>
                )}
                {st && (m.media_url && isSafeMedia(m.media_url)
                  ? <img src={m.media_url} alt="" className="w-28 h-28 object-contain" />
                  : <span className={`text-6xl leading-tight ${ANIM.has(m.body || '') ? 'bop' : ''}`}>{m.body}</span>)}
                {m.kind === 'text' && <div dir="auto" className="whitespace-pre-wrap break-words text-[14.5px] leading-snug">{rich(m.body || '')}</div>}
                <div className="text-[10px] text-gray-500 text-end flex items-center justify-end gap-1 mt-0.5">
                  {m.edited && <span>{t('edited')}</span>}
                  <span>{fmt(m.created_at, lang, { hour: '2-digit', minute: '2-digit' })}</span>
                  {mine && <DoubleCheckIcon className="w-3.5 h-3.5" blue />}
                </div>
              </div>

              {reactionEntries.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-0.5 px-1">
                  {reactionEntries.map(([emoji, uids]) => {
                    const reacted = uids.includes(uid)
                    return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => toggleReaction(m, emoji)}
                        className={`text-xs px-1.5 py-0.5 rounded-full border shadow-sm ${
                          reacted ? 'bg-wa/15 border-wa text-wa font-bold' : 'bg-white dark:bg-[#202c33] border-gray-200 dark:border-gray-700'
                        }`}
                      >
                        {emoji} {uids.length}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
        <div ref={end} />
      </div>

      {/* Long-press Message Actions Overlay */}
      {actionMsg && (() => {
        const am = actionMsg
        const isMine = am.sender_id === uid
        const canDel = isMine || isAdmin || amGroupAdmin
        const closeSheet = () => setActionMsg(null)
        return (
          <div
            className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-[1px] flex flex-col items-center justify-end sm:justify-center p-4 gap-3"
            onClick={closeSheet}
          >
            {/* Quick Emoji Reaction Bar */}
            <div
              onClick={e => e.stopPropagation()}
              className="flex items-center gap-1.5 rounded-full bg-white dark:bg-[#2a3942] shadow-2xl px-3 py-2 text-2xl border border-gray-100 dark:border-white/10"
            >
              {QUICK_REACTIONS.map(em => (
                <button
                  key={em}
                  type="button"
                  onClick={() => { toggleReaction(am, em); closeSheet() }}
                  className="w-10 h-10 rounded-full hover:bg-gray-100 dark:hover:bg-white/10 hover:scale-110 grid place-items-center transition"
                >
                  {em}
                </button>
              ))}
            </div>

            {/* Action Sheet Card */}
            <div
              onClick={e => e.stopPropagation()}
              className="w-full max-w-xs rounded-3xl bg-white dark:bg-[#202c33] shadow-2xl border border-gray-100 dark:border-white/10 overflow-hidden divide-y divide-gray-100 dark:divide-white/5 text-sm font-semibold"
            >
              {canSend && (
                <button type="button" onClick={() => { setEditing(null); setReply(am); closeSheet() }} className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-white/5">
                  <span>{lang === 'ar' ? 'رد' : 'Reply'}</span><span>↩️</span>
                </button>
              )}
              {am.kind === 'text' && (
                <button type="button" onClick={() => { copyMsg(am.body); closeSheet() }} className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-white/5">
                  <span>{lang === 'ar' ? 'نسخ' : 'Copy'}</span><span>📋</span>
                </button>
              )}
              {isMine && am.kind === 'text' && canSend && (
                <button type="button" onClick={() => { setReply(null); setEditing(am); setText(am.body); closeSheet() }} className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-white/5">
                  <span>{lang === 'ar' ? 'تعديل' : 'Edit'}</span><span>✏️</span>
                </button>
              )}
              <button type="button" onClick={() => { setForwarding(am); closeSheet() }} className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-white/5">
                <span>{lang === 'ar' ? 'إعادة توجيه' : 'Forward'}</span><span>↪️</span>
              </button>
              {canPin && (
                <button type="button" onClick={() => { togglePin(c.pinnedMessageId === am.id ? undefined : am); closeSheet() }} className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-white/5">
                  <span>{c.pinnedMessageId === am.id ? (lang === 'ar' ? 'إلغاء التثبيت' : 'Unpin') : (lang === 'ar' ? 'تثبيت الرسالة' : 'Pin message')}</span><span>📌</span>
                </button>
              )}
              {canDel && (
                <button type="button" onClick={() => { remove(am.id); closeSheet() }} className="w-full px-5 py-3.5 flex items-center justify-between text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30">
                  <span>{lang === 'ar' ? 'حذف' : 'Delete'}</span><span>🗑️</span>
                </button>
              )}
            </div>
          </div>
        )
      })()}

      {(reply || editing) && (
        <div className="relative z-10 flex justify-between items-center gap-2 px-4 py-2 bg-white/95 dark:bg-[#202c33] border-s-4 border-wa text-sm">
          <div className="min-w-0">
            <b className="text-wa dark:text-wa2">{editing ? `✏️ ${t('editingMsg')}` : usersById.get(reply!.sender_id)?.username || reply!.sender_name}</b>
            <div className="truncate text-xs text-gray-500">{snip(editing || reply || undefined, t('voiceMessage'))}</div>
          </div>
          <button type="button" onClick={() => { setReply(null); setEditing(null); if (editing) setText('') }}>✕</button>
        </div>
      )}

      {/* Rounded Pill Composer matching mockup */}
      {canSend ? (
        <form onSubmit={submit} className="relative z-10 flex items-end gap-2 px-2.5 py-2">
          {pick && (
            <Stickers
              onPick={s => {
                setPick(false)
                if (s.startsWith('data:')) { toast(lang === 'ar' ? 'أعد رفع الملصق المخصص.' : 'Please re-upload custom sticker.'); return }
                send(isSafeMedia(s) ? { kind: 'sticker', media_url: s } : { kind: 'sticker', body: s })
              }}
            />
          )}
          {showAttach && (
            <div className="absolute bottom-full start-3 mb-2 z-30 w-48 rounded-2xl bg-white dark:bg-[#2a3942] shadow-xl border border-gray-100 dark:border-gray-700 py-1.5 text-sm">
              <button type="button" onClick={() => { setShowAttach(false); imgRef.current?.click() }} className="w-full px-4 py-2 text-start hover:bg-gray-100 dark:hover:bg-white/5">🖼️ {lang === 'ar' ? 'صورة / فيديو' : 'Photo / Video'}</button>
              <button type="button" onClick={() => { setShowAttach(false); fileRef.current?.click() }} className="w-full px-4 py-2 text-start hover:bg-gray-100 dark:hover:bg-white/5">📎 {lang === 'ar' ? 'ملف' : 'Document'}</button>
              <button type="button" onClick={() => { setShowAttach(false); onOpenDrive() }} className="w-full px-4 py-2 text-start hover:bg-gray-100 dark:hover:bg-white/5">📁 {t('drive')}</button>
            </div>
          )}
          {cands.length > 0 && (
            <div className="absolute bottom-full start-3 mb-2 w-64 rounded-2xl bg-white dark:bg-[#2a3942] shadow-lg overflow-hidden z-30">
              {cands.map(m => (
                <button key={m.id} type="button" className="w-full flex items-center gap-2 p-2 text-start hover:bg-gray-100 dark:hover:bg-[#111b21]" onClick={() => setText(text.replace(/@([^\s@]*)$/, '@' + m.username + ' '))}>
                  <Av n={m.username} u={m.avatar_url} s={28} />
                  {m.username}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 min-w-0 flex items-end gap-1.5 bg-white dark:bg-[#2a3942] rounded-full px-2.5 py-1.5 shadow-sm">
            <button type="button" onClick={() => setPick(p => !p)} className="p-1 text-gray-500 dark:text-gray-300 hover:text-wa">
              <SmileIcon className="w-5 h-5" />
            </button>
            <button type="button" onClick={() => setShowAttach(a => !a)} className="p-1 text-gray-500 dark:text-gray-300 hover:text-wa">
              <PlusIcon className="w-5 h-5" />
            </button>
            {recording ? (
              <div className="flex-1 py-1 text-sm font-bold text-red-500 flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                <span>{t('recording')} {recSec}s</span>
              </div>
            ) : (
              <textarea
                rows={1}
                className="flex-1 min-w-0 bg-transparent outline-none resize-none text-sm py-1 max-h-24"
                maxLength={4000}
                placeholder={t('type')}
                value={text}
                onKeyDown={handleKeyDown}
                onChange={e => setText(e.target.value)}
              />
            )}
            <button type="button" onClick={() => imgRef.current?.click()} disabled={busy} className="p-1 text-gray-500 dark:text-gray-300 hover:text-wa">
              <CameraIcon className="w-5 h-5" />
            </button>
          </div>

          <input ref={imgRef} type="file" accept="image/*,video/*" hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} />
          <input ref={fileRef} type="file" hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} />

          {text.trim() || editing ? (
            <button type="submit" disabled={busy} className="w-11 h-11 rounded-full bg-wa text-white grid place-items-center shadow-md shrink-0 hover:bg-wad transition rtl:rotate-180">
              <SendIcon className="w-5 h-5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={startOrStopRecording}
              title={t('voiceMessage')}
              className={`w-11 h-11 rounded-full text-white grid place-items-center shadow-md shrink-0 transition ${recording ? 'bg-red-500 animate-pulse' : 'bg-wa hover:bg-wad'}`}
            >
              <MicIcon className="w-5 h-5" />
            </button>
          )}
        </form>
      ) : (
        <div className="relative z-10 px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-300 bg-white dark:bg-[#202c33] border-t border-gray-200 dark:border-gray-700">
          🔒 {t('onlyAdminsCanSend')}
        </div>
      )}
      </div>

      {forwarding && (
        <Modal onClose={() => setForwarding(null)}>
          <h2 className="font-bold text-base">↪️ {t('forwardTo')}</h2>
          <div className="max-h-64 overflow-auto space-y-1">
            {chats.filter(row => !row.c.onlyAdminsSend || isGroupAdmin(row.c, uid, isAdmin)).map(row => (
              <button
                key={row.c.id}
                type="button"
                onClick={async () => {
                  const ok = await send({ kind: forwarding.kind, body: forwarding.body, media_url: forwarding.media_url, forwarded: true, targetChatId: row.c.id })
                  if (ok) { toast(lang === 'ar' ? `تم التحويل إلى ${row.name}` : `Forwarded to ${row.name}`); setForwarding(null) }
                }}
                className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#111b21] text-start"
              >
                <Av n={row.name} u={row.avatar} s={36} />
                <span className="truncate font-semibold text-sm">{row.name}</span>
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setForwarding(null)} className="w-full py-2 rounded-full border border-gray-300 dark:border-gray-600 text-sm">{t('cancel')}</button>
        </Modal>
      )}
      {previewUrl && (
        <Modal onClose={() => setPreviewUrl(null)}>
          <img src={previewUrl} alt="" className="w-full max-h-[75vh] object-contain rounded-xl" />
          <button type="button" className={btn + ' w-full'} onClick={() => setPreviewUrl(null)}>{t('close')}</button>
        </Modal>
      )}
      {prof && (
        <Modal onClose={() => setProf(null)}>
          <div className="text-center space-y-2 py-2">
            <div className="flex justify-center"><Av n={prof.username} u={prof.avatar_url} s={96} /></div>
            <div className="text-xl font-bold">{prof.username}</div>
            <div className="text-gray-500 text-sm">{prof.about}</div>
            <div className="text-xs text-gray-400">
              {isOnlineRecent(prof.last_seen) ? t('online') : `${t('lastseen')} ${fmt(prof.last_seen, lang, { dateStyle: 'short', timeStyle: 'short' })}`}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Stickers({ onPick }: { onPick: (s: string) => void }) {
  const { t, toast } = useC()
  const [fav, setFav] = useState<string[]>(() => lsJson<string[]>('fav', []))
  const [mine, setMine] = useState<string[]>(() => lsJson<string[]>('mine', []).filter(x => !x.startsWith('data:')))
  const [tab, setTab] = useState(Object.keys(STICKERS)[0])
  const all: Record<string, string[]> = { '⭐': fav, ...STICKERS, '➕': mine }
  const toggle = (s: string) => {
    const n = fav.includes(s) ? fav.filter(x => x !== s) : [...fav, s]
    setFav(n); lsSet('fav', JSON.stringify(n))
  }
  const addNew = async (f?: File) => {
    if (!f) return
    try {
      const url = await uploadMediaFile(f, 'st-' + f.name)
      const n = [...mine, url]
      setMine(n); lsSet('mine', JSON.stringify(n))
    } catch (e: any) { toast(e?.message || 'Failed to upload sticker') }
  }
  return (
    <div className="absolute bottom-full inset-x-0 h-64 bg-white dark:bg-[#2a3942] border-t border-gray-200 dark:border-gray-700 flex flex-col z-30 shadow-lg rounded-t-2xl overflow-hidden">
      <div className="flex gap-1 p-1.5 border-b border-gray-200 dark:border-gray-700">
        {Object.keys(all).map(k => (
          <button type="button" key={k} onClick={() => setTab(k)} className={`px-3 py-1 rounded-full text-lg ${tab === k ? 'bg-wa/15' : ''}`}>{k}</button>
        ))}
      </div>
      <div className="flex-1 overflow-auto p-2 grid grid-cols-4 sm:grid-cols-6 gap-2 content-start">
        {all[tab].map(s => (
          <div key={s} className="relative grid place-items-center h-14">
            <button type="button" onClick={() => onPick(s)}>
              {isSafeMedia(s) ? <img src={s} alt="" className="w-12 h-12 object-contain" /> : <span className={`text-3xl leading-tight ${ANIM.has(s) ? 'bop' : ''}`}>{s}</span>}
            </button>
            <button type="button" onClick={() => toggle(s)} className="absolute top-0 end-0 text-[10px]">{fav.includes(s) ? '⭐' : '☆'}</button>
          </div>
        ))}
        {tab === '➕' && (
          <label className="h-14 grid place-items-center border-2 border-dashed rounded-xl cursor-pointer text-[11px] text-center text-gray-500">
            {t('add')}
            <input type="file" accept="image/*" hidden onChange={e => { addNew(e.target.files?.[0]); e.target.value = '' }} />
          </label>
        )}
      </div>
    </div>
  )
}

function NewChat({
  uid, users, privateChats, onDone, onOpenInvite, onClose,
}: {
  uid: string
  users: Profile[]
  privateChats: Chat[]
  onDone: (id: string) => void
  onOpenInvite: (token: string) => void
  onClose: () => void
}) {
  const { t } = useC()
  const [tab, setTab] = useState<'chat' | 'join'>('chat')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<Profile[]>([])
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [inviteInput, setInviteInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const needle = q.trim().toLowerCase()
  const res = users.filter(p => !needle || p.username.toLowerCase().includes(needle)).slice(0, 30)
  const toggle = (p: Profile) => setSel(s => s.some(x => x.id === p.id) ? s.filter(x => x.id !== p.id) : [...s, p])

  const go = async () => {
    setErr('')
    const isG = sel.length > 1 || !!name.trim()
    if (isG && !name.trim()) { setErr(t('groupname')); return }
    if (sel.length === 0) return
    if (!isG) {
      const targetUid = sel[0].id
      const existing = privateChats.find(c => !c.is_group && c.memberIds.length === 2 && c.memberIds.includes(uid) && c.memberIds.includes(targetUid))
      if (existing) { onDone(existing.id); return }
    }
    setBusy(true)
    const cid = makeDocId()
    const memberIds = Array.from(new Set([uid, ...sel.map(s => s.id)])).slice(0, 50)
    try {
      const batch = writeBatch(db)
      batch.set(doc(db, 'conversations', cid), {
        id: cid, is_group: isG, name: isG ? name.trim().slice(0, 60) : '', description: isG ? desc.trim().slice(0, 240) : '', avatar_url: '',
        created_by: uid, memberIds, adminIds: isG ? [uid] : [],
        onlyAdminsSend: false, onlyAdminsEditInfo: false, inviteEnabled: false, inviteToken: '',
        pinnedMessageId: '', pinnedMessageText: '',
        last_message_text: '', last_message_sender: '', last_message_at: serverTimestamp(), createdAt: serverTimestamp(),
      })
      memberIds.forEach(mid => {
        batch.set(doc(db, 'conversations', cid, 'members', mid), { user_id: mid, conversation_id: cid, role: mid === uid ? 'admin' : 'member', last_read: serverTimestamp() })
      })
      await batch.commit()
      onDone(cid)
    } catch (e: any) { setErr(e?.message || 'Failed to create chat') }
    finally { setBusy(false) }
  }

  return (
    <Modal onClose={onClose}>
      <div className="flex border-b border-gray-200 dark:border-gray-700 text-sm font-bold">
        <button type="button" onClick={() => { setTab('chat'); setErr('') }} className={`flex-1 py-2 border-b-2 ${tab === 'chat' ? 'border-wa text-wa' : 'border-transparent text-gray-500'}`}>➕ {t('newchat')}</button>
        <button type="button" onClick={() => { setTab('join'); setErr('') }} className={`flex-1 py-2 border-b-2 ${tab === 'join' ? 'border-wa text-wa' : 'border-transparent text-gray-500'}`}>🔗 {t('joinByLink')}</button>
      </div>
      {tab === 'chat' ? (
        <>
          <input className={inp + ' w-full text-sm'} autoFocus placeholder={t('findusers')} value={q} onChange={e => setQ(e.target.value)} />
          <div className="flex flex-wrap gap-1">
            {sel.map(s => <button type="button" key={s.id} onClick={() => toggle(s)} className="px-2.5 py-0.5 rounded-full bg-wa/15 text-wa text-xs font-semibold">{s.username} ✕</button>)}
          </div>
          <div className="max-h-52 overflow-auto">
            {res.length === 0 && <p className="text-center text-gray-500 py-2 text-sm">{t('nores')}</p>}
            {res.map(p => (
              <button key={p.id} type="button" onClick={() => toggle(p)} className={`w-full flex items-center gap-3 p-2 rounded-xl text-start ${sel.some(x => x.id === p.id) ? 'bg-wa/15' : 'hover:bg-gray-100 dark:hover:bg-[#111b21]'}`}>
                <Av n={p.username} u={p.avatar_url} s={38} />
                <span className="truncate font-medium text-sm">{p.username}</span>
              </button>
            ))}
          </div>
          {sel.length > 0 && (
            <div className="space-y-2">
              <input className={inp + ' w-full text-sm'} maxLength={60} placeholder={t('groupname')} value={name} onChange={e => setName(e.target.value)} />
              {(sel.length > 1 || name.trim()) && <input className={inp + ' w-full text-sm'} maxLength={240} placeholder={t('groupDescOptional')} value={desc} onChange={e => setDesc(e.target.value)} />}
            </div>
          )}
          {err && <p className="text-xs text-red-600 dark:text-red-400">{err}</p>}
          <button type="button" className={btn + ' w-full'} disabled={!sel.length || busy} onClick={go}>{busy ? t('loading') : t('create')}</button>
        </>
      ) : (
        <div className="space-y-3 py-2">
          <input autoFocus className={inp + ' w-full text-sm'} placeholder={t('inviteLinkPlaceholder')} value={inviteInput} onChange={e => setInviteInput(e.target.value)} />
          {err && <p className="text-xs text-red-600 dark:text-red-400">{err}</p>}
          <button type="button" className={btn + ' w-full'} disabled={!inviteInput.trim()} onClick={() => {
            const tok = extractInviteToken(inviteInput)
            if (!tok) { setErr(t('invalidInvite')); return }
            onOpenInvite(tok)
          }}>🔗 {t('joinGroup')}</button>
        </div>
      )}
    </Modal>
  )
}

function SettingsPanel({
  me, isAdmin, unreadAlerts, onOpenAdmin, onOpenDrive,
}: {
  me: Profile
  isAdmin: boolean
  unreadAlerts: number
  onOpenAdmin: () => void
  onOpenDrive: () => void
}) {
  const {
    t,
    lang,
    setLang,
    dark,
    setDark,
    wallpaper,
    setWallpaper,
    customWallpaper,
    setCustomWallpaper,
    customWallpaperDim,
    setCustomWallpaperDim,
    toast,
  } = useC()
  const [u, setU] = useState(me.username)
  const [a, setA] = useState(me.about || '')
  const [notif, setNotif] = useState(() => lsGet('notif') !== '0')
  const [sound, setSound] = useState(() => lsGet('sound', '1') !== '0')
  const [enterSend, setEnterSend] = useState(() => lsGet('enter_send', '1') !== '0')
  const [busy, setBusy] = useState(false)
  const wallInputRef = useRef<HTMLInputElement>(null)

  const pickWallpaper = async (f?: File) => {
    if (!f) return
    setBusy(true)
    try {
      const compressed = await compressWallpaperImage(f)
      const ok = setCustomWallpaper(compressed)
      if (!ok) {
        toast(lang === 'ar' ? 'الصورة كبيرة على مساحة الحفظ، جرّب صورة أصغر.' : 'Image too large for local storage. Try a smaller photo.')
        return
      }
      setWallpaper('custom')
      toast(lang === 'ar' ? 'تم تغيير خلفية المحادثة' : 'Chat wallpaper updated')
    } catch {
      toast(lang === 'ar' ? 'تعذّر قراءة الصورة، اختر صورة صالحة.' : 'Could not load image. Please choose a valid photo.')
    } finally {
      setBusy(false)
    }
  }

  const removeCustomWallpaper = () => {
    setCustomWallpaper('')
    if (wallpaper === 'custom') setWallpaper('doodle')
    toast(lang === 'ar' ? 'تم حذف الصورة المخصصة' : 'Custom wallpaper removed')
  }

  const pic = async (f?: File) => {
    if (!f) return
    setBusy(true)
    try {
      const url = await uploadMediaFile(f, 'avatar-' + f.name)
      await updateDoc(doc(db, 'users', me.id), { avatar_url: url })
      toast(t('save'))
    } catch (e: any) { toast(e?.message || 'Upload failed') }
    finally { setBusy(false) }
  }

  const save = async () => {
    const un = u.trim().replace(/\s+/g, '_').slice(0, 40)
    if (!un) { toast(t('needusername')); return }
    setBusy(true)
    try {
      await updateDoc(doc(db, 'users', me.id), { username: un, about: a.slice(0, 140) })
      lsSet('notif', notif ? '1' : '0')
      lsSet('sound', sound ? '1' : '0')
      lsSet('enter_send', enterSend ? '1' : '0')
      try {
        if (notif && typeof Notification !== 'undefined' && Notification.permission === 'default') {
          Promise.resolve(Notification.requestPermission()).catch(() => {})
        }
      } catch {}
      toast(lang === 'ar' ? 'تم حفظ الإعدادات' : 'Settings saved')
    } catch (e: any) { toast(e?.message || 'Save failed') }
    finally { setBusy(false) }
  }

  const row = 'flex items-center justify-between py-2.5 px-3 rounded-xl hover:bg-gray-50 dark:hover:bg-[#202c33] text-sm'
  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-[#f4f7f6] dark:bg-[#202c33]">
        <label className="relative cursor-pointer shrink-0">
          <Av n={u} u={me.avatar_url} s={64} />
          <span className="absolute -bottom-0.5 -end-0.5 w-6 h-6 rounded-full bg-wa text-white grid place-items-center border-2 border-white dark:border-[#202c33]">
            <CameraIcon className="w-3.5 h-3.5" />
          </span>
          <input type="file" accept="image/*" hidden disabled={busy} onChange={e => { pic(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        <div className="min-w-0 flex-1 space-y-1.5">
          <input className={inp + ' w-full !py-1.5 text-sm font-bold'} maxLength={40} placeholder={t('username')} value={u} onChange={e => setU(e.target.value)} />
          <input className={inp + ' w-full !py-1.5 text-xs'} maxLength={140} placeholder={t('about')} value={a} onChange={e => setA(e.target.value)} />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {STATUS_PRESETS[lang].map(preset => (
          <button key={preset} type="button" onClick={() => setA(preset)} className="text-[11px] px-2.5 py-1 rounded-full border border-gray-200 dark:border-gray-700 hover:border-wa hover:text-wa">
            {preset}
          </button>
        ))}
      </div>

      {isAdmin && (
        <button type="button" onClick={onOpenAdmin} className="w-full flex items-center justify-between p-3 rounded-2xl bg-wa/10 text-wa dark:text-wa2 font-bold text-sm">
          <span className="flex items-center gap-2"><ShieldIcon className="w-5 h-5" />{t('adminPanel')}</span>
          {unreadAlerts > 0 && <span className="px-2 py-0.5 rounded-full bg-red-500 text-white text-xs">{unreadAlerts}</span>}
        </button>
      )}

      <div className="space-y-1 border-t border-gray-100 dark:border-gray-800 pt-2">
        <button type="button" onClick={onOpenDrive} className={row + ' w-full'}><span>📁 {t('drive')}</span><span className="text-gray-400">›</span></button>
        <div className={row}><span>🌐 {t('lang')}</span><button type="button" className="font-bold text-wa" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button></div>
        <label className={row + ' cursor-pointer'}><span>🌙 {t('dark')}</span><input type="checkbox" className="w-5 h-5 accent-[#008069]" checked={dark} onChange={e => setDark(e.target.checked)} /></label>
        <label className={row + ' cursor-pointer'}><span>🔔 {t('notif')}</span><input type="checkbox" className="w-5 h-5 accent-[#008069]" checked={notif} onChange={e => setNotif(e.target.checked)} /></label>
        <label className={row + ' cursor-pointer'}><span>🔊 {t('soundNotif')}</span><input type="checkbox" className="w-5 h-5 accent-[#008069]" checked={sound} onChange={e => setSound(e.target.checked)} /></label>
        <label className={row + ' cursor-pointer'}><span>↵ {t('enterToSend')}</span><input type="checkbox" className="w-5 h-5 accent-[#008069]" checked={enterSend} onChange={e => setEnterSend(e.target.checked)} /></label>
        <div className="px-3 pt-2 pb-1 space-y-2.5">
          <div className="text-sm font-medium">{lang === 'ar' ? 'خلفية المحادثة' : 'Chat wallpaper'}</div>
          <div className="grid grid-cols-4 gap-2">
            {([
              ['doodle', lang === 'ar' ? 'كلاسيكي' : 'Classic', 'chat-bg'],
              ['emerald', lang === 'ar' ? 'زمردي' : 'Emerald', 'salam-wall-emerald'],
              ['sand', lang === 'ar' ? 'رملي' : 'Sand', 'salam-wall-sand'],
              ['plain', lang === 'ar' ? 'بسيط' : 'Plain', 'salam-wall-plain'],
            ] as const).map(([id, label, cls]) => (
              <button
                key={id}
                type="button"
                onClick={() => setWallpaper(id)}
                className={`flex flex-col items-center gap-1 p-1 rounded-xl border-2 transition ${
                  wallpaper === id ? 'border-[#075E54] dark:border-[#25d366]' : 'border-transparent hover:border-gray-300 dark:hover:border-white/20'
                }`}
              >
                <div className={`w-full h-9 rounded-lg ${cls} border border-gray-200 dark:border-white/10`} />
                <span className="text-[11px] font-medium">{label}</span>
              </button>
            ))}
          </div>

          {/* Custom photo from phone */}
          <input
            ref={wallInputRef}
            type="file"
            accept="image/*"
            hidden
            disabled={busy}
            onChange={e => { pickWallpaper(e.target.files?.[0]); e.target.value = '' }}
          />
          {customWallpaper ? (
            <div className={`rounded-2xl border-2 p-2 space-y-2 transition ${wallpaper === 'custom' ? 'border-[#075E54] dark:border-[#25d366] bg-[#075E54]/5 dark:bg-[#25d366]/5' : 'border-gray-200 dark:border-white/10'}`}>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setWallpaper('custom')}
                  className="relative w-16 h-12 rounded-xl overflow-hidden shrink-0 border border-gray-200 dark:border-white/10"
                >
                  <img src={customWallpaper} alt="" className="w-full h-full object-cover" />
                  <div className={`absolute inset-0 ${WALLPAPER_DIM_CLASS[customWallpaperDim]}`} />
                </button>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold truncate">{lang === 'ar' ? 'صورتك من الهاتف' : 'Your phone photo'}</div>
                  <div className="text-[11px] text-gray-500">
                    {wallpaper === 'custom'
                      ? (lang === 'ar' ? 'مفعّلة الآن' : 'Active now')
                      : (lang === 'ar' ? 'اضغط لتفعيلها' : 'Tap to apply')}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => wallInputRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-lg bg-[#075E54] text-white text-[11px] font-semibold hover:opacity-90"
                  >
                    {lang === 'ar' ? 'تغيير' : 'Change'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={removeCustomWallpaper}
                    className="px-2 py-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-semibold"
                  >
                    {lang === 'ar' ? 'حذف' : 'Remove'}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-100 dark:border-white/5">
                <span className="text-[11px] font-medium text-gray-500">{lang === 'ar' ? 'تعتيم الصورة' : 'Dimming'}</span>
                <div className="flex items-center gap-1">
                  {([
                    [0, lang === 'ar' ? 'بدون' : 'None'],
                    [20, lang === 'ar' ? 'خفيف' : 'Low'],
                    [40, lang === 'ar' ? 'متوسط' : 'Mid'],
                    [60, lang === 'ar' ? 'داكن' : 'Dark'],
                  ] as const).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => { setCustomWallpaperDim(val); setWallpaper('custom') }}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition ${
                        customWallpaperDim === val
                          ? 'bg-[#075E54] text-white dark:bg-[#00a884]'
                          : 'bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => wallInputRef.current?.click()}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-dashed border-[#075E54]/50 dark:border-[#25d366]/50 bg-[#075E54]/5 dark:bg-[#25d366]/5 text-[#075E54] dark:text-[#25d366] text-xs font-bold hover:bg-[#075E54]/10 transition"
            >
              <CameraIcon className="w-4 h-4" />
              <span>{lang === 'ar' ? 'اختر صورة من الهاتف' : 'Choose photo from phone'}</span>
            </button>
          )}
        </div>
      </div>

      <button type="button" className={btn + ' w-full'} disabled={busy} onClick={save}>{busy ? t('loading') : t('save')}</button>
      <div className="flex items-center justify-center gap-3 pt-1">
        <PWAInstallButton lang={lang} />
        <button type="button" className="text-red-600 text-sm font-semibold py-1.5 px-4 rounded-full hover:bg-red-50 dark:hover:bg-red-900/20" onClick={() => signOutFirebase()}>{t('logout')}</button>
      </div>
    </div>
  )
}
