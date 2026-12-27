import express from 'express'
import type { Request, Response, NextFunction } from 'express'
import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PORT = Number(process.env.PORT) || 3000

function readFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) {
    return process.env.FIREBASE_PROJECT_ID.trim()
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json')
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: unknown }
      if (typeof cfg.projectId === 'string' && cfg.projectId.trim()) {
        return cfg.projectId.trim()
      }
    }
  } catch (err) {
    console.warn('Could not read firebase-applet-config.json:', err)
  }
  return ''
}

const FIREBASE_PROJECT_ID = readFirebaseProjectId()
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'

function resolveDataDir(): string {
  const candidates = [
    process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : null,
    path.resolve(process.cwd(), '.data'),
    path.resolve(os.tmpdir(), 'whatschat-data'),
  ].filter((x): x is string => Boolean(x))
  for (const dir of candidates) {
    try {
      fs.mkdirSync(path.resolve(dir, 'uploads'), { recursive: true })
      return dir
    } catch {}
  }
  return path.resolve(os.tmpdir(), 'whatschat-data')
}

const DATA_DIR = resolveDataDir()
const MEDIA_INDEX_FILE = path.resolve(DATA_DIR, 'media.json')
const LEGACY_STORE_FILE = path.resolve(DATA_DIR, 'store.json')
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads')

type MediaMeta = {
  id: string
  filename: string
  contentType: string
  uploaderId: string
}

function loadMediaIndex(): Record<string, MediaMeta> {
  try {
    if (fs.existsSync(MEDIA_INDEX_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MEDIA_INDEX_FILE, 'utf8')) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, MediaMeta>
      }
    } else if (fs.existsSync(LEGACY_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LEGACY_STORE_FILE, 'utf8')) as {
        media?: Record<string, MediaMeta>
      }
      if (parsed.media && typeof parsed.media === 'object' && !Array.isArray(parsed.media)) {
        return parsed.media
      }
    }
  } catch (err) {
    console.warn('Could not load media index, starting fresh:', err)
  }
  return {}
}

function saveMediaIndex(index: Record<string, MediaMeta>) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.writeFileSync(MEDIA_INDEX_FILE, JSON.stringify(index, null, 2), 'utf8')
  } catch (err) {
    console.error('Failed to persist media index:', err)
  }
}

const mediaIndex: Record<string, MediaMeta> = loadMediaIndex()

let cachedCerts: Record<string, string> = {}
let certsExpiresAt = 0

async function getGoogleCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts
  }
  const res = await fetch(GOOGLE_CERTS_URL)
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase signing certificates (${res.status})`)
  }
  const certs = (await res.json()) as Record<string, string>
  const cacheControl = res.headers.get('cache-control') || ''
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i)
  const ttlSec = maxAgeMatch ? Math.max(60, Math.min(Number(maxAgeMatch[1]), 86400)) : 3600
  cachedCerts = certs
  certsExpiresAt = Date.now() + ttlSec * 1000
  return cachedCerts
}

function decodeJwtPart<T>(part: string): T | null {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as T
  } catch {
    return null
  }
}

async function verifyFirebaseIdToken(token: string): Promise<string | null> {
  if (!FIREBASE_PROJECT_ID || !token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [rawHeader, rawPayload, rawSignature] = parts

  const header = decodeJwtPart<{ alg?: unknown; kid?: unknown }>(rawHeader)
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null
  }

  let certs = await getGoogleCerts(false)
  let cert = certs[header.kid]
  if (!cert) {
    certs = await getGoogleCerts(true)
    cert = certs[header.kid]
  }
  if (!cert) return null

  const signingInput = Buffer.from(`${rawHeader}.${rawPayload}`, 'utf8')
  const signature = Buffer.from(rawSignature, 'base64url')
  let validSig = false
  try {
    validSig = crypto.verify('RSA-SHA256', signingInput, cert, signature)
  } catch {
    return null
  }
  if (!validSig) return null

  const payload = decodeJwtPart<{
    aud?: unknown
    iss?: unknown
    sub?: unknown
    exp?: unknown
    iat?: unknown
  }>(rawPayload)
  if (!payload) return null

  const nowSec = Math.floor(Date.now() / 1000)
  const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`
  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== expectedIss ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    payload.sub.length > 128 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return null
  }

  return payload.sub
}

