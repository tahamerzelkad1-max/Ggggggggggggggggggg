import { useEffect, useState } from 'react'
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'
import { db, handleFirestoreError, OperationType } from './firebase'
import type { AdminNotification, Profile } from './lib'

type PrivateInfo = { uid: string; email: string; banReason: string }
const isSafeMedia = (s: string) => /^(https?:|\/api\/media\/)/.test(s)

const COPY = {
  ar: {
    title: 'لوحة المطور والتحكم',
    alertsTab: 'إشعارات الحسابات الجديدة',
    usersTab: 'إدارة المستخدمين',
    markAllRead: 'تعليم الكل كمقروء',
    markRead: 'مقروء',
    dismiss: 'حذف الإشعار',
    noAlerts: 'لا توجد إشعارات حسابات جديدة حالياً.',
    noUsers: 'لا يوجد مستخدمون مطابقون.',
    searchUsers: 'ابحث بالاسم أو البريد الإلكتروني…',
    chat: 'مراسلة',
    ban: 'تبنيد',
    unban: 'فك التبنيد',
    deleteAccount: 'حذف الحساب',
    active: 'نشط',
    banned: 'مبنّد',
    deleted: 'محذوف',
    you: 'أنت (المطور)',
    newAccountJoined: 'فتح حساباً جديداً',
    confirmBanTitle: 'تأكيد تبنيد الحساب؟',
    confirmBanDesc: 'سيتم منع هذا المستخدم فوراً من الدخول أو إرسال الرسائل.',
    confirmUnbanTitle: 'تأكيد فك التبنيد؟',
    confirmUnbanDesc: 'سيتمكن هذا المستخدم من استخدام التطبيق والمراسلة مجدداً.',
    confirmDeleteTitle: 'تأكيد حذف الحساب نهائياً؟',
    confirmDeleteDesc: 'سيُزال هذا الحساب من قائمة المستخدمين ويُمنع من استخدام التطبيق نهائياً. لا يمكن التراجع.',
    reasonPlaceholder: 'سبب التبنيد (اختياري)',
    cancel: 'إلغاء',
    confirm: 'تأكيد',
    close: 'إغلاق',
    loading: 'جارٍ التنفيذ…',
    totalUsers: 'إجمالي المستخدمين',
    bannedCount: 'المبنّدون',
    unreadCount: 'إشعارات غير مقروءة',
  },
  en: {
    title: 'Developer Admin Panel',
    alertsTab: 'New Account Alerts',
    usersTab: 'Manage Users',
    markAllRead: 'Mark all read',
    markRead: 'Read',
    dismiss: 'Dismiss',
    noAlerts: 'No new account notifications yet.',
    noUsers: 'No matching users found.',
    searchUsers: 'Search by username or email…',
    chat: 'Chat',
    ban: 'Ban',
    unban: 'Unban',
    deleteAccount: 'Delete Account',
    active: 'Active',
    banned: 'Banned',
    deleted: 'Deleted',
    you: 'You (Developer)',
    newAccountJoined: 'created a new account',
    confirmBanTitle: 'Ban this account?',
    confirmBanDesc: 'This user will immediately be blocked from chatting or using the app.',
    confirmUnbanTitle: 'Unban this account?',
    confirmUnbanDesc: 'This user will be able to chat and use the app again.',
    confirmDeleteTitle: 'Permanently delete this account?',
    confirmDeleteDesc: 'This removes the account from the directory and locks it out permanently. This cannot be undone.',
    reasonPlaceholder: 'Ban reason (optional)',
    cancel: 'Cancel',
    confirm: 'Confirm',
    close: 'Close',
    loading: 'Working…',
    totalUsers: 'Total users',
    bannedCount: 'Banned',
    unreadCount: 'Unread alerts',
  },
}

type ConfirmAction =
  | { type: 'ban'; user: Profile; reason: string }
  | { type: 'unban'; user: Profile }
  | { type: 'delete'; user: Profile }

