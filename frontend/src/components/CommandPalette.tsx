import { useEffect, useState, useMemo } from 'react'
import { useNavigate } from 'react-router'
import {
  LayoutDashboard,
  Download,
  Shield,
  FolderOpen,
  Terminal,
  Settings,
  Pause,
  Play,
  Plus,
  Search,
  ShieldAlert,
  Keyboard,
} from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ROUTES } from '@/lib/constants'
import { usePauseAll, useResumeAll, useAddDownload } from '@/hooks/use-downloads'
import { useVPNServers, useVPNConnect, useKillSwitch, useEnableKillSwitch, useDisableKillSwitch } from '@/hooks/use-vpn'
import { errorDetail } from '@/lib/api'
import { toast } from 'sonner'

interface CommandItem {
  id: string
  label: string
  group: string
  icon: React.ComponentType<{ className?: string }>
  action: () => void
}

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const pauseAll = usePauseAll()
  const resumeAll = useResumeAll()
  const addDownload = useAddDownload()
  const { data: servers } = useVPNServers()
  const connectVPN = useVPNConnect()
  const { data: killswitch } = useKillSwitch()
  const enableKS = useEnableKillSwitch()
  const disableKS = useDisableKillSwitch()

  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  const trimmed = query.trim()
  const isUrl = /^(https?:\/\/|ftp:\/\/|magnet:\?)/i.test(trimmed)

  const commands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      { id: 'nav-dash', label: 'Go to Dashboard', group: 'Navigation', icon: LayoutDashboard, action: () => navigate(ROUTES.DASHBOARD) },
      { id: 'nav-dl', label: 'Go to Downloads', group: 'Navigation', icon: Download, action: () => navigate(ROUTES.DOWNLOADS) },
      { id: 'nav-vpn', label: 'Go to VPN Manager', group: 'Navigation', icon: Shield, action: () => navigate(ROUTES.VPN) },
      { id: 'nav-files', label: 'Go to File Browser', group: 'Navigation', icon: FolderOpen, action: () => navigate(ROUTES.FILES) },
      { id: 'nav-logs', label: 'Go to Live Logs', group: 'Navigation', icon: Terminal, action: () => navigate(ROUTES.LOGS) },
      { id: 'nav-settings', label: 'Go to Settings', group: 'Navigation', icon: Settings, action: () => navigate(ROUTES.SETTINGS) },
      { id: 'act-add', label: 'Add New Download', group: 'Actions', icon: Plus, action: () => navigate(`${ROUTES.DOWNLOADS}?new=1`) },
      {
        id: 'act-pause',
        label: 'Pause All Downloads',
        group: 'Actions',
        icon: Pause,
        action: () => {
          toast.promise(pauseAll.mutateAsync(), {
            loading: 'Pausing all...',
            success: 'All downloads paused',
            error: (e) => errorDetail(e),
          })
        },
      },
      {
        id: 'act-resume',
        label: 'Resume All Downloads',
        group: 'Actions',
        icon: Play,
        action: () => {
          toast.promise(resumeAll.mutateAsync(), {
            loading: 'Resuming all...',
            success: 'All downloads resumed',
            error: (e) => errorDetail(e),
          })
        },
      },
      {
        id: 'act-ks',
        label: killswitch?.enabled ? 'Disable Kill Switch' : 'Enable Kill Switch',
        group: 'VPN',
        icon: ShieldAlert,
        action: () => {
          const fn = killswitch?.enabled ? disableKS.mutateAsync() : enableKS.mutateAsync()
          toast.promise(fn, {
            loading: 'Updating kill switch...',
            success: killswitch?.enabled ? 'Kill switch disabled' : 'Kill switch enabled',
            error: (e) => errorDetail(e),
          })
        },
      },
    ]

    for (const srv of servers ?? []) {
      items.push({
        id: `vpn-${srv.id}`,
        label: `Connect VPN: ${srv.name}`,
        group: 'VPN Servers',
        icon: Shield,
        action: () => {
          toast.promise(connectVPN.mutateAsync(srv.id), {
            loading: `Connecting to ${srv.name}...`,
            success: `Connected to ${srv.name}`,
            error: (e) => errorDetail(e),
          })
        },
      })
    }

    if (isUrl) {
      items.unshift({
        id: 'quick-queue-url',
        label: `Queue download: ${trimmed.slice(0, 64)}`,
        group: 'Quick Action',
        icon: Plus,
        action: () => {
          toast.promise(addDownload.mutateAsync({ uris: [trimmed] }), {
            loading: 'Queueing download...',
            success: 'Download queued!',
            error: (e) => errorDetail(e),
          })
        },
      })
    }
    return items
  }, [navigate, pauseAll, resumeAll, addDownload, servers, connectVPN, killswitch, enableKS, disableKS, isUrl, trimmed])

  const filtered = useMemo(() => {
    if (!trimmed) return commands
    const q = trimmed.toLowerCase()
    return commands.filter(
      (c) =>
        c.id === 'quick-queue-url' ||
        c.label.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q)
    )
  }, [commands, trimmed])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass border-border sm:max-w-lg p-0 overflow-hidden text-foreground">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border">
          <Search className="w-4 h-4 text-muted-foreground shrink-0" />
          <Input
            autoFocus
            placeholder="Jump to page, switch VPN, or paste a URL / magnet..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter' && filtered.length > 0) {
                e.preventDefault()
                filtered[0].action()
                onOpenChange(false)
              }
            }}
            className="border-0 bg-transparent focus-visible:ring-0 p-0 text-sm text-white placeholder:text-muted-foreground"
          />
          <kbd className="text-xs font-mono text-muted-foreground border border-border rounded px-1.5 py-0.5">
            ESC
          </kbd>
        </div>
        <div className="max-h-72 overflow-y-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-8">No matching commands</p>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    item.action()
                    onOpenChange(false)
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left text-xs hover:bg-primary/15 text-foreground hover:text-white transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 text-indigo-400 shrink-0" />
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  <span className="text-xs text-muted-foreground shrink-0">{item.group}</span>
                </button>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const shortcuts = [
    ['Ctrl/Cmd + K', 'Open Command Palette'],
    ['?', 'Show keyboard shortcuts'],
    ['n', 'Add new download'],
    ['p', 'Pause all downloads'],
    ['g then d', 'Go to Dashboard'],
    ['g then q', 'Go to Downloads queue'],
    ['g then v', 'Go to VPN Manager'],
    ['g then f', 'Go to File Browser'],
    ['g then l', 'Go to Live Logs'],
    ['g then s', 'Go to Settings'],
  ]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass border-border sm:max-w-md text-foreground">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white font-bold">
            <Keyboard className="w-4 h-4 text-indigo-400" />
            Keyboard Shortcuts
          </DialogTitle>
        </DialogHeader>
        <div className="divide-y divide-border text-xs">
          {shortcuts.map(([keys, desc]) => (
            <div key={keys} className="flex items-center justify-between py-2">
              <span className="text-muted-foreground">{desc}</span>
              <kbd className="font-mono text-xs text-foreground bg-muted border border-border rounded-md px-2 py-0.5">
                {keys}
              </kbd>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
