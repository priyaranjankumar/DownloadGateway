import { Link } from 'react-router'
import { Download, ArrowRight, Inbox, Loader2 } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { useDownloads } from '@/hooks/use-downloads'
import { formatBytes, formatSpeed } from '@/lib/utils'
import { ROUTES } from '@/lib/constants'

export default function ActiveDownloads() {
  const { data: downloads, isLoading } = useDownloads()

  const activeItems = (downloads ?? [])
    .filter((d) => d.status === 'active' || d.status === 'waiting')
    .slice(0, 5)

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Download className="w-4 h-4 text-primary" />
            Active Tasks
          </CardTitle>
          <CardDescription>Currently executing downloads</CardDescription>
        </div>

        <Link
          to={ROUTES.DOWNLOADS}
          className="flex items-center gap-1.5 h-9 text-sm font-semibold rounded-lg px-3.5 bg-primary/15 text-primary border border-primary/35 hover:bg-primary/25 transition-colors shrink-0"
        >
          View All <ArrowRight className="w-4 h-4" />
        </Link>
      </CardHeader>

      <CardContent className="flex-1 min-h-[200px] flex flex-col justify-center">
        {isLoading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : activeItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center mb-3 bg-muted border border-border">
              <Inbox className="w-6 h-6 text-muted-foreground" />
            </div>
            <p className="text-base font-semibold text-foreground">Queue is empty</p>
            <p className="text-sm mt-1 text-muted-foreground">
              Add a URL or magnet link to get started
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {activeItems.map((d) => {
              const pct = d.total_length > 0
                ? Math.min((d.completed_length / d.total_length) * 100, 100)
                : 0

              return (
                <div
                  key={d.gid}
                  className="p-4 rounded-xl space-y-2.5 bg-muted/60 border border-border"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-foreground truncate flex-1">
                      {d.name || 'Unnamed Download'}
                    </span>
                    {d.status === 'active' && (
                      <span className="text-sm font-bold font-mono tabular-nums shrink-0 text-emerald-400">
                        ↓ {formatSpeed(d.download_speed)}
                      </span>
                    )}
                    {d.status === 'waiting' && (
                      <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-400">
                        Queued
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="h-2 rounded-full overflow-hidden bg-secondary">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${pct}%`,
                          background: d.status === 'active' ? 'var(--term-green)' : 'var(--primary)',
                        }}
                      />
                    </div>
                    <div className="flex justify-between text-xs font-medium font-mono tabular-nums text-muted-foreground">
                      <span>{pct.toFixed(1)}%</span>
                      <span>
                        {formatBytes(d.completed_length)} / {formatBytes(d.total_length)}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
