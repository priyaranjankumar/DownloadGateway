import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { RotateCcw, Trash2, Download as DownloadIcon, Search, BarChart3 } from 'lucide-react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import api, { errorDetail } from '@/lib/api'
import { QUERY_KEYS } from '@/lib/constants'
import { DownloadHistoryItem } from '@/types/downloads'
import { formatBytes } from '@/lib/utils'
import { toast } from 'sonner'

interface Analytics {
  total_bytes: number
  completed_count: number
  failed_count: number
  daily: Array<{ date: string; bytes: number }>
}

export function DownloadHistorySection() {
  const queryClient = useQueryClient()
  const { confirmAction, confirmDialog } = useConfirmDialog()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  const { data: history = [], isLoading } = useQuery<DownloadHistoryItem[]>({
    queryKey: [...QUERY_KEYS.DOWNLOAD_HISTORY, search, statusFilter],
    queryFn: async () => {
      const { data } = await api.get<DownloadHistoryItem[]>('/downloads/history', {
        params: {
          limit: 200,
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
        },
      })
      return data
    },
  })

  const { data: analytics } = useQuery<Analytics>({
    queryKey: ['downloads', 'analytics'],
    queryFn: async () => {
      const { data } = await api.get<Analytics>('/downloads/analytics')
      return data
    },
  })

  const retryMutation = useMutation({
    mutationFn: async (id: number) => api.post(`/downloads/history/${id}/retry`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      toast.success('Re-queued download')
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => api.delete(`/downloads/history/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_HISTORY })
      queryClient.invalidateQueries({ queryKey: ['downloads', 'analytics'] })
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const clearMutation = useMutation({
    mutationFn: async () => api.delete('/downloads/history'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_HISTORY })
      queryClient.invalidateQueries({ queryKey: ['downloads', 'analytics'] })
      toast.success('History cleared')
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const handleExportCsv = () => {
    const header = 'id,gid,name,size,status,completed_at,uri\n'
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const rows = history
      .map((h) => [h.id, h.gid, h.name, h.size, h.status, h.completed_at, h.uri].map(esc).join(','))
      .join('\n')
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'download-history.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      {confirmDialog}

      {/* Analytics summary + bar chart */}
      {analytics && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="grid grid-cols-3 lg:grid-cols-1 gap-3">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-bold uppercase text-muted-foreground">Total Downloaded</p>
                <p className="text-lg font-mono font-bold text-white mt-1">{formatBytes(analytics.total_bytes)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-bold uppercase text-muted-foreground">Completed</p>
                <p className="text-lg font-mono font-bold text-emerald-400 mt-1">{analytics.completed_count}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-bold uppercase text-muted-foreground">Failed</p>
                <p className="text-lg font-mono font-bold text-rose-400 mt-1">{analytics.failed_count}</p>
              </CardContent>
            </Card>
          </div>
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs flex items-center gap-2 text-white">
                <BarChart3 className="w-4 h-4 text-indigo-400" />
                Daily Download Volume (Last 14 Days)
              </CardTitle>
            </CardHeader>
            <CardContent className="h-48">
              {analytics.daily.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                  No completed downloads yet
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.daily}>
                    <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.22 0.03 255 / 0.35)" vertical={false} />
                    <XAxis dataKey="date" fontSize={10} tick={{ fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <YAxis fontSize={10} tick={{ fill: '#64748b' }} tickFormatter={(v) => formatBytes(v, 0)} tickLine={false} axisLine={false} />
                    <Tooltip formatter={(v: number) => formatBytes(v)} />
                    <Bar dataKey="bytes" fill="oklch(0.68 0.17 155)" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Search / filter / actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative max-w-xs w-full">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              placeholder="Search history..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 bg-muted border-border text-xs rounded-xl"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 rounded-xl bg-muted border border-border text-xs text-foreground"
          >
            <option value="">All statuses</option>
            <option value="complete">Completed</option>
            <option value="error">Failed</option>
            <option value="removed">Removed</option>
          </select>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={handleExportCsv} className="text-xs border-border rounded-xl cursor-pointer gap-1.5">
            <DownloadIcon className="w-3.5 h-3.5" /> CSV
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={async () => {
              const ok = await confirmAction({
                title: 'Clear Download History?',
                description: 'This removes all recorded history entries permanently.',
                confirmLabel: 'Clear History',
              })
              if (ok) clearMutation.mutate()
            }}
            className="text-xs border-rose-500/30 text-rose-400 hover:bg-rose-500/10 rounded-xl cursor-pointer gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear
          </Button>
        </div>
      </div>

      {/* History list */}
      <Card className="glass border-border overflow-hidden">
        {isLoading ? (
          <div className="py-12 text-center text-xs text-muted-foreground">Loading history…</div>
        ) : history.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground">No history entries match.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-foreground">
              <thead>
                <tr className="border-b border-border bg-card text-xs uppercase text-muted-foreground font-bold">
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Size</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Completed</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {history.map((item) => (
                  <tr key={item.id} className="hover:bg-muted">
                    <td className="px-4 py-3 max-w-[300px]">
                      <p className="font-medium text-white truncate" title={item.name || ''}>
                        {item.name || item.gid}
                      </p>
                      {item.uri && (
                        <p className="text-xs font-mono text-muted-foreground truncate">{item.uri}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono">{formatBytes(item.size)}</td>
                    <td className="px-4 py-3 uppercase text-xs font-bold">
                      <span className={item.status === 'complete' ? 'text-emerald-400' : item.status === 'error' ? 'text-rose-400' : 'text-muted-foreground'}>
                        {item.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                      {item.completed_at ? new Date(item.completed_at).toLocaleString() : '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1">
                        {item.uri && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Retry download"
                            aria-label="Retry download"
                            onClick={() => retryMutation.mutate(item.id)}
                            className="w-8 h-8 hover:bg-indigo-500/10 text-indigo-400 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          title="Delete history entry"
                          aria-label="Delete history entry"
                          onClick={() => deleteMutation.mutate(item.id)}
                          className="w-8 h-8 hover:bg-rose-500/10 text-rose-400 cursor-pointer"
                        >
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
      </Card>
    </div>
  )
}
