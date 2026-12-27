import { auth } from './firebase'

export type Profile = {
  id: string
  username: string
  avatar_url: string
  about: string
  banned: boolean
  deleted: boolean
  last_seen: string
  createdAt?: string
}

export type Msg = {
  id: string
  conversation_id: string
  sender_id: string
  sender_name: string
  kind: 'text' | 'image' | 'video' | 'file' | 'sticker' | 'audio'
  body: string
  media_url: string
  reply_to: string
  mentions: string[]
  edited: boolean
  edited_at: string
  forwarded: boolean
  reactions: Record<string, string[]>
  created_at: string
}

export type Chat = {
  id: string
  is_group: boolean
  name: string
  description: string
  avatar_url: string
  created_by: string
  memberIds: string[]
  adminIds: string[]
  onlyAdminsSend: boolean
  onlyAdminsEditInfo: boolean
  inviteEnabled: boolean
  inviteToken: string
  pinnedMessageId: string
  pinnedMessageText: string
  last_message_text: string
  last_message_sender: string
  last_message_at: string
  last_read: string
}

export type GroupInvite = {
  token: string
  conversationId: string
  groupName: string
  groupDescription: string
  groupAvatar: string
  createdBy: string
  enabled: boolean
  createdAt: string
}

export type AdminNotification = {
  id: string
  type: 'new_user'
  userUid: string
  username: string
  userEmail: string
  read: boolean
  createdAt: string
}

export type StatusItem = {
  id: string
  uid: string
  username: string
  userAvatar: string
  kind: 'text' | 'image'
  text: string
  bgColor: string
  media_url: string
  createdAt: string
}

export type CallStatus = 'ringing' | 'accepted' | 'declined' | 'ended' | 'missed'

export type CallRecord = {
  id: string
  callerUid: string
  callerName: string
  callerAvatar: string
  calleeUid: string
  calleeName: string
  calleeAvatar: string
  conversationId: string
  callType: 'voice' | 'video' | 'group'
  status?: CallStatus
  offer?: string
  answer?: string
  endedAt?: string
  createdAt: string
}

export const isSafeMedia = (s: string) => /^(https?:|\/api\/media\/)/.test(s)

export function isGroupAdmin(chat: Chat, uid: string, isGlobalAdmin: boolean): boolean {
  if (isGlobalAdmin) return true
  if (!chat.is_group) return false
  return chat.created_by === uid || chat.adminIds.includes(uid)
}

export function generateInviteToken(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length]
  }
  return out
}

export function extractInviteToken(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  try {
    if (s.includes('://') || s.includes('join=')) {
      const url = s.includes('://') ? new URL(s) : new URL(s, 'https://example.local')
      const j = url.searchParams.get('join')
      if (j && /^[a-zA-Z0-9_-]{12,64}$/.test(j.trim())) return j.trim()
    }
  } catch {}
  return /^[a-zA-Z0-9_-]{12,64}$/.test(s) ? s : ''
}

export function buildInviteUrl(token: string): string {
  if (typeof window === 'undefined') return `?join=${encodeURIComponent(token)}`
  return `${window.location.origin}${window.location.pathname}?join=${encodeURIComponent(token)}`
}

export function lsGet(key: string, fallback = ''): string {
  try { return localStorage.getItem(key) ?? fallback } catch { return fallback }
}

export function lsSet(key: string, val: string): void {
  try { localStorage.setItem(key, val) } catch {}
}

export function lsJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function tsToIso(val: any): string {
  if (!val) return ''
  if (typeof val === 'string') return val
  if (typeof val.toDate === 'function') return val.toDate().toISOString()
  if (val instanceof Date) return val.toISOString()
  if (typeof val.seconds === 'number') return new Date(val.seconds * 1000).toISOString()
  return ''
}

export function safeUploadName(name: string): string {
  return name.replace(/[^\w.-]/g, '_').slice(0, 100) || 'file'
}

export async function uploadMediaFile(file: Blob, name: string): Promise<string> {
  const user = auth.currentUser
  if (!user) {
    throw new Error('Please sign in first')
  }
  const token = await user.getIdToken()
  const res = await fetch('/api/media', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': file.type || 'application/octet-stream',
      'x-filename': safeUploadName(name),
    },
    body: file,
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.url) {
    throw new Error(json?.error || 'Upload failed')
  }
  return String(json.url)
}

export const QUICK_REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🔥']

export const STATUS_PRESETS = {
  ar: ['متاح للدردشة 💬', 'في العمل 💼', 'مشغول الآن ⏳', 'في المدرسة 📚', 'أستمع للموسيقى 🎧'],
  en: ['Available to chat 💬', 'At work 💼', 'Busy right now ⏳', 'At school 📚', 'Listening to music 🎧'],
}

