import { useEffect, useState } from 'react'
import { NavLink } from 'react-router'
import {
  LayoutDashboard,
  Download,
  Shield,
  FolderOpen,
  Terminal,
  Settings,
  ArrowDownToLine,
  Zap,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import { cn, formatSpeed } from '@/lib/utils'
import { useVPNStatus } from '@/hooks/use-vpn'
import { useDownloadStats } from '@/hooks/use-downloads'
import { ROUTES } from '@/lib/constants'

interface SidebarProps {
  className?: string
  onClose?: () => void
  collapsible?: boolean
}

const navItems = [
  { name: 'Dashboard',    to: ROUTES.DASHBOARD, icon: LayoutDashboard },
  { name: 'Downloads',    to: ROUTES.DOWNLOADS, icon: Download },
  { name: 'VPN Manager',  to: ROUTES.VPN,       icon: Shield },
  { name: 'File Browser', to: ROUTES.FILES,     icon: FolderOpen },
  { name: 'Live Logs',    to: ROUTES.LOGS,      icon: Terminal },
  { name: 'Settings',     to: ROUTES.SETTINGS,  icon: Settings },
]

export default function Sidebar({ className, onClose, collapsible = false }: SidebarProps) {
  const { data: vpn } = useVPNStatus()
  const { data: stats } = useDownloadStats({ refetchInterval: 10_000 })
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (!collapsible) return false
    try {
      return localStorage.getItem('sidebar-collapsed') === '1'
    } catch {
      return false
    }
  })
  const [spark, setSpark] = useState<number[]>([])

  useEffect(() => {
    if (!stats) return
    setSpark((prev) => {
      const next = [...prev, stats.download_speed || 0]
      return next.length > 14 ? next.slice(next.length - 14) : next
    })
  }, [stats])

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem('sidebar-collapsed', next ? '1' : '0')
      } catch {
        // ignore storage quota errors
      }
      return next
    })
  }

  const maxSpark = Math.max(1, ...spark)
  const sparkPoints = spark
    .map((v, i) => {
      const x = spark.length > 1 ? (i / (spark.length - 1)) * 100 : 100
      const y = 22 - (v / maxSpark) * 20
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  const activeTotal = (stats?.num_active ?? 0) + (stats?.num_waiting ?? 0)

  return (
    <aside
      className={cn(
        'sidebar-root flex flex-col h-screen text-sidebar-foreground transition-[width] duration-200',
        collapsed ? 'w-[76px]' : 'w-[17rem]',
        className
      )}
    >
      {/* Brand Header */}
      <div className={cn('flex items-center h-[4.5rem] border-b border-sidebar-border', collapsed ? 'justify-center px-2' : 'justify-between px-5')}>
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center justify-center w-10 h-10 rounded-xl shrink-0 bg-primary text-primary-foreground">
            <ArrowDownToLine className="w-5 h-5" />
          </div>
          {!collapsed && (
            <div className="leading-tight min-w-0">
              <p className="text-base font-bold text-foreground tracking-tight truncate">Download</p>
              <p className="text-xs font-mono font-semibold text-muted-foreground tracking-wide">
                gateway
              </p>
            </div>
          )}
        </div>
        {collapsible && !collapsed && (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Collapse sidebar"
            className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
        {!collapsed && (
          <p className="px-3 mb-2 text-xs font-semibold text-muted-foreground select-none">
            Navigation
          </p>
        )}

        {navItems.map(({ name, to, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onClose}
            title={collapsed ? name : undefined}
            className={({ isActive }) =>
              cn('nav-link', isActive ? 'active' : '', collapsed ? 'justify-center px-0' : '')
            }
          >
            {({ isActive }) => (
              <>
                <Icon
                  className={cn(
                    'w-[18px] h-[18px] shrink-0',
                    isActive ? 'nav-icon-active' : 'nav-icon-inactive'
                  )}
                />
                {!collapsed && <span className="flex-1 truncate">{name}</span>}
                {!collapsed && to === ROUTES.DOWNLOADS && activeTotal > 0 && (
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-primary/20 text-primary border border-primary/40">
                    {activeTotal}
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}

        {collapsible && collapsed && (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Expand sidebar"
            className="w-full flex justify-center py-2.5 mt-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}
      </nav>

      {/* Live Speed Ticker + Sparkline */}
      {!collapsed && (
        <div className="px-3 pb-3">
          <div className="rounded-xl border border-border bg-card p-3.5 space-y-2">
            <div className="flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-amber-400" />
              <span className="text-xs font-semibold text-muted-foreground">Live speed</span>
            </div>
            {spark.length > 1 && (
              <svg viewBox="0 0 100 24" className="w-full h-7 overflow-visible" aria-hidden="true">
                <polyline
                  fill="none"
                  stroke="var(--term-green)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={sparkPoints}
                />
              </svg>
            )}
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Down</span>
              <span className="font-bold font-mono tabular-nums text-emerald-400">
                {formatSpeed(stats?.download_speed ?? 0)}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Up</span>
              <span className="font-bold font-mono tabular-nums text-primary">
                {formatSpeed(stats?.upload_speed ?? 0)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* VPN Status Footer */}
      <div className="px-3 pb-5 border-t border-sidebar-border pt-3.5">
        <div
          className={cn(
            'flex items-center rounded-xl border transition-colors',
            collapsed ? 'justify-center p-2.5' : 'gap-3 px-3 py-3',
            vpn?.connected
              ? 'bg-emerald-500/12 border-emerald-500/35'
              : 'bg-rose-500/12 border-rose-500/35'
          )}
          title={vpn?.connected ? 'VPN Connected' : 'VPN Inactive'}
        >
          <div
            className={cn(
              'w-2.5 h-2.5 rounded-full shrink-0',
              vpn?.connected ? 'glow-connected' : 'bg-rose-400'
            )}
          />
          {!collapsed && (
            <>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-foreground truncate">
                  {vpn?.connected ? 'VPN Connected' : 'VPN Inactive'}
                </p>
                <p
                  className={cn(
                    'text-xs font-medium truncate mt-0.5',
                    vpn?.connected ? 'text-emerald-400' : 'text-rose-400'
                  )}
                >
                  {vpn?.connected ? vpn.server_name || vpn.server_id || 'Tunnel Active' : 'Exposed — no tunnel'}
                </p>
              </div>
              <Shield
                className={cn(
                  'w-4 h-4 shrink-0',
                  vpn?.connected ? 'text-emerald-400' : 'text-rose-400'
                )}
              />
            </>
          )}
        </div>
      </div>
    </aside>
  )
}