export function AdminPanel({
  lang,
  myUid,
  users,
  notifications,
  onStartChat,
  onToast,
  onClose,
}: {
  lang: 'ar' | 'en'
  myUid: string
  users: Profile[]
  notifications: AdminNotification[]
  onStartChat: (targetUid: string) => void
  onToast: (msg: string) => void
  onClose: () => void
}) {
  const L = COPY[lang]
  const [tab, setTab] = useState<'alerts' | 'users'>('alerts')
  const [q, setQ] = useState('')
  const [privateMap, setPrivateMap] = useState<Record<string, PrivateInfo>>({})
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    const loadPrivate = async () => {
      try {
        const snap = await getDocs(query(collection(db, 'user_private'), limit(200)))
        if (!active) return
        const map: Record<string, PrivateInfo> = {}
        snap.forEach(d => {
          const data = d.data() as Partial<PrivateInfo>
          map[d.id] = {
            uid: d.id,
            email: typeof data.email === 'string' ? data.email : '',
            banReason: typeof data.banReason === 'string' ? data.banReason : '',
          }
        })
        setPrivateMap(map)
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'user_private')
      }
    }
    loadPrivate().catch(e => onToast(e?.message || 'Failed to load user details'))
    return () => { active = false }
  }, [onToast])

  const unreadAlerts = notifications.filter(n => !n.read)
  const bannedCount = users.filter(u => u.banned && !u.deleted).length
  const activeCount = users.filter(u => !u.deleted).length

  const needle = q.trim().toLowerCase()
  const filteredUsers = users.filter(u => {
    if (!needle) return true
    const email = privateMap[u.id]?.email?.toLowerCase() || ''
    return u.username.toLowerCase().includes(needle) || email.includes(needle) || u.id.toLowerCase().includes(needle)
  })

  const markRead = async (n: AdminNotification) => {
    try {
      await updateDoc(doc(db, 'admin_notifications', n.id), { read: true })
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `admin_notifications/${n.id}`)
    }
  }

  const markAllRead = async () => {
    if (unreadAlerts.length === 0) return
    setBusy(true)
    try {
      const batch = writeBatch(db)
      unreadAlerts.forEach(n => {
        batch.update(doc(db, 'admin_notifications', n.id), { read: true })
      })
      await batch.commit()
    } catch (err: any) {
      onToast(err?.message || 'Failed to update notifications')
    } finally {
      setBusy(false)
    }
  }

  const deleteNotif = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'admin_notifications', id))
    } catch (err: any) {
      onToast(err?.message || 'Failed to dismiss notification')
    }
  }

  const runConfirm = async () => {
    if (!confirm) return
    setBusy(true)
    const uid = confirm.user.id
    try {
      if (confirm.type === 'ban') {
        const cleanReason = confirm.reason.trim().slice(0, 300)
        await updateDoc(doc(db, 'users', uid), { banned: true })
        if (privateMap[uid]) {
          await updateDoc(doc(db, 'user_private', uid), { banReason: cleanReason })
          setPrivateMap(prev => ({ ...prev, [uid]: { ...prev[uid], banReason: cleanReason } }))
        }
        onToast(lang === 'ar' ? `تم تبنيد ${confirm.user.username}` : `Banned ${confirm.user.username}`)
      } else if (confirm.type === 'unban') {
        await updateDoc(doc(db, 'users', uid), { banned: false })
        if (privateMap[uid]) {
          await updateDoc(doc(db, 'user_private', uid), { banReason: '' })
          setPrivateMap(prev => ({ ...prev, [uid]: { ...prev[uid], banReason: '' } }))
        }
        onToast(lang === 'ar' ? `تم فك تبنيد ${confirm.user.username}` : `Unbanned ${confirm.user.username}`)
      } else if (confirm.type === 'delete') {
        const batch = writeBatch(db)
        batch.update(doc(db, 'users', uid), {
          deleted: true,
          banned: true,
          username: 'Deleted User',
          avatar_url: '',
          about: '',
        })
        if (privateMap[uid]) {
          batch.delete(doc(db, 'user_private', uid))
        }
        await batch.commit()
        setPrivateMap(prev => {
          const next = { ...prev }
          delete next[uid]
          return next
        })
        onToast(lang === 'ar' ? 'تم حذف الحساب نهائياً' : 'Account permanently deleted')
      }
      setConfirm(null)
    } catch (err: any) {
      onToast(err?.message || 'Action failed')
      try {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`)
      } catch {}
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-3 sm:p-4" onClick={onClose}>
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#202c33] shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#f0f2f5] dark:bg-[#111b21] border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2 font-bold text-lg">
            <span>🛡️</span>
            <span>{L.title}</span>
          </div>
          <button type="button" onClick={onClose} className="text-gray-500 hover:text-gray-900 dark:hover:text-white text-lg">✕</button>
        </div>

        <div className="grid grid-cols-3 gap-2 p-3 border-b border-gray-200 dark:border-gray-700 text-center text-xs">
          <div className="rounded-lg bg-[#f0f2f5] dark:bg-[#111b21] p-2">
            <div className="text-lg font-bold text-wa">{activeCount}</div>
            <div className="text-gray-500">{L.totalUsers}</div>
          </div>
          <div className="rounded-lg bg-[#f0f2f5] dark:bg-[#111b21] p-2">
            <div className="text-lg font-bold text-red-500">{bannedCount}</div>
            <div className="text-gray-500">{L.bannedCount}</div>
          </div>
          <div className="rounded-lg bg-[#f0f2f5] dark:bg-[#111b21] p-2">
            <div className="text-lg font-bold text-amber-500">{unreadAlerts.length}</div>
            <div className="text-gray-500">{L.unreadCount}</div>
          </div>
        </div>

        <div className="flex border-b border-gray-200 dark:border-gray-700 text-sm font-medium">
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`flex-1 py-2.5 px-3 border-b-2 transition ${tab === 'alerts' ? 'border-wa text-wa' : 'border-transparent text-gray-500'}`}
          >
            🔔 {L.alertsTab}
            {unreadAlerts.length > 0 && (
              <span className="ms-1.5 inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-red-500 text-white text-xs">
                {unreadAlerts.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`flex-1 py-2.5 px-3 border-b-2 transition ${tab === 'users' ? 'border-wa text-wa' : 'border-transparent text-gray-500'}`}
          >
            👥 {L.usersTab} ({users.length})
          </button>
        </div>

        <div className="flex-1 overflow-auto p-3 space-y-2">
          {tab === 'alerts' ? (
            <>
              {unreadAlerts.length > 0 && (
                <div className="flex justify-end pb-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={markAllRead}
                    className="text-xs font-semibold text-wa hover:underline disabled:opacity-50"
                  >
                    {L.markAllRead}
                  </button>
                </div>
              )}
              {notifications.length === 0 ? (
                <p className="py-10 text-center text-sm text-gray-500">{L.noAlerts}</p>
              ) : (
                notifications.map(n => {
                  const target = users.find(u => u.id === n.userUid)
                  return (
                    <div
                      key={n.id}
                      className={`rounded-xl border p-3 space-y-2 ${n.read ? 'border-gray-200 dark:border-gray-700 opacity-80' : 'border-wa bg-wa/5'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-sm">
                            {!n.read && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />}
                            <span className="truncate">{n.username}</span>
                            <span className="text-xs font-normal text-gray-500">{L.newAccountJoined}</span>
                          </div>
                          <div className="text-xs text-gray-500 truncate">{n.userEmail}</div>
                          {n.createdAt && (
                            <div className="text-[11px] text-gray-400">
                              {new Date(n.createdAt).toLocaleString(lang)}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {!n.read && (
                            <button
                              type="button"
                              onClick={() => markRead(n)}
                              className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600 text-xs"
                            >
                              {L.markRead}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteNotif(n.id)}
                            className="px-2 py-1 rounded text-xs text-gray-500 hover:text-red-500"
                            title={L.dismiss}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                      {target && target.id !== myUid && !target.deleted && (
                        <div className="flex flex-wrap gap-1.5 text-xs">
                          <button
                            type="button"
                            onClick={() => { markRead(n); onStartChat(target.id); onClose() }}
                            className="px-2.5 py-1 rounded-lg bg-wa text-white font-medium"
                          >
                            💬 {L.chat}
                          </button>
                          {target.banned ? (
                            <button
                              type="button"
                              onClick={() => setConfirm({ type: 'unban', user: target })}
                              className="px-2.5 py-1 rounded-lg border border-wa text-wa font-medium"
                            >
                              {L.unban}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirm({ type: 'ban', user: target, reason: '' })}
                              className="px-2.5 py-1 rounded-lg border border-amber-500 text-amber-600 dark:text-amber-400 font-medium"
                            >
                              🚫 {L.ban}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirm({ type: 'delete', user: target })}
                            className="px-2.5 py-1 rounded-lg border border-red-500 text-red-600 dark:text-red-400 font-medium"
                          >
                            🗑️ {L.deleteAccount}
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </>
          ) : (
            <>
              <input
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-2 text-sm outline-none focus:border-wa"
                placeholder={L.searchUsers}
                value={q}
                onChange={e => setQ(e.target.value)}
              />
              {filteredUsers.length === 0 ? (
                <p className="py-10 text-center text-sm text-gray-500">{L.noUsers}</p>
              ) : (
                <div className="space-y-2">
                  {filteredUsers.map(u => {
                    const isMe = u.id === myUid
                    const priv = privateMap[u.id]
                    return (
                      <div key={u.id} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {u.avatar_url && isSafeMedia(u.avatar_url) ? (
                            <img src={u.avatar_url} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-wa/80 text-white grid place-items-center font-bold shrink-0">
                              {(u.username || '?')[0].toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-sm truncate">{u.username}</span>
                              {isMe && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-wa/15 text-wa">{L.you}</span>}
                              {u.deleted ? (
                                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300">{L.deleted}</span>
                              ) : u.banned ? (
                                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400">{L.banned}</span>
                              ) : !isMe ? (
                                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">{L.active}</span>
                              ) : null}
                            </div>
                            {priv?.email && <div className="text-xs text-gray-500 truncate">{priv.email}</div>}
                            {priv?.banReason && <div className="text-xs text-red-500 truncate">{priv.banReason}</div>}
                          </div>
                        </div>

                        {!isMe && !u.deleted && (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs shrink-0">
                            <button
                              type="button"
                              onClick={() => { onStartChat(u.id); onClose() }}
                              className="px-2.5 py-1 rounded-lg bg-wa text-white font-medium"
                            >
                              {L.chat}
                            </button>
                            {u.banned ? (
                              <button
                                type="button"
                                onClick={() => setConfirm({ type: 'unban', user: u })}
                                className="px-2.5 py-1 rounded-lg border border-wa text-wa font-medium"
                              >
                                {L.unban}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirm({ type: 'ban', user: u, reason: priv?.banReason || '' })}
                                className="px-2.5 py-1 rounded-lg border border-amber-500 text-amber-600 dark:text-amber-400 font-medium"
                              >
                                {L.ban}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirm({ type: 'delete', user: u })}
                              className="px-2.5 py-1 rounded-lg border border-red-500 text-red-600 dark:text-red-400 font-medium"
                            >
                              {L.deleteAccount}
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-gray-200 dark:border-gray-700 flex justify-end bg-[#f0f2f5] dark:bg-[#111b21]">
          <button type="button" onClick={onClose} className="px-4 py-1.5 rounded-lg bg-gray-200 dark:bg-[#2a3942] text-sm font-medium">
            {L.close}
          </button>
        </div>
      </div>

      {confirm && (
        <div className="fixed inset-0 z-[60] bg-black/60 grid place-items-center p-4" onClick={() => !busy && setConfirm(null)}>
          <div className="w-full max-w-sm rounded-xl bg-white dark:bg-[#202c33] p-5 space-y-3 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold text-base">
              {confirm.type === 'ban' ? L.confirmBanTitle : confirm.type === 'unban' ? L.confirmUnbanTitle : L.confirmDeleteTitle}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {confirm.type === 'ban' ? L.confirmBanDesc : confirm.type === 'unban' ? L.confirmUnbanDesc : L.confirmDeleteDesc}
            </p>
            <div className="text-sm font-semibold px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-[#111b21] truncate">
              {confirm.user.username} {privateMap[confirm.user.id]?.email ? `(${privateMap[confirm.user.id].email})` : ''}
            </div>
            {confirm.type === 'ban' && (
              <input
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-2 text-sm outline-none focus:border-wa"
                maxLength={300}
                placeholder={L.reasonPlaceholder}
                value={confirm.reason}
                onChange={e => setConfirm({ ...confirm, reason: e.target.value })}
              />
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirm(null)}
                className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 text-sm"
              >
                {L.cancel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={runConfirm}
                className={`px-3 py-1.5 rounded-lg text-white text-sm font-medium disabled:opacity-50 ${
                  confirm.type === 'unban' ? 'bg-wa' : confirm.type === 'ban' ? 'bg-amber-600' : 'bg-red-600'
                }`}
              >
                {busy ? L.loading : L.confirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
