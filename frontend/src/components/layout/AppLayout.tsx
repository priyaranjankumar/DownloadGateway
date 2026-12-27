import { useState, useEffect, useRef } from 'react'
import { Outlet, Navigate, useNavigate } from 'react-router'
import { Upload } from 'lucide-react'
import { toast } from 'sonner'
import Sidebar from './Sidebar'
import Header from './Header'
import { CommandPalette, ShortcutsDialog } from '@/components/CommandPalette'
import { useCurrentUser } from '@/hooks/use-auth'
import { useWebSocket } from '@/hooks/use-websocket'
import { useDownloadStats, useAddDownload, usePauseAll } from '@/hooks/use-downloads'
import { useUploadVPNConfigs } from '@/hooks/use-vpn'
import { ROUTES } from '@/lib/constants'
import { errorDetail } from '@/lib/api'
import { formatSpeed } from '@/lib/utils'
import { applyAccent, applyFontScale, applyTheme, getStoredAccent, getStoredFontScale, getStoredTheme } from '@/lib/theme'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { requestNotificationPermission } from '@/lib/notifications'

export default function AppLayout() {
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const dragDepth = useRef(0)
  const pendingG = useRef(false)
  const navigate = useNavigate()
  const token = localStorage.getItem('token')

  // Hooks always run in the same order; queries/WS are gated by `enabled`.
  const { data: user, isLoading, isError } = useCurrentUser()
  const { data: dlStats } = useDownloadStats({
    enabled: Boolean(token && user),
    refetchInterval: false,
  })
  const addDownload = useAddDownload()
  const pauseAll = usePauseAll()
  const uploadVPN = useUploadVPNConfigs()
  useWebSocket(Boolean(token))

  useEffect(() => {
    if (token) {
      requestNotificationPermission()
    }
  }, [token])

  // Sync theme and accent across open browser tabs
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        applyTheme(getStoredTheme())
      } else if (e.key === 'accent-color') {
        applyAccent(getStoredAccent())
      } else if (e.key === 'font-scale') {
        applyFontScale(getStoredFontScale())
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // Live browser tab title
  useEffect(() => {
    if (!token || !dlStats) {
      document.title = 'Download Gateway'
      return
    }
    if (dlStats.num_active > 0) {
      document.title = `↓ ${formatSpeed(dlStats.download_speed)} (${dlStats.num_active}) — Download Gateway`
    } else if (dlStats.num_waiting > 0) {
      document.title = `(${dlStats.num_waiting} queued) — Download Gateway`
    } else {
      document.title = 'Download Gateway'
    }
    return () => {
      document.title = 'Download Gateway'
    }
  }, [token, dlStats])

  // Keyboard shortcuts (Ctrl/Cmd+K, ?, n, p, g+d/q/v/f/l/s)
  useEffect(() => {
    if (!token) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((prev) => !prev)
        return
      }
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.key === '?') {
        setShortcutsOpen(true)
        return
      }
      if (pendingG.current) {
        pendingG.current = false
        const map: Record<string, string> = {
          d: ROUTES.DASHBOARD,
          q: ROUTES.DOWNLOADS,
          v: ROUTES.VPN,
          f: ROUTES.FILES,
          l: ROUTES.LOGS,
          s: ROUTES.SETTINGS,
        }
        if (map[e.key.toLowerCase()]) {
          navigate(map[e.key.toLowerCase()])
        }
        return
      }
      if (e.key.toLowerCase() === 'g') {
        pendingG.current = true
        window.setTimeout(() => {
          pendingG.current = false
        }, 1200)
        return
      }
      if (e.key.toLowerCase() === 'n') {
        navigate(`${ROUTES.DOWNLOADS}?new=1`)
      } else if (e.key.toLowerCase() === 'p') {
        toast.promise(pauseAll.mutateAsync(), {
          loading: 'Pausing all...',
          success: 'All downloads paused',
          error: (err) => errorDetail(err),
        })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [token, navigate, pauseAll])

  // Global drag-and-drop (.torrent queues download, .conf uploads VPN profile)
  const isInsideDialog = (target: EventTarget | null) =>
    target instanceof Element &&
    Boolean(target.closest('[data-slot="dialog-content"], [data-slot="dialog-overlay"]'))

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    if (isInsideDialog(e.target)) {
      dragDepth.current = 0
      setDragActive(false)
      return
    }
    e.preventDefault()
    dragDepth.current += 1
    setDragActive(true)
  }
  const handleDragLeave = (e: React.DragEvent) => {
    if (isInsideDialog(e.target)) return
    e.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragActive(false)
  }
  const handleDragOver = (e: React.DragEvent) => {
    if (isInsideDialog(e.target)) return
    if (e.dataTransfer.types.includes('Files')) e.preventDefault()
  }
  const handleDrop = async (e: React.DragEvent) => {
    if (isInsideDialog(e.target)) {
      dragDepth.current = 0
      setDragActive(false)
      return
    }
    e.preventDefault()
    dragDepth.current = 0
    setDragActive(false)
    const files = Array.from(e.dataTransfer.files)
    const torrents = files.filter((f) => f.name.toLowerCase().endsWith('.torrent'))
    const confs = files.filter((f) => f.name.toLowerCase().endsWith('.conf'))

    for (const file of torrents) {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      toast.promise(addDownload.mutateAsync({ torrent: b64 }), {
        loading: `Queueing ${file.name}...`,
        success: `Queued ${file.name}`,
        error: (err) => errorDetail(err),
      })
    }

    if (confs.length > 0) {
      toast.promise(uploadVPN.mutateAsync(confs), {
        loading: `Uploading ${confs.length} VPN config(s)...`,
        success: (res) => `${res.filter((r) => r.server_id).length} VPN config(s) uploaded`,
        error: (err) => errorDetail(err),
      })
    }
  }

  if (!token) {
    return <Navigate to={ROUTES.LOGIN} replace />
  }

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-background">
        <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin" />
        <p className="mt-4 text-base font-medium text-muted-foreground">Authorising session…</p>
      </div>
    )
  }

  if (isError || !user) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen text-center px-4 bg-background">
        <div className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4 bg-destructive/15 border border-destructive/30">
          <span className="text-2xl">🔐</span>
        </div>
        <h3 className="text-2xl font-bold mb-2 text-foreground">Session Expired</h3>
        <p className="text-base mb-6 text-muted-foreground">Your authentication token is invalid or has expired.</p>
        <button
          onClick={() => {
            localStorage.removeItem('token')
            window.location.href = ROUTES.LOGIN
          }}
          className="btn-brand px-6 py-3 rounded-xl text-sm font-semibold cursor-pointer"
        >
          Return to Login
        </button>
      </div>
    )
  }

  return (
    <div
      className="flex h-screen overflow-hidden relative"
      style={{ background: 'var(--background)' }}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {dragActive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm pointer-events-none">
          <div className="border-2 border-dashed border-primary rounded-3xl px-12 py-10 text-center bg-card">
            <Upload className="w-10 h-10 text-indigo-400 mx-auto mb-3" />
            <p className="text-base font-bold text-white">Drop to upload or queue</p>
            <p className="text-xs text-muted-foreground mt-1">Supports .torrent downloads and WireGuard .conf profiles</p>
          </div>
        </div>
      )}

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />

      <Sidebar collapsible className="hidden md:flex flex-shrink-0" />

      <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
        <SheetContent side="left" className="p-0 bg-transparent border-0 max-w-[256px]">
          <Sidebar onClose={() => setMobileSidebarOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <Header
          onMenuToggle={() => setMobileSidebarOpen(true)}
          onOpenPalette={() => setPaletteOpen(true)}
        />
        <main className="flex-1 overflow-y-auto p-6 lg:p-8" style={{ background: 'transparent' }}>
          <div className="max-w-[1440px] mx-auto space-y-6">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
