/** Pure validation helpers for chat attachments: names, extensions, MIME types and actual content. */

export const DEFAULT_ALLOWED_EXTS = [
  'jpg', 'jpeg', 'png', 'webp',
  'pdf', 'doc', 'docx', 'txt',
  'xls', 'xlsx', 'csv',
  'ppt', 'pptx',
  'zip',
  'mp3', 'wav', 'mp4',
]

export const BLOCKED_EXTS = new Set([
  'exe', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'js', 'mjs', 'cjs', 'msi', 'dll', 'scr', 'com', 'pif', 'jar', 'app', 'dmg',
  'svg', 'html', 'htm', 'xhtml', 'xml', 'php', 'phtml', 'shtml', 'hta',
])

export const ALLOWED_MIME_BY_EXT: Record<string, string[]> = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  txt: ['text/plain'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  csv: ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel'],
  ppt: ['application/vnd.ms-powerpoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  zip: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
  mp3: ['audio/mpeg'],
  wav: ['audio/wav', 'audio/x-wav'],
  mp4: ['video/mp4'],
}

export const AVATAR_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp'])

/** Programs and scripts that must not be smuggled inside a shared .zip. */
const BLOCKED_ZIP_ENTRY_EXTS = new Set([
  'exe', 'bat', 'cmd', 'com', 'scr', 'pif', 'msi', 'msix', 'dll', 'sys', 'cpl', 'lnk', 'reg',
  'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'ps1', 'psm1', 'hta', 'jar', 'dmg', 'pkg', 'apk', 'iso',
])

const OOXML_FOLDER: Record<string, string> = { docx: 'word/', xlsx: 'xl/', pptx: 'ppt/' }

export const MAX_ZIP_DIRECTORY_BYTES = 4 * 1024 * 1024
/** End-of-central-directory record (22 bytes) plus the longest comment ZIP allows. */
export const ZIP_TAIL_BYTES = 22 + 65535

export function extractExt(fileName: string): string {
  const idx = fileName.lastIndexOf('.')
  if (idx <= 0 || idx === fileName.length - 1) return ''
  return fileName.slice(idx + 1).toLowerCase().trim()
}

/** ASCII-only name used inside storage paths. */
export function sanitizeFileName(fileName: string): string {
  return fileName
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(-120) || 'attachment'
}

/** Human-readable name: keeps non-English letters, removes path, markup, control and direction-override characters. */
export function cleanDisplayFileName(fileName: string): string {
  const cleaned = fileName
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim()
  if (cleaned.length <= 160) return cleaned || 'attachment'
  const ext = extractExt(cleaned)
  return ext ? `${cleaned.slice(0, 159 - ext.length)}.${ext}` : cleaned.slice(0, 160)
}

const ascii = (bytes: Uint8Array, start: number, text: string) =>
  bytes.length >= start + text.length && [...text].every((ch, i) => bytes[start + i] === ch.charCodeAt(0))
const starts = (bytes: Uint8Array, sig: number[]) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b)

/** Checks the first bytes of a file against its extension. Returns an error message, or null when it matches. */
export function validateMagicBytes(ext: string, head: Uint8Array): string | null {
  if (head.length === 0) return 'File is empty'
  const isText = ext === 'txt' || ext === 'csv'
  if (!isText || head.includes(0)) {
    if (ascii(head, 0, 'MZ') || starts(head, [0x7f, 0x45, 0x4c, 0x46])) return 'Executable binary content is not allowed'
  }
  const mismatch = (label: string) => `File content does not match ${label} signature`
  switch (ext) {
    case 'png':
      return starts(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? null : mismatch('PNG')
    case 'jpg':
    case 'jpeg':
      return starts(head, [0xff, 0xd8, 0xff]) ? null : mismatch('JPEG')
    case 'webp':
      return ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP') ? null : mismatch('WEBP')
    case 'pdf':
      return ascii(head, 0, '%PDF') ? null : mismatch('PDF')
    case 'doc':
    case 'xls':
    case 'ppt':
      return starts(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) ? null : mismatch(ext.toUpperCase())
    case 'zip':
    case 'docx':
    case 'xlsx':
    case 'pptx':
      return starts(head, [0x50, 0x4b]) ? null : `File content does not match ${ext.toUpperCase()} archive signature`
    case 'mp3':
      return ascii(head, 0, 'ID3') || (head.length > 1 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0) ? null : mismatch('MP3')
    case 'wav':
      return ascii(head, 0, 'RIFF') && ascii(head, 8, 'WAVE') ? null : mismatch('WAV')
    case 'mp4':
      return ascii(head, 4, 'ftyp') ? null : mismatch('MP4')
    case 'txt':
    case 'csv': {
      const utf16 = starts(head, [0xff, 0xfe]) || starts(head, [0xfe, 0xff])
      return !utf16 && head.includes(0) ? 'File content is not plain text' : null
    }
    default:
      return 'Unsupported file type'
  }
}

export function isZipBased(ext: string): boolean {
  return ext === 'zip' || Object.hasOwn(OOXML_FOLDER, ext)
}

/** Finds the ZIP central directory from the last bytes of the file. */
export function locateZipDirectory(tail: Uint8Array): { offset: number; size: number; entries: number } | null {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  for (let i = tail.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === tail.length) {
      return { entries: view.getUint16(i + 10, true), size: view.getUint32(i + 12, true), offset: view.getUint32(i + 16, true) }
    }
  }
  return null
}

