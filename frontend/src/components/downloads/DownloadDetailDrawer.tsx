import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { SpeedLimitInput } from './SpeedLimitInput'
import { redactHeaderLine } from '@/lib/download-options'
import { DownloadOptions } from '@/types/downloads'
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
  options: DownloadOptions
}

function parseAria2SpeedBytes(raw: string | string[] | undefined): number {
  if (!raw || Array.isArray(raw)) return 0
  const trimmed = raw.trim().toUpperCase()
  if (!trimmed || trimmed === '0') return 0
  const match = /^(\d+)([KM])?$/.exec(trimmed)
  if (!match) return 0
  const num = parseInt(match[1], 10)
  if (match[2] === 'M') return num * 1024 * 1024
  if (match[2] === 'K') return num * 1024
  return num
}

function formatHeaderList(raw: string | string[] | undefined): string[] {
  if (!raw) return []
  const items = Array.isArray(raw) ? raw : raw.split(/\r?\n/)
  return items
    .map((line) => line.trim())
    .filter(Boolean)
    .map(redactHeaderLine)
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
  const [filesDirty, setFilesDirty] = useState(false)
  const [downloadLimitBytes, setDownloadLimitBytes] = useState(0)
  const [uploadLimitBytes, setUploadLimitBytes] = useState(0)
  const [limitsDirty, setLimitsDirty] = useState(false)

  const { data, isLoading } = useQuery<DetailResponse>({
    queryKey: ['downloads', 'detail', gid],
    queryFn: async () => {
      const { data: res } = await api.get<DetailResponse>(`/downloads/${gid}/detail`)
      return res
    },
    enabled: Boolean(open && gid),
    refetchInterval: open ? 3000 : false,
  })

  // Reset dirty flags when switching tasks or closing the drawer
  useEffect(() => {
    setLimitsDirty(false)
    setFilesDirty(false)
  }, [gid, open])

  useEffect(() => {
    if (!data || filesDirty) return
    const next = new Set<string>()
    for (const f of data.files) {
      if (f.selected === 'true') next.add(f.index)
    }
    setSelectedIndexes(next)
  }, [data, filesDirty])

  useEffect(() => {
    if (!data || limitsDirty) return
    setDownloadLimitBytes(parseAria2SpeedBytes(data.options?.['max-download-limit']))
    setUploadLimitBytes(parseAria2SpeedBytes(data.options?.['max-upload-limit']))
  }, [data, limitsDirty])

  const updateOpts = useMutation({
    mutationFn: async (options: Record<string, string>) => {
      await api.post(`/downloads/${gid}/options`, { options })
    },
    onSuccess: (_res, variables) => {
      if ('max-download-limit' in variables || 'max-upload-limit' in variables) {
        setLimitsDirty(false)
      }
      if ('select-file' in variables) {
        setFilesDirty(false)
      }
      queryClient.invalidateQueries({ queryKey: ['downloads', 'detail', gid] })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      toast.success('Download options updated')
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const info = data?.status
  const pct =
    info && info.total_length > 0 ? (info.completed_length / info.total_length) * 100 : 0

  const optOut = typeof data?.options?.out === 'string' ? data.options.out : ''
  const optChecksum = typeof data?.options?.checksum === 'string' ? data.options.checksum : ''
  const optSplit = typeof data?.options?.split === 'string' ? data.options.split : ''
  const optMaxConn =
    typeof data?.options?.['max-connection-per-server'] === 'string'
      ? data.options['max-connection-per-server']
      : ''
  const optHeaders = formatHeaderList(data?.options?.header)
  const hasCreationOptions = Boolean(
    optOut || optChecksum || optSplit || optMaxConn || optHeaders.length > 0
  )

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="glass border-l border-border w-full sm:max-w-lg overflow-y-auto text-foreground p-6">
        <SheetHeader className="pb-4 border-b border-border">
          <SheetTitle className="text-white font-bold text-base truncate pr-6">
            {info?.name || gid || 'Download Details'}
          </SheetTitle>
          <SheetDescription className="text-xs font-mono text-muted-foreground">
            GID: {gid}
          </SheetDescription>
        </SheetHeader>

        {isLoading || !info ? (
          <div className="py-12 text-center text-xs text-muted-foreground">Loading details…</div>
        ) : (
          <div className="space-y-5 pt-4 text-xs">
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-mono">
                <span className="uppercase font-bold text-indigo-300">{info.status}</span>
                <span>{pct.toFixed(1)}% ({formatBytes(info.completed_length)} / {formatBytes(info.total_length)})</span>
              </div>
              <Progress value={pct} className="h-1.5" />
              <div className="flex justify-between text-xs text-muted-foreground font-mono">
                <span>↓ {formatSpeed(info.download_speed)}</span>
                <span>↑ {formatSpeed(info.upload_speed)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 bg-muted border border-border rounded-xl p-3">
              <div>
                <span className="text-xs uppercase text-muted-foreground font-bold block">Directory</span>
                <span className="font-mono text-foreground break-all">{info.dir || '—'}</span>
              </div>
              {info.uri && (
                <div>
                  <span className="text-xs uppercase text-muted-foreground font-bold block">Source URI</span>
                  <span className="font-mono text-foreground break-all">{info.uri}</span>
                </div>
              )}
              {info.info_hash && (
                <div>
                  <span className="text-xs uppercase text-muted-foreground font-bold block">Info Hash</span>
                  <span className="font-mono text-foreground break-all">{info.info_hash}</span>
                </div>
              )}
              {info.error_message && (
                <div className="text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2">
                  Error {info.error_code}: {info.error_message}
                </div>
              )}
            </div>

            {/* Per-download speed limits */}
            <div className="space-y-3 bg-muted/40 border border-border rounded-xl p-3">
              <h4 className="text-xs uppercase text-muted-foreground font-bold">
                Per-Task Speed Limits
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SpeedLimitInput
                  id="detail-max-dl-limit"
                  label="Download Limit"
                  valueBytes={downloadLimitBytes}
                  onChangeBytes={(bytes) => {
                    setLimitsDirty(true)
                    setDownloadLimitBytes(bytes)
                  }}
                  emptyMeansUnlimited
                  placeholder="Unlimited"
                  labelClassName="text-xs font-semibold text-foreground block"
                  defaultUnit="KB"
                />
                <SpeedLimitInput
                  id="detail-max-ul-limit"
                  label="Upload Limit"
                  valueBytes={uploadLimitBytes}
                  onChangeBytes={(bytes) => {
                    setLimitsDirty(true)
                    setUploadLimitBytes(bytes)
                  }}
                  emptyMeansUnlimited
                  placeholder="Unlimited"
                  labelClassName="text-xs font-semibold text-foreground block"
                  defaultUnit="KB"
                />
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  disabled={updateOpts.isPending}
                  onClick={() => {
                    updateOpts.mutate({
                      'max-download-limit': String(Math.max(0, downloadLimitBytes)),
                      'max-upload-limit': String(Math.max(0, uploadLimitBytes)),
                    })
                  }}
                  className="bg-primary text-primary-foreground text-xs rounded-xl cursor-pointer"
                >
                  Apply Limits
                </Button>
              </div>
            </div>

            {/* Read-only creation options */}
            {hasCreationOptions && (
              <div className="space-y-2 bg-muted/40 border border-border rounded-xl p-3">
                <h4 className="text-xs uppercase text-muted-foreground font-bold">
                  Task Options (Read-Only)
                </h4>
                <div className="grid grid-cols-1 gap-2">
                  {optOut && (
                    <div>
                      <span className="text-[11px] uppercase text-muted-foreground font-bold block">Custom Filename</span>
                      <span className="font-mono text-foreground break-all">{optOut}</span>
                    </div>
                  )}
                  {optChecksum && (
                    <div>
                      <span className="text-[11px] uppercase text-muted-foreground font-bold block">Checksum</span>
                      <span className="font-mono text-foreground break-all">{optChecksum}</span>
                    </div>
                  )}
                  {(optSplit || optMaxConn) && (
                    <div className="flex flex-wrap gap-4">
                      {optSplit && (
                        <div>
                          <span className="text-[11px] uppercase text-muted-foreground font-bold block">Splits</span>
                          <span className="font-mono text-foreground">{optSplit}</span>
                        </div>
                      )}
                      {optMaxConn && (
                        <div>
                          <span className="text-[11px] uppercase text-muted-foreground font-bold block">Connections / Server</span>
                          <span className="font-mono text-foreground">{optMaxConn}</span>
                        </div>
                      )}
                    </div>
                  )}
                  {optHeaders.length > 0 && (
                    <div>
                      <span className="text-[11px] uppercase text-muted-foreground font-bold block">Custom Headers</span>
                      <ul className="mt-1 space-y-0.5 font-mono text-foreground break-all">
                        {optHeaders.map((line, i) => (
                          <li key={`${i}-${line}`}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Files (with selective BT download) */}
            {data.files.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs uppercase text-muted-foreground font-bold">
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
                      className="h-9 px-3 text-sm bg-primary/20 text-indigo-300 border border-primary/30 cursor-pointer"
                    >
                      Save File Selection
                    </Button>
                  )}
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-border border border-border rounded-xl">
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
                            className="size-4 accent-[var(--primary)] cursor-pointer"
                            onChange={() => {
                              setFilesDirty(true)
                              setSelectedIndexes((prev) => {
                                const next = new Set(prev)
                                if (next.has(f.index)) next.delete(f.index)
                                else next.add(f.index)
                                return next
                              })
                            }}
                          />
                        )}
                        <span className="flex-1 truncate font-mono text-xs" title={f.path}>
                          {f.path.split('/').pop() || f.path}
                        </span>
                        <span className="text-xs font-mono text-muted-foreground shrink-0">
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
                <h4 className="text-xs uppercase text-muted-foreground font-bold">
                  Peers ({data.peers.length})
                </h4>
                {data.peers.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No connected peers.</p>
                ) : (
                  <div className="max-h-40 overflow-y-auto divide-y divide-border border border-border rounded-xl text-xs font-mono">
                    {data.peers.map((p, i) => (
                      <div key={`${p.ip}:${p.port}-${i}`} className="flex justify-between px-3 py-1.5">
                        <span className="text-foreground">{p.ip}:{p.port}</span>
                        <span className="text-muted-foreground">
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
