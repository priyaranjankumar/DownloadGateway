import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import api, { errorDetail } from '@/lib/api'
import { QUERY_KEYS } from '@/lib/constants'
import { formatBytes, formatSpeed } from '@/lib/utils'
import { toast } from 'sonner'

interface DetailResponse {
  status: {
    gid: string
    status: string
    name: string | null
    total_length: number
    completed_length: number
    download_speed: number
    upload_speed: number
    dir: string | null
    error_code: string | null
    error_message: string | null
    info_hash: string | null
    is_torrent: boolean
    uri?: string | null
  }
  files: Array<{
    index: string
    path: string
    length: string
    completedLength: string
    selected: string
  }>
  peers: Array<{
    ip: string
    port: string
    downloadSpeed: string
    uploadSpeed: string
  }>
  options: Record<string, string>
}

export function DownloadDetailDrawer({
  gid,
  open,
  onOpenChange,
}: {
  gid: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const [selectedIndexes, setSelectedIndexes] = useState<Set<string>>(new Set())
  const [speedLimitKB, setSpeedLimitKB] = useState('')

  const { data, isLoading } = useQuery<DetailResponse>({
    queryKey: ['downloads', 'detail', gid],
    queryFn: async () => {
      const { data: res } = await api.get<DetailResponse>(`/downloads/${gid}/detail`)
      return res
    },
    enabled: Boolean(open && gid),
    refetchInterval: open ? 3000 : false,
  })

  useEffect(() => {
    if (!data) return
    const next = new Set<string>()
    for (const f of data.files) {
      if (f.selected === 'true') next.add(f.index)
    }
    setSelectedIndexes(next)
    const rawLimit = parseInt(data.options?.['max-download-limit'] || '0', 10)
    setSpeedLimitKB(rawLimit > 0 ? String(Math.round(rawLimit / 1024)) : '')
  }, [data?.status.gid])

  const updateOpts = useMutation({
    mutationFn: async (options: Record<string, string>) => {
      await api.post(`/downloads/${gid}/options`, { options })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['downloads', 'detail', gid] })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      toast.success('Download options updated')
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const info = data?.status
  const pct =
    info && info.total_length > 0 ? (info.completed_length / info.total_length) * 100 : 0

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="glass border-l border-[#222533] w-full sm:max-w-lg overflow-y-auto text-slate-200 p-6">
        <SheetHeader className="pb-4 border-b border-[#222533]/60">
          <SheetTitle className="text-white font-bold text-base truncate pr-6">
            {info?.name || gid || 'Download Details'}
          </SheetTitle>
          <SheetDescription className="text-xs font-mono text-slate-500">
            GID: {gid}
          </SheetDescription>
        </SheetHeader>

        {isLoading || !info ? (
          <div className="py-12 text-center text-xs text-slate-500">Loading details…</div>
        ) : (
          <div className="space-y-5 pt-4 text-xs">
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] font-mono">
                <span className="uppercase font-bold text-indigo-300">{info.status}</span>
                <span>{pct.toFixed(1)}% ({formatBytes(info.completed_length)} / {formatBytes(info.total_length)})</span>
              </div>
              <Progress value={pct} className="h-1.5" />
              <div className="flex justify-between text-[11px] text-slate-400 font-mono">
                <span>↓ {formatSpeed(info.download_speed)}</span>
                <span>↑ {formatSpeed(info.upload_speed)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 bg-[#111625]/50 border border-[#222533]/50 rounded-xl p-3">
              <div>
                <span className="text-[10px] uppercase text-slate-500 font-bold block">Directory</span>
                <span className="font-mono text-slate-300 break-all">{info.dir || '—'}</span>
              </div>
              {info.uri && (
                <div>
                  <span className="text-[10px] uppercase text-slate-500 font-bold block">Source URI</span>
                  <span className="font-mono text-slate-300 break-all">{info.uri}</span>
                </div>
              )}
              {info.info_hash && (
                <div>
                  <span className="text-[10px] uppercase text-slate-500 font-bold block">Info Hash</span>
                  <span className="font-mono text-slate-300 break-all">{info.info_hash}</span>
                </div>
              )}
              {info.error_message && (
                <div className="text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2">
                  Error {info.error_code}: {info.error_message}
                </div>
              )}
            </div>

            {/* Per-download speed limit */}
            <div className="space-y-2">
              <label className="text-[10px] uppercase text-slate-500 font-bold block">
                Per-Task Download Limit (KB/s, empty = unlimited)
              </label>
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={0}
                  value={speedLimitKB}
                  onChange={(e) => setSpeedLimitKB(e.target.value)}
                  placeholder="Unlimited"
                  className="bg-[#111625]/60 border-[#222533] text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={updateOpts.isPending}
                  onClick={() => {
                    const bytes = speedLimitKB.trim() ? Math.max(0, Number(speedLimitKB)) * 1024 : 0
                    updateOpts.mutate({ 'max-download-limit': String(bytes) })
                  }}
                  className="bg-primary text-white text-xs cursor-pointer"
                >
                  Apply
                </Button>
              </div>
            </div>

            {/* Files (with selective BT download) */}
            {data.files.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-[10px] uppercase text-slate-500 font-bold">
                    Files ({data.files.length})
                  </h4>
                  {info.is_torrent && data.files.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={selectedIndexes.size === 0 || updateOpts.isPending}
                      onClick={() =>
                        updateOpts.mutate({
                          'select-file': Array.from(selectedIndexes).sort((a, b) => Number(a) - Number(b)).join(','),
                        })
                      }
                      className="h-7 text-[11px] bg-primary/20 text-indigo-300 border border-primary/30 cursor-pointer"
                    >
                      Save File Selection
                    </Button>
                  )}
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-[#222533]/40 border border-[#222533]/50 rounded-xl">
                  {data.files.map((f) => {
                    const checked = selectedIndexes.has(f.index)
                    const fileLen = parseInt(f.length || '0', 10)
                    return (
                      <label
                        key={f.index}
                        className="flex items-center gap-2.5 px-3 py-2 hover:bg-white/[0.02] cursor-pointer"
                      >
                        {info.is_torrent && data.files.length > 1 && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedIndexes((prev) => {
                                const next = new Set(prev)
                                if (next.has(f.index)) next.delete(f.index)
                                else next.add(f.index)
                                return next
                              })
                            }}
                          />
                        )}
                        <span className="flex-1 truncate font-mono text-[11px]" title={f.path}>
                          {f.path.split('/').pop() || f.path}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 shrink-0">
                          {formatBytes(fileLen)}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Peers */}
            {info.is_torrent && (
              <div className="space-y-2">
                <h4 className="text-[10px] uppercase text-slate-500 font-bold">
                  Peers ({data.peers.length})
                </h4>
                {data.peers.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No connected peers.</p>
                ) : (
                  <div className="max-h-40 overflow-y-auto divide-y divide-[#222533]/40 border border-[#222533]/50 rounded-xl text-[11px] font-mono">
                    {data.peers.map((p, i) => (
                      <div key={`${p.ip}:${p.port}-${i}`} className="flex justify-between px-3 py-1.5">
                        <span className="text-slate-300">{p.ip}:{p.port}</span>
                        <span className="text-slate-400">
                          ↓ {formatSpeed(parseInt(p.downloadSpeed || '0', 10))} · ↑ {formatSpeed(parseInt(p.uploadSpeed || '0', 10))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
