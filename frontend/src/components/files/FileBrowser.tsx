import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Folder,
  File,
  ChevronRight,
  Home,
  Trash2,
  Edit2,
  FolderPlus,
  ArrowLeft,
  Inbox,
  Clock,
  HardDrive,
  Download,
  FolderInput,
  Archive,
  Eye,
  LayoutGrid,
  List,
  Search,
  PieChart,
} from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import { useFiles, useFolderList, useRenameFile, useDeleteFile, useCreateDir, useMoveFile } from '@/hooks/use-files'
import api, { errorDetail } from '@/lib/api'
import { QUERY_KEYS } from '@/lib/constants'
import { FileEntry } from '@/types/files'
import { formatBytes } from '@/lib/utils'
import { toast } from 'sonner'

const ARCHIVE_RE = /\.(zip|tar|tar\.gz|tgz|tar\.bz2|tar\.xz)$/i
const PREVIEW_IMG_RE = /\.(png|jpe?g|webp|gif)$/i
const PREVIEW_VIDEO_RE = /\.(mp4|webm|mov)$/i
const PREVIEW_AUDIO_RE = /\.(mp3|wav|flac|ogg|m4a)$/i
const PREVIEW_TEXT_RE = /\.(txt|nfo|md|log|json|csv|srt)$/i

