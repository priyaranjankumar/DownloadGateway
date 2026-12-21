import { ArrowDownCircle, ArrowUpCircle, Activity, Clock } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { useDownloadStats } from '@/hooks/use-downloads'
import { useSystemStats } from '@/hooks/use-system'
import { formatSpeed, formatUptime } from '@/lib/utils'

export default function SpeedGauge() {
  const { data: stats } = useDownloadStats()
  const { data: sys } = useSystemStats()

  const downloadSpeed = stats?.download_speed ?? 0
  const uploadSpeed   = stats?.upload_speed   ?? 0
  const activeCount   = stats?.num_active      ?? 0
  const uptime        = sys ? formatUptime(sys.uptime ?? 0) : '—'

  return (
    <Card className="overflow-hidden">
      <CardContent className="p-0">
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-border">
          {/* Download */}
          <div className="flex flex-col justify-center p-5 lg:p-6">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="p-2 rounded-lg bg-emerald-500/15 border border-emerald-500/30">
                <ArrowDownCircle className="w-4 h-4 text-emerald-400" />
              </div>
              <span className="text-sm font-semibold text-muted-foreground">Download</span>
            </div>
            <div className="text-2xl lg:text-[1.75rem] font-bold font-mono tabular-nums leading-tight text-emerald-400">
              {formatSpeed(downloadSpeed)}
            </div>
            <div className="mt-1.5 text-xs font-medium text-muted-foreground">
              {activeCount} active task{activeCount !== 1 ? 's' : ''}
            </div>
          </div>

          {/* Upload */}
          <div className="flex flex-col justify-center p-5 lg:p-6">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="p-2 rounded-lg bg-primary/15 border border-primary/30">
                <ArrowUpCircle className="w-4 h-4 text-primary" />
              </div>
              <span className="text-sm font-semibold text-muted-foreground">Upload</span>
            </div>
            <div className="text-2xl lg:text-[1.75rem] font-bold font-mono tabular-nums leading-tight text-primary">
              {formatSpeed(uploadSpeed)}
            </div>
            <div className="mt-1.5 text-xs font-medium text-muted-foreground">
              seeding speed
            </div>
          </div>

          {/* Active Tasks */}
          <div className="flex flex-col justify-center p-5 lg:p-6 bg-muted/40">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/30">
                <Activity className="w-4 h-4 text-amber-400" />
              </div>
              <span className="text-sm font-semibold text-muted-foreground">Active</span>
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums leading-tight text-foreground animate-count-in">
              {activeCount}
            </div>
            <div className="mt-1.5 text-xs font-medium text-muted-foreground">
              {activeCount === 0 ? 'queue empty' : `task${activeCount !== 1 ? 's' : ''} running`}
            </div>
          </div>

          {/* Uptime */}
          <div className="flex flex-col justify-center p-5 lg:p-6 bg-muted/40">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="p-2 rounded-lg bg-sky-500/15 border border-sky-500/30">
                <Clock className="w-4 h-4 text-sky-400" />
              </div>
              <span className="text-sm font-semibold text-muted-foreground">Uptime</span>
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums leading-tight text-foreground animate-count-in">
              {uptime}
            </div>
            <div className="mt-1.5 text-xs font-medium text-muted-foreground">
              since last boot
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
