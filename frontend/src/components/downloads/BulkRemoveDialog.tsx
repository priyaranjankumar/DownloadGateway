import { useEffect, useId, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { DownloadInfo } from '@/types/downloads'

interface BulkRemoveDialogProps {
  open: boolean
  items: DownloadInfo[]
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (deleteFiles: boolean) => void
}

export function BulkRemoveDialog({
  open,
  items,
  busy,
  onOpenChange,
  onConfirm,
}: BulkRemoveDialogProps) {
  const [deleteFiles, setDeleteFiles] = useState(false)
  const checkboxId = useId()

  useEffect(() => {
    if (!open) setDeleteFiles(false)
  }, [open])

  const isSingle = items.length === 1
  const singleItem = isSingle ? items[0] : null
  const isSingleTorrent = Boolean(singleItem?.is_torrent)

  const activeCount = items.filter((d) => d.status === 'active' || d.status === 'waiting').length
  const pausedCount = items.filter((d) => d.status === 'paused').length
  const stoppedCount = items.length - activeCount - pausedCount

  const summaryParts: string[] = []
  if (activeCount > 0) summaryParts.push(`${activeCount} active/queued`)
  if (pausedCount > 0) summaryParts.push(`${pausedCount} paused`)
  if (stoppedCount > 0) summaryParts.push(`${stoppedCount} stopped`)

  const singleStatusLabel = singleItem
    ? singleItem.status === 'waiting'
      ? 'queued'
      : singleItem.status
    : ''

  const previewItems = items.slice(0, 5)
  const remaining = items.length - previewItems.length

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="glass border-border sm:max-w-md text-foreground">
        <DialogHeader>
          <DialogTitle className="text-white font-bold">
            {isSingle
              ? 'Remove download?'
              : `Remove ${items.length} download${items.length !== 1 ? 's' : ''}?`}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {isSingle
              ? `Status: ${singleStatusLabel}. Download History records will not be deleted.`
              : `${summaryParts.join(', ')}. Download History records will not be deleted.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          {previewItems.length > 0 && (
            <ul className="bg-muted border border-border rounded-xl p-3 space-y-1 font-mono text-foreground max-h-36 overflow-y-auto">
              {previewItems.map((item) => (
                <li key={item.gid} className="truncate" title={item.name || item.gid}>
                  {item.name || item.gid}
                </li>
              ))}
              {remaining > 0 && (
                <li className="text-muted-foreground font-sans">…and {remaining} more</li>
              )}
            </ul>
          )}

          <label
            htmlFor={checkboxId}
            className="flex items-start gap-2.5 p-3 rounded-xl border border-border bg-muted/60 cursor-pointer min-h-[44px]"
          >
            <input
              id={checkboxId}
              type="checkbox"
              checked={deleteFiles}
              disabled={busy}
              onChange={(e) => setDeleteFiles(e.target.checked)}
              className="mt-0.5 size-4 accent-[var(--destructive)] shrink-0 cursor-pointer"
            />
            <span className="leading-snug">
              <span className="font-semibold text-foreground block">
                {isSingle && !isSingleTorrent
                  ? 'Also delete file from disk'
                  : 'Also delete file(s) from disk'}
              </span>
              <span className="text-muted-foreground">
                Removes only the selected file(s) and <code className="font-mono">.aria2</code> metadata inside configured download folders. Other files and non-empty folders are kept.
              </span>
            </span>
          </label>

          {deleteFiles && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-400">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {isSingle && !isSingleTorrent
                  ? 'This file on disk will be permanently deleted and cannot be recovered.'
                  : 'Selected files on disk will be permanently deleted and cannot be recovered.'}
              </span>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={busy}
            onClick={() => onOpenChange(false)}
            className="border-border hover:bg-accent text-foreground rounded-xl text-xs cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy || items.length === 0}
            onClick={() => onConfirm(deleteFiles)}
            className="bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs rounded-xl cursor-pointer"
          >
            {busy
              ? 'Removing…'
              : isSingle
                ? deleteFiles
                  ? isSingleTorrent
                    ? 'Remove & Delete Files'
                    : 'Remove & Delete File'
                  : 'Remove'
                : deleteFiles
                  ? `Remove & Delete Files (${items.length})`
                  : `Remove (${items.length})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
