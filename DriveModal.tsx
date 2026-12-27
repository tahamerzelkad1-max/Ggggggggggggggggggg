import { useCallback, useEffect, useRef, useState } from 'react'
import type { User } from 'firebase/auth'
import {
  clearAccessToken,
  deleteDriveFile,
  DriveAuthError,
  googleSignIn,
  googleSignOut,
  initDriveAuth,
  listDriveFiles,
  renameDriveFile,
  uploadDriveFile,
} from './drive'
import type { DriveFile } from './drive'

type Labels = {
  title: string
  connectTitle: string
  connectDesc: string
  signInBtn: string
  signingIn: string
  signOutBtn: string
  searchPlaceholder: string
  uploadBtn: string
  uploading: string
  retry: string
  noFiles: string
  shareToChat: string
  rename: string
  delete: string
  openLink: string
  cancel: string
  confirm: string
  renamePrompt: string
  deleteConfirmTitle: string
  deleteConfirmDesc: string
  renameConfirmTitle: string
  renameConfirmDesc: string
  close: string
  loading: string
}

const LABELS: Record<'en' | 'ar', Labels> = {
  en: {
    title: 'Google Drive',
    connectTitle: 'Connect Google Drive',
    connectDesc: 'Sign in with Google to browse your Drive files, upload attachments, share Drive links in chat, and manage files with your permission.',
    signInBtn: 'Sign in with Google',
    signingIn: 'Signing in…',
    signOutBtn: 'Disconnect',
    searchPlaceholder: 'Search Google Drive files',
    uploadBtn: 'Upload to Drive',
    uploading: 'Uploading…',
    retry: 'Retry',
    noFiles: 'No matching files in your Google Drive.',
    shareToChat: 'Share in chat',
    rename: 'Rename',
    delete: 'Delete',
    openLink: 'Open',
    cancel: 'Cancel',
    confirm: 'Confirm',
    renamePrompt: 'New file name',
    deleteConfirmTitle: 'Delete from Google Drive?',
    deleteConfirmDesc: 'Are you sure you want to permanently delete this file from your Google Drive? This action cannot be undone.',
    renameConfirmTitle: 'Rename file in Google Drive?',
    renameConfirmDesc: 'Confirm renaming this file in your Google Drive:',
    close: 'Close',
    loading: 'Loading…',
  },
  ar: {
    title: 'Google Drive',
    connectTitle: 'ربط Google Drive',
    connectDesc: 'سجّل الدخول بحساب Google لتصفح ملفاتك في Drive ورفع المرفقات ومشاركة الروابط في المحادثة وإدارة الملفات بإذنك.',
    signInBtn: 'تسجيل الدخول باستخدام Google',
    signingIn: 'جارٍ تسجيل الدخول…',
    signOutBtn: 'إلغاء الربط',
    searchPlaceholder: 'ابحث في ملفات Google Drive',
    uploadBtn: 'رفع إلى Drive',
    uploading: 'جارٍ الرفع…',
    retry: 'إعادة المحاولة',
    noFiles: 'لا توجد ملفات مطابقة في Google Drive.',
    shareToChat: 'مشاركة بالمحادثة',
    rename: 'إعادة تسمية',
    delete: 'حذف',
    openLink: 'فتح',
    cancel: 'إلغاء',
    confirm: 'تأكيد',
    renamePrompt: 'اسم الملف الجديد',
    deleteConfirmTitle: 'حذف الملف من Google Drive؟',
    deleteConfirmDesc: 'هل أنت متأكد من حذف هذا الملف نهائياً من Google Drive؟ لا يمكن التراجع عن هذا الإجراء.',
    renameConfirmTitle: 'إعادة تسمية الملف في Google Drive؟',
    renameConfirmDesc: 'تأكيد إعادة تسمية هذا الملف في Google Drive:',
    close: 'إغلاق',
    loading: 'جارٍ التحميل…',
  },
}

