export interface ChecksumAlgorithmSpec {
  id: 'adler32' | 'md5' | 'sha-1' | 'sha-224' | 'sha-256' | 'sha-384' | 'sha-512'
  label: string
  hexLength: number
}

export const CHECKSUM_ALGORITHMS: readonly ChecksumAlgorithmSpec[] = [
  { id: 'sha-256', label: 'SHA-256', hexLength: 64 },
  { id: 'sha-512', label: 'SHA-512', hexLength: 128 },
  { id: 'sha-384', label: 'SHA-384', hexLength: 96 },
  { id: 'sha-224', label: 'SHA-224', hexLength: 56 },
  { id: 'sha-1', label: 'SHA-1', hexLength: 40 },
  { id: 'md5', label: 'MD5', hexLength: 32 },
  { id: 'adler32', label: 'Adler32', hexLength: 8 },
] as const

export type ChecksumAlgorithm = ChecksumAlgorithmSpec['id']

export const CHECKSUM_BY_ID: Record<string, ChecksumAlgorithmSpec> = Object.fromEntries(
  CHECKSUM_ALGORITHMS.map((spec) => [spec.id, spec])
)

export const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'te',
  'trailer',
  'upgrade',
  'expect',
])

export const SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-api-key',
])

export const HEADER_PRESETS = ['Referer', 'Cookie', 'User-Agent', 'Authorization'] as const

export const MAX_HEADERS = 20
export const MAX_HEADER_CHARS = 4096
export const MAX_HEADER_TOTAL_BYTES = 16384

export const MIN_SPLIT = 1
export const MAX_SPLIT = 64
export const MIN_CONN_PER_SERVER = 1
export const MAX_CONN_PER_SERVER = 16

export const TORRENT_SOFT_LIMIT_BYTES = 5 * 1024 * 1024
export const TORRENT_HARD_LIMIT_BYTES = 10 * 1024 * 1024
export const MAX_BATCH_ITEMS = 100

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const HEX_RE = /^[0-9a-fA-F]+$/
const UTF8_ENCODER = new TextEncoder()

export interface HeaderRow {
  id: string
  name: string
  value: string
}

let nextHeaderRowId = 1
export function createHeaderRow(name = '', value = ''): HeaderRow {
  return { id: `hdr-${nextHeaderRowId++}`, name, value }
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).length
}

export function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADERS.has(name.trim().toLowerCase())
}

export function validateOutFilename(raw: string): string | null {
  if (!raw) return null
  if (raw !== raw.trim()) {
    return 'Filename must not start or end with spaces.'
  }
  if (raw === '.' || raw === '..') {
    return 'Filename cannot be "." or "..".'
  }
  if (raw.startsWith('.') || raw.endsWith('.')) {
    return 'Filename must not start or end with a dot.'
  }
  if (raw.includes('/') || raw.includes('\\')) {
    return 'Enter a single filename only — slashes are not allowed.'
  }
  if (hasControlChar(raw)) {
    return 'Filename contains invalid control characters.'
  }
  if (utf8ByteLength(raw) > 255) {
    return 'Filename must be 255 UTF-8 bytes or fewer.'
  }
  return null
}

export function validateChecksum(algo: string, digest: string): string | null {
  const cleanAlgo = algo.trim().toLowerCase()
  const cleanDigest = digest.trim()
  if (!cleanAlgo || cleanAlgo === 'none') {
    if (cleanDigest) {
      return 'Choose a checksum algorithm or clear the digest.'
    }
    return null
  }
  const spec = CHECKSUM_BY_ID[cleanAlgo]
  if (!spec) {
    return `Unsupported checksum algorithm "${algo}".`
  }
  if (!cleanDigest) {
    return `Enter a ${spec.hexLength}-character hex digest for ${spec.label}.`
  }
  if (!HEX_RE.test(cleanDigest) || cleanDigest.length !== spec.hexLength) {
    return `${spec.label} digest must be exactly ${spec.hexLength} hexadecimal characters.`
  }
  return null
}

export function formatChecksumOption(algo: string, digest: string): string | null {
  const cleanAlgo = algo.trim().toLowerCase()
  const cleanDigest = digest.trim().toLowerCase()
  if (!cleanAlgo || cleanAlgo === 'none' || !cleanDigest) return null
  return `${cleanAlgo}=${cleanDigest}`
}