export default function FileBrowser() {
  const queryClient = useQueryClient()
  const { confirmAction, confirmDialog } = useConfirmDialog()
  const [selectedRoot, setSelectedRoot] = useState('')
  const [currentPath, setCurrentPath] = useState('')
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list')
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'modified'>('name')
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set())
  const [showSizes, setShowSizes] = useState(false)

  const { data: rootGroups } = useFolderList()
  const roots = (rootGroups ?? []).map((g) => g.root)
  const activeRoot = selectedRoot || undefined
  const displayRoot = selectedRoot || roots[0] || '/downloads'
  const { data: files, isLoading } = useFiles(currentPath, activeRoot)

  const { data: sizes = [] } = useQuery<Array<{ name: string; path: string; is_dir: boolean; size: number }>>({
    queryKey: ['files', 'sizes', activeRoot ?? '', currentPath],
    queryFn: async () => {
      const { data } = await api.get('/files/sizes', {
        params: { path: currentPath, ...(activeRoot ? { root: activeRoot } : {}) },
      })
      return data
    },
    enabled: showSizes,
  })

  const renameMutation = useRenameFile()
  const deleteMutation = useDeleteFile()
  const createDirMutation = useCreateDir()
  const moveMutation = useMoveFile()

  const extractMutation = useMutation({
    mutationFn: async (entry: FileEntry) => {
      const { data } = await api.post('/files/extract', { path: entry.path, root: activeRoot })
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FILES })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FOLDER_LIST })
      toast.success('Archive extracted')
    },
    onError: (err) => toast.error(`Extract failed: ${errorDetail(err)}`),
  })

  const [mkdirOpen, setMkdirOpen] = useState(false)
  const [newDirName, setNewDirName] = useState('')
  const [renameOpen, setRenameOpen] = useState(false)
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [renameInput, setRenameInput] = useState('')

  const [moveOpen, setMoveOpen] = useState(false)
  const [moveSources, setMoveSources] = useState<string[]>([])
  const [moveDestRoot, setMoveDestRoot] = useState('')
  const [moveDestPath, setMoveDestPath] = useState('')

  const [previewFile, setPreviewFile] = useState<{ name: string; url: string; kind: 'image' | 'video' | 'audio' | 'text'; text?: string } | null>(null)

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (files ?? []).filter((f) => !q || f.name.toLowerCase().includes(q))
    return [...list].sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1
      if (sortBy === 'size') return (b.size ?? 0) - (a.size ?? 0)
      if (sortBy === 'modified') return (b.modified ?? '').localeCompare(a.modified ?? '')
      return a.name.localeCompare(b.name)
    })
  }, [files, search, sortBy])

  const navigateTo = (path: string) => {
    setCurrentPath(path)
    setSelectedPaths(new Set())
  }

  const navigateUp = () => {
    if (!currentPath) return
    const parts = currentPath.split('/')
    parts.pop()
    navigateTo(parts.join('/'))
  }

  const fetchAuthBlob = async (file: FileEntry, inline: boolean) => {
    const res = await api.get('/files/download', {
      params: { path: file.path, inline, ...(activeRoot ? { root: activeRoot } : {}) },
      responseType: 'blob',
    })
    return res.data as Blob
  }

  const handleDownload = async (file: FileEntry) => {
    try {
      const blob = await fetchAuthBlob(file, false)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = file.name
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      toast.error(`Download failed: ${errorDetail(err)}`)
    }
  }

  const handlePreview = async (file: FileEntry) => {
    const kind = PREVIEW_IMG_RE.test(file.name)
      ? 'image'
      : PREVIEW_VIDEO_RE.test(file.name)
        ? 'video'
        : PREVIEW_AUDIO_RE.test(file.name)
          ? 'audio'
          : PREVIEW_TEXT_RE.test(file.name)
            ? 'text'
            : null
    if (!kind) {
      handleDownload(file)
      return
    }
    try {
      const blob = await fetchAuthBlob(file, true)
      const url = URL.createObjectURL(blob)
      const text = kind === 'text' ? (await blob.text()).slice(0, 65536) : undefined
      setPreviewFile({ name: file.name, url, kind, text })
    } catch (err) {
      toast.error(`Preview failed: ${errorDetail(err)}`)
    }
  }

  const closePreview = () => {
    if (previewFile?.url) URL.revokeObjectURL(previewFile.url)
    setPreviewFile(null)
  }

  const handleMkdir = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newDirName.trim()) return
    const fullPath = currentPath ? `${currentPath}/${newDirName.trim()}` : newDirName.trim()
    toast.promise(createDirMutation.mutateAsync({ path: fullPath, root: activeRoot }), {
      loading: 'Creating folder...',
      success: `Folder "${newDirName}" created`,
      error: (err) => `Failed to create folder: ${errorDetail(err)}`,
    })
    setNewDirName('')
    setMkdirOpen(false)
  }

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedFile || !renameInput.trim()) return
    const fullPath = currentPath ? `${currentPath}/${selectedFile}` : selectedFile
    toast.promise(
      renameMutation.mutateAsync({ path: fullPath, new_name: renameInput.trim(), root: activeRoot }),
      {
        loading: 'Renaming item...',
        success: 'Renamed successfully',
        error: (err) => `Failed to rename: ${errorDetail(err)}`,
      }
    )
    setSelectedFile(null)
    setRenameInput('')
    setRenameOpen(false)
  }

  const handleDelete = async (name: string) => {
    const fullPath = currentPath ? `${currentPath}/${name}` : name
    const ok = await confirmAction({
      title: 'Delete Item?',
      description: `Permanently delete "${name}"? This action cannot be undone.`,
      confirmLabel: 'Delete',
    })
    if (!ok) return
    toast.promise(deleteMutation.mutateAsync({ path: fullPath, root: activeRoot }), {
      loading: 'Deleting...',
      success: 'Deleted successfully',
      error: (err) => `Failed to delete: ${errorDetail(err)}`,
    })
  }

  const handleBulkDelete = async () => {
    const paths = Array.from(selectedPaths)
    if (!paths.length) return
    const ok = await confirmAction({
      title: `Delete ${paths.length} items?`,
      description: 'This action is permanent and cannot be undone.',
      confirmLabel: 'Delete All',
    })
    if (!ok) return
    for (const path of paths) {
      await deleteMutation.mutateAsync({ path, root: activeRoot }).catch((err) => {
        toast.error(`Failed deleting ${path}: ${errorDetail(err)}`)
      })
    }
    setSelectedPaths(new Set())
    toast.success('Selected items deleted')
  }

  const openMoveDialog = (paths: string[]) => {
    setMoveSources(paths)
    setMoveDestRoot(displayRoot)
    setMoveDestPath('')
    setMoveOpen(true)
  }

  const handleMoveSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    for (const src of moveSources) {
      await moveMutation
        .mutateAsync({
          src,
          src_root: activeRoot,
          dst: moveDestPath.trim() || '.',
          dst_root: moveDestRoot || undefined,
        })
        .catch((err) => toast.error(`Failed moving ${src}: ${errorDetail(err)}`))
    }
    setSelectedPaths(new Set())
    setMoveOpen(false)
    toast.success(`Moved ${moveSources.length} item(s)`)
  }

  const toggleSelected = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const canPreview = (name: string) =>
    PREVIEW_IMG_RE.test(name) || PREVIEW_VIDEO_RE.test(name) || PREVIEW_AUDIO_RE.test(name) || PREVIEW_TEXT_RE.test(name)

  const renderBreadcrumbs = () => {
    const parts = currentPath.split('/').filter(Boolean)
    return (
      <div className="flex items-center gap-1 text-xs text-muted-foreground font-medium select-none bg-muted py-2.5 px-4 rounded-xl border border-border overflow-x-auto">
        <button type="button" onClick={() => navigateTo('')} className="flex items-center gap-1 text-muted-foreground hover:text-white transition-colors cursor-pointer shrink-0">
          <Home className="w-4 h-4" />
          <span>Root</span>
        </button>
        {parts.map((p, index) => {
          const path = parts.slice(0, index + 1).join('/')
          return (
            <div key={path} className="flex items-center gap-1 shrink-0">
              <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
              <button type="button" onClick={() => navigateTo(path)} className="hover:text-white transition-colors cursor-pointer font-semibold text-foreground">
                {p}
              </button>
            </div>
          )
        })}
      </div>
    )
  }

  const maxEntrySize = Math.max(1, ...sizes.map((s) => s.size))

  return (
    <Card className="glass border-border w-full flex flex-col h-full">
      {confirmDialog}

      <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <CardTitle className="text-white font-bold text-base tracking-wide flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-indigo-400" />
            File Sandbox
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            Browse, preview, extract, move, and download items under {displayRoot}
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          {currentPath && (
            <Button variant="outline" size="sm" onClick={navigateUp} className="border-border text-foreground rounded-xl gap-1.5 cursor-pointer text-xs">
              <ArrowLeft className="w-4 h-4" /> Back
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setShowSizes((s) => !s)} className="border-border text-foreground rounded-xl gap-1.5 cursor-pointer text-xs">
            <PieChart className="w-4 h-4" /> Sizes
          </Button>
          <Button onClick={() => setMkdirOpen(true)} className="bg-primary hover:bg-primary/90 text-white font-semibold text-xs rounded-xl gap-1.5 cursor-pointer">
            <FolderPlus className="w-4 h-4" /> New Folder
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-6 space-y-4 flex-1">
        {roots.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            {roots.map((root, idx) => {
              const isSelected = selectedRoot ? selectedRoot === root : idx === 0
              return (
                <button
                  key={root}
                  type="button"
                  onClick={() => {
                    setSelectedRoot(idx === 0 ? '' : root)
                    navigateTo('')
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-primary/20 text-indigo-300 border-primary/40'
                      : 'bg-muted text-muted-foreground border-border hover:text-white'
                  }`}
                >
                  {root}
                </button>
              )
            })}
          </div>
        )}

        {renderBreadcrumbs()}

        {/* Search, sort, view toggle, bulk actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative max-w-xs w-full">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="Filter files..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 bg-muted border-border text-xs rounded-xl"
              />
            </div>
            <select
              aria-label="Sort files"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'name' | 'size' | 'modified')}
              className="h-9 px-3 rounded-xl bg-muted border border-border text-xs text-foreground"
            >
              <option value="name">Sort: Name</option>
              <option value="size">Sort: Size</option>
              <option value="modified">Sort: Date</option>
            </select>
            <div className="flex items-center bg-muted border border-border rounded-xl p-0.5">
              <button type="button" aria-label="List view" onClick={() => setViewMode('list')} className={`p-1.5 rounded-lg cursor-pointer ${viewMode === 'list' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>
                <List className="w-3.5 h-3.5" />
              </button>
              <button type="button" aria-label="Grid view" onClick={() => setViewMode('grid')} className={`p-1.5 rounded-lg cursor-pointer ${viewMode === 'grid' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {selectedPaths.size > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">{selectedPaths.size} selected</span>
              <Button variant="outline" size="sm" onClick={() => openMoveDialog(Array.from(selectedPaths))} className="border-border text-foreground rounded-xl gap-1 cursor-pointer">
                <FolderInput className="w-3.5 h-3.5" /> Move
              </Button>
              <Button variant="outline" size="sm" onClick={handleBulkDelete} className="border-rose-500/30 text-rose-400 rounded-xl gap-1 cursor-pointer">
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </Button>
            </div>
          )}
        </div>

        {/* Storage sizes breakdown */}
        {showSizes && sizes.length > 0 && (
          <div className="border border-border rounded-2xl p-4 bg-card space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Largest Entries Here</p>
            {sizes.slice(0, 8).map((s) => (
              <div key={s.path} className="space-y-1">
                <div className="flex justify-between text-xs font-mono">
                  <span className="truncate text-foreground">{s.name}</span>
                  <span className="text-muted-foreground shrink-0">{formatBytes(s.size)}</span>
                </div>
                <Progress value={(s.size / maxEntrySize) * 100} className="h-1" />
              </div>
            ))}
          </div>
        )}

        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-xs text-muted-foreground font-semibold h-60">
            <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin mb-3" />
            Reading sandbox path...
          </div>
        ) : filteredFiles.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground h-60 border border-dashed border-border rounded-2xl">
            <Inbox className="w-10 h-10 text-muted-foreground mb-2 stroke-[1.2]" />
            <p className="text-sm font-semibold text-muted-foreground">Empty directory</p>
            <p className="text-xs max-w-[200px] mt-1">No files or folders match here.</p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {filteredFiles.map((file) => (
              <div key={file.path} className="rounded-2xl border border-border bg-muted p-3 flex flex-col gap-2">
                <div className="flex items-start justify-between">
                  <input type="checkbox" checked={selectedPaths.has(file.path)} onChange={() => toggleSelected(file.path)} aria-label={`Select ${file.name}`} />
                  <div className="flex gap-1">
                    {!file.is_dir && (
                      <button type="button" onClick={() => handleDownload(file)} aria-label={`Download ${file.name}`} className="text-muted-foreground hover:text-white cursor-pointer">
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button type="button" onClick={() => handleDelete(file.name)} aria-label={`Delete ${file.name}`} className="text-rose-400 hover:text-rose-300 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => (file.is_dir ? navigateTo(file.path) : handlePreview(file))}
                  className="flex flex-col items-center text-center gap-2 py-2 cursor-pointer"
                >
                  {file.is_dir ? <Folder className="w-8 h-8 text-indigo-400 fill-indigo-500/20" /> : <File className="w-8 h-8 text-muted-foreground" />}
                  <span className="text-xs font-medium text-foreground truncate w-full" title={file.name}>{file.name}</span>
                  <span className="text-xs font-mono text-muted-foreground">{file.is_dir ? `${file.children_count ?? 0} items` : formatBytes(file.size ?? 0)}</span>
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="border border-border rounded-2xl overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs text-foreground">
              <thead>
                <tr className="border-b border-border bg-card text-muted-foreground text-xs font-bold uppercase tracking-wider select-none">
                  <th className="px-4 py-4 w-8"></th>
                  <th className="px-4 py-4">Name</th>
                  <th className="px-4 py-4">Size</th>
                  <th className="px-4 py-4">Modified</th>
                  <th className="px-4 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-transparent">
                {filteredFiles.map((file) => (
                  <tr key={file.path} className="hover:bg-muted transition-colors">
                    <td className="px-4 py-3.5">
                      <input type="checkbox" checked={selectedPaths.has(file.path)} onChange={() => toggleSelected(file.path)} aria-label={`Select ${file.name}`} />
                    </td>
                    <td className="px-4 py-3.5 font-medium max-w-[320px]">
                      {file.is_dir ? (
                        <button onClick={() => navigateTo(file.path)} className="flex items-center gap-3 text-indigo-300 hover:text-white font-semibold text-left cursor-pointer w-full">
                          <div className="p-2 rounded-xl bg-muted border border-border text-indigo-400">
                            <Folder className="w-4 h-4 fill-indigo-500/20" />
                          </div>
                          <span className="truncate">{file.name}</span>
                        </button>
                      ) : (
                        <button onClick={() => handlePreview(file)} className="flex items-center gap-3 text-slate-100 hover:text-indigo-300 text-left cursor-pointer w-full">
                          <div className="p-2 rounded-xl bg-muted border border-border text-muted-foreground">
                            <File className="w-4 h-4" />
                          </div>
                          <span className="truncate">{file.name}</span>
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-mono font-medium text-muted-foreground whitespace-nowrap">
                      {file.is_dir ? `${file.children_count ?? 0} items` : formatBytes(file.size ?? 0)}
                    </td>
                    <td className="px-4 py-3.5 text-muted-foreground font-medium whitespace-nowrap">
                      {file.modified ? (
                        <span className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                          {new Date(file.modified).toLocaleDateString()}
                        </span>
                      ) : '--'}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      <div className="flex items-center gap-1 justify-end">
                        {!file.is_dir && canPreview(file.name) && (
                          <Button variant="ghost" size="icon" aria-label={`Preview ${file.name}`} title="Preview" onClick={() => handlePreview(file)} className="w-8 h-8 rounded-lg hover:bg-accent text-muted-foreground hover:text-white cursor-pointer">
                            <Eye className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {!file.is_dir && (
                          <Button variant="ghost" size="icon" aria-label={`Download ${file.name}`} title="Download" onClick={() => handleDownload(file)} className="w-8 h-8 rounded-lg hover:bg-accent text-muted-foreground hover:text-white cursor-pointer">
                            <Download className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {!file.is_dir && ARCHIVE_RE.test(file.name) && (
                          <Button variant="ghost" size="icon" aria-label={`Extract ${file.name}`} title="Extract archive" onClick={() => extractMutation.mutate(file)} className="w-8 h-8 rounded-lg hover:bg-accent text-indigo-400 cursor-pointer">
                            <Archive className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" aria-label={`Move ${file.name}`} title="Move" onClick={() => openMoveDialog([file.path])} className="w-8 h-8 rounded-lg hover:bg-accent text-muted-foreground hover:text-white cursor-pointer">
                          <FolderInput className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Rename ${file.name}`}
                          title="Rename"
                          onClick={() => {
                            setSelectedFile(file.name)
                            setRenameInput(file.name)
                            setRenameOpen(true)
                          }}
                          className="w-8 h-8 rounded-lg hover:bg-accent text-muted-foreground hover:text-white cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={`Delete ${file.name}`} title="Delete" onClick={() => handleDelete(file.name)} className="w-8 h-8 rounded-lg hover:bg-rose-500/10 text-rose-500 hover:text-rose-400 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      {/* New Folder Modal */}
      <Dialog open={mkdirOpen} onOpenChange={setMkdirOpen}>
        <DialogContent className="glass border-border sm:max-w-md text-foreground">
          <form onSubmit={handleMkdir}>
            <DialogHeader>
              <DialogTitle className="text-white font-bold flex items-center gap-2">
                <FolderPlus className="w-5 h-5 text-indigo-400" /> Create New Folder
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">Create inside {currentPath || displayRoot}.</DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <Input placeholder="Folder name" value={newDirName} onChange={(e) => setNewDirName(e.target.value)} required className="bg-muted border-border text-xs" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMkdirOpen(false)} className="border-border text-xs cursor-pointer">Cancel</Button>
              <Button type="submit" className="bg-primary text-primary-foreground text-xs cursor-pointer">Create</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rename Modal */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="glass border-border sm:max-w-md text-foreground">
          <form onSubmit={handleRename}>
            <DialogHeader>
              <DialogTitle className="text-white font-bold flex items-center gap-2">
                <Edit2 className="w-5 h-5 text-indigo-400" /> Rename Item
              </DialogTitle>
            </DialogHeader>
            <div className="py-4">
              <Input placeholder="New name" value={renameInput} onChange={(e) => setRenameInput(e.target.value)} required className="bg-muted border-border text-xs" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenameOpen(false)} className="border-border text-xs cursor-pointer">Cancel</Button>
              <Button type="submit" className="bg-primary text-primary-foreground text-xs cursor-pointer">Rename</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Move Modal (supports cross-root moves) */}
      <Dialog open={moveOpen} onOpenChange={setMoveOpen}>
        <DialogContent className="glass border-border sm:max-w-md text-foreground">
          <form onSubmit={handleMoveSubmit}>
            <DialogHeader>
              <DialogTitle className="text-white font-bold flex items-center gap-2">
                <FolderInput className="w-5 h-5 text-indigo-400" /> Move {moveSources.length} item(s)
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Choose a target root and optional subfolder (relative path).
              </DialogDescription>
            </DialogHeader>
            <div className="py-4 space-y-3 text-xs">
              <select
                value={moveDestRoot}
                onChange={(e) => setMoveDestRoot(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-muted border border-border text-foreground font-mono"
              >
                {roots.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
              <Input
                placeholder="Subfolder path (leave blank for root)"
                value={moveDestPath}
                onChange={(e) => setMoveDestPath(e.target.value)}
                className="bg-muted border-border font-mono text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMoveOpen(false)} className="border-border text-xs cursor-pointer">Cancel</Button>
              <Button type="submit" className="bg-primary text-primary-foreground text-xs cursor-pointer">Move</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Preview Modal */}
      <Dialog open={Boolean(previewFile)} onOpenChange={(o) => !o && closePreview()}>
        <DialogContent className="glass border-border sm:max-w-3xl text-foreground">
          <DialogHeader>
            <DialogTitle className="text-white font-bold truncate">{previewFile?.name}</DialogTitle>
          </DialogHeader>
          {previewFile?.kind === 'image' && (
            <img src={previewFile.url} alt={previewFile.name} className="max-h-[70vh] mx-auto rounded-xl object-contain" />
          )}
          {previewFile?.kind === 'video' && (
            <video src={previewFile.url} controls className="w-full max-h-[70vh] rounded-xl" />
          )}
          {previewFile?.kind === 'audio' && (
            <audio src={previewFile.url} controls className="w-full my-6" />
          )}
          {previewFile?.kind === 'text' && (
            <pre className="max-h-[65vh] overflow-auto bg-card p-4 rounded-xl text-xs font-mono text-foreground whitespace-pre-wrap">
              {previewFile.text}
            </pre>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  )
}
