import { useEffect, useState } from 'react'
import { arrayUnion, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { db } from './firebase'
import { isSafeMedia } from './lib'
import type { GroupInvite } from './lib'

const COPY = {
  ar: {
    title: 'دعوة للانضمام لمجموعة',
    loading: 'جارٍ التحقق من رابط الدعوة…',
    invalid: 'رابط الدعوة غير صالح أو تم تعطيله من قبل المشرف.',
    already: 'أنت عضو في هذه المجموعة بالفعل!',
    openChat: 'فتح المجموعة',
    join: 'الانضمام للمجموعة',
    joining: 'جارٍ الانضمام…',
    cancel: 'إغلاق',
    joinErr: 'تعذّر الانضمام للمجموعة. قد تكون ممتلئة (50 عضواً) أو الرابط مُلغى.',
  },
  en: {
    title: 'Group Invitation',
    loading: 'Checking invite link…',
    invalid: 'This invite link is invalid or has been disabled by an admin.',
    already: 'You are already a member of this group!',
    openChat: 'Open Group',
    join: 'Join Group',
    joining: 'Joining…',
    cancel: 'Close',
    joinErr: 'Could not join group. It may be full (50 members) or the link was revoked.',
  },
}

export function JoinInviteModal({
  lang,
  token,
  uid,
  myChatIds,
  onJoined,
  onClose,
}: {
  lang: 'ar' | 'en'
  token: string
  uid: string
  myChatIds: string[]
  onJoined: (conversationId: string) => void
  onClose: () => void
}) {
  const L = COPY[lang]
  const [loading, setLoading] = useState(true)
  const [invite, setInvite] = useState<GroupInvite | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setErr('')
    getDoc(doc(db, 'group_invites', token))
      .then(snap => {
        if (!alive) return
        if (!snap.exists() || !snap.data()?.enabled) {
          setErr(L.invalid)
          setInvite(null)
        } else {
          const d = snap.data()
          setInvite({
            token: snap.id,
            conversationId: String(d.conversationId || ''),
            groupName: String(d.groupName || 'Group'),
            groupDescription: String(d.groupDescription || ''),
            groupAvatar: String(d.groupAvatar || ''),
            createdBy: String(d.createdBy || ''),
            enabled: Boolean(d.enabled),
            createdAt: '',
          })
        }
        setLoading(false)
      })
      .catch(() => {
        if (!alive) return
        setErr(L.invalid)
        setLoading(false)
      })
    return () => { alive = false }
  }, [token, L.invalid])

  const alreadyMember = Boolean(invite && myChatIds.includes(invite.conversationId))

  const joinNow = async () => {
    if (!invite) return
    if (alreadyMember) {
      onJoined(invite.conversationId)
      return
    }
    setBusy(true)
    setErr('')
    try {
      const batch = writeBatch(db)
      batch.update(doc(db, 'conversations', invite.conversationId), {
        memberIds: arrayUnion(uid),
      })
      batch.set(doc(db, 'conversations', invite.conversationId, 'members', uid), {
        user_id: uid,
        conversation_id: invite.conversationId,
        role: 'member',
        last_read: serverTimestamp(),
        joinedViaInvite: invite.token,
      })
      await batch.commit()
      onJoined(invite.conversationId)
    } catch {
      setErr(L.joinErr)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[55] bg-black/60 grid place-items-center p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#202c33] p-6 space-y-4 text-center shadow-2xl" onClick={e => e.stopPropagation()}>
        <h2 className="font-bold text-lg text-wa">🔗 {L.title}</h2>
        {loading ? (
          <p className="text-sm text-gray-500 py-4">{L.loading}</p>
        ) : invite ? (
          <>
            <div className="flex justify-center">
              {invite.groupAvatar && isSafeMedia(invite.groupAvatar) ? (
                <img src={invite.groupAvatar} alt="" className="w-20 h-20 rounded-full object-cover shadow" />
              ) : (
                <div className="w-20 h-20 rounded-full bg-wa text-white grid place-items-center text-3xl font-bold shadow">
                  {(invite.groupName || '?')[0].toUpperCase()}
                </div>
              )}
            </div>
            <div className="space-y-1">
              <div className="text-xl font-bold truncate">{invite.groupName}</div>
              {invite.groupDescription && (
                <p className="text-sm text-gray-500 dark:text-gray-300 line-clamp-3">{invite.groupDescription}</p>
              )}
            </div>
            {alreadyMember && <p className="text-xs font-semibold text-wa">{L.already}</p>}
            {err && <p className="text-xs text-red-600 dark:text-red-400">{err}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="flex-1 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-sm"
              >
                {L.cancel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={joinNow}
                className="flex-1 py-2 rounded-lg bg-wa text-white text-sm font-medium disabled:opacity-50"
              >
                {busy ? L.joining : alreadyMember ? L.openChat : L.join}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-red-600 dark:text-red-400 py-2">{err || L.invalid}</p>
            <button type="button" onClick={onClose} className="w-full py-2 rounded-lg bg-wa text-white text-sm font-medium">
              {L.cancel}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
