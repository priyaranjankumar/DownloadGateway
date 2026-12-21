import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Activity } from 'lucide-react'
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts'
import api from '@/lib/api'
import { formatBytes } from '@/lib/utils'

interface HistoryResponse {
  range: '5m' | '1h' | '24h'
  samples: Array<{ ts: string; download: number; upload: number; cpu: number; ram: number }>
  markers: Array<{ ts: string; kind: string; label: string }>
}

export default function SpeedChart() {
  const [range, setRange] = useState<'5m' | '1h' | '24h'>('5m')
  const { data } = useQuery<HistoryResponse>({
    queryKey: ['system', 'history', range],
    queryFn: async () => {
      const { data: res } = await api.get<HistoryResponse>('/system/history', { params: { range } })
      return res
    },
    refetchInterval: 5000,
  })

  const dataPoints = (data?.samples ?? []).map((p) => {
    const dt = new Date(p.ts)
    const time = dt.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      ...(range === '5m' ? { second: '2-digit' } : {}),
      hour12: false,
    })
    const tooltipTime =
      range === '24h'
        ? dt.toLocaleString('en-GB', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })
        : dt.toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          })
    return {
      time,
      tooltipTime,
      download: p.download,
      upload: p.upload,
    }
  })

  const markers = data?.markers ?? []

  const CustomTooltip = ({ active, payload }: any) => {
    if (!active || !payload?.length) return null
    const tipLabel = payload[0]?.payload?.tooltipTime ?? ''
    return (
      <div className="px-3.5 py-2.5 rounded-xl text-sm bg-popover border border-border shadow-lg">
        <p className="font-semibold mb-1.5 text-muted-foreground font-mono text-xs tabular-nums">
          {tipLabel}
        </p>
        {payload.map((entry: any) => (
          <p key={entry.dataKey} className="font-mono font-bold tabular-nums" style={{ color: entry.stroke }}>
            {entry.name === 'download' ? '↓' : '↑'} {formatBytes(entry.value)}/s
          </p>
        ))}
      </div>
    )
  }

  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="w-4 h-4 text-primary" />
            Network Throughput
          </CardTitle>
          <CardDescription>
            <span className="flex items-center gap-4 mt-1">
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-400" />
                <span>Download</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-primary" />
                <span>Upload</span>
              </span>
            </span>
          </CardDescription>
        </div>
        <div className="flex items-center gap-1 bg-muted border border-border rounded-lg p-1">
          {(['5m', '1h', '24h'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`h-8 px-3 text-xs font-mono font-bold rounded-md cursor-pointer transition-colors ${
                range === r
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent className="pt-2 space-y-3">
        <div style={{ height: 240 }}>
          {dataPoints.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground">
              <Activity className="w-8 h-8 opacity-50 animate-pulse" />
              <p className="text-sm font-medium">Collecting history samples…</p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dataPoints} margin={{ top: 8, right: 12, left: -8, bottom: 4 }}>
                <defs>
                  <linearGradient id="gDownload" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--term-green)" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="var(--term-green)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gUpload" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.24} />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="time"
                  stroke="var(--muted-foreground)"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  dy={8}
                  minTickGap={36}
                  padding={{ left: 10, right: 10 }}
                  tick={{ fill: 'var(--muted-foreground)', fontFamily: 'JetBrains Mono, monospace' }}
                />
                <YAxis
                  stroke="var(--muted-foreground)"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatBytes(v, 0)}
                  tick={{ fill: 'var(--muted-foreground)', fontFamily: 'JetBrains Mono, monospace' }}
                />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="download" name="download" stroke="var(--term-green)" strokeWidth={2} fill="url(#gDownload)" dot={false} activeDot={{ r: 4, fill: 'var(--term-green)', strokeWidth: 0 }} />
                <Area type="monotone" dataKey="upload" name="upload" stroke="var(--primary)" strokeWidth={2} fill="url(#gUpload)" dot={false} activeDot={{ r: 4, fill: 'var(--primary)', strokeWidth: 0 }} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
        {markers.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {markers.slice(-4).map((m, i) => (
              <span
                key={`${m.ts}-${i}`}
                className="text-xs font-mono px-2.5 py-1 rounded-full bg-muted border border-border text-muted-foreground"
              >
                {m.kind === 'vpn_switch' ? '🛡' : '✓'} {m.label}
              </span>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