export function validateIntInRange(
  raw: string,
  min: number,
  max: number,
  label: string
): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!/^\d+$/.test(trimmed)) {
    return `${label} must be a whole number between ${min} and ${max}.`
  }
  const n = Number(trimmed)
  if (!Number.isInteger(n) || n < min || n > max) {
    return `${label} must be between ${min} and ${max}.`
  }
  return null
}

export function parseRawHeaders(raw: string): { rows: HeaderRow[]; error: string | null } {
  const lines = raw.split(/\r?\n/)
  const rows: HeaderRow[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.trim()) continue
    const colonIdx = line.indexOf(':')
    if (colonIdx === -1) {
      return {
        rows: [],
        error: `Line ${i + 1} is missing ":" (expected "Name: value").`,
      }
    }
    const name = line.slice(0, colonIdx).trim()
    const value = line.slice(colonIdx + 1).trim()
    rows.push(createHeaderRow(name, value))
  }
  return { rows, error: null }
}

export function formatHeaders(rows: HeaderRow[]): string[] {
  return rows
    .filter((row) => row.name.trim() !== '' || row.value.trim() !== '')
    .map((row) => `${row.name.trim()}: ${row.value.trim()}`)
}

export function validateHeaderRows(rows: HeaderRow[]): { headers: string[]; error: string | null } {
  const headers: string[] = []
  let totalBytes = 0

  for (let i = 0; i < rows.length; i += 1) {
    const name = rows[i].name.trim()
    const value = rows[i].value.trim()
    if (!name && !value) continue
    if (!name) {
      return { headers: [], error: `Header row ${i + 1} is missing a name.` }
    }
    if (hasControlChar(rows[i].name) || hasControlChar(rows[i].value)) {
      return { headers: [], error: `Header "${name}" contains invalid control characters or line breaks.` }
    }
    if (!HEADER_NAME_RE.test(name)) {
      return { headers: [], error: `Header name "${name}" contains invalid characters.` }
    }
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) {
      return { headers: [], error: `Header "${name}" is not allowed (restricted HTTP header).` }
    }
    const formatted = `${name}: ${value}`
    if (formatted.length > MAX_HEADER_CHARS) {
      return { headers: [], error: `Header "${name}" exceeds ${MAX_HEADER_CHARS} characters.` }
    }
    totalBytes += utf8ByteLength(formatted)
    headers.push(formatted)
  }

  if (headers.length > MAX_HEADERS) {
    return { headers: [], error: `At most ${MAX_HEADERS} custom headers are allowed.` }
  }
  if (totalBytes > MAX_HEADER_TOTAL_BYTES) {
    return { headers: [], error: `Combined headers exceed ${MAX_HEADER_TOTAL_BYTES} bytes.` }
  }

  return { headers, error: null }
}

export function redactHeaderLine(line: string): string {
  const colonIdx = line.indexOf(':')
  if (colonIdx === -1) return line
  const name = line.slice(0, colonIdx).trim()
  if (isSensitiveHeader(name)) {
    return `${name}: [REDACTED]`
  }
  return line
}

export function formatLocalDatetimeInput(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export interface AdvancedOptionsState {
  out: string
  headerRows: HeaderRow[]
  rawHeadersMode: boolean
  rawHeadersText: string
  checksumAlgo: string
  checksumDigest: string
  split: string
  maxConn: string
  maxDownloadLimit: number
  maxUploadLimit: number
}

export const INITIAL_ADVANCED_OPTIONS: AdvancedOptionsState = {
  out: '',
  headerRows: [],
  rawHeadersMode: false,
  rawHeadersText: '',
  checksumAlgo: 'none',
  checksumDigest: '',
  split: '',
  maxConn: '',
  maxDownloadLimit: 0,
  maxUploadLimit: 0,
}

export function countActiveAdvancedOptions(
  state: AdvancedOptionsState,
  isTorrent: boolean,
  isBatch: boolean
): number {
  let count = 0
  if (!isTorrent && !isBatch && state.out.trim()) count += 1
  if (!isTorrent) {
    const hasHeaders = state.rawHeadersMode
      ? state.rawHeadersText.trim().length > 0
      : state.headerRows.some((r) => r.name.trim() || r.value.trim())
    if (hasHeaders) count += 1
  }
  if (!isTorrent && !isBatch && (state.checksumAlgo !== 'none' || state.checksumDigest.trim())) {
    count += 1
  }
  if (!isTorrent && state.split.trim()) count += 1
  if (!isTorrent && state.maxConn.trim()) count += 1
  if (state.maxDownloadLimit > 0) count += 1
  if (state.maxUploadLimit > 0) count += 1
  return count
}
