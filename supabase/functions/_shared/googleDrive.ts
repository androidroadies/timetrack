type ServiceAccount = {
  client_email: string
  private_key: string
  token_uri?: string
}

let cachedToken: { token: string; expiresAt: number } | null = null

function base64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function pemToDer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const raw = atob(body)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out.buffer
}

function readEnv(key: string): string | undefined {
  if (typeof Deno !== 'undefined' && Deno?.env?.get) return Deno.env.get(key)
  if (typeof process !== 'undefined' && process?.env) return process.env[key]
  return undefined
}

export function isGoogleDriveConfigured(): boolean {
  return Boolean(readEnv('GOOGLE_SERVICE_ACCOUNT_JSON')?.trim())
}

export async function getGoogleDriveToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token
  }
  const rawJson = readEnv('GOOGLE_SERVICE_ACCOUNT_JSON')
  if (!rawJson) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON secret is not configured')
  const sa = JSON.parse(rawJson) as ServiceAccount
  if (!sa.client_email || !sa.private_key) throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_JSON')

  const now = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claim = base64Url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/drive',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  }))
  const signingInput = `${header}.${claim}`
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput)))
  const assertion = `${signingInput}.${base64Url(sig)}`

  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`Google OAuth token exchange failed (${res.status})`)
  const data = await res.json() as { access_token: string; expires_in?: number }
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  }
  return cachedToken.token
}

const DRIVE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const MAX_DRIVE_IMAGE_BYTES = 12 * 1024 * 1024
const inflightFolderLookups = new Map<string, Promise<string>>()

async function findOrCreateFolder(token: string, name: string, parentId: string): Promise<string> {
  if (!DRIVE_ID_RE.test(parentId)) {
    throw new Error('Invalid Google Drive parent folder ID')
  }
  const cacheKey = `${parentId}:${name}`
  const inflight = inflightFolderLookups.get(cacheKey)
  if (inflight) return inflight

  const run = (async () => {
    const safeName = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    const q = `name = '${safeName}' and '${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`
    const searchRes = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    })
    if (!searchRes.ok) throw new Error(`Google Drive folder lookup failed (${searchRes.status})`)
    const searchData = await searchRes.json() as { files?: Array<{ id: string }> }
    if (searchData.files?.[0]?.id) return searchData.files[0].id

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
      signal: AbortSignal.timeout(15000),
    })
    if (!createRes.ok) throw new Error(`Google Drive folder creation failed (${createRes.status})`)
    const created = await createRes.json() as { id: string }
    return created.id
  })()

  inflightFolderLookups.set(cacheKey, run)
  try {
    return await run
  } finally {
    inflightFolderLookups.delete(cacheKey)
  }
}

export async function ensureDriveFolderPath(rootFolderId: string, segments: string[]): Promise<string> {
  const token = await getGoogleDriveToken()
  let current = rootFolderId
  for (const segment of segments) {
    current = await findOrCreateFolder(token, segment, current)
  }
  return current
}

export async function uploadDriveJpeg(folderId: string, fileName: string, bytes: Uint8Array): Promise<string> {
  const token = await getGoogleDriveToken()
  const boundary = 'timetrack_' + crypto.randomUUID().replace(/-/g, '')
  const meta = JSON.stringify({ name: fileName, parents: [folderId], mimeType: 'image/jpeg' })
  const encoder = new TextEncoder()
  const part1 = encoder.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`)
  const part3 = encoder.encode(`\r\n--${boundary}--`)
  const body = new Uint8Array(part1.length + bytes.length + part3.length)
  body.set(part1, 0)
  body.set(bytes, part1.length)
  body.set(part3, part1.length + bytes.length)

  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) throw new Error(`Google Drive upload failed (${res.status})`)
  const data = await res.json() as { id: string }
  return data.id
}

export async function fetchDriveDataUrl(fileId: string): Promise<string | null> {
  if (!DRIVE_ID_RE.test(fileId)) return null
  const token = await getGoogleDriveToken()
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) return null
  const contentLength = Number(res.headers.get('content-length') || 0)
  if (contentLength > MAX_DRIVE_IMAGE_BYTES) return null
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.length > MAX_DRIVE_IMAGE_BYTES) return null
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:image/jpeg;base64,${btoa(binary)}`
}

export async function deleteDriveFile(fileId: string): Promise<void> {
  if (!DRIVE_ID_RE.test(fileId)) {
    throw new Error('Invalid Google Drive file ID')
  }
  const token = await getGoogleDriveToken()
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok && res.status !== 404) {
    throw new Error(`Google Drive delete failed (${res.status})`)
  }
}
