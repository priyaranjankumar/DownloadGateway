import { useLocation, useNavigate } from 'react-router'
import { Shield, ShieldAlert, ShieldCheck, LogOut, User, Globe, Menu, Cpu, Plus, Search, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useVPNStatus, useCurrentIP, useRefreshIP, useKillSwitch } from '@/hooks/use-vpn'
import { useCurrentUser, useLogout } from '@/hooks/use-auth'
import { useSystemStats } from '@/hooks/use-system'
import { ROUTES } from '@/lib/constants'
import { toast } from 'sonner'

interface HeaderProps {
  onMenuToggle: () => void
  onOpenPalette: () => void
}

const PAGE_TITLES: Record<string, { title: string; subtitle: string }> = {
  [ROUTES.DASHBOARD]: { title: 'Dashboard',    subtitle: 'Overview of your download gateway' },
  [ROUTES.DOWNLOADS]: { title: 'Downloads',    subtitle: 'Manage your download queue & history' },
  [ROUTES.VPN]:       { title: 'VPN Manager',  subtitle: 'WireGuard tunnel control' },
  [ROUTES.FILES]:     { title: 'File Browser', subtitle: 'Browse downloaded files' },
  [ROUTES.LOGS]:      { title: 'Live Logs',    subtitle: 'Real-time system log streams' },
  [ROUTES.SETTINGS]:  { title: 'Settings',     subtitle: 'Configure your gateway' },
}

export default function Header({ onMenuToggle, onOpenPalette }: HeaderProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const { data: vpn } = useVPNStatus()
  const { data: ipInfo } = useCurrentIP()
  const refreshIP = useRefreshIP()
  const { data: killswitch } = useKillSwitch()
  const { data: user } = useCurrentUser()
  const { data: sys } = useSystemStats()
  const logout = useLogout()

  const page = PAGE_TITLES[location.pathname] ?? { title: 'Download Gateway', subtitle: '' }

  const handleCopyIP = async () => {
    if (!ipInfo?.ip) {
      refreshIP.mutate()
      return
    }
    try {
      await navigator.clipboard.writeText(ipInfo.ip)
      toast.success(`Copied IP ${ipInfo.ip}`)
    } catch {
      toast.error('Unable to copy IP')
    }
  }

  return (
    <header className="header-root flex items-center justify-between px-6 lg:px-8 h-[4.5rem] z-30 w-full gap-4">
      {/* Left: Title */}
      <div className="flex items-center gap-4 min-w-0">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Open navigation menu"
          className="md:hidden w-10 h-10 rounded-xl text-muted-foreground hover:text-foreground hover:bg-accent"
          onClick={onMenuToggle}
        >
          <Menu className="w-5 h-5" />
        </Button>

        <div className="hidden md:block min-w-0">
          <h2 className="text-xl font-bold leading-tight text-foreground truncate">
            {page.title}
          </h2>
          <p className="text-sm text-muted-foreground truncate">
            {page.subtitle}
          </p>
        </div>
      </div>

      {/* Right: Quick actions + Status Chips + Profile */}
      <div className="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onOpenPalette}
          title="Command Palette (Ctrl+K)"
          className="hidden sm:flex items-center gap-2 h-10 px-3 rounded-lg text-sm text-muted-foreground hover:text-foreground bg-secondary border border-border cursor-pointer transition-colors"
        >
          <Search className="w-4 h-4" />
          <kbd className="text-xs font-mono">⌘K</kbd>
        </button>

        <button
          type="button"
          onClick={() => navigate(`${ROUTES.DOWNLOADS}?new=1`)}
          title="Add download (n)"
          aria-label="Add download"
          className="flex items-center justify-center w-10 h-10 rounded-lg bg-primary/15 text-primary border border-primary/40 hover:bg-primary/25 cursor-pointer transition-colors"
        >
          <Plus className="w-5 h-5" />
        </button>

        {sys && (
          <div className="hidden lg:flex items-center gap-2 h-10 px-3 rounded-lg text-sm font-medium bg-secondary border border-border text-foreground">
            <Cpu className="w-4 h-4 text-primary" />
            <span className="font-mono tabular-nums">{sys.cpu_percent?.toFixed(0) ?? '—'}%</span>
          </div>
        )}

        {/* Clickable Public IP chip */}
        <div className="hidden sm:flex items-center gap-2 h-10 px-3 rounded-lg text-sm font-medium bg-secondary border border-border text-foreground">
          <Globe className="w-4 h-4 text-muted-foreground shrink-0" />
          <button
            type="button"
            onClick={handleCopyIP}
            title="Click to copy public IP"
            className="font-mono tabular-nums cursor-pointer hover:text-primary transition-colors"
          >
            {ipInfo?.ip ?? '—'}
          </button>
          <button
            type="button"
            onClick={() => refreshIP.mutate()}
            aria-label="Refresh public IP"
            title="Refresh public IP"
            className="text-muted-foreground hover:text-foreground cursor-pointer p-0.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshIP.isPending ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Kill switch badge */}
        {killswitch?.enabled && (
          <button
            type="button"
            onClick={() => navigate(ROUTES.VPN)}
            title="Kill Switch is active"
            className="hidden md:flex items-center gap-1.5 h-10 px-3 rounded-lg text-xs font-bold bg-amber-500/15 border border-amber-500/40 text-amber-400 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            KS
          </button>
        )}

        {/* Clickable VPN Status pill */}
        <button
          type="button"
          onClick={() => navigate(ROUTES.VPN)}
          title="Open VPN Manager"
          className={`flex items-center gap-2 h-10 px-3.5 rounded-lg text-sm font-semibold select-none cursor-pointer border transition-colors ${
            vpn?.connected
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/20'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-400 hover:bg-rose-500/20'
          }`}
        >
          {vpn?.connected ? (
            <>
              <Shield className="w-4 h-4" />
              <span className="hidden sm:inline">Secure</span>
            </>
          ) : (
            <>
              <ShieldAlert className="w-4 h-4" />
              <span className="hidden sm:inline">Exposed</span>
            </>
          )}
        </button>

        {/* User Dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label="Account menu"
                className="w-10 h-10 rounded-lg bg-secondary border border-border text-foreground hover:bg-accent cursor-pointer"
              />
            }
          >
            <span className="text-sm font-bold uppercase text-primary">
              {(user?.username ?? 'A')[0]}
            </span>
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end" className="w-56 glass-popover">
            <DropdownMenuLabel>
              <div className="flex items-center gap-3 py-1">
                <div className="w-9 h-9 rounded-lg flex items-center justify-center text-sm font-bold uppercase shrink-0 bg-primary text-primary-foreground">
                  {(user?.username ?? 'A')[0]}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate">{user?.username ?? 'Administrator'}</p>
                  <p className="text-xs text-muted-foreground">System Admin</p>
                </div>
              </div>
            </DropdownMenuLabel>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              onClick={() => navigate(ROUTES.SETTINGS)}
              className="cursor-pointer text-sm py-2.5 gap-2.5 rounded-lg text-foreground"
            >
              <User className="w-4 h-4" />
              Account Settings
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              onClick={logout}
              className="cursor-pointer text-sm py-2.5 gap-2.5 rounded-lg font-semibold text-rose-400"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
