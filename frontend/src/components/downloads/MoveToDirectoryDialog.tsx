import { useEffect, useState } from 'react'
import { FolderInput } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DownloadDirSelect } from './DownloadDirSelect'

interface MoveToDirectoryDialogProps {
  open: boolean
  movableCount: number
  skippedCount: number
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (dir: string, createDir: boolean) => void
}

export function MoveToDirectoryDialog({
  open,
  movableCount,
  skippedCount,
  busy,
  onOpenChange,
  onConfirm,
}: MoveToDirectoryDialogProps) {
  const [targetDir, setTargetDir] = useState('')
  const [subfolder, setSubfolder] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) {
      setTargetDir('')
      setSubfolder('')
      setError('')
    }
  }, [open])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!targetDir.trim()) {
      setError('Select a destination folder.')
      return
    }
    const cleanSub = subfolder.trim().replace(/^\/+|\/+$/g, '')
    if (cleanSub && (cleanSub.includes('\\') || cleanSub.split('/').some((seg) => seg === '' || seg === '.' || seg === '..'))) {
      setError('Subfolder must be a relative path without "..", "\\", or empty segments.')
      return
    }
    setError('')
    const fullDir = cleanSub ? `${targetDir.replace(/\/+$/, '')}/${cleanSub}` : targetDir
    onConfirm(fullDir, Boolean(cleanSub))
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="glass border-border sm:max-w-md text-foreground">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle className="text-white font-bold flex items-center gap-2">
              <FolderInput className="w-5 h-5 text-indigo-400" />
              Move {movableCount} completed download{movableCount !== 1 ? 's' : ''}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Choose a destination folder inside configured download roots.
              {skippedCount > 0 && ` ${skippedCount} non-completed item(s) will be skipped.`}
            </DialogDescription>
          </DialogHeader>

          <div className="py-4 space-y-3 text-xs">
            <div className="space-y-1.5">
              <label htmlFor="bulk-move-dir" className="text-xs font-semibold text-foreground block">
                Destination Folder
              </label>
              <DownloadDirSelect
                id="bulk-move-dir"
                value={targetDir}
                onChange={(v) => {
                  setTargetDir(v)
                  setError('')
                }}
                allowDefault={false}
                placeholder="Select destination folder…"
                disabled={busy}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="bulk-move-sub" className="text-xs font-semibold text-foreground block">
                New Subfolder (Optional)
              </label>
              <Input
                id="bulk-move-sub"
                value={subfolder}
                disabled={busy}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => {
                  setSubfolder(e.target.value)
                  setError('')
                }}
                placeholder="e.g. Movies/2026"
                className="bg-muted border-border font-mono text-xs rounded-xl"
              />
              {error && <p className="text-xs text-rose-400">{error}</p>}
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenChange(false)}
              className="border-border hover:bg-accent text-foreground rounded-xl text-xs cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={busy || movableCount === 0}
              className="bg-primary text-primary-foreground font-semibold text-xs rounded-xl cursor-pointer"
            >
              {busy ? 'Moving…' : `Move (${movableCount})`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
