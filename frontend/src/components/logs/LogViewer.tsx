import { useEffect, useState, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Terminal, RefreshCw, Scroll, Shield, AppWindow, Radio } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import api, { errorDetail } from '@/lib/api'
import { toast } from 'sonner'

export default function LogViewer() {
  const [source, setSource] = useState('aria2')
  const [live, setLive] = useState(false)
  const [liveLines, setLiveLines] = useState<string[]>([])
  const [filterText, setFilterText] = useState('')
  const logContainerRef = useRef<HTMLDivElement>(null)

  const { data: logs = [], isLoading, isFetching, refetch } = useQuery<string[]>({
    queryKey: ['logs', source],
    queryFn: async () => {
      try {
        const { data } = await api.get<string[]>(`/logs/${source}`, { params: { lines: 150 } })
        return data
      } catch (err) {
        toast.error(`Failed to fetch logs: ${errorDetail(err)}`)
        throw err
      }
    },
  })

  useEffect(() => {
    setLiveLines([])
    if (!live) return
    const token = localStorage.getItem('token')
    if (!token) return
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/logs/${source}?token=${encodeURIComponent(token)}`)
    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { line?: string }
        if (payload.line) {
          setLiveLines((prev) => [...prev, payload.line!].slice(-400))
        }
      } catch {
        // ignore malformed log frame
      }
    }
    return () => {
      ws.close()
    }
  }, [live, source])

  const combinedLines = live ? [...logs, ...liveLines].slice(-500) : logs
  const filteredLines = filterText.trim()
    ? combinedLines.filter((l) => l.toLowerCase().includes(filterText.trim().toLowerCase()))
    : combinedLines

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight
    }
  }, [filteredLines.length])

  const sources = [
    { id: 'aria2', label: 'aria2', icon: Scroll },
    { id: 'backend', label: 'Backend', icon: AppWindow },
    { id: 'wireguard', label: 'WireGuard', icon: Shield },
    { id: 'system', label: 'System', icon: Terminal },
  ]

  return (
    <Card className="glass border-[#222533] flex flex-col h-full">
      <CardHeader className="pb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle className="text-white font-bold text-base flex items-center gap-2">
            <Terminal className="w-5 h-5 text-indigo-400" />
            Live Logs
          </CardTitle>
          <CardDescription className="text-xs text-slate-500">
            Inspect historical tails or stream live over WebSocket.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLive((v) => !v)}
            className={`text-xs rounded-xl gap-1.5 cursor-pointer ${
              live ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-[#222533] text-slate-300'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${live ? 'animate-pulse' : ''}`} />
            {live ? 'Live On' : 'Live Tail'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="border-[#222533] text-slate-300 text-xs rounded-xl gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 flex-1 flex flex-col">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          <Tabs value={source} onValueChange={setSource} className="w-full sm:w-auto">
            <TabsList className="bg-[#111625]/60 border border-[#222533] rounded-xl p-1 h-auto">
              {sources.map(({ id, label, icon: Icon }) => (
                <TabsTrigger
                  key={id}
                  value={id}
                  className="rounded-lg py-2 px-3 text-xs font-semibold data-active:bg-[#4f46e5] data-active:text-white focus:outline-none flex items-center justify-center gap-1.5"
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Input
            placeholder="Filter log lines..."
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            className="bg-[#111625]/60 border-[#222533] text-xs rounded-xl sm:max-w-xs"
          />
        </div>

        <div
          ref={logContainerRef}
          className="flex-1 min-h-[420px] max-h-[60vh] overflow-y-auto rounded-2xl bg-[#0a0e1a] border border-[#222533]/60 p-4 font-mono text-[11px] leading-relaxed text-slate-300 space-y-0.5"
        >
          {isLoading ? (
            <p className="text-slate-500">Loading log lines...</p>
          ) : filteredLines.length === 0 ? (
            <p className="text-slate-500">No log lines matched.</p>
          ) : (
            filteredLines.map((line, i) => (
              <div key={i} className="whitespace-pre-wrap break-words hover:bg-white/[0.03] px-1 rounded">
                {line}
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  )
}
