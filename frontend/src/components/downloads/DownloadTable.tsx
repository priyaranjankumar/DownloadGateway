import { ScrollArea } from '@/components/ui/scroll-area'
import { Card, CardContent } from '@/components/ui/card'
import DownloadRow from './DownloadRow'
import { DownloadInfo } from '@/types/downloads'
import { Inbox } from 'lucide-react'

interface DownloadTableProps {
  downloads: DownloadInfo[]
  queueItems: DownloadInfo[]
  hasFreeSlot?: boolean
  onInspect?: (download: DownloadInfo) => void
  onRequestDelete?: (download: DownloadInfo) => void
}

export default function DownloadTable({
  downloads,
  queueItems,
  hasFreeSlot,
  onInspect,
  onRequestDelete,
}: DownloadTableProps) {
  if (downloads.length === 0) {
    return (
      <Card className="glass border-[#222533] py-12">
        <CardContent className="flex flex-col items-center justify-center text-center text-slate-500">
          <Inbox className="w-12 h-12 text-slate-600 mb-3 stroke-[1.2]" />
          <h4 className="text-sm font-bold text-slate-300">No downloads found</h4>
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
    <Card className="glass border-[#222533] overflow-hidden">
      <ScrollArea className="w-full overflow-x-auto">
        <table className="w-full border-collapse text-left min-w-[700px]">
          <thead>
            <tr className="border-b border-[#222533] bg-[#0c101d]/60 text-slate-400 text-[10px] font-bold uppercase tracking-wider select-none">
              <th className="px-6 py-4">File Name</th>
              <th className="px-6 py-4">Size</th>
              <th className="px-6 py-4">Progress</th>
              <th className="px-6 py-4">Speed</th>
              <th className="px-6 py-4">ETA</th>
              <th className="px-6 py-4">Status</th>
              <th className="px-6 py-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#222533]/40 bg-transparent">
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
      </ScrollArea>
    </Card>
  )
}
