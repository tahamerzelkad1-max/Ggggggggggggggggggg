import { useState } from 'react'
import {
  arrayRemove,
  arrayUnion,
  deleteDoc,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'
import { db, handleFirestoreError, OperationType } from './firebase'
import {
  buildInviteUrl,
  generateInviteToken,
  isGroupAdmin,
  isSafeMedia,
  uploadMediaFile,
} from './lib'
import type { Chat, Profile } from './lib'

const COPY = {
  ar: {
    title: 'إعدادات المجموعة',
    infoTab: 'المعلومات',
    membersTab: 'الأعضاء',
    inviteTab: 'رابط الدعوة',
    groupName: 'اسم المجموعة',
    groupDesc: 'وصف المجموعة',
    changePhoto: 'تغيير صورة المجموعة',
    save: 'حفظ التغييرات',
    saved: 'تم حفظ إعدادات المجموعة',
    permissions: 'صلاحيات المجموعة',
    onlyAdminsSend: 'المشرفون فقط يرسلون الرسائل',
    onlyAdminsSendDesc: 'يتحول القروب لوضع إعلانات (القراءة للجميع والإرسال للمشرفين فقط).',
    onlyAdminsEdit: 'المشرفون فقط يعدّلون معلومات المجموعة',
    onlyAdminsEditDesc: 'حماية اسم المجموعة وصورتها ووصفها والرسائل المثبّتة.',
    muteChat: 'كتم إشعارات هذه المحادثة',
    mutedHint: 'الإشعارات مكتومة على جهازك فقط.',
    addMember: 'إضافة عضو للمجموعة',
    searchUsers: 'ابحث عن مستخدم لإضافته…',
    add: 'إضافة',
    creator: 'المؤسّس',
    admin: 'مشرف',
    member: 'عضو',
    promote: 'ترقية لمشرف',
    demote: 'إزالة الإشراف',
    remove: 'طرد',
    leaveGroup: 'مغادرة المجموعة',
    deleteGroup: 'حذف المجموعة نهائياً',
    confirmDeleteTitle: 'تأكيد حذف المجموعة؟',
    confirmDeleteDesc: 'سيتم حذف المجموعة نهائياً ولن تظهر للأعضاء مجدداً.',
    confirmLeaveTitle: 'تأكيد مغادرة المجموعة؟',
    confirmLeaveDesc: 'لن تعود قادراً على رؤية رسائلها إلا إذا أُضفت مجدداً أو دخلت برابط دعوة.',
    cancel: 'إلغاء',
    confirm: 'تأكيد',
    close: 'إغلاق',
    inviteTitle: 'دعوة الأعضاء عبر رابط',
    inviteDesc: 'شارك هذا الرابط مع أي شخص للانضمام مباشرة إلى المجموعة (الحد الأقصى 50 عضواً).',
    inviteEnabled: 'تفعيل رابط الدعوة',
    generateLink: 'إنشاء رابط دعوة',
    copyLink: 'نسخ الرابط',
    copyCode: 'نسخ الكود',
    resetLink: 'تغيير الرابط (إلغاء القديم)',
    copied: 'تم النسخ!',
    linkReset: 'تم إنشاء رابط جديد وإلغاء القديم.',
    linkDisabled: 'رابط الدعوة معطّل حالياً.',
    generalInviteNote: 'المجموعة العامة متاحة تلقائياً لجميع المستخدمين المسجّلين ولا تحتاج رابط دعوة.',
    adminOnlyInvite: 'المشرفون فقط يمكنهم إدارة رابط الدعوة.',
    fullGroup: 'وصلت المجموعة للحد الأقصى (50 عضواً).',
    noUsersToAdd: 'لا يوجد مستخدمون متاحون للإضافة.',
    working: 'جارٍ التنفيذ…',
  },
  en: {
    title: 'Group Settings',
    infoTab: 'Info',
    membersTab: 'Members',
    inviteTab: 'Invite Link',
    groupName: 'Group name',
    groupDesc: 'Group description',
    changePhoto: 'Change group photo',
    save: 'Save changes',
    saved: 'Group settings saved',
    permissions: 'Group Permissions',
    onlyAdminsSend: 'Only admins can send messages',
    onlyAdminsSendDesc: 'Turns this group into announcement mode for members.',
    onlyAdminsEdit: 'Only admins can edit group info',
    onlyAdminsEditDesc: 'Locks group name, photo, description, and pinned messages.',
    muteChat: 'Mute notifications for this chat',
    mutedHint: 'Muted locally on this device only.',
    addMember: 'Add member',
    searchUsers: 'Search users to add…',
    add: 'Add',
    creator: 'Creator',
    admin: 'Admin',
    member: 'Member',
    promote: 'Make admin',
    demote: 'Remove admin',
    remove: 'Remove',
    leaveGroup: 'Leave group',
    deleteGroup: 'Delete group permanently',
    confirmDeleteTitle: 'Delete this group?',
    confirmDeleteDesc: 'This permanently removes the group for all members.',
    confirmLeaveTitle: 'Leave this group?',
    confirmLeaveDesc: 'You will need to be re-added or use an invite link to return.',
    cancel: 'Cancel',
    confirm: 'Confirm',
    close: 'Close',
    inviteTitle: 'Invite members via link',
    inviteDesc: 'Share this link with anyone to join this group directly (up to 50 members).',
    inviteEnabled: 'Enable invite link',
    generateLink: 'Create invite link',
    copyLink: 'Copy link',
    copyCode: 'Copy code',
    resetLink: 'Reset link (revoke old)',
    copied: 'Copied!',
    linkReset: 'Created a new link and revoked the old one.',
    linkDisabled: 'Invite link is currently disabled.',
    generalInviteNote: 'The general group is open to all registered users automatically.',
    adminOnlyInvite: 'Only group admins can manage the invite link.',
    fullGroup: 'This group has reached the 50-member limit.',
    noUsersToAdd: 'No available users to add.',
    working: 'Working…',
  },
}

const GENERAL_ID = 'general'

export function GroupSettingsModal({
  lang,
  chat,
  myUid,
  isGlobalAdmin,
  users,
  usersById,
  isMuted,
  onToggleMute,
  onToast,
  onLeftOrDeleted,
  onClose,
}: {
  lang: 'ar' | 'en'
  chat: Chat
  myUid: string
  isGlobalAdmin: boolean
  users: Profile[]
  usersById: Map<string, Profile>
  isMuted: boolean
  onToggleMute: () => void
  onToast: (msg: string) => void
  onLeftOrDeleted: () => void
  onClose: () => void
}) {
  const L = COPY[lang]
  const isGeneral = chat.id === GENERAL_ID
  const amAdmin = isGroupAdmin(chat, myUid, isGlobalAdmin)
  const amCreator = chat.created_by === myUid
  const canEditInfo = amAdmin || !chat.onlyAdminsEditInfo

  const [tab, setTab] = useState<'info' | 'members' | 'invite'>('info')
  const [name, setName] = useState(chat.name)
  const [description, setDescription] = useState(chat.description)
  const [avatarUrl, setAvatarUrl] = useState(chat.avatar_url)
  const [addQ, setAddQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'leave' | 'delete' | null>(null)

  const membersList: Profile[] = isGeneral
    ? users.filter(u => !u.deleted)
    : chat.memberIds
        .map(id => usersById.get(id))
        .filter((x): x is Profile => Boolean(x))

  const availableToAdd = isGeneral
    ? []
    : users.filter(
        u =>
          !u.deleted &&
          !u.banned &&
          !chat.memberIds.includes(u.id) &&
          (!addQ.trim() || u.username.toLowerCase().includes(addQ.trim().toLowerCase()))
      ).slice(0, 12)

  const syncInvitePreview = async (
    nextName: string,
    nextDesc: string,
    nextAvatar: string,
    nextEnabled: boolean
  ) => {
    if (!chat.inviteToken) return
    try {
      await updateDoc(doc(db, 'group_invites', chat.inviteToken), {
        groupName: nextName.slice(0, 60),
        groupDescription: nextDesc.slice(0, 240),
        groupAvatar: nextAvatar.slice(0, 1000),
        enabled: nextEnabled,
      })
    } catch {}
  }

  const handlePhoto = async (f?: File) => {
    if (!f || !canEditInfo) return
    setBusy(true)
    try {
      const url = await uploadMediaFile(f, 'group-' + f.name)
      setAvatarUrl(url)
      await updateDoc(doc(db, 'conversations', chat.id), { avatar_url: url })
      await syncInvitePreview(name, description, url, chat.inviteEnabled)
      onToast(L.saved)
    } catch (e: any) {
      onToast(e?.message || 'Upload failed')
    } finally {
      setBusy(false)
    }
  }

  const saveInfo = async () => {
    const cleanName = name.trim().slice(0, 60)
    const cleanDesc = description.trim().slice(0, 240)
    if (!cleanName || !canEditInfo) return
    setBusy(true)
    try {
      await updateDoc(doc(db, 'conversations', chat.id), {
        name: cleanName,
        description: cleanDesc,
        avatar_url: avatarUrl && isSafeMedia(avatarUrl) ? avatarUrl.slice(0, 1000) : '',
      })
      await syncInvitePreview(cleanName, cleanDesc, avatarUrl, chat.inviteEnabled)
      onToast(L.saved)
    } catch (err: any) {
      onToast(err?.message || 'Failed to save')
      try { handleFirestoreError(err, OperationType.UPDATE, `conversations/${chat.id}`) } catch {}
    } finally {
      setBusy(false)
    }
  }

  const togglePermission = async (field: 'onlyAdminsSend' | 'onlyAdminsEditInfo', val: boolean) => {
    if (!amAdmin) return
    setBusy(true)
    try {
      await updateDoc(doc(db, 'conversations', chat.id), { [field]: val })
      onToast(L.saved)
    } catch (err: any) {
      onToast(err?.message || 'Failed to update permission')
    } finally {
      setBusy(false)
    }
  }

  const addMember = async (targetUid: string) => {
    if (!amAdmin || isGeneral) return
    if (chat.memberIds.length >= 50) { onToast(L.fullGroup); return }
    setBusy(true)
    try {
      const batch = writeBatch(db)
      batch.update(doc(db, 'conversations', chat.id), {
        memberIds: arrayUnion(targetUid),
      })
      batch.set(doc(db, 'conversations', chat.id, 'members', targetUid), {
        user_id: targetUid,
        conversation_id: chat.id,
        role: 'member',
        last_read: serverTimestamp(),
      })
      await batch.commit()
    } catch (err: any) {
      onToast(err?.message || 'Failed to add member')
    } finally {
      setBusy(false)
    }
  }

  const toggleAdminRole = async (targetUid: string, makeAdmin: boolean) => {
    if (!amAdmin || isGeneral || targetUid === chat.created_by) return
    setBusy(true)
    try {
      const batch = writeBatch(db)
      batch.update(doc(db, 'conversations', chat.id), {
        adminIds: makeAdmin ? arrayUnion(targetUid) : arrayRemove(targetUid),
      })
      batch.update(doc(db, 'conversations', chat.id, 'members', targetUid), {
        role: makeAdmin ? 'admin' : 'member',
      })
      await batch.commit()
    } catch (err: any) {
      onToast(err?.message || 'Failed to update role')
    } finally {
      setBusy(false)
    }
  }

  const kickMember = async (targetUid: string) => {
    if (!amAdmin || isGeneral || targetUid === chat.created_by) return
    setBusy(true)
    try {
      const batch = writeBatch(db)
      batch.update(doc(db, 'conversations', chat.id), {
        memberIds: arrayRemove(targetUid),
        adminIds: arrayRemove(targetUid),
      })
      batch.delete(doc(db, 'conversations', chat.id, 'members', targetUid))
      await batch.commit()
    } catch (err: any) {
      onToast(err?.message || 'Failed to remove member')
    } finally {
      setBusy(false)
    }
  }

  const createOrResetInvite = async (revokeOld: boolean) => {
    if (!amAdmin || isGeneral) return
    setBusy(true)
    const newToken = generateInviteToken()
    try {
      const batch = writeBatch(db)
      if (revokeOld && chat.inviteToken) {
        batch.delete(doc(db, 'group_invites', chat.inviteToken))
      }
      batch.set(doc(db, 'group_invites', newToken), {
        token: newToken,
        conversationId: chat.id,
        groupName: chat.name.slice(0, 60),
        groupDescription: chat.description.slice(0, 240),
        groupAvatar: chat.avatar_url && isSafeMedia(chat.avatar_url) ? chat.avatar_url.slice(0, 1000) : '',
        createdBy: myUid,
        enabled: true,
        createdAt: serverTimestamp(),
      })
      batch.update(doc(db, 'conversations', chat.id), {
        inviteEnabled: true,
        inviteToken: newToken,
      })
      await batch.commit()
      onToast(revokeOld ? L.linkReset : L.saved)
    } catch (err: any) {
      onToast(err?.message || 'Failed to create invite link')
      try { handleFirestoreError(err, OperationType.WRITE, `group_invites/${newToken}`) } catch {}
    } finally {
      setBusy(false)
    }
  }

  const toggleInviteEnabled = async (next: boolean) => {
    if (!amAdmin || isGeneral) return
    if (next && !chat.inviteToken) {
      await createOrResetInvite(false)
      return
    }
    setBusy(true)
    try {
      const batch = writeBatch(db)
      batch.update(doc(db, 'conversations', chat.id), { inviteEnabled: next })
      if (chat.inviteToken) {
        batch.update(doc(db, 'group_invites', chat.inviteToken), {
          enabled: next,
          groupName: chat.name.slice(0, 60),
          groupDescription: chat.description.slice(0, 240),
          groupAvatar: chat.avatar_url && isSafeMedia(chat.avatar_url) ? chat.avatar_url.slice(0, 1000) : '',
        })
      }
      await batch.commit()
      onToast(L.saved)
    } catch (err: any) {
      onToast(err?.message || 'Failed to update invite link')
    } finally {
      setBusy(false)
    }
  }

  const copyText = async (txt: string) => {
    try {
      await navigator.clipboard.writeText(txt)
      onToast(L.copied)
    } catch {
      onToast(txt)
    }
  }

  const runLeaveOrDelete = async () => {
    if (!confirm) return
    setBusy(true)
    try {
      if (confirm === 'leave') {
        const batch = writeBatch(db)
        batch.update(doc(db, 'conversations', chat.id), {
          memberIds: arrayRemove(myUid),
          adminIds: arrayRemove(myUid),
        })
        batch.delete(doc(db, 'conversations', chat.id, 'members', myUid))
        await batch.commit()
      } else if (confirm === 'delete') {
        if (chat.inviteToken) {
          await deleteDoc(doc(db, 'group_invites', chat.inviteToken)).catch(() => {})
        }
        await deleteDoc(doc(db, 'conversations', chat.id))
      }
      setConfirm(null)
      onLeftOrDeleted()
    } catch (err: any) {
      onToast(err?.message || 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  const inviteUrl = chat.inviteToken ? buildInviteUrl(chat.inviteToken) : ''

  return (
    <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-3 sm:p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#202c33] shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 bg-[#f0f2f5] dark:bg-[#111b21] border-b border-gray-200 dark:border-gray-700">
          <h2 className="font-bold text-lg truncate">⚙️ {L.title}</h2>
          <button type="button" onClick={onClose} className="text-gray-500 hover:text-gray-900 dark:hover:text-white text-lg">✕</button>
        </div>

        <div className="flex border-b border-gray-200 dark:border-gray-700 text-sm font-medium">
          {(['info', 'members', 'invite'] as const).map(k => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`flex-1 py-2.5 px-2 border-b-2 transition ${tab === k ? 'border-wa text-wa' : 'border-transparent text-gray-500'}`}
            >
              {k === 'info' ? L.infoTab : k === 'members' ? `${L.membersTab} (${membersList.length})` : `🔗 ${L.inviteTab}`}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-auto p-4 space-y-4">
          {tab === 'info' && (
            <>
              <div className="flex flex-col items-center gap-2">
                {avatarUrl && isSafeMedia(avatarUrl) ? (
                  <img src={avatarUrl} alt="" className="w-20 h-20 rounded-full object-cover shadow" />
                ) : (
                  <div className="w-20 h-20 rounded-full bg-wa text-white grid place-items-center text-3xl font-bold shadow">
                    {(name || '?')[0].toUpperCase()}
                  </div>
                )}
                {canEditInfo && (
                  <label className="text-xs font-semibold text-wa cursor-pointer hover:underline">
                    {L.changePhoto}
                    <input type="file" accept="image/*" hidden disabled={busy} onChange={e => { handlePhoto(e.target.files?.[0]); e.target.value = '' }} />
                  </label>
                )}
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-gray-500">{L.groupName}</label>
                <input
                  className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-2 text-sm outline-none focus:border-wa disabled:opacity-60"
                  maxLength={60}
                  disabled={!canEditInfo || busy}
                  value={name}
                  onChange={e => setName(e.target.value)}
                />
                <label className="block text-xs font-semibold text-gray-500">{L.groupDesc}</label>
                <textarea
                  className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-2 text-sm outline-none focus:border-wa resize-none disabled:opacity-60"
                  rows={2}
                  maxLength={240}
                  disabled={!canEditInfo || busy}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                />
                {canEditInfo && (
                  <button
                    type="button"
                    disabled={busy || !name.trim()}
                    onClick={saveInfo}
                    className="w-full rounded-lg bg-wa text-white py-2 text-sm font-medium disabled:opacity-50"
                  >
                    {busy ? L.working : L.save}
                  </button>
                )}
              </div>

              <div className="border-t border-gray-200 dark:border-gray-700 pt-3 space-y-3">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-sm font-medium">🔕 {L.muteChat}</div>
                    <div className="text-xs text-gray-500">{L.mutedHint}</div>
                  </div>
                  <input type="checkbox" className="w-5 h-5 accent-[#00a884] mt-0.5" checked={isMuted} onChange={onToggleMute} />
                </label>

                {amAdmin && (
                  <>
                    <div className="text-xs font-bold text-gray-500 uppercase pt-1">{L.permissions}</div>
                    <label className="flex items-start justify-between gap-3 cursor-pointer">
                      <div>
                        <div className="text-sm font-medium">{L.onlyAdminsSend}</div>
                        <div className="text-xs text-gray-500">{L.onlyAdminsSendDesc}</div>
                      </div>
                      <input
                        type="checkbox"
                        disabled={busy}
                        className="w-5 h-5 accent-[#00a884] mt-0.5"
                        checked={chat.onlyAdminsSend}
                        onChange={e => togglePermission('onlyAdminsSend', e.target.checked)}
                      />
                    </label>
                    <label className="flex items-start justify-between gap-3 cursor-pointer">
                      <div>
                        <div className="text-sm font-medium">{L.onlyAdminsEdit}</div>
                        <div className="text-xs text-gray-500">{L.onlyAdminsEditDesc}</div>
                      </div>
                      <input
                        type="checkbox"
                        disabled={busy}
                        className="w-5 h-5 accent-[#00a884] mt-0.5"
                        checked={chat.onlyAdminsEditInfo}
                        onChange={e => togglePermission('onlyAdminsEditInfo', e.target.checked)}
                      />
                    </label>
                  </>
                )}
              </div>

              {!isGeneral && (
                <div className="border-t border-gray-200 dark:border-gray-700 pt-3 flex flex-col gap-2">
                  {!amCreator && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirm('leave')}
                      className="w-full py-2 rounded-lg border border-amber-500 text-amber-600 dark:text-amber-400 text-sm font-medium"
                    >
                      🚪 {L.leaveGroup}
                    </button>
                  )}
                  {(amCreator || isGlobalAdmin) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirm('delete')}
                      className="w-full py-2 rounded-lg border border-red-500 text-red-600 dark:text-red-400 text-sm font-medium"
                    >
                      🗑️ {L.deleteGroup}
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {tab === 'members' && (
            <div className="space-y-3">
              {amAdmin && !isGeneral && (
                <div className="space-y-2 rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                  <div className="text-xs font-bold text-gray-500">➕ {L.addMember}</div>
                  <input
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-1.5 text-sm outline-none focus:border-wa"
                    placeholder={L.searchUsers}
                    value={addQ}
                    onChange={e => setAddQ(e.target.value)}
                  />
                  {availableToAdd.length === 0 ? (
                    <p className="text-xs text-gray-500 text-center py-1">{L.noUsersToAdd}</p>
                  ) : (
                    <div className="max-h-32 overflow-auto space-y-1">
                      {availableToAdd.map(u => (
                        <div key={u.id} className="flex items-center justify-between gap-2 px-1 py-1">
                          <span className="text-sm truncate">{u.username}</span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => addMember(u.id)}
                            className="px-2.5 py-1 rounded bg-wa text-white text-xs font-medium disabled:opacity-50"
                          >
                            {L.add}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                {membersList.map(m => {
                  const isC = m.id === chat.created_by
                  const isA = isC || chat.adminIds.includes(m.id)
                  return (
                    <div key={m.id} className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 dark:border-gray-700 p-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {m.avatar_url && isSafeMedia(m.avatar_url) ? (
                          <img src={m.avatar_url} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-wa/80 text-white grid place-items-center font-bold shrink-0">
                            {(m.username || '?')[0].toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-sm font-semibold">
                            <span className="truncate">{m.username}</span>
                            {isC ? (
                              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-wa/15 text-wa">{L.creator}</span>
                            ) : isA ? (
                              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300">{L.admin}</span>
                            ) : null}
                          </div>
                          {m.about && <div className="text-xs text-gray-500 truncate">{m.about}</div>}
                        </div>
                      </div>
                      {amAdmin && !isGeneral && !isC && m.id !== myUid && (
                        <div className="flex items-center gap-1 shrink-0 text-xs">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => toggleAdminRole(m.id, !chat.adminIds.includes(m.id))}
                            className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600"
                          >
                            {chat.adminIds.includes(m.id) ? L.demote : L.promote}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => kickMember(m.id)}
                            className="px-2 py-1 rounded border border-red-400 text-red-600 dark:text-red-400"
                          >
                            {L.remove}
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {tab === 'invite' && (
            <div className="space-y-4">
              {isGeneral ? (
                <p className="text-sm text-gray-500 text-center py-6">{L.generalInviteNote}</p>
              ) : !amAdmin ? (
                <p className="text-sm text-gray-500 text-center py-6">{L.adminOnlyInvite}</p>
              ) : (
                <>
                  <div className="space-y-1">
                    <h3 className="font-bold text-base">🔗 {L.inviteTitle}</h3>
                    <p className="text-xs text-gray-500">{L.inviteDesc}</p>
                  </div>

                  <label className="flex items-center justify-between rounded-xl border border-gray-200 dark:border-gray-700 p-3 cursor-pointer">
                    <span className="text-sm font-medium">{L.inviteEnabled}</span>
                    <input
                      type="checkbox"
                      disabled={busy}
                      className="w-5 h-5 accent-[#00a884]"
                      checked={chat.inviteEnabled && Boolean(chat.inviteToken)}
                      onChange={e => toggleInviteEnabled(e.target.checked)}
                    />
                  </label>

                  {!chat.inviteToken ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => createOrResetInvite(false)}
                      className="w-full rounded-lg bg-wa text-white py-2.5 text-sm font-medium disabled:opacity-50"
                    >
                      {busy ? L.working : L.generateLink}
                    </button>
                  ) : chat.inviteEnabled ? (
                    <div className="space-y-3">
                      <div className="rounded-xl bg-[#f0f2f5] dark:bg-[#111b21] p-3 text-xs break-all select-all font-mono border border-gray-200 dark:border-gray-700">
                        {inviteUrl}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => copyText(inviteUrl)}
                          className="rounded-lg bg-wa text-white py-2 text-sm font-medium"
                        >
                          📋 {L.copyLink}
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText(chat.inviteToken)}
                          className="rounded-lg border border-gray-300 dark:border-gray-600 py-2 text-sm font-medium"
                        >
                          {L.copyCode}
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => createOrResetInvite(true)}
                        className="w-full rounded-lg border border-amber-500 text-amber-600 dark:text-amber-400 py-2 text-sm font-medium disabled:opacity-50"
                      >
                        🔄 {L.resetLink}
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-amber-600 dark:text-amber-400 text-center py-2">{L.linkDisabled}</p>
                  )}
                </>
              )}
            </div>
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
              {confirm === 'delete' ? L.confirmDeleteTitle : L.confirmLeaveTitle}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {confirm === 'delete' ? L.confirmDeleteDesc : L.confirmLeaveDesc}
            </p>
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
                onClick={runLeaveOrDelete}
                className={`px-3 py-1.5 rounded-lg text-white text-sm font-medium disabled:opacity-50 ${
                  confirm === 'delete' ? 'bg-red-600' : 'bg-amber-600'
                }`}
              >
                {busy ? L.working : L.confirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
