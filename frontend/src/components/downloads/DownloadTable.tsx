import { useEffect, useRef } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import DownloadRow from './DownloadRow'
import { DownloadInfo } from '@/types/downloads'
import { Inbox } from 'lucide-react'

interface DownloadTableProps {
  downloads: DownloadInfo[]
  queueItems: DownloadInfo[]
  selectedGids: Set<string>
  onToggleSelect: (gid: string, shiftKey: boolean) => void
  onToggleSelectAllVisible: () => void
  hasFreeSlot?: boolean
  onInspect?: (download: DownloadInfo) => void
  onRequestDelete?: (download: DownloadInfo) => void
}

export default function DownloadTable({
  downloads,
  queueItems,
  selectedGids,
  onToggleSelect,
  onToggleSelectAllVisible,
  hasFreeSlot,
  onInspect,
  onRequestDelete,
}: DownloadTableProps) {
  const headerCheckboxRef = useRef<HTMLInputElement>(null)

  const visibleSelectedCount = downloads.filter((d) => selectedGids.has(d.gid)).length
  const allVisibleSelected = downloads.length > 0 && visibleSelectedCount === downloads.length
  const someVisibleSelected = visibleSelectedCount > 0 && !allVisibleSelected

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someVisibleSelected
    }
  }, [someVisibleSelected])

  if (downloads.length === 0) {
    return (
      <Card className="glass border-border py-12">
        <CardContent className="flex flex-col items-center justify-center text-center text-muted-foreground">
          <Inbox className="w-12 h-12 text-muted-foreground mb-3 stroke-[1.2]" />
          <h4 className="text-sm font-bold text-foreground">No downloads found</h4>
          <p className="text-xs max-w-xs mt-1">There are no tasks that match your current filter selection or search query.</p>
        </CardContent>
      </Card>
    )
  }

  // aria2's tellWaiting list mixes waiting and paused items in exact queue order.
  // Compute rank among waiting items, and target indices in the full tellWaiting list
  // so Move Up / Move Down jump directly across waiting items even on filtered tabs.
  const waitingItems = queueItems.filter((item) => item.status === 'waiting')
  const queueIndexByGid = new Map(queueItems.map((item, idx) => [item.gid, idx]))

  return (
    <Card className="glass border-border overflow-hidden">
      <div
        tabIndex={0}
        role="region"
        aria-label="Download queue table"
        className="w-full overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
      >
        <table className="w-full text-left min-w-[760px]">
          <caption className="sr-only">Download queue</caption>
          <thead>
            <tr className="border-b border-border bg-card text-muted-foreground text-xs font-bold uppercase tracking-wider select-none">
              <th
                scope="col"
                className="w-14 min-w-14 max-w-14 p-0 sticky left-0 z-30 border-b border-border"
              >
                <label className="flex items-center justify-center w-14 min-h-[44px] cursor-pointer select-none">
                  <input
                    ref={headerCheckboxRef}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={onToggleSelectAllVisible}
                    aria-label={
                      allVisibleSelected
                        ? 'Deselect all visible downloads'
                        : 'Select all visible downloads'
                    }
                    className="size-4 accent-[var(--primary)] cursor-pointer"
                  />
                </label>
              </th>
              <th
                scope="col"
                className="px-6 py-4 sticky left-14 z-20 border-b border-border"
              >
                File Name
              </th>
              <th scope="col" className="px-6 py-4">Size</th>
              <th scope="col" className="px-6 py-4">Progress</th>
              <th scope="col" className="px-6 py-4">Speed</th>
              <th scope="col" className="px-6 py-4">ETA</th>
              <th scope="col" className="px-6 py-4">Status</th>
              <th scope="col" className="px-6 py-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border bg-transparent">
            {downloads.map((d) => {
              let queuePosition: number | undefined
              let moveUpTarget: number | undefined
              let moveDownTarget: number | undefined

              if (d.status === 'waiting') {
                const waitingRank = waitingItems.findIndex((item) => item.gid === d.gid)
                if (waitingRank >= 0) {
                  queuePosition = waitingRank + 1
                  const prevItem = waitingRank > 0 ? waitingItems[waitingRank - 1] : undefined
                  const nextItem = waitingRank < waitingItems.length - 1 ? waitingItems[waitingRank + 1] : undefined
                  moveUpTarget = prevItem ? queueIndexByGid.get(prevItem.gid) : undefined
                  moveDownTarget = nextItem ? queueIndexByGid.get(nextItem.gid) : undefined
                }
              }

              return (
                <DownloadRow
                  key={d.gid}
                  download={d}
                  selected={selectedGids.has(d.gid)}
                  onToggleSelect={onToggleSelect}
                  queuePosition={queuePosition}
                  moveUpTarget={moveUpTarget}
                  moveDownTarget={moveDownTarget}
                  hasFreeSlot={hasFreeSlot}
                  onInspect={onInspect}
                  onRequestDelete={onRequestDelete}
                />
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
