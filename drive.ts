import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup } from 'firebase/auth'
import type { User } from 'firebase/auth'
import { auth } from './firebase'

export const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
]

const provider = new GoogleAuthProvider()
SCOPES.forEach(scope => provider.addScope(scope))

let isSigningIn = false
// In-memory cache only — never store OAuth access tokens in localStorage or sessionStorage
let cachedAccessToken: string | null = null

export class DriveAuthError extends Error {
  status: number
  constructor(message: string, status = 401) {
    super(message)
    this.status = status
  }
}

export const initDriveAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken)
      } else if (!isSigningIn) {
        cachedAccessToken = null
        onAuthFailure?.()
      }
    } else {
      cachedAccessToken = null
      onAuthFailure?.()
    }
  })
}

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true
    const result = await signInWithPopup(auth, provider)
    const credential = GoogleAuthProvider.credentialFromResult(result)
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain Google Drive access token.')
    }
    cachedAccessToken = credential.accessToken
    return { user: result.user, accessToken: cachedAccessToken }
  } finally {
    isSigningIn = false
  }
}

export const getAccessToken = (): string | null => cachedAccessToken

export const clearAccessToken = () => {
  cachedAccessToken = null
}

export const googleSignOut = async () => {
  cachedAccessToken = null
}

export type DriveFile = {
  id: string
  name: string
  mimeType: string
  size?: string
  modifiedTime?: string
  webViewLink?: string
  iconLink?: string
}

async function driveFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  })
  if (res.status === 401) {
    cachedAccessToken = null
    throw new DriveAuthError('Google Drive session expired. Please sign in again.', 401)
  }
  if (!res.ok) {
    let msg = `Google Drive request failed (${res.status})`
    try {
      const data = await res.json()
      if (data?.error?.message) msg = data.error.message
    } catch {}
    throw new Error(msg)
  }
  return res
}

export async function listDriveFiles(token: string, query = ''): Promise<DriveFile[]> {
  const parts = ['trashed = false']
  const q = query.trim()
  if (q) {
    const escaped = q.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    parts.push(`name contains '${escaped}'`)
  }
  const params = new URLSearchParams({
    pageSize: '30',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink)',
    q: parts.join(' and '),
  })
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, token)
  const data = await res.json()
  return (data.files || []) as DriveFile[]
}

export async function uploadDriveFile(token: string, file: Blob, name: string, mimeType?: string): Promise<DriveFile> {
  const metadata = { name, mimeType: mimeType || file.type || 'application/octet-stream' }
  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
  form.append('file', file)
  const params = new URLSearchParams({
    uploadType: 'multipart',
    fields: 'id,name,mimeType,size,modifiedTime,webViewLink,iconLink',
  })
  const res = await driveFetch(`https://www.googleapis.com/upload/drive/v3/files?${params.toString()}`, token, {
    method: 'POST',
    body: form,
  })
  return (await res.json()) as DriveFile
}

export async function renameDriveFile(token: string, fileId: string, newName: string): Promise<DriveFile> {
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,size,modifiedTime,webViewLink,iconLink',
  })
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`, token, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: newName }),
  })
  return (await res.json()) as DriveFile
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, token, {
    method: 'DELETE',
  })
}
