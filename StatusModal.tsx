import { useEffect, useState } from 'react'
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from './firebase'
import { isSafeMedia, uploadMediaFile } from './lib'
import type { Profile, StatusItem } from './lib'

const BG_COLORS = [
  '#008069',
  '#005c4b',
  '#1e3a8a',
  '#7c2d12',
  '#6b21a8',
  '#be123c',
  '#111827',
]

const COPY = {
  ar: {
    newStatus: 'نشر حالة جديدة',
    textTab: 'نص',
    imageTab: 'صورة',
    placeholder: 'اكتب حالتك أو خبرك اليوم…',
    pickImage: 'اختر صورة للحالة',
    publish: 'نشر الحالة',
    publishing: 'جارٍ النشر…',
    cancel: 'إلغاء',
    deleteStatus: 'حذف الحالة',
    close: 'إغلاق',
  },
  en: {
    newStatus: 'Post New Status',
    textTab: 'Text',
    imageTab: 'Photo',
    placeholder: 'Write your status update…',
    pickImage: 'Choose a photo',
    publish: 'Post Status',
    publishing: 'Posting…',
    cancel: 'Cancel',
    deleteStatus: 'Delete status',
    close: 'Close',
  },
}

function makeStatusId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'st_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)
}

export function StatusCreatorModal({
  lang,
  me,
  onToast,
  onClose,
}: {
  lang: 'ar' | 'en'
  me: Profile
  onToast: (msg: string) => void
  onClose: () => void
}) {
  const L = COPY[lang]
  const [tab, setTab] = useState<'text' | 'image'>('text')
  const [text, setText] = useState('')
  const [bg, setBg] = useState(BG_COLORS[0])
  const [imgFile, setImgFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview)
    }
  }, [preview])

  const submit = async () => {
    if (tab === 'text' && !text.trim()) return
    if (tab === 'image' && !imgFile) return
    setBusy(true)
    try {
      let mediaUrl = ''
      if (tab === 'image' && imgFile) {
        mediaUrl = await uploadMediaFile(imgFile, 'status-' + imgFile.name)
      }
      const id = makeStatusId()
      await setDoc(doc(db, 'statuses', id), {
        id,
        uid: me.id,
        username: me.username.slice(0, 40),
        userAvatar: me.avatar_url && isSafeMedia(me.avatar_url) ? me.avatar_url.slice(0, 1000) : '',
        kind: tab,
        text: text.trim().slice(0, 280),
        bgColor: bg,
        media_url: mediaUrl,
        createdAt: serverTimestamp(),
      })
      onToast(lang === 'ar' ? 'تم نشر حالتك بنجاح!' : 'Status posted!')
      onClose()
    } catch (err: any) {
      onToast(err?.message || 'Failed to post status')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 grid place-items-center p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#202c33] overflow-hidden shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <h3 className="font-bold text-base text-wa">{L.newStatus}</h3>
          <button type="button" onClick={onClose} className="text-gray-500">✕</button>
        </div>

        <div className="flex border-b border-gray-200 dark:border-gray-700 text-sm font-semibold">
          <button
            type="button"
            onClick={() => setTab('text')}
            className={`flex-1 py-2 border-b-2 ${tab === 'text' ? 'border-wa text-wa' : 'border-transparent text-gray-500'}`}
          >
            {L.textTab}
          </button>
          <button
            type="button"
            onClick={() => setTab('image')}
            className={`flex-1 py-2 border-b-2 ${tab === 'image' ? 'border-wa text-wa' : 'border-transparent text-gray-500'}`}
          >
            {L.imageTab}
          </button>
        </div>

        <div className="p-4 space-y-3">
          {tab === 'text' ? (
            <>
              <div className="rounded-xl p-5 min-h-[160px] flex items-center justify-center" style={{ backgroundColor: bg }}>
                <textarea
                  autoFocus
                  rows={4}
                  maxLength={280}
                  value={text}
                  onChange={e => setText(e.target.value)}
                  placeholder={L.placeholder}
                  className="w-full bg-transparent text-white placeholder-white/70 text-center text-lg font-bold outline-none resize-none"
                />
              </div>
              <div className="flex justify-center gap-2">
                {BG_COLORS.map(c => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setBg(c)}
                    className={`w-7 h-7 rounded-full border-2 ${bg === c ? 'border-gray-900 dark:border-white scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <label className="block rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-600 p-4 text-center cursor-pointer hover:border-wa">
                {preview ? (
                  <img src={preview} alt="" className="max-h-52 mx-auto rounded-lg object-contain" />
                ) : (
                  <div className="py-8 text-sm text-gray-500">{L.pickImage}</div>
                )}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={e => {
                    const f = e.target.files?.[0]
                    if (f) {
                      if (preview) URL.revokeObjectURL(preview)
                      setImgFile(f)
                      setPreview(URL.createObjectURL(f))
                    }
                    e.target.value = ''
                  }}
                />
              </label>
              <input
                maxLength={280}
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder={L.placeholder}
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-2 text-sm outline-none focus:border-wa"
              />
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button type="button" disabled={busy} onClick={onClose} className="flex-1 py-2 rounded-full border border-gray-300 dark:border-gray-600 text-sm">
              {L.cancel}
            </button>
            <button
              type="button"
              disabled={busy || (tab === 'text' ? !text.trim() : !imgFile)}
              onClick={submit}
              className="flex-1 py-2 rounded-full bg-wa text-white text-sm font-semibold disabled:opacity-50"
            >
              {busy ? L.publishing : L.publish}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function StatusViewerModal({
  lang,
  item,
  canDelete,
  onDelete,
  onClose,
}: {
  lang: 'ar' | 'en'
  item: StatusItem
  canDelete: boolean
  onDelete: () => void
  onClose: () => void
}) {
  const L = COPY[lang]
  const [progress, setProgress] = useState(0)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    setProgress(0)
    setPaused(false)
  }, [item.id])

  useEffect(() => {
    if (paused) return
    const t = setInterval(() => {
      setProgress(p => {
        if (p >= 100) {
          onClose()
          return 100
        }
        return p + 2
      })
    }, 120)
    return () => clearInterval(t)
  }, [item.id, paused, onClose])

  const handleDel = async () => {
    try {
      await deleteDoc(doc(db, 'statuses', item.id))
      onDelete()
    } catch {}
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col justify-between p-4 text-white"
      style={{ backgroundColor: item.kind === 'text' ? item.bgColor || '#075E54' : '#0b141a' }}
      onClick={onClose}
    >
      <div className="space-y-3" onClick={e => e.stopPropagation()}>
        <div className="h-1 w-full rounded-full bg-white/30 overflow-hidden" dir="ltr">
          <div className="h-full bg-white rounded-full transition-[width] duration-100" style={{ width: `${progress}%` }} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {item.userAvatar && isSafeMedia(item.userAvatar) ? (
              <img src={item.userAvatar} alt="" className="w-10 h-10 rounded-full object-cover border border-white/40" />
            ) : (
              <div className="w-10 h-10 rounded-full bg-white/20 grid place-items-center font-bold">
                {(item.username || '?')[0].toUpperCase()}
              </div>
            )}
            <div>
              <div className="font-bold text-sm">{item.username}</div>
              {item.createdAt && (
                <div className="text-[11px] text-white/80">
                  {new Date(item.createdAt).toLocaleString(lang, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPaused(p => !p)}
              className="px-2.5 py-1 rounded-full bg-black/30 text-xs font-semibold"
            >
              {paused ? '▶' : '❚❚'}
            </button>
            {canDelete && (
              <button type="button" onClick={handleDel} className="px-3 py-1 rounded-full bg-red-500/80 text-xs font-semibold">
                {L.deleteStatus}
              </button>
            )}
            <button type="button" onClick={onClose} className="w-8 h-8 rounded-full bg-black/30 grid place-items-center">✕</button>
          </div>
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center p-4 text-center gap-4">
        {item.kind === 'image' && item.media_url && isSafeMedia(item.media_url) && (
          <img src={item.media_url} alt="" className="max-h-[70vh] rounded-xl object-contain shadow-2xl" />
        )}
        {item.text && (
          <p dir="auto" className={item.kind === 'text' ? 'text-2xl sm:text-3xl font-bold max-w-md leading-relaxed' : 'text-base bg-black/50 px-4 py-2 rounded-xl max-w-md'}>
            {item.text}
          </p>
        )}
      </div>

      <div className="text-center text-xs text-white/70">{L.close}</div>
    </div>
  )
}
