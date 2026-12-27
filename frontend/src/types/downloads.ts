export type DownloadOptions = Record<string, string | string[]>

export interface DownloadInfo {
  gid: string
  status: string
  name: string | null
  total_length: number
  completed_length: number
  download_speed: number
  upload_speed: number
  connections: number
  num_seeders: number | null
  dir: string | null
  error_code: string | null
  error_message: string | null
  added_at: string | null
  completed_at: string | null
  info_hash: string | null
  is_torrent: boolean
}

export interface AddDownloadRequest {
  uris?: string[]
  torrent?: string
  options?: DownloadOptions
}

export interface BatchDownloadItem {
  uris: string[]
  options?: DownloadOptions
}

export interface BatchDownloadRequest {
  items: BatchDownloadItem[]
  options?: DownloadOptions
  skip_duplicates?: boolean
}

export interface BatchItemResult {
  index: number
  uri: string
  ok: boolean
  skipped: boolean
  gid?: string | null
  error?: string | null
}

export interface BatchDownloadResponse {
  total: number
  succeeded: number
  skipped: number
  failed: number
  results: BatchItemResult[]
}

export type BulkAction = 'pause' | 'resume' | 'remove' | 'move'

export interface BulkDownloadsRequest {
  action: BulkAction
  gids: string[]
  delete_files?: boolean
  dir?: string
  create_dir?: boolean
}

export interface BulkItemResult {
  gid: string
  ok: boolean
  status?: string | null
  error?: string | null
  moved_to?: string | null
}

export interface BulkDownloadsResponse {
  action: BulkAction
  total: number
  succeeded: number
  failed: number
  results: BulkItemResult[]
}

export type StoppedStatus = 'complete' | 'error' | 'removed'

export interface ClearStoppedRequest {
  statuses?: StoppedStatus[]
}

export interface ClearStoppedResponse {
  cleared: number
  failed: number
  mode: 'purge' | 'selective'
}

export interface GlobalStats {
  download_speed: number
  upload_speed: number
  num_active: number
  num_waiting: number
  num_stopped: number
}

export interface MoveRequest {
  gid: string
  position: number
  how?: string
}

export interface DownloadHistoryItem {
  id: number
  gid: string
  name: string
  size: number
  status: string
  download_speed: number
  completed_at: string
  uri: string | null
}
