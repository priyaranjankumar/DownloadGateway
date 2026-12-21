import { Cpu, HardDrive, CpuIcon, Thermometer, Clock, Network } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { useSystemStats } from '@/hooks/use-system'
import { formatBytes, formatUptime } from '@/lib/utils'

interface MetricConfig {
  name: string
  value: string
  sub?: string
  progress: number
  icon: React.ComponentType<{ className?: string }>
  iconBoxClass: string
  progressClass: string
}

function MetricCard({ m }: { m: MetricConfig }) {
  const Icon = m.icon
  const pct = Math.min(m.progress, 100)
  const isWarning = pct > 75
  const isCritical = pct > 90

  return (
    <Card className="overflow-hidden">
      <CardContent className="p-5 lg:p-6">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`p-2.5 rounded-lg border shrink-0 ${m.iconBoxClass}`}>
              <Icon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">{m.name}</p>
              {m.sub && (
                <p className="text-xs font-medium text-muted-foreground mt-0.5">{m.sub}</p>
              )}
            </div>
          </div>

          <div
            className={`text-right text-2xl font-bold font-mono tabular-nums leading-tight shrink-0 ${
              isCritical ? 'text-rose-400' : isWarning ? 'text-amber-400' : 'text-foreground'
            }`}
          >
            {m.value}
          </div>
        </div>

        <div className="space-y-2">
          <Progress value={pct} className={`h-2 ${m.progressClass}`} />
          <div className="flex justify-between items-center text-xs font-medium">
            <span className={isCritical ? 'text-rose-400 font-semibold' : isWarning ? 'text-amber-400 font-semibold' : 'text-muted-foreground'}>
              {isCritical ? '⚠ Critical' : isWarning ? '△ High load' : 'Normal'}
            </span>
            <span className="font-mono font-semibold text-muted-foreground tabular-nums">
              {pct.toFixed(0)}%
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

export default function SystemMetrics() {
  const { data: stats } = useSystemStats()

  const metrics: MetricConfig[] = [
    {
      name: 'CPU Load',
      value: `${(stats?.cpu_percent ?? 0).toFixed(1)}%`,
      sub: `${stats?.cpu_count ?? 1} cores`,
      progress: stats?.cpu_percent ?? 0,
      icon: Cpu,
      iconBoxClass: 'bg-primary/15 border-primary/35 text-primary',
      progressClass: 'progress-brand',
    },
    {
      name: 'RAM Memory',
      value: formatBytes(stats?.ram_used ?? 0, 1),
      sub: `of ${formatBytes(stats?.ram_total ?? 0, 0)}`,
      progress: stats?.ram_percent ?? 0,
      icon: CpuIcon,
      iconBoxClass: 'bg-sky-500/15 border-sky-500/35 text-sky-400',
      progressClass: 'progress-sky',
    },
    {
      name: 'Disk Storage',
      value: formatBytes(stats?.disk_used ?? 0, 1),
      sub: `of ${formatBytes(stats?.disk_total ?? 0, 0)}`,
      progress: stats?.disk_percent ?? 0,
      icon: HardDrive,
      iconBoxClass: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400',
      progressClass: 'progress-green',
    },
  ]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {metrics.map((m) => (
          <MetricCard key={m.name} m={m} />
        ))}
      </div>

      {stats?.disks && stats.disks.length > 1 && (
        <Card>
          <CardContent className="p-5 space-y-3">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-emerald-400" />
              <p className="text-sm font-semibold text-foreground">Configured Mounts</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {stats.disks.map((d) => {
                const pct = Math.min(d.percent, 100)
                return (
                  <div key={d.path} className="space-y-2 bg-muted/60 border border-border rounded-xl p-3.5">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="font-mono font-semibold text-foreground truncate" title={d.path}>
                        {d.path}
                      </span>
                      <span className="font-mono font-semibold text-muted-foreground whitespace-nowrap tabular-nums">
                        {pct.toFixed(0)}%
                      </span>
                    </div>
                    <Progress value={pct} className="h-2 progress-green" />
                    <p className="text-xs font-mono text-muted-foreground tabular-nums">
                      {formatBytes(d.used, 1)} / {formatBytes(d.total, 0)}
                    </p>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-border">
            <div className="flex items-center gap-3.5 px-5 py-4">
              <div className="p-2.5 rounded-lg shrink-0 bg-primary/15 border border-primary/35 text-primary">
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Uptime</p>
                <p className="text-base font-bold font-mono tabular-nums text-foreground mt-0.5">
                  {formatUptime(stats?.uptime ?? 0)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3.5 px-5 py-4">
              <div className="p-2.5 rounded-lg shrink-0 bg-rose-500/15 border border-rose-500/35 text-rose-400">
                <Thermometer className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">CPU Temp</p>
                <p className="text-base font-bold font-mono tabular-nums text-foreground mt-0.5">
                  {stats?.cpu_temp != null ? `${stats.cpu_temp.toFixed(1)}°C` : 'N/A'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3.5 px-5 py-4">
              <div className="p-2.5 rounded-lg shrink-0 bg-amber-500/15 border border-amber-500/35 text-amber-400">
                <Network className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Load Average</p>
                <p className="text-sm font-bold font-mono tabular-nums text-foreground mt-0.5">
                  {stats?.load_avg
                    ? stats.load_avg.map((l: number) => l.toFixed(2)).join(' · ')
                    : '— · — · —'}
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
