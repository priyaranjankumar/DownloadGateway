import { useState } from 'react'
import { Shield, ShieldCheck, ShieldOff, ArrowDownUp, Server, Globe, RefreshCcw } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useVPNStatus, useVPNConnect, useVPNDisconnect, useVPNServers } from '@/hooks/use-vpn'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

export default function VPNStatusCard() {
  const { data: vpn, isLoading: statusLoading, refetch } = useVPNStatus()
  const { data: servers } = useVPNServers()
  const connectMutation    = useVPNConnect()
  const disconnectMutation = useVPNDisconnect()
  const [selectedServer, setSelectedServer] = useState<string>('')

  const isTransitioning = connectMutation.isPending || disconnectMutation.isPending
  const connected = vpn?.connected ?? false

  const handleConnect = async () => {
    const target = selectedServer || servers?.[0]?.id
    if (!target) {
      toast.error('No VPN server configurations found')
      return
    }
    toast.promise(connectMutation.mutateAsync(target), {
      loading: 'Initiating VPN tunnel…',
      success: 'VPN Tunnel established!',
      error:   (err) => `VPN failed: ${err.message}`,
    })
  }

  const handleDisconnect = async () => {
    toast.promise(disconnectMutation.mutateAsync(), {
      loading: 'Tearing down tunnel…',
      success: 'VPN Disconnected',
      error:   (err) => `Disconnect failed: ${err.message}`,
    })
  }

  return (
    <Card className="relative overflow-hidden flex flex-col h-full">
      <CardHeader className="flex flex-row items-center justify-between pb-2 gap-3">
        <div>
          <CardTitle className="flex items-center gap-2.5 text-base">
            <div
              className={cn(
                'p-2 rounded-lg border',
                connected
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                  : 'bg-rose-500/15 border-rose-500/35 text-rose-400'
              )}
            >
              {connected ? <ShieldCheck className="w-4 h-4" /> : <ShieldOff className="w-4 h-4" />}
            </div>
            VPN Gateway
          </CardTitle>
          <CardDescription>WireGuard tunnel</CardDescription>
        </div>

        <div className="flex items-center gap-2">
          <div
            className={cn(
              'px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wide select-none border',
              connected
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                : 'bg-rose-500/15 border-rose-500/35 text-rose-400'
            )}
          >
            {statusLoading ? 'Polling…' : connected ? 'Active' : 'Inactive'}
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh VPN status"
            onClick={() => refetch()}
            className="w-9 h-9 rounded-lg cursor-pointer text-muted-foreground hover:text-foreground"
          >
            <RefreshCcw className="w-4 h-4" />
          </Button>
        </div>
      </CardHeader>

      <CardContent className="flex-1 flex flex-col gap-4 pt-3">
        <div className="grid grid-cols-2 gap-3.5 p-4 rounded-xl bg-muted/60 border border-border">
          <Stat
            label="Location"
            value={connected ? [vpn?.country, vpn?.city].filter(Boolean).join(' – ') || 'Connected' : 'No tunnel'}
            icon={<Globe className="w-3.5 h-3.5" />}
          />
          <Stat
            label="Exit IP"
            value={connected ? vpn?.public_ip ?? 'Fetching…' : 'ISP IP'}
            icon={<Server className="w-3.5 h-3.5" />}
            mono
          />
          <Stat
            label="RX / TX"
            value={connected ? `${vpn?.transfer_rx ?? '0 B'} / ${vpn?.transfer_tx ?? '0 B'}` : '—'}
            icon={<ArrowDownUp className="w-3.5 h-3.5" />}
            mono
          />
          <Stat
            label="Protocol"
            value={vpn?.protocol ?? 'WireGuard'}
            icon={<Shield className="w-3.5 h-3.5" />}
          />
        </div>

        {!connected && servers && servers.length > 0 && (
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-muted-foreground block">
              Select server
            </label>
            <Select value={selectedServer} onValueChange={(v) => setSelectedServer(v || '')}>
              <SelectTrigger className="w-full h-11 rounded-lg text-sm bg-background border-border text-foreground">
                <SelectValue placeholder="Choose server…" />
              </SelectTrigger>
              <SelectContent>
                {servers.map((srv) => (
                  <SelectItem key={srv.id} value={srv.id} className="cursor-pointer text-sm">
                    {srv.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="mt-auto pt-1">
          {connected ? (
            <button
              onClick={handleDisconnect}
              disabled={isTransitioning}
              className="w-full h-11 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer bg-rose-500/15 border border-rose-500/40 text-rose-400 hover:bg-rose-500/25"
            >
              {isTransitioning ? 'Disconnecting…' : 'Disconnect VPN'}
            </button>
          ) : (
            <button
              onClick={handleConnect}
              disabled={isTransitioning || !servers || servers.length === 0}
              className="btn-brand w-full h-11 rounded-lg text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {isTransitioning ? 'Connecting…' : 'Connect VPN'}
            </button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function Stat({
  label,
  value,
  icon,
  mono,
}: {
  label: string
  value: string
  icon?: React.ReactNode
  mono?: boolean
}) {
  return (
    <div className="space-y-1 min-w-0">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <p className={cn('text-sm font-semibold text-foreground truncate', mono && 'font-mono tabular-nums')}>
        {value}
      </p>
    </div>
  )
}
