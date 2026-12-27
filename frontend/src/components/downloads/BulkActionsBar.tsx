import { Pause, Play, FolderInput, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface BulkActionsBarProps {
  visibleSelectedCount: number
  hiddenSelectedCount: number
  pausableCount: number
  resumableCount: number
  movableCount: number
  busy: boolean
  onPause: () => void
  onResume: () => void
  onMove: () => void
  onRemove: () => void
  onClearSelection: () => void
}

export function BulkActionsBar({
  visibleSelectedCount,
  hiddenSelectedCount,
  pausableCount,
  resumableCount,
  movableCount,
  busy,
  onPause,
  onResume,
  onMove,
  onRemove,
  onClearSelection,
}: BulkActionsBarProps) {
  return (
    <div
      role="toolbar"
      aria-label="Bulk download actions"
      className="animate-float-up glass border border-primary/40 bg-primary/[0.08] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-bold text-foreground" aria-live="polite">
          {visibleSelectedCount} selected
        </span>
        {hiddenSelectedCount > 0 && (
          <span className="text-amber-400 font-medium">
            ({hiddenSelectedCount} hidden by search — excluded from actions)
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pausableCount === 0 || busy}
          onClick={onPause}
          title={pausableCount === 0 ? 'No active or queued downloads selected' : `Pause ${pausableCount} download(s)`}
          className="border-border hover:bg-accent text-foreground rounded-xl text-xs gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <Pause className="w-3.5 h-3.5" />
          Pause ({pausableCount})
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={resumableCount === 0 || busy}
          onClick={onResume}
          title={resumableCount === 0 ? 'No paused downloads selected' : `Resume ${resumableCount} download(s)`}
          className="border-border hover:bg-accent text-foreground rounded-xl text-xs gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <Play className="w-3.5 h-3.5" />
          Resume ({resumableCount})
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={movableCount === 0 || busy}
          onClick={onMove}
          title={movableCount === 0 ? 'Only completed (non-seeding) downloads can be moved' : `Move ${movableCount} completed download(s)`}
          className="border-border hover:bg-accent text-foreground rounded-xl text-xs gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <FolderInput className="w-3.5 h-3.5" />
          Move ({movableCount})
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={visibleSelectedCount === 0 || busy}
          onClick={onRemove}
          className="border-rose-500/30 text-rose-400 hover:bg-rose-500/10 rounded-xl text-xs gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Remove ({visibleSelectedCount})
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={busy}
          onClick={onClearSelection}
          aria-label="Clear selection"
          title="Clear selection"
          className="w-8 h-8 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <X className="w-4 h-4" />
        </Button>
      </div>
    </div>
  )
}