const fmtBytes = (raw?: string) => {
  const n = Number(raw)
  if (!raw || Number.isNaN(n)) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function GoogleSignInButton({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="gsi-material-button" disabled={disabled} onClick={onClick}>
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

export function DriveModal({
  lang,
  canShareToChat,
  onShareFile,
  onClose,
}: {
  lang: 'ar' | 'en'
  canShareToChat: boolean
  onShareFile?: (f: DriveFile) => void
  onClose: () => void
}) {
  const L = LABELS[lang]
  const [isCheckingAuth, setIsCheckingAuth] = useState(true)
  const [needsAuth, setNeedsAuth] = useState(true)
  const [token, setToken] = useState<string | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [isLoggingIn, setIsLoggingIn] = useState(false)
  const [authNotice, setAuthNotice] = useState<string | null>(null)

  const [files, setFiles] = useState<DriveFile[]>([])
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [filesError, setFilesError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [uploading, setUploading] = useState(false)
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'delete'; file: DriveFile }
    | { type: 'rename'; file: DriveFile; nextName: string }
    | null
  >(null)
  const [mutating, setMutating] = useState(false)
  const uploadInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const unsub = initDriveAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser)
        setToken(accessToken)
        setNeedsAuth(false)
        setIsCheckingAuth(false)
      },
      () => {
        setUser(null)
        setToken(null)
        setNeedsAuth(true)
        setIsCheckingAuth(false)
      }
    )
    return unsub
  }, [])

  const fetchFiles = useCallback(async (accessToken: string, q: string) => {
    setLoadingFiles(true)
    setFilesError(null)
    try {
      const items = await listDriveFiles(accessToken, q)
      setFiles(items)
    } catch (err: any) {
      if (err instanceof DriveAuthError || err?.status === 401) {
        clearAccessToken()
        setToken(null)
        setNeedsAuth(true)
        setAuthNotice(err.message)
      } else {
        setFilesError(err?.message || 'Failed to load files from Google Drive')
      }
    } finally {
      setLoadingFiles(false)
    }
  }, [])

  useEffect(() => {
    if (!token || needsAuth) return
    const h = setTimeout(() => { fetchFiles(token, query) }, 250)
    return () => clearTimeout(h)
  }, [token, needsAuth, query, fetchFiles])

  const handleLogin = async () => {
    setIsLoggingIn(true)
    setAuthNotice(null)
    try {
      const result = await googleSignIn()
      setToken(result.accessToken)
      setUser(result.user)
      setNeedsAuth(false)
    } catch (err: any) {
      setAuthNotice(err?.message || 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.')
    } finally {
      setIsLoggingIn(false)
    }
  }

  const handleLogout = async () => {
    await googleSignOut()
    setFiles([])
    setToken(null)
    setUser(null)
    setNeedsAuth(true)
  }

  const handleUpload = async (file?: File) => {
    if (!file || !token) return
    setUploading(true)
    setFilesError(null)
    try {
      await uploadDriveFile(token, file, file.name, file.type)
      await fetchFiles(token, query)
    } catch (err: any) {
      if (err instanceof DriveAuthError) {
        setToken(null)
        setNeedsAuth(true)
        setAuthNotice(err.message)
      } else {
        setFilesError(err?.message || 'Upload failed')
      }
    } finally {
      setUploading(false)
    }
  }

  const executeConfirmedMutation = async () => {
    if (!confirmAction || !token) return
    setMutating(true)
    setFilesError(null)
    try {
      if (confirmAction.type === 'delete') {
        await deleteDriveFile(token, confirmAction.file.id)
      } else {
        const clean = confirmAction.nextName.trim()
        if (!clean) return
        await renameDriveFile(token, confirmAction.file.id, clean)
      }
      setConfirmAction(null)
      await fetchFiles(token, query)
    } catch (err: any) {
      setConfirmAction(null)
      if (err instanceof DriveAuthError) {
        setToken(null)
        setNeedsAuth(true)
        setAuthNotice(err.message)
      } else {
        setFilesError(err?.message || 'Operation failed')
      }
    } finally {
      setMutating(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-[#202c33] shadow-xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-200 dark:border-gray-700 bg-[#f0f2f5] dark:bg-[#111b21]">
          <div className="flex items-center gap-2 font-bold text-lg">
            <span>📁</span>
            <span>{L.title}</span>
          </div>
          <div className="flex items-center gap-3">
            {!needsAuth && user && (
              <button type="button" onClick={handleLogout} className="text-xs text-red-600 dark:text-red-400 font-medium">
                {L.signOutBtn}
              </button>
            )}
            <button type="button" onClick={onClose} className="text-gray-500 hover:text-gray-800 dark:hover:text-white">✕</button>
          </div>
        </div>

        <div className="p-4 overflow-auto flex-1 space-y-3">
          {isCheckingAuth ? (
            <div className="space-y-3 py-6">
              <div className="h-5 w-40 mx-auto rounded bg-gray-200 dark:bg-gray-700 animate-pulse" />
              <div className="h-10 w-52 mx-auto rounded bg-gray-200 dark:bg-gray-700 animate-pulse" />
            </div>
          ) : needsAuth ? (
            <div className="text-center py-6 space-y-4">
              <div className="text-5xl">☁️</div>
              <h3 className="text-lg font-bold">{L.connectTitle}</h3>
              <p className="text-sm text-gray-600 dark:text-gray-300 max-w-sm mx-auto">{L.connectDesc}</p>
              {authNotice && <p className="text-sm text-red-600 dark:text-red-400">{authNotice}</p>}
              <div className="flex justify-center pt-1">
                <GoogleSignInButton label={isLoggingIn ? L.signingIn : L.signInBtn} disabled={isLoggingIn} onClick={handleLogin} />
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className="flex-1 min-w-0 rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-2 text-sm outline-none focus:border-wa"
                  placeholder={L.searchPlaceholder}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => uploadInputRef.current?.click()}
                  className="rounded-lg bg-wa text-white px-3 py-2 text-sm font-medium disabled:opacity-50 shrink-0"
                >
                  {uploading ? L.uploading : L.uploadBtn}
                </button>
                <input
                  ref={uploadInputRef}
                  type="file"
                  hidden
                  onChange={e => { handleUpload(e.target.files?.[0]); e.target.value = '' }}
                />
              </div>

              {user?.email && (
                <div className="text-xs text-gray-500 truncate">{user.email}</div>
              )}

              {filesError && (
                <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 p-3 flex items-center justify-between gap-2 text-sm text-red-700 dark:text-red-300">
                  <span>{filesError}</span>
                  <button type="button" onClick={() => token && fetchFiles(token, query)} className="font-semibold underline shrink-0">
                    {L.retry}
                  </button>
                </div>
              )}

              {loadingFiles ? (
                <div className="space-y-2">
                  {[0, 1, 2, 3].map(i => (
                    <div key={i} className="h-14 rounded-lg bg-gray-100 dark:bg-[#2a3942] animate-pulse" />
                  ))}
                </div>
              ) : files.length === 0 ? (
                <div className="py-10 text-center text-sm text-gray-500">{L.noFiles}</div>
              ) : (
                <div className="space-y-2">
                  {files.map(f => (
                    <div
                      key={f.id}
                      className="rounded-lg border border-gray-200 dark:border-gray-700 p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {f.iconLink ? <img src={f.iconLink} alt="" className="w-5 h-5 shrink-0" /> : <span className="shrink-0">📄</span>}
                        <div className="min-w-0">
                          <div className="font-medium text-sm truncate">{f.name}</div>
                          <div className="text-xs text-gray-500 truncate">
                            {[fmtBytes(f.size), f.modifiedTime ? new Date(f.modifiedTime).toLocaleDateString(lang) : ''].filter(Boolean).join(' · ')}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-xs">
                        {canShareToChat && onShareFile && (
                          <button
                            type="button"
                            onClick={() => onShareFile(f)}
                            className="px-2 py-1 rounded bg-wa text-white font-medium"
                          >
                            {L.shareToChat}
                          </button>
                        )}
                        {f.webViewLink && (
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600"
                          >
                            {L.openLink}
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ type: 'rename', file: f, nextName: f.name })}
                          className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600"
                        >
                          {L.rename}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ type: 'delete', file: f })}
                          className="px-2 py-1 rounded border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400"
                        >
                          {L.delete}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {confirmAction && (
          <div className="fixed inset-0 z-[60] bg-black/60 grid place-items-center p-4" onClick={() => !mutating && setConfirmAction(null)}>
            <div
              className="w-full max-w-sm rounded-xl bg-white dark:bg-[#202c33] p-4 space-y-3 shadow-2xl"
              onClick={e => e.stopPropagation()}
            >
              <h4 className="font-bold text-base">
                {confirmAction.type === 'delete' ? L.deleteConfirmTitle : L.renameConfirmTitle}
              </h4>
              <p className="text-sm text-gray-600 dark:text-gray-300">
                {confirmAction.type === 'delete' ? L.deleteConfirmDesc : L.renameConfirmDesc}
              </p>
              <div className="text-sm font-medium px-2.5 py-1.5 rounded bg-gray-100 dark:bg-[#111b21] truncate">
                {confirmAction.file.name}
              </div>
              {confirmAction.type === 'rename' && (
                <input
                  className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-2 text-sm outline-none focus:border-wa"
                  placeholder={L.renamePrompt}
                  value={confirmAction.nextName}
                  onChange={e => setConfirmAction({ ...confirmAction, nextName: e.target.value })}
                />
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => setConfirmAction(null)}
                  className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 text-sm"
                >
                  {L.cancel}
                </button>
                <button
                  type="button"
                  disabled={mutating || (confirmAction.type === 'rename' && !confirmAction.nextName.trim())}
                  onClick={executeConfirmedMutation}
                  className={`px-3 py-1.5 rounded-lg text-white text-sm font-medium disabled:opacity-50 ${
                    confirmAction.type === 'delete' ? 'bg-red-600' : 'bg-wa'
                  }`}
                >
                  {mutating ? L.loading : L.confirm}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
