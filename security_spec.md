# WhatsChat Firestore Security Spec

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every unlisted path is denied by default.
2. **PII Isolation**: User email addresses and ban reasons live strictly inside `/user_private/{uid}`, readable only by the owner or a verified admin.
3. **Admin Authority**: Only the bootstrapped verified admin (`tahamerzelkad100@gmail.com` with `email_verified == true`) or a UID listed in `/admins/{uid}` can ban/unban users, delete user accounts, or read/manage `/admin_notifications`.
4. **Immutable Identity & Moderation**: Users cannot self-assign `banned: true`, `deleted: true`, or modify `uid`/`createdAt`. Banned or deleted users are blocked from updating profiles, creating chats, or sending messages.
5. **Conversation Isolation**: Non-admin users can only read/list conversations where they are in `memberIds` (or the public `general` room). Messages can only be read/sent by active conversation members.
6. **Temporal Integrity**: `createdAt` / `created_at` fields must equal `request.time` on creation and cannot be mutated on update.
7. **Strict Validation**: Every create/update validates required keys, allowed keys (`hasOnly`), string lengths, array sizes, and document ID format (`^[a-zA-Z0-9_\-]+$`).

## 2. Dirty Dozen Attack Payloads (Must All Be Denied)
1. **Self-unban**: Banned user updates `/users/{uid}` with `{ banned: false }`.
2. **Shadow field injection**: User creates `/users/{uid}` with extra field `{ isAdmin: true }`.
3. **PII scraping**: Non-admin tries to `list` or `get` `/user_private/{otherUid}`.
4. **Notification snooping**: Non-admin tries to `list` or `get` `/admin_notifications`.
5. **Spoofed admin notification**: User creates `/admin_notifications/{otherUid}` with another user's email/UID.
6. **Fake sender message**: User sends a message with `sender_id` set to someone else's UID.
7. **Cross-conversation read**: Non-member tries to `list` `/conversations/{privateCid}/messages`.
8. **Banned user posting**: Banned user tries to create a message in `/conversations/general/messages`.
9. **Delete someone else's message**: Non-admin user deletes a message where `sender_id != request.auth.uid`.
10. **ID poisoning**: Client writes `/users/<1500-char-junk-id>`.
11. **Oversized message / array**: Client sends `body` > 4000 chars or `mentions` > 10 entries.
12. **Client-forged timestamp**: Client creates a message with `created_at` set to a past/future timestamp instead of `request.time`.
