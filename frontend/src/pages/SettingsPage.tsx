import { useEffect, useState } from 'react'
import { Settings, Save, Lock, KeyRound, Bell, Clock, Copy, Check, Puzzle, RefreshCw } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import api, { errorDetail } from '@/lib/api'
import { MAX_CONCURRENT_DOWNLOADS, MIN_CONCURRENT_DOWNLOADS } from '@/lib/constants'
import { useChangePassword } from '@/hooks/use-auth'
import { useSettings, useUpdateSettings } from '@/hooks/use-settings'
import { useVPNServers } from '@/hooks/use-vpn'
import { AppSettings } from '@/types/settings'
import { toast } from 'sonner'
import { isNotificationSupported, requestNotificationPermission } from '@/lib/notifications'

export default function SettingsPage() {
  const changePasswordMutation = useChangePassword()
  const { data: fetchedSettings, isLoading, isError, error: loadError } = useSettings()
  const updateSettingsMutation = useUpdateSettings()
  const { data: vpnServers } = useVPNServers()

  // App Settings States
  const [settings, setSettings] = useState<AppSettings>({
    download_dir: '/downloads',
    max_concurrent_downloads: 5,
    max_download_speed: 0,
    max_upload_speed: 0,
    aria2_rpc_secret: '',
    aria2_rpc_secret_set: false,
    vpn_auto_connect: false,
    vpn_auto_connect_server: '',
    killswitch_auto_enable: false,
    notification_download_complete: true,
    notification_download_error: true,
    notification_vpn_disconnect: true,
    bw_day_start: '08:00',
    bw_day_end: '00:00',
    bw_day_limit: 0,
    bw_night_limit: 0,
  })
  const [rpcSecretInput, setRpcSecretInput] = useState('')
  
  const [maxConcurrentInput, setMaxConcurrentInput] = useState('5')
  const isSaving = updateSettingsMutation.isPending

  // Account Password States
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // API Token States (for browser extension)
  const [apiToken, setApiToken] = useState('')
  const [isGeneratingToken, setIsGeneratingToken] = useState(false)
  const [tokenCopied, setTokenCopied] = useState(false)

  // Notification permission status
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>('default')

  useEffect(() => {
    if (isNotificationSupported()) {
      setNotifPermission(Notification.permission)
    } else {
      setNotifPermission('unsupported')
    }
  }, [])

  useEffect(() => {
    if (fetchedSettings) {
      setSettings(fetchedSettings)
      setMaxConcurrentInput(
        fetchedSettings.max_concurrent_downloads != null
          ? String(fetchedSettings.max_concurrent_downloads)
          : ''
      )
    }
  }, [fetchedSettings])

  useEffect(() => {
    if (isError && loadError) {
      toast.error(`Failed to load settings: ${errorDetail(loadError)}`)
    }
  }, [isError, loadError])

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault()

    const payload: AppSettings = { ...settings }
    delete payload.aria2_rpc_secret_set
    if (rpcSecretInput.trim() !== '') {
      payload.aria2_rpc_secret = rpcSecretInput.trim()
    } else {
      delete payload.aria2_rpc_secret
    }
    if (maxConcurrentInput.trim() === '') {
      if (settings.max_concurrent_downloads != null) {
        toast.error(
          `Max Concurrent Tasks must be between ${MIN_CONCURRENT_DOWNLOADS} and ${MAX_CONCURRENT_DOWNLOADS}`
        )
        return
      }
      delete payload.max_concurrent_downloads
    } else {
      const parsedLimit = Number(maxConcurrentInput)
      if (
        !Number.isInteger(parsedLimit) ||
        parsedLimit < MIN_CONCURRENT_DOWNLOADS ||
        parsedLimit > MAX_CONCURRENT_DOWNLOADS
      ) {
        toast.error(
          `Max Concurrent Tasks must be a whole number between ${MIN_CONCURRENT_DOWNLOADS} and ${MAX_CONCURRENT_DOWNLOADS}`
        )
        return
      }
      payload.max_concurrent_downloads = parsedLimit
    }

    try {
      const data = await updateSettingsMutation.mutateAsync(payload)
      setSettings(data)
      setRpcSecretInput('')
      setMaxConcurrentInput(
        data.max_concurrent_downloads != null ? String(data.max_concurrent_downloads) : ''
      )
      toast.success('Configuration saved successfully!')
    } catch (err) {
      toast.error(`Failed to save settings: ${errorDetail(err)}`)
    }
  }

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match')
      return
    }

    if (newPassword.length < 6) {
      toast.error('New password must be at least 6 characters')
      return
    }

    try {
      await toast.promise(
        changePasswordMutation.mutateAsync({
          current_password: currentPassword,
          new_password: newPassword,
        }),
        {
          loading: 'Updating security parameters...',
          success: 'Password changed successfully',
          error: (err) => `Failed to update password: ${err.message}`,
        }
      )
      
      // Clear password states
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      // Handled by toast.promise
    }
  }

  const handleGenerateToken = async () => {
    setIsGeneratingToken(true)
    try {
      const { data } = await api.post<{ token: string; expires_in_days: number }>('/auth/api-token')
      setApiToken(data.token)
      toast.success(`API token generated (expires in ${data.expires_in_days} days)`)
    } catch (err: any) {
      toast.error(`Failed to generate token: ${err.message}`)
    } finally {
      setIsGeneratingToken(false)
    }
  }

  const handleCopyToken = async () => {
    if (!apiToken) return
    await navigator.clipboard.writeText(apiToken)
    setTokenCopied(true)
    toast.success('API token copied to clipboard')
    setTimeout(() => setTokenCopied(false), 2000)
  }

  const handleRequestPermission = async () => {
    const result = await requestNotificationPermission()
    if (result) setNotifPermission(result)
  }

  const handleTestNotification = () => {
    if (Notification.permission === 'granted') {
      new Notification('Download Gateway — Test', {
        body: 'Notifications are working correctly! 🎉',
        icon: '/assets/icon-192.png',
      })
    } else {
      toast.error('Notification permission not granted')
    }
  }

  // Switch wrapper matching app dark styling
  const ToggleSwitch = ({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) => (
    <Switch
      checked={checked}
      onCheckedChange={onChange}
      className="data-checked:bg-[#4f46e5] data-unchecked:bg-[#222533] cursor-pointer"
    />
  )

  return (
    <div className="space-y-6">
      {/* Top Title */}
      <div>
        <h1 className="text-xl font-bold text-white tracking-wide">Application Settings</h1>
        <p className="text-xs text-slate-500">Configure file paths, bandwidth parameters, notifications, and security credentials.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Gateway settings config Form */}
        <div className="lg:col-span-2 space-y-6">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-20 bg-[#0c101d]/20 border border-[#222533]/40 rounded-2xl">
              <div className="w-10 h-10 border-4 border-[#4f46e5] border-t-transparent rounded-full animate-spin" />
              <p className="mt-4 text-slate-500 text-xs font-semibold">Reading configuration records...</p>
            </div>
          ) : (
            <form onSubmit={handleSaveSettings}>
              <Card className="glass border-[#222533] space-y-6 p-6">
                {/* Download Settings Section */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                    <Settings className="w-4 h-4 text-indigo-400" />
                    Download Configuration
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Default Download Folder
                      </label>
                      <Input
                        value={settings.download_dir || ''}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, download_dir: e.target.value })}
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Max Concurrent Tasks
                      </label>
                      <Input
                        type="number"
                        min={MIN_CONCURRENT_DOWNLOADS}
                        max={MAX_CONCURRENT_DOWNLOADS}
                        value={maxConcurrentInput}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxConcurrentInput(e.target.value)}
                        placeholder="Unavailable when aria2 is offline"
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                      />
                      <p className="text-[10px] text-slate-500">
                        Extra downloads wait in the queue and auto-start as active tasks finish. Lowering this limit lets running tasks finish first.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Max Download Speed (bytes/s, 0=unlimited)
                      </label>
                      <Input
                        type="number"
                        min="0"
                        value={settings.max_download_speed || 0}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, max_download_speed: parseInt(e.target.value) || 0 })}
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Max Upload Speed (bytes/s, 0=unlimited)
                      </label>
                      <Input
                        type="number"
                        min="0"
                        value={settings.max_upload_speed || 0}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, max_upload_speed: parseInt(e.target.value) || 0 })}
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                        required
                      />
                    </div>
                  </div>
                </div>

                <Separator className="bg-[#222533]/50" />

                {/* Bandwidth Scheduling Section */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                    <Clock className="w-4 h-4 text-indigo-400" />
                    Bandwidth Scheduling
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Auto-apply different speed limits based on time-of-day. Set 0 for unlimited.
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Day Window Start
                      </label>
                      <Input
                        type="time"
                        value={settings.bw_day_start || '08:00'}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, bw_day_start: e.target.value })}
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Day Window End
                      </label>
                      <Input
                        type="time"
                        value={settings.bw_day_end || '00:00'}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, bw_day_end: e.target.value })}
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Day Speed Limit (bytes/s)
                      </label>
                      <Input
                        type="number"
                        min="0"
                        value={settings.bw_day_limit || 0}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, bw_day_limit: parseInt(e.target.value) || 0 })}
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                        placeholder="0 = unlimited"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Night Speed Limit (bytes/s)
                      </label>
                      <Input
                        type="number"
                        min="0"
                        value={settings.bw_night_limit || 0}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, bw_night_limit: parseInt(e.target.value) || 0 })}
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                        placeholder="0 = unlimited"
                      />
                    </div>
                  </div>
                </div>

                <Separator className="bg-[#222533]/50" />

                {/* VPN & Firewall Settings Section */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                    <Lock className="w-4 h-4 text-indigo-400" />
                    VPN & Firewall Settings
                  </div>
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-slate-200 font-medium">Auto-Connect VPN on Startup</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">Connect automatically to the selected server when the backend starts</p>
                      </div>
                      <ToggleSwitch
                        checked={settings.vpn_auto_connect ?? false}
                        onChange={(v) => setSettings({ ...settings, vpn_auto_connect: v })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Startup VPN Server
                      </label>
                      <select
                        value={settings.vpn_auto_connect_server || ''}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                          setSettings({ ...settings, vpn_auto_connect_server: e.target.value })
                        }
                        disabled={!settings.vpn_auto_connect}
                        className="w-full h-10 px-3 bg-[#111625]/60 border border-[#222533] text-slate-200 rounded-xl focus:ring-1 focus:ring-[#4f46e5] focus:outline-none disabled:opacity-50"
                      >
                        <option value="">Select a VPN server...</option>
                        {settings.vpn_auto_connect_server &&
                          !(vpnServers ?? []).some((s) => s.id === settings.vpn_auto_connect_server) && (
                            <option value={settings.vpn_auto_connect_server}>
                              {settings.vpn_auto_connect_server}
                            </option>
                          )}
                        {(vpnServers ?? []).map((server) => (
                          <option key={server.id} value={server.id}>
                            {server.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-slate-200 font-medium">Auto-Enable Kill Switch on Startup</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">Install iptables kill switch rules automatically when the backend starts</p>
                      </div>
                      <ToggleSwitch
                        checked={settings.killswitch_auto_enable ?? false}
                        onChange={(v) => setSettings({ ...settings, killswitch_auto_enable: v })}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                        Aria2 RPC Secret Token
                      </label>
                      <Input
                        type="password"
                        autoComplete="new-password"
                        placeholder={
                          settings.aria2_rpc_secret_set
                            ? 'Configured — leave blank to keep current'
                            : 'RPC Secret token'
                        }
                        value={rpcSecretInput}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRpcSecretInput(e.target.value)}
                        className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                      />
                      <p className="text-[10px] text-slate-500">
                        Write-only token used by the backend to authenticate with aria2 (must match <code>rpc-secret</code> in <code>aria2.conf</code>).
                      </p>
                    </div>
                  </div>
                </div>

                <Separator className="bg-[#222533]/50" />

                {/* Notifications Section */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                      <Bell className="w-4 h-4 text-indigo-400" />
                      Notifications
                    </div>
                    <div className="flex items-center gap-2">
                      {notifPermission === 'granted' ? (
                        <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          Enabled
                        </span>
                      ) : notifPermission === 'denied' ? (
                        <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-red-500/10 text-red-400 border border-red-500/20">
                          Blocked
                        </span>
                      ) : notifPermission === 'unsupported' ? (
                        <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-500/10 text-slate-400 border border-slate-500/20">
                          Unsupported
                        </span>
                      ) : (
                        <Button
                          type="button"
                          onClick={handleRequestPermission}
                          className="text-[10px] font-bold px-2.5 py-1 h-auto bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 hover:bg-indigo-500/20 rounded-lg cursor-pointer"
                        >
                          Enable
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-slate-200 font-medium">Download Complete</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">Notify when a download finishes successfully</p>
                      </div>
                      <ToggleSwitch
                        checked={settings.notification_download_complete ?? true}
                        onChange={(v) => setSettings({ ...settings, notification_download_complete: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-slate-200 font-medium">Download Error</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">Notify when a download fails</p>
                      </div>
                      <ToggleSwitch
                        checked={settings.notification_download_error ?? true}
                        onChange={(v) => setSettings({ ...settings, notification_download_error: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-slate-200 font-medium">VPN Disconnect</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">Notify when VPN tunnel drops</p>
                      </div>
                      <ToggleSwitch
                        checked={settings.notification_vpn_disconnect ?? true}
                        onChange={(v) => setSettings({ ...settings, notification_vpn_disconnect: v })}
                      />
                    </div>
                    {notifPermission === 'granted' && (
                      <Button
                        type="button"
                        onClick={handleTestNotification}
                        className="text-xs font-semibold px-3 py-2 h-auto bg-[#111625]/60 border border-[#222533] text-slate-300 hover:bg-[#1a1f2e] rounded-xl cursor-pointer"
                      >
                        <Bell className="w-3.5 h-3.5 mr-1.5" />
                        Send Test Notification
                      </Button>
                    )}
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button
                    type="submit"
                    className="bg-[#4f46e5] hover:bg-[#4338ca] text-white font-semibold text-xs rounded-xl py-5 px-5 shadow-lg shadow-indigo-950/20 hover:shadow-indigo-950/40 gap-1.5 cursor-pointer"
                    disabled={isSaving}
                  >
                    <Save className="w-4 h-4" />
                    {isSaving ? 'Saving...' : 'Save Configuration'}
                  </Button>
                </div>
              </Card>
            </form>
          )}

          {/* Browser Extension API Token Card */}
          <Card className="glass border-[#222533] p-6 space-y-4">
            <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
              <Puzzle className="w-4 h-4 text-indigo-400" />
              Browser Extension
            </div>
            <p className="text-[11px] text-slate-500">
              Generate an API token to use with the Download Gateway Chrome Extension. Paste this token into the extension&apos;s options page.
            </p>
            <div className="space-y-3">
              <div className="flex gap-2">
                <Button
                  type="button"
                  onClick={handleGenerateToken}
                  disabled={isGeneratingToken}
                  className="bg-[#4f46e5] hover:bg-[#4338ca] text-white font-semibold text-xs rounded-xl py-4 px-4 shadow-lg shadow-indigo-950/20 gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isGeneratingToken ? 'animate-spin' : ''}`} />
                  {isGeneratingToken ? 'Generating...' : 'Generate API Token'}
                </Button>
              </div>
              {apiToken && (
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={apiToken}
                    className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5] font-mono text-[11px] flex-1"
                  />
                  <Button
                    type="button"
                    onClick={handleCopyToken}
                    className="bg-[#111625]/60 border border-[#222533] text-slate-300 hover:bg-[#1a1f2e] rounded-xl py-4 px-3 cursor-pointer"
                  >
                    {tokenCopied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Change password card */}
        <div className="flex flex-col h-full">
          <form onSubmit={handlePasswordSubmit}>
            <Card className="glass border-[#222533]">
              <CardHeader>
                <CardTitle className="text-white font-bold text-base tracking-wide flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-indigo-400" />
                  Update Security
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Modify account administrative password
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label htmlFor="settings-current-password" className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                    Current Password
                  </label>
                  <Input
                    id="settings-current-password"
                    name="current-password"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCurrentPassword(e.target.value)}
                    required
                    className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="settings-new-password" className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                    New Password
                  </label>
                  <Input
                    id="settings-new-password"
                    name="new-password"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewPassword(e.target.value)}
                    required
                    className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="settings-confirm-password" className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                    Confirm New Password
                  </label>
                  <Input
                    id="settings-confirm-password"
                    name="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setConfirmPassword(e.target.value)}
                    required
                    className="bg-[#111625]/60 border-[#222533] text-slate-200 rounded-xl focus:ring-[#4f46e5]"
                  />
                </div>
                <div className="pt-2">
                  <Button
                    type="submit"
                    className="w-full bg-[#4f46e5] hover:bg-[#4338ca] text-white font-semibold text-xs rounded-xl py-5 shadow-lg shadow-indigo-950/20 hover:shadow-indigo-950/40 cursor-pointer"
                    disabled={changePasswordMutation.isPending}
                  >
                    Change Password
                  </Button>
                </div>
              </CardContent>
            </Card>
          </form>
        </div>
      </div>
    </div>
  )
}
