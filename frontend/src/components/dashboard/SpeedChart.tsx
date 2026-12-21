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

const DOWNLOAD_COLOR = 'oklch(0.70 0.17 155)'
const UPLOAD_COLOR = 'oklch(0.68 0.20 270)'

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

  const dataPoints = (data?.samples ?? []).map((p) => ({
    time: new Date(p.ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      ...(range === '5m' ? { second: '2-digit' } : {}),
    }),
    download: p.download,
    upload: p.upload,
  }))

  const markers = data?.markers ?? []

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload?.length) return null
    return (
      <div
        className="px-3 py-2 rounded-xl text-xs"
        style={{
          background: 'oklch(0.13 0.020 255 / 0.94)',
          border: '1px solid oklch(0.28 0.04 260 / 0.55)',
          backdropFilter: 'blur(20px)',
          boxShadow: '0 8px 32px oklch(0.04 0.01 255 / 0.65)',
        }}
      >
        <p className="font-bold mb-1.5" style={{ color: 'oklch(0.48 0.04 255)' }}>
          {label}
        </p>
        {payload.map((entry: any) => (
          <p key={entry.dataKey} className="font-mono font-semibold" style={{ color: entry.stroke }}>
            {entry.name === 'download' ? '↓' : '↑'} {formatBytes(entry.value)}/s
          </p>
        ))}
      </div>
    )
  }

  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Activity className="w-4 h-4" style={{ color: 'oklch(0.68 0.20 270)' }} />
            Network Throughput
          </CardTitle>
          <CardDescription>
            <span className="flex items-center gap-4 mt-0.5">
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: DOWNLOAD_COLOR }} />
                <span>Download</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: UPLOAD_COLOR }} />
                <span>Upload</span>
              </span>
            </span>
          </CardDescription>
        </div>
        <div className="flex items-center gap-1 bg-[#111625]/60 border border-[#222533] rounded-lg p-0.5">
          {(['5m', '1h', '24h'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`px-2 py-1 text-[10px] font-bold rounded-md cursor-pointer transition-colors ${
                range === r ? 'bg-primary text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent className="pt-2 space-y-2">
        <div style={{ height: 220 }}>
          {dataPoints.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-2" style={{ color: 'oklch(0.42 0.04 255)' }}>
              <Activity className="w-8 h-8 opacity-30 animate-pulse" />
              <p className="text-xs font-medium">Collecting history samples…</p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dataPoints} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
                <defs>
                  <linearGradient id="gDownload" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={DOWNLOAD_COLOR} stopOpacity={0.30} />
                    <stop offset="100%" stopColor={DOWNLOAD_COLOR} stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gUpload" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={UPLOAD_COLOR} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={UPLOAD_COLOR} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.22 0.03 255 / 0.35)" vertical={false} />
                <XAxis
                  dataKey="time"
                  stroke="oklch(0.35 0.04 255)"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  dy={8}
                  interval="preserveStartEnd"
                  tick={{ fill: 'oklch(0.38 0.04 255)', fontFamily: 'JetBrains Mono, monospace' }}
                />
                <YAxis
                  stroke="oklch(0.35 0.04 255)"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatBytes(v, 0)}
                  tick={{ fill: 'oklch(0.38 0.04 255)', fontFamily: 'JetBrains Mono, monospace' }}
                />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="download" name="download" stroke={DOWNLOAD_COLOR} strokeWidth={2} fill="url(#gDownload)" dot={false} activeDot={{ r: 4, fill: DOWNLOAD_COLOR, strokeWidth: 0 }} />
                <Area type="monotone" dataKey="upload" name="upload" stroke={UPLOAD_COLOR} strokeWidth={2} fill="url(#gUpload)" dot={false} activeDot={{ r: 4, fill: UPLOAD_COLOR, strokeWidth: 0 }} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
        {markers.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {markers.slice(-4).map((m, i) => (
              <span
                key={`${m.ts}-${i}`}
                className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-slate-400"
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
