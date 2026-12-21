import { useState } from 'react'
import DownloadFilters from '@/components/downloads/DownloadFilters'
import DownloadTable from '@/components/downloads/DownloadTable'
import AddDownloadDialog from '@/components/downloads/AddDownloadDialog'
import { DownloadDetailDrawer } from '@/components/downloads/DownloadDetailDrawer'
import { DownloadHistorySection } from '@/components/downloads/DownloadHistorySection'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import { useDownloads, usePauseAll, useResumeAll, useRemoveDownload } from '@/hooks/use-downloads'
import { useSettings, useUpdateSettings } from '@/hooks/use-settings'
import { useScheduledDownloads, useCancelSchedule } from '@/hooks/use-schedules'
import { errorDetail } from '@/lib/api'
import { MAX_CONCURRENT_DOWNLOADS, MIN_CONCURRENT_DOWNLOADS } from '@/lib/constants'
import { DownloadInfo } from '@/types/downloads'
import { Clock, X, CheckCircle, AlertCircle, Ban, Minus, Plus, History, ListChecks } from 'lucide-react'
import { toast } from 'sonner'

export default function DownloadsPage() {
  const { data: downloads, isLoading } = useDownloads()
  const { data: settings, isLoading: settingsLoading } = useSettings()
  const updateSettingsMutation = useUpdateSettings()
  const pauseAllMutation = usePauseAll()
  const resumeAllMutation = useResumeAll()
  const removeMutation = useRemoveDownload()
  const { confirmAction, confirmDialog } = useConfirmDialog()

  const { data: scheduledDownloads } = useScheduledDownloads()
  const cancelScheduleMutation = useCancelSchedule()

  const [view, setView] = useState<'queue' | 'history'>('queue')
  const [activeTab, setActiveTab] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [inspectGid, setInspectGid] = useState<string | null>(null)

  const allDownloads = downloads || []
  const activeCount = allDownloads.filter((d) => d.status === 'active').length
  const waitingCount = allDownloads.filter((d) => d.status === 'waiting').length
  const queueItems = allDownloads.filter((d) => d.status === 'waiting' || d.status === 'paused')
  const maxConcurrent = settings?.max_concurrent_downloads ?? null
  const hasFreeSlot = maxConcurrent !== null ? activeCount < maxConcurrent : undefined
  const overLimit = maxConcurrent !== null && activeCount > maxConcurrent

  const handleAdjustLimit = (delta: number) => {
    if (maxConcurrent === null || updateSettingsMutation.isPending) return
    const next = Math.min(MAX_CONCURRENT_DOWNLOADS, Math.max(MIN_CONCURRENT_DOWNLOADS, maxConcurrent + delta))
    if (next === maxConcurrent) return

    toast.promise(
      updateSettingsMutation.mutateAsync({ max_concurrent_downloads: next }),
      {
        loading: `Updating max concurrent to ${next}...`,
        success:
          activeCount > next
            ? `Limit set to ${next} (running tasks will finish first)`
            : `Max concurrent downloads set to ${next}`,
        error: (err) => `Failed to update limit: ${errorDetail(err)}`,
      }
    )
  }

  const handleRequestDelete = async (download: DownloadInfo) => {
    const ok = await confirmAction({
      title: 'Remove Download?',
      description: `Remove "${download.name || download.gid}" from the queue?`,
      confirmLabel: 'Remove',
    })
    if (!ok) return
    toast.promise(removeMutation.mutateAsync(download.gid), {
      loading: 'Deleting task...',
      success: 'Task removed',
      error: (err) => errorDetail(err),
    })
  }

  const handleCancelSchedule = (id: number) => {
    toast.promise(cancelScheduleMutation.mutateAsync(id), {
      loading: 'Cancelling schedule...',
      success: 'Schedule cancelled',
      error: (err) => errorDetail(err),
    })
  }

  const filteredDownloads = allDownloads.filter((d) => {
    if (activeTab === 'active' && d.status !== 'active') return false
    if (activeTab === 'waiting' && d.status !== 'waiting') return false
    if (activeTab === 'paused' && d.status !== 'paused') return false
    if (activeTab === 'completed' && d.status !== 'complete') return false
    if (activeTab === 'failed' && d.status !== 'error') return false

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      return Boolean(d.name?.toLowerCase().includes(q) || d.gid.toLowerCase().includes(q))
    }
    return true
  })

  return (
    <div className="space-y-6">
      {confirmDialog}
      <DownloadDetailDrawer
        gid={inspectGid}
        open={Boolean(inspectGid)}
        onOpenChange={(open) => !open && setInspectGid(null)}
      />

      {/* Top Header bar with Add dialog */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white tracking-wide">Downloads Manager</h1>
          <p className="text-xs text-muted-foreground">Monitor, pause, inspect, and review download history.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center bg-muted border border-border rounded-xl p-1 gap-1">
            <button
              type="button"
              onClick={() => setView('queue')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                view === 'queue' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-white'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" /> Queue
            </button>
            <button
              type="button"
              onClick={() => setView('history')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                view === 'history' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5" /> History
            </button>
          </div>
          <div
            className={`flex items-center gap-2.5 px-3 py-1.5 rounded-xl border text-xs ${
              overLimit
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                : 'bg-muted border-border text-foreground'
            }`}
            title={
              overLimit
                ? 'Active downloads exceed the new limit; running tasks will finish before queued items start.'
                : maxConcurrent === null && !settingsLoading
                  ? 'Concurrency limit unavailable while aria2 is unreachable'
                  : 'Concurrent download slots (extra tasks wait in queue)'
            }
          >
            <span className="font-mono font-semibold whitespace-nowrap">
              Active: {activeCount} / {maxConcurrent ?? '—'}
              <span className="mx-1.5 text-muted-foreground">·</span>
              Queued: {waitingCount}
            </span>
            <div className="flex items-center gap-1 border-l border-border pl-2">
              <button
                type="button"
                onClick={() => handleAdjustLimit(-1)}
                disabled={maxConcurrent === null || maxConcurrent <= MIN_CONCURRENT_DOWNLOADS || updateSettingsMutation.isPending}
                aria-label="Decrease max concurrent downloads"
                className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-accent text-muted-foreground hover:text-white disabled:opacity-30 cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleAdjustLimit(1)}
                disabled={maxConcurrent === null || maxConcurrent >= MAX_CONCURRENT_DOWNLOADS || updateSettingsMutation.isPending}
                aria-label="Increase max concurrent downloads"
                className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-accent text-muted-foreground hover:text-white disabled:opacity-30 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <AddDownloadDialog activeCount={activeCount} maxConcurrent={maxConcurrent} />
        </div>
      </div>

      {view === 'history' ? (
        <DownloadHistorySection />
      ) : (
        <>
          <DownloadFilters
            activeTab={activeTab}
            onTabChange={setActiveTab}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onPauseAll={() => pauseAllMutation.mutate()}
            onResumeAll={() => resumeAllMutation.mutate()}
          />

          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-20 bg-card border border-border rounded-2xl">
              <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
              <p className="mt-4 text-muted-foreground text-xs font-semibold">Syncing queue with aria2...</p>
            </div>
          ) : (
            <DownloadTable
              downloads={filteredDownloads}
              queueItems={queueItems}
              hasFreeSlot={hasFreeSlot}
              onInspect={(d) => setInspectGid(d.gid)}
              onRequestDelete={handleRequestDelete}
            />
          )}

          {scheduledDownloads && scheduledDownloads.length > 0 && (
            <div className="space-y-3 pt-6 border-t border-border">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-400" />
                Scheduled Downloads
              </h2>
              <div className="bg-card border border-border rounded-2xl overflow-hidden">
                {scheduledDownloads.map((item) => {
                  let parsedUris: string[] = []
                  try {
                    parsedUris = JSON.parse(item.uris)
                  } catch {
                    parsedUris = []
                  }
                  const isPending = item.status === 'pending'
                  const statusColors = {
                    pending: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
                    dispatched: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
                    failed: 'bg-red-500/10 text-red-400 border-red-500/20',
                    cancelled: 'bg-slate-500/10 text-muted-foreground border-slate-500/20',
                  }
                  const Icon = {
                    pending: Clock,
                    dispatched: CheckCircle,
                    failed: AlertCircle,
                    cancelled: Ban,
                  }[item.status] || Clock

                  return (
                    <div key={item.id} className="flex items-center justify-between p-4 border-b border-border last:border-b-0 hover:bg-muted transition-colors">
                      <div className="flex-1 min-w-0 pr-4">
                        <div className="flex items-center gap-3 mb-1">
                          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider border ${statusColors[item.status as keyof typeof statusColors] || statusColors.pending}`}>
                            <Icon className="w-3 h-3" />
                            {item.status}
                          </span>
                          <span className="text-xs font-semibold text-foreground">
                            {new Date(item.schedule_at).toLocaleString()}
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {item.torrent_b64 ? 'Torrent Upload' : parsedUris.join(', ') || 'No URIs'}
                        </div>
                        {item.error_message && (
                          <div className="text-xs text-red-400 mt-1 truncate">{item.error_message}</div>
                        )}
                      </div>
                      {isPending && (
                        <button
                          onClick={() => handleCancelSchedule(item.id)}
                          disabled={cancelScheduleMutation.isPending}
                          className="p-2 text-muted-foreground hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                          title="Cancel schedule"
                          aria-label="Cancel schedule"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