type AuthedRequest = Request & { userId?: string }

async function requireFirebaseAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const hdr = req.headers.authorization
  const token = hdr?.startsWith('Bearer ') ? hdr.slice(7).trim() : ''
  if (!token) {
    res.status(401).json({ error: 'Authentication required' })
    return
  }
  try {
    const uid = await verifyFirebaseIdToken(token)
    if (!uid) {
      res.status(401).json({ error: 'Invalid or expired authentication token' })
      return
    }
    req.userId = uid
    next()
  } catch (err) {
    console.error('Token verification failed:', err)
    res.status(503).json({ error: 'Authentication verification unavailable' })
  }
}

const app = express()
app.set('trust proxy', 1)

app.use('/api/media', express.raw({ limit: '25mb', type: '*/*' }))
app.use(express.json({ limit: '2mb' }))

const server = http.createServer(app)

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.post('/api/media', requireFirebaseAuth, (req: AuthedRequest, res) => {
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
  if (buf.length === 0) {
    res.status(400).json({ error: 'Empty upload' })
    return
  }
  if (buf.length > 25 * 1024 * 1024) {
    res.status(413).json({ error: 'File exceeds 25MB limit' })
    return
  }
  const rawName = typeof req.headers['x-filename'] === 'string' ? req.headers['x-filename'] : 'file'
  const safeName = rawName.replace(/[^\w.-]/g, '_').slice(0, 100) || 'file'
  const id = `${crypto.randomUUID()}-${safeName}`
  const targetPath = path.resolve(UPLOADS_DIR, id)
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid filename' })
    return
  }
  const contentType =
    typeof req.headers['content-type'] === 'string'
      ? req.headers['content-type']
      : 'application/octet-stream'
  fs.writeFileSync(targetPath, buf)
  mediaIndex[id] = { id, filename: safeName, contentType, uploaderId: req.userId || '' }
  saveMediaIndex(mediaIndex)
  res.status(201).json({ url: `/api/media/${encodeURIComponent(id)}` })
})

const SAFE_INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'video/mp4',
  'video/webm',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/aac',
])

const EXT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
}

app.get('/api/media/:id', (req, res) => {
  const id = String(req.params.id || '')
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
    res.status(400).json({ error: 'Invalid media ID' })
    return
  }
  const targetPath = path.resolve(UPLOADS_DIR, id)
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(targetPath)) {
    res.status(404).json({ error: 'Media not found' })
    return
  }
  const meta = mediaIndex[id]
  let mime = (meta?.contentType || '').split(';')[0].trim().toLowerCase()
  if (!mime || mime === 'application/octet-stream') {
    const ext = path.extname(meta?.filename || id).toLowerCase()
    if (EXT_MIME[ext]) mime = EXT_MIME[ext]
  }
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  if (SAFE_INLINE_TYPES.has(mime)) {
    res.setHeader('Content-Type', mime)
    res.sendFile(targetPath, { dotfiles: 'allow' })
  } else {
    const safeDownloadName = (meta?.filename || 'file').replace(/[^\w.-]/g, '_').slice(0, 100) || 'file'
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`)
    fs.createReadStream(targetPath).pipe(res)
  }
})

async function start() {
  const distDir = path.resolve(process.cwd(), 'dist')
  const distIndex = path.resolve(distDir, 'index.html')
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' &&
      process.env.npm_lifecycle_event !== 'dev' &&
      fs.existsSync(distIndex))

  if (isProd) {
    app.use(express.static(distDir))
    app.use((_req, res) => {
      if (fs.existsSync(distIndex)) {
        res.sendFile(distIndex)
      } else {
        res.status(503).send('Production build not found. Run npm run build.')
      }
    })
  } else {
    const { createServer: createViteServer } = await import('vite')
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`WhatsChat server running on http://0.0.0.0:${PORT}`)
  })
}

start().catch(err => {
  console.error('Failed to start server:', err)
  process.exit(1)
})