export function readZipEntryNames(directory: Uint8Array): string[] | null {
  const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength)
  const decoder = new TextDecoder()
  const names: string[] = []
  let pos = 0
  while (pos < directory.length) {
    if (pos + 46 > directory.length || view.getUint32(pos, true) !== 0x02014b50) return null
    const nameLength = view.getUint16(pos + 28, true)
    const next = pos + 46 + nameLength + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true)
    if (next > directory.length) return null
    names.push(decoder.decode(directory.subarray(pos + 46, pos + 46 + nameLength)))
    pos = next
  }
  return names
}

export function validateZipEntries(ext: string, names: string[]): string | null {
  const folder = OOXML_FOLDER[ext]
  if (folder) {
    if (!names.includes('[Content_Types].xml') || !names.some((n) => n.startsWith(folder))) {
      return `File content is not a valid ${ext.toUpperCase()} document`
    }
    if (names.some((n) => /vbaProject\.bin$/i.test(n))) return 'Office files with macros are not allowed'
    return null
  }
  const bad = names.find((n) => BLOCKED_ZIP_ENTRY_EXTS.has(extractExt(n.replace(/[. ]+$/, '').split(/[\\/]/).pop() ?? '')))
  return bad ? 'ZIP archives containing programs or scripts are not allowed' : null
}

/** Reads `[start, end)` of the file being checked. */
export type RangeReader = (start: number, end: number) => Promise<Uint8Array>

/** Validates real content through a range reader, so large uploads never have to be loaded whole. */
export async function validateFileContent(ext: string, size: number, read: RangeReader): Promise<string | null> {
  const magic = validateMagicBytes(ext, await read(0, Math.min(size, 4096)))
  if (magic) return magic
  if (!isZipBased(ext)) return null
  const tailStart = Math.max(0, size - ZIP_TAIL_BYTES)
  const tail = await read(tailStart, size)
  const dir = locateZipDirectory(tail)
  const invalid = 'Archive is damaged or not a valid ZIP file'
  if (!dir || dir.offset + dir.size > size) return invalid
  if (dir.size > MAX_ZIP_DIRECTORY_BYTES) return 'Archive contains too many files'
  const directory = dir.offset >= tailStart
    ? tail.subarray(dir.offset - tailStart, dir.offset - tailStart + dir.size)
    : await read(dir.offset, dir.offset + dir.size)
  const names = readZipEntryNames(directory)
  if (!names || names.length !== dir.entries) return invalid
  return validateZipEntries(ext, names)
}

/** Resolves and checks a declared file (name, type, size) against organisation policy before any bytes are accepted. */
export function checkDeclaredFile(
  input: { fileName: string; mimeType: string; size: number },
  policy: { allowedTypes: unknown; maxBytes: number },
): { ok: true; ext: string; displayName: string } | { ok: false; status: number; error: string } {
  const displayName = cleanDisplayFileName(input.fileName)
  const ext = extractExt(displayName)
  const reject = (status: number, error: string) => ({ ok: false as const, status, error })
  if (!ext || BLOCKED_EXTS.has(ext) || !Object.hasOwn(ALLOWED_MIME_BY_EXT, ext)) {
    return reject(400, `File type ".${ext.slice(0, 16) || 'unknown'}" is blocked for security`)
  }
  const allowed = Array.isArray(policy.allowedTypes)
    ? policy.allowedTypes.map((e) => String(e).toLowerCase().trim())
    : DEFAULT_ALLOWED_EXTS
  if (!allowed.includes(ext)) return reject(400, `File extension ".${ext}" is not allowed by organisation policy`)
  if (!ALLOWED_MIME_BY_EXT[ext].includes(input.mimeType)) {
    return reject(400, `MIME type "${input.mimeType.slice(0, 80)}" does not match ".${ext}"`)
  }
  if (!Number.isSafeInteger(input.size) || input.size <= 0) return reject(400, 'File is empty')
  if (input.size > policy.maxBytes) {
    return reject(413, `File exceeds organisation size limit (${Math.round(policy.maxBytes / (1024 * 1024))} MB)`)
  }
  return { ok: true, ext, displayName }
}