export const STICKERS: Record<string, string[]> = {
  '😀': ['😀', '😂', '🥰', '😎', '🤩', '😭', '😡', '🥳', '🤔', '😴', '🤯', '🙄'],
  '🐱': ['🐱', '🐶', '🦊', '🐼', '🦁', '🐸', '🐵', '🦄', '🐧', '🐢', '🐙', '🦋'],
  '✨': ['❤️', '🔥', '👍', '🎉', '💯', '🙏', '👏', '💪', '🌹', '☕', '🎁', '⭐'],
}
export const ANIM = new Set(['🔥', '🎉', '❤️', '⭐', '🦄', '😂', '🥳'])

const en = {
  appTagline: 'Permanent real-time messaging saved securely in Firebase.',
  googleSignIn: 'Sign in with Google',
  signingIn: 'Signing in…',
  authError: 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.',
  email: 'Email', username: 'Username',
  search: 'Search chats and messages', newchat: 'New chat', groupname: 'Group name (to make a group)', create: 'Start chat', type: 'Type a message',
  reply: 'Reply', online: 'online', lastseen: 'last seen', typing: 'is typing…', settings: 'Settings', save: 'Save', lang: 'Language',
  dark: 'Dark mode', notif: 'Notifications', logout: 'Log out', about: 'About', photo: 'Change photo', empty: 'Select a chat to start messaging',
  you: 'You', add: 'Add sticker', nores: 'No results', del: 'Delete', findusers: 'Find people by username',
  loading: 'Loading…', close: 'Close', filetoolarge: 'File is too large (max 25MB)', needusername: 'Username is required', drive: 'Google Drive',
  adminPanel: 'Developer Panel', bannedTitle: 'Account Suspended', bannedDesc: 'Your account has been banned by the administrator.',
  deletedTitle: 'Account Deleted', deletedDesc: 'This account has been deleted by the administrator.',
  banReason: 'Reason', newSignupToast: 'New account joined:',
  generalChat: 'WhatsChat 👋', cancel: 'Cancel', confirm: 'Confirm',
  filterAll: 'All', filterGroups: 'Groups', filterDirect: 'Direct', filterUnread: 'Unread',
  edit: 'Edit', edited: 'edited', copy: 'Copy', copied: 'Copied!', forward: 'Forward', forwarded: 'Forwarded',
  pin: 'Pin', unpin: 'Unpin', pinnedMsg: 'Pinned', searchInChat: 'Search messages…',
  muteChat: 'Mute', unmuteChat: 'Unmute', muted: 'Muted',
  groupSettings: 'Group Settings', members: 'members',
  onlyAdminsCanSend: 'Only admins can send messages in this group.',
  joinByLink: 'Join by link', inviteLinkPlaceholder: 'Paste group invite link or code…',
  joinGroup: 'Join Group', invalidInvite: 'Invalid or disabled invite link.',
  alreadyMember: 'You are already a member of this group!',
  enterToSend: 'Press Enter to send', soundNotif: 'Message sound',
  statusPresets: 'Quick status',
  forwardTo: 'Forward message to…',
  groupDescOptional: 'Group description (optional)',
  saveEdit: 'Save', editingMsg: 'Editing message',
  navChats: 'Chats', navUpdates: 'Updates', navCommunities: 'Communities', navCalls: 'Calls', navSettings: 'Settings',
  tabGroups: 'Groups', tabCalls: 'Calls', tabCommunities: 'Communities',
  myStatus: 'My Status', myStatusSub: 'Tap to add status update',
  recentUpdates: 'Recent updates', channels: 'Channels', follow: 'Open',
  callLog: 'Recent calls', noCalls: 'No recent calls yet.',
  createCallLink: 'Create call link', createCallLinkSub: 'Share a link for a WhatsChat call',
  incomingVideo: 'Incoming video call', outgoingVideo: 'Outgoing video call',
  incomingVoice: 'Incoming voice call', outgoingVoice: 'Outgoing voice call', groupCall: 'Group call',
  voiceMessage: 'Voice message', recording: 'Recording…', today: 'Today',
  callStarted: 'Call started', noStatuses: 'No status updates yet. Be the first!',
  noCommunities: 'No groups or communities yet.',
}
const ar: typeof en = {
  appTagline: 'دردشة فورية وحسابات محفوظة بشكل دائم عبر Firebase.',
  googleSignIn: 'تسجيل الدخول باستخدام Google',
  signingIn: 'جارٍ تسجيل الدخول…',
  authError: 'تم إلغاء تسجيل الدخول أو حظره. اسمح بالنوافذ المنبثقة وحاول مرة أخرى.',
  email: 'البريد الإلكتروني', username: 'اسم المستخدم',
  search: 'ابحث في المحادثات والرسائل', newchat: 'محادثة جديدة', groupname: 'اسم المجموعة (لإنشاء مجموعة)', create: 'ابدأ المحادثة', type: 'اكتب رسالة…',
  reply: 'رد', online: 'متصل الآن', lastseen: 'آخر ظهور', typing: 'يكتب الآن…', settings: 'الإعدادات', save: 'حفظ', lang: 'اللغة',
  dark: 'الوضع الليلي', notif: 'الإشعارات', logout: 'تسجيل الخروج', about: 'نبذة', photo: 'تغيير الصورة', empty: 'اختر محادثة لبدء المراسلة',
  you: 'أنت', add: 'إضافة ملصق', nores: 'لا نتائج', del: 'حذف', findusers: 'ابحث عن مستخدمين بالاسم',
  loading: 'جارٍ التحميل…', close: 'إغلاق', filetoolarge: 'حجم الملف كبير جداً (الحد الأقصى 25MB)', needusername: 'اسم المستخدم مطلوب', drive: 'Google Drive',
  adminPanel: 'لوحة المطور', bannedTitle: 'الحساب موقوف', bannedDesc: 'تم حظر هذا الحساب من قبل المطور.',
  deletedTitle: 'الحساب محذوف', deletedDesc: 'تم حذف هذا الحساب من قبل المطور.',
  banReason: 'السبب', newSignupToast: 'تم فتح حساب جديد:',
  generalChat: 'WhatsChat 👋', cancel: 'إلغاء', confirm: 'تأكيد',
  filterAll: 'الكل', filterGroups: 'المجموعات', filterDirect: 'الخاص', filterUnread: 'غير مقروء',
  edit: 'تعديل', edited: 'معدّلة', copy: 'نسخ', copied: 'تم النسخ!', forward: 'تحويل', forwarded: 'رسالة محوّلة',
  pin: 'تثبيت', unpin: 'إلغاء التثبيت', pinnedMsg: 'رسالة مثبّتة', searchInChat: 'ابحث داخل المحادثة…',
  muteChat: 'كتم', unmuteChat: 'إلغاء الكتم', muted: 'مكتوم',
  groupSettings: 'إعدادات المجموعة', members: 'عضو',
  onlyAdminsCanSend: 'المشرفون فقط يمكنهم إرسال الرسائل في هذه المجموعة.',
  joinByLink: 'انضمام برابط', inviteLinkPlaceholder: 'الصق رابط الدعوة أو الكود…',
  joinGroup: 'انضم للمجموعة', invalidInvite: 'رابط الدعوة غير صالح أو معطّل.',
  alreadyMember: 'أنت عضو في هذه المجموعة بالفعل!',
  enterToSend: 'إرسال بزر Enter', soundNotif: 'صوت الرسائل',
  statusPresets: 'حالات جاهزة',
  forwardTo: 'تحويل الرسالة إلى…',
  groupDescOptional: 'وصف المجموعة (اختياري)',
  saveEdit: 'حفظ', editingMsg: 'تعديل الرسالة',
  navChats: 'المحادثات', navUpdates: 'المستجدات', navCommunities: 'المجتمعات', navCalls: 'المكالمات', navSettings: 'الإعدادات',
  tabGroups: 'المجموعات', tabCalls: 'المكالمات', tabCommunities: 'المجتمعات',
  myStatus: 'حالتك', myStatusSub: 'اضغط لإضافة حالة جديدة',
  recentUpdates: 'الحالات الأخيرة', channels: 'القنوات', follow: 'فتح',
  callLog: 'سجل المكالمات', noCalls: 'لا توجد مكالمات بعد.',
  createCallLink: 'إنشاء رابط مكالمة', createCallLinkSub: 'شارك رابطاً لدعوة صديق لمحادثة صوتية',
  incomingVideo: 'مكالمة فيديو واردة', outgoingVideo: 'مكالمة فيديو صادرة',
  incomingVoice: 'مكالمة صوتية واردة', outgoingVoice: 'مكالمة صوتية صادرة', groupCall: 'مكالمة جماعية',
  voiceMessage: 'رسالة صوتية', recording: 'جارٍ التسجيل…', today: 'اليوم',
  callStarted: 'بدأت المكالمة', noStatuses: 'لا توجد حالات بعد. كن أول من يضيف حالة!',
  noCommunities: 'لا توجد مجموعات أو مجتمعات بعد.',
}
export const dict = { en, ar }
