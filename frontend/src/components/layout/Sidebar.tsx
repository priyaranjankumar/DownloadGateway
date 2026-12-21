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
  const { data: stats } = useDownloadStats()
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
        'sidebar-root flex flex-col h-screen text-slate-300 transition-[width] duration-200',
        collapsed ? 'w-[72px]' : 'w-64',
        className
      )}
    >
      {/* Brand Header */}
      <div className={cn('flex items-center h-16 border-b border-white/[0.08]', collapsed ? 'justify-center px-2' : 'justify-between px-5')}>
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="relative flex items-center justify-center w-9 h-9 rounded-xl overflow-hidden shrink-0"
            style={{
              background: 'linear-gradient(135deg, oklch(0.56 0.24 270), oklch(0.54 0.22 300))',
              boxShadow: '0 4px 16px oklch(0.55 0.24 270 / 0.40)',
            }}
          >
            <ArrowDownToLine className="w-5 h-5 text-white relative z-10" />
            <div className="absolute inset-0 animate-shimmer" />
          </div>
          {!collapsed && (
            <div className="leading-none min-w-0">
              <p className="text-sm font-extrabold text-white tracking-tight truncate">Download</p>
              <p className="text-[10px] font-semibold text-white/40 uppercase tracking-widest mt-0.5">
                Gateway
              </p>
            </div>
          )}
        </div>
        {collapsible && !collapsed && (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Collapse sidebar"
            className="p-1.5 rounded-lg text-slate-500 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-5 space-y-0.5 overflow-y-auto">
        {!collapsed && (
          <p className="px-3 mb-3 text-[10px] font-bold uppercase tracking-widest text-white/25 select-none">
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
                    'w-[18px] h-[18px] shrink-0 transition-transform duration-200 group-hover:scale-110',
                    isActive ? 'nav-icon-active' : 'nav-icon-inactive'
                  )}
                />
                {!collapsed && <span className="flex-1 truncate">{name}</span>}
                {!collapsed && to === ROUTES.DOWNLOADS && activeTotal > 0 && (
                  <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md bg-primary/20 text-indigo-300 border border-primary/30">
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
            className="w-full flex justify-center py-2.5 mt-2 rounded-lg text-slate-500 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}
      </nav>

      {/* Live Speed Ticker + Sparkline */}
      {!collapsed && (
        <div className="px-4 pb-3">
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-400/70" />
                <span className="text-[10px] font-bold uppercase tracking-widest text-white/30">Live Speed</span>
              </div>
            </div>
            {spark.length > 1 && (
              <svg viewBox="0 0 100 24" className="w-full h-6 overflow-visible" aria-hidden="true">
                <polyline
                  fill="none"
                  stroke="oklch(0.70 0.17 155)"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={sparkPoints}
                />
              </svg>
            )}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-white/40 font-medium">↓ Download</span>
              <span className="text-xs font-bold font-mono tabular-nums" style={{ color: 'oklch(0.70 0.17 155)' }}>
                {formatSpeed(stats?.download_speed ?? 0)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-white/40 font-medium">↑ Upload</span>
              <span className="text-xs font-bold font-mono tabular-nums" style={{ color: 'oklch(0.68 0.20 270)' }}>
                {formatSpeed(stats?.upload_speed ?? 0)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* VPN Status Footer */}
      <div className="px-3 pb-5 border-t border-white/[0.07] pt-4">
        <div
          className={cn(
            'flex items-center rounded-xl border transition-all duration-200',
            collapsed ? 'justify-center p-2.5' : 'gap-3 px-3 py-2.5',
            vpn?.connected
              ? 'bg-emerald-500/[0.08] border-emerald-500/[0.22]'
              : 'bg-rose-500/[0.07] border-rose-500/[0.20]'
          )}
          title={vpn?.connected ? 'VPN Connected' : 'VPN Inactive'}
        >
          <div
            className={cn(
              'w-2.5 h-2.5 rounded-full shrink-0',
              vpn?.connected ? 'glow-connected' : 'bg-rose-500/80'
            )}
          />
          {!collapsed && (
            <>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {vpn?.connected ? 'VPN Connected' : 'VPN Inactive'}
                </p>
                <p
                  className="text-[10px] truncate mt-0.5"
                  style={{
                    color: vpn?.connected ? 'oklch(0.68 0.17 155)' : 'oklch(0.58 0.22 22)',
                  }}
                >
                  {vpn?.connected ? vpn.server_name || vpn.server_id || 'Tunnel Active' : 'Exposed — no tunnel'}
                </p>
              </div>
              <Shield
                className="w-4 h-4 shrink-0"
                style={{
                  color: vpn?.connected ? 'oklch(0.68 0.17 155)' : 'oklch(0.50 0.22 22)',
                }}
              />
            </>
          )}
        </div>
      </div>
    </aside>
  )
}
