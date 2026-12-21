import { useState } from 'react'
import { useNavigate } from 'react-router'
import { CheckCircle2, Circle, X, Sparkles } from 'lucide-react'
import VPNStatusCard from '@/components/dashboard/VPNStatusCard'
import SpeedGauge from '@/components/dashboard/SpeedGauge'
import SystemMetrics from '@/components/dashboard/SystemMetrics'
import ActiveDownloads from '@/components/dashboard/ActiveDownloads'
import SpeedChart from '@/components/dashboard/SpeedChart'
import { Card, CardContent } from '@/components/ui/card'
import { useVPNServers, useKillSwitch } from '@/hooks/use-vpn'
import { useDownloadHistory, useDownloads } from '@/hooks/use-downloads'
import { ROUTES } from '@/lib/constants'

function OnboardingChecklist({ onDismiss }: { onDismiss: () => void }) {
  const navigate = useNavigate()
  const { data: servers } = useVPNServers()
  const { data: ks } = useKillSwitch()
  const { data: downloads } = useDownloads()
  const { data: history } = useDownloadHistory()

  const hasServer = (servers?.length ?? 0) > 0
  const hasKS = Boolean(ks?.enabled)
  const hasDownload = (downloads?.length ?? 0) > 0 || (history?.length ?? 0) > 0

  if (hasServer && hasKS && hasDownload) return null

  const steps = [
    { done: hasServer, label: 'Upload a WireGuard .conf profile', to: ROUTES.VPN },
    { done: hasKS, label: 'Enable the iptables Kill Switch', to: ROUTES.VPN },
    { done: hasDownload, label: 'Add your first download', to: `${ROUTES.DOWNLOADS}?new=1` },
  ]

  return (
    <Card className="border-primary/30 bg-primary/[0.06]">
      <CardContent className="p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-foreground">
            <Sparkles className="w-4 h-4 text-primary" />
            Quick Setup Checklist
          </div>
          <button
            type="button"
            aria-label="Dismiss checklist"
            onClick={onDismiss}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {steps.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => navigate(s.to)}
              className="flex items-center gap-2.5 text-left px-3.5 py-3 rounded-xl bg-muted/60 border border-border hover:border-primary/60 text-sm cursor-pointer transition-colors"
            >
              {s.done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Circle className="w-4 h-4 text-muted-foreground shrink-0" />
              )}
              <span className={s.done ? 'line-through text-muted-foreground' : 'text-foreground font-medium'}>
                {s.label}
              </span>
            </button>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

export default function DashboardPage() {
  const [onboardingDismissed, setOnboardingDismissed] = useState(() => {
    try {
      return localStorage.getItem('onboarding-dismissed') === '1'
    } catch {
      return false
    }
  })

  const handleDismissOnboarding = () => {
    setOnboardingDismissed(true)
    try {
      localStorage.setItem('onboarding-dismissed', '1')
    } catch {
      // ignore storage quota errors
    }
  }

  return (
    <div className="space-y-6">
      {!onboardingDismissed && <OnboardingChecklist onDismiss={handleDismissOnboarding} />}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 flex flex-col gap-6">
          <SpeedGauge />
          <SpeedChart />
        </div>
        <div className="flex flex-col h-full">
          <VPNStatusCard />
        </div>
      </div>
      <ActiveDownloads />
      <SystemMetrics />
    </div>
  )
}
