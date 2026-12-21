export interface FileEntry {
  name: string
  path: string
  is_dir: boolean
  size: number | null
  modified: string | null
  children_count: number | null
  root?: string | null
}

export interface RenameRequest {
  path: string
  new_name: string
  root?: string
}

export interface MoveFileRequest {
  src: string
  dst: string
  src_root?: string
  dst_root?: string
}

export interface CreateDirRequest {
  path: string
  root?: string
}

export interface DirGroup {
  root: string
  dirs: string[]
}
