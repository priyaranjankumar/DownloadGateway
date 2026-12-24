import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Settings,
  Save,
  Lock,
  KeyRound,
  Bell,
  Clock,
  Copy,
  Check,
  Puzzle,
  RefreshCw,
  Palette,
  ShieldCheck,
  Webhook,
  Send,
} from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { SettingsAutomationPanel } from '@/components/settings/SettingsAutomationPanel'
import api, { errorDetail } from '@/lib/api'
import { MAX_CONCURRENT_DOWNLOADS, MIN_CONCURRENT_DOWNLOADS } from '@/lib/constants'
import { useChangePassword } from '@/hooks/use-auth'
import { useSettings, useUpdateSettings } from '@/hooks/use-settings'
import { useVPNServers } from '@/hooks/use-vpn'
import { AppSettings } from '@/types/settings'
import {
  AccentColor,
  FontScale,
  ThemeMode,
  applyAccent,
  applyFontScale,
  applyTheme,
  getStoredAccent,
  getStoredFontScale,
  getStoredTheme,
} from '@/lib/theme'
import { toast } from 'sonner'
import { isNotificationSupported, requestNotificationPermission } from '@/lib/notifications'

type SpeedUnit = 'B' | 'KB' | 'MB'

const UNIT_FACTOR: Record<SpeedUnit, number> = {
  B: 1,
  KB: 1024,
  MB: 1024 * 1024,
}

const ACCENT_OPTIONS: { id: AccentColor; label: string; swatch: string }[] = [
  { id: 'indigo', label: 'OneDark Blue', swatch: '#61afef' },
  { id: 'emerald', label: 'Ayu Green', swatch: '#7fd962' },
  { id: 'cyan', label: 'OneDark Cyan', swatch: '#56b6c2' },
  { id: 'rose', label: 'OneDark Rose', swatch: '#f07178' },
  { id: 'amber', label: 'Ayu Amber', swatch: '#ffb454' },
]

function detectBestUnit(bytesPerSec: number): SpeedUnit {
  if (bytesPerSec > 0 && bytesPerSec % (1024 * 1024) === 0) return 'MB'
  if (bytesPerSec > 0 && bytesPerSec % 1024 === 0) return 'KB'
  return bytesPerSec === 0 ? 'MB' : 'B'
}

function SpeedLimitInput({
  id,
  label,
  valueBytes,
  onChangeBytes,
  placeholder,
}: {
  id: string
  label: string
  valueBytes: number
  onChangeBytes: (bytes: number) => void
  placeholder?: string
}) {
  const [unit, setUnit] = useState<SpeedUnit>(() => detectBestUnit(valueBytes))

  useEffect(() => {
    // Only adjust unit when external load changes cleanly to a larger divisible unit
    if (valueBytes > 0 && valueBytes % UNIT_FACTOR[unit] !== 0) {
      setUnit(detectBestUnit(valueBytes))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueBytes])

  const displayVal = valueBytes === 0 ? 0 : Math.round((valueBytes / UNIT_FACTOR[unit]) * 100) / 100

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground block">
        {label}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="number"
          min="0"
          step="any"
          value={displayVal}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            const num = parseFloat(e.target.value)
            if (!Number.isFinite(num) || num <= 0) {
              onChangeBytes(0)
            } else {
              onChangeBytes(Math.round(num * UNIT_FACTOR[unit]))
            }
          }}
          placeholder={placeholder ?? '0 = unlimited'}
          className="bg-muted border-border text-foreground rounded-xl focus:ring-primary flex-1"
        />
        <select
          aria-label={`${label} unit`}
          value={unit}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
            setUnit(e.target.value as SpeedUnit)
          }}
          className="w-20 px-2 bg-muted border border-border text-foreground rounded-xl focus:ring-1 focus:ring-primary focus:outline-none text-xs"
        >
          <option value="B">B/s</option>
          <option value="KB">KB/s</option>
          <option value="MB">MB/s</option>
        </select>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const queryClient = useQueryClient()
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
    theme: getStoredTheme(),
    accent_color: getStoredAccent(),
    history_retention_days: 90,
    pause_on_vpn_drop: false,
    auto_disconnect_when_idle: false,
    disk_guard_min_free_gb: 0,
    watch_folder_enabled: false,
    watch_folder_path: '',
    webhook_provider: 'generic',
    webhook_url: '',
    webhook_chat_id: '',
    webhook_token: '',
    webhook_token_set: false,
    jellyfin_webhook_url: '',
    media_server_type: 'auto',
    media_server_token: '',
    media_server_token_set: false,
    auto_extract_archives: false,
    delete_archive_after_extract: false,
  })
  const [rpcSecretInput, setRpcSecretInput] = useState('')
  const [webhookTokenInput, setWebhookTokenInput] = useState('')
  const [mediaServerTokenInput, setMediaServerTokenInput] = useState('')
  const [isTestingWebhook, setIsTestingWebhook] = useState(false)
  const [maxConcurrentInput, setMaxConcurrentInput] = useState('5')
  const [osPrefersDark, setOsPrefersDark] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : true
  )
  const [fontScale, setFontScale] = useState<FontScale>(() => getStoredFontScale())
  const isSaving = updateSettingsMutation.isPending

  // Account Password States
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // API Token States (for browser extension)
  const [apiToken, setApiToken] = useState('')
  const [tokenLabel, setTokenLabel] = useState('Chrome Extension')
  const [tokenExpiryDays, setTokenExpiryDays] = useState(90)
  const [isGeneratingToken, setIsGeneratingToken] = useState(false)
  const [tokenCopied, setTokenCopied] = useState(false)

  // Notification permission status
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>('default')

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent) => setOsPrefersDark(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (isNotificationSupported()) {
      setNotifPermission(Notification.permission)
    } else {
      setNotifPermission('unsupported')
    }
  }, [])

  useEffect(() => {
    if (fetchedSettings) {
      setSettings((prev) => ({ ...prev, ...fetchedSettings }))
      setMaxConcurrentInput(
        fetchedSettings.max_concurrent_downloads != null
          ? String(fetchedSettings.max_concurrent_downloads)
          : ''
      )
      if (fetchedSettings.theme === 'light' || fetchedSettings.theme === 'dark' || fetchedSettings.theme === 'system') {
        applyTheme(fetchedSettings.theme)
      }
      if (
        fetchedSettings.accent_color === 'indigo' ||
        fetchedSettings.accent_color === 'emerald' ||
        fetchedSettings.accent_color === 'cyan' ||
        fetchedSettings.accent_color === 'rose' ||
        fetchedSettings.accent_color === 'amber'
      ) {
        applyAccent(fetchedSettings.accent_color)
      }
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
    delete payload.webhook_token_set
    delete payload.media_server_token_set
    if (rpcSecretInput.trim() !== '') {
      payload.aria2_rpc_secret = rpcSecretInput.trim()
    } else {
      delete payload.aria2_rpc_secret
    }
    if (webhookTokenInput.trim() !== '') {
      payload.webhook_token = webhookTokenInput.trim()
    } else {
      delete payload.webhook_token
    }
    if (mediaServerTokenInput.trim() !== '') {
      payload.media_server_token = mediaServerTokenInput.trim()
    } else {
      delete payload.media_server_token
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
      setSettings((prev) => ({ ...prev, ...data }))
      setRpcSecretInput('')
      setWebhookTokenInput('')
      setMediaServerTokenInput('')
      setMaxConcurrentInput(
        data.max_concurrent_downloads != null ? String(data.max_concurrent_downloads) : ''
      )
      toast.success('Configuration saved successfully!')
    } catch (err) {
      toast.error(`Failed to save settings: ${errorDetail(err)}`)
    }
  }

  const handleTestWebhook = async () => {
    setIsTestingWebhook(true)
    try {
      await api.post('/settings/test-webhook', {
        webhook_provider: settings.webhook_provider || 'generic',
        webhook_url: settings.webhook_url || '',
        webhook_chat_id: settings.webhook_chat_id || '',
        ...(webhookTokenInput.trim() ? { webhook_token: webhookTokenInput.trim() } : {}),
      })
      toast.success('Test webhook sent!')
    } catch (err) {
      toast.error(`Webhook test failed: ${errorDetail(err)}`)
    } finally {
      setIsTestingWebhook(false)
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

      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch {
      // Handled by toast.promise
    }
  }

  const handleGenerateToken = async () => {
    const label = tokenLabel.trim() || 'API Token'
    const days = Math.min(365, Math.max(1, Number(tokenExpiryDays) || 90))
    setIsGeneratingToken(true)
    try {
      const { data } = await api.post<{ token: string; expires_in_days: number }>('/auth/api-token', {
        label,
        expires_in_days: days,
      })
      setApiToken(data.token)
      queryClient.invalidateQueries({ queryKey: ['auth', 'api-tokens'] })
      toast.success(`API token generated (expires in ${data.expires_in_days} days)`)
    } catch (err) {
      toast.error(`Failed to generate token: ${errorDetail(err)}`)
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

  const ToggleSwitch = ({
    checked,
    onChange,
    label,
  }: {
    checked: boolean
    onChange: (v: boolean) => void
    label: string
  }) => (
    <Switch
      checked={checked}
      onCheckedChange={onChange}
      aria-label={label}
      className="data-checked:bg-primary data-unchecked:bg-secondary cursor-pointer"
    />
  )

  const currentTheme = (settings.theme as ThemeMode) || 'system'
  const currentAccent = (settings.accent_color as AccentColor) || 'indigo'

  return (
    <div className="space-y-6">
      {/* Top Title */}
      <div>
        <h1 className="text-2xl font-bold text-foreground tracking-tight">Application Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Configure appearance, text size, file paths, bandwidth rules, automation, webhooks, and security credentials.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Gateway settings config Form */}
        <div className="lg:col-span-2 space-y-6">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-20 bg-card border border-border rounded-2xl">
              <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
              <p className="mt-4 text-muted-foreground text-xs font-semibold">Reading configuration records...</p>
            </div>
          ) : (
            <form onSubmit={handleSaveSettings}>
              <Card className="glass border-border space-y-6 p-6">
                {/* Appearance Section */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-foreground font-bold text-base">
                    <Palette className="w-4 h-4 text-primary" />
                    Appearance
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    <div className="space-y-2">
                      <span className="text-sm font-medium text-foreground block">
                        Theme Mode
                      </span>
                      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Theme mode">
                        {(['system', 'dark', 'light'] as ThemeMode[]).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => {
                              applyTheme(mode)
                              setSettings({ ...settings, theme: mode })
                            }}
                            aria-pressed={currentTheme === mode}
                            className={`h-10 px-3 rounded-lg border text-sm font-semibold capitalize transition cursor-pointer ${
                              currentTheme === mode
                                ? 'bg-primary/20 border-primary text-foreground'
                                : 'bg-muted border-border text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {mode}
                          </button>
                        ))}
                      </div>
                      {currentTheme === 'system' && (
                        <p className="text-xs text-muted-foreground">
                          Following OS ({osPrefersDark ? 'Dark' : 'Light'}).
                        </p>
                      )}
                    </div>
                    <div className="space-y-2">
                      <span className="text-sm font-medium text-foreground block">
                        Display Text Size
                      </span>
                      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Display text size">
                        {([
                          { id: 'normal', label: 'Normal' },
                          { id: 'large', label: 'Large' },
                          { id: 'xl', label: 'XL' },
                        ] as { id: FontScale; label: string }[]).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              applyFontScale(opt.id)
                              setFontScale(opt.id)
                            }}
                            aria-pressed={fontScale === opt.id}
                            className={`h-10 px-3 rounded-lg border text-sm font-semibold transition cursor-pointer ${
                              fontScale === opt.id
                                ? 'bg-primary/20 border-primary text-foreground'
                                : 'bg-muted border-border text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <span className="text-sm font-medium text-foreground block">
                        Terminal Accent
                      </span>
                      <div className="flex items-center gap-2.5 pt-1" role="group" aria-label="Accent color">
                        {ACCENT_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.label}
                            aria-label={`${opt.label} accent`}
                            aria-pressed={currentAccent === opt.id}
                            onClick={() => {
                              applyAccent(opt.id)
                              setSettings({ ...settings, accent_color: opt.id })
                            }}
                            className={`w-9 h-9 rounded-full border-2 transition cursor-pointer ${
                              currentAccent === opt.id ? 'border-foreground scale-110' : 'border-transparent opacity-80 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: opt.swatch }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <Separator className="bg-secondary" />

                {/* Download Settings Section */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                    <Settings className="w-4 h-4 text-indigo-400" />
                    Download Configuration
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label htmlFor="settings-download-dir" className="text-sm font-medium text-foreground block">
                        Default Download Folder
                      </label>
                      <Input
                        id="settings-download-dir"
                        value={settings.download_dir || ''}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, download_dir: e.target.value })}
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-max-concurrent" className="text-sm font-medium text-foreground block">
                        Max Concurrent Tasks
                      </label>
                      <Input
                        id="settings-max-concurrent"
                        type="number"
                        min={MIN_CONCURRENT_DOWNLOADS}
                        max={MAX_CONCURRENT_DOWNLOADS}
                        value={maxConcurrentInput}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxConcurrentInput(e.target.value)}
                        placeholder="Unavailable when aria2 is offline"
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                      <p className="text-xs text-muted-foreground">
                        Extra downloads wait in the queue and auto-start as active tasks finish. Lowering this limit lets running tasks finish first.
                      </p>
                    </div>
                    <SpeedLimitInput
                      id="settings-max-dl-speed"
                      label="Max Download Speed (0 = unlimited)"
                      valueBytes={settings.max_download_speed || 0}
                      onChangeBytes={(bytes) => setSettings({ ...settings, max_download_speed: bytes })}
                    />
                    <SpeedLimitInput
                      id="settings-max-ul-speed"
                      label="Max Upload Speed (0 = unlimited)"
                      valueBytes={settings.max_upload_speed || 0}
                      onChangeBytes={(bytes) => setSettings({ ...settings, max_upload_speed: bytes })}
                    />
                  </div>
                </div>

                <Separator className="bg-secondary" />

                {/* Bandwidth Scheduling Section */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                    <Clock className="w-4 h-4 text-indigo-400" />
                    Bandwidth Scheduling
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Auto-apply different speed limits based on time-of-day. Set 0 for unlimited.
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label htmlFor="settings-bw-day-start" className="text-sm font-medium text-foreground block">
                        Day Window Start
                      </label>
                      <Input
                        id="settings-bw-day-start"
                        type="time"
                        value={settings.bw_day_start || '08:00'}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, bw_day_start: e.target.value })}
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-bw-day-end" className="text-sm font-medium text-foreground block">
                        Day Window End
                      </label>
                      <Input
                        id="settings-bw-day-end"
                        type="time"
                        value={settings.bw_day_end || '00:00'}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, bw_day_end: e.target.value })}
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                    </div>
                    <SpeedLimitInput
                      id="settings-bw-day-limit"
                      label="Day Speed Limit"
                      valueBytes={settings.bw_day_limit || 0}
                      onChangeBytes={(bytes) => setSettings({ ...settings, bw_day_limit: bytes })}
                    />
                    <SpeedLimitInput
                      id="settings-bw-night-limit"
                      label="Night Speed Limit"
                      valueBytes={settings.bw_night_limit || 0}
                      onChangeBytes={(bytes) => setSettings({ ...settings, bw_night_limit: bytes })}
                    />
                  </div>
                </div>

                <Separator className="bg-secondary" />

                {/* Automation & Safety Section */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                    <ShieldCheck className="w-4 h-4 text-indigo-400" />
                    Automation & Safety Guards
                  </div>
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between py-1.5">
                      <div>
                        <p className="text-foreground font-medium">Pause Downloads on VPN Drop</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Automatically pause active transfers if the WireGuard tunnel goes down</p>
                      </div>
                      <ToggleSwitch
                        label="Pause downloads on VPN drop"
                        checked={settings.pause_on_vpn_drop ?? false}
                        onChange={(v) => setSettings({ ...settings, pause_on_vpn_drop: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <div>
                        <p className="text-foreground font-medium">Auto-Disconnect VPN When Idle</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Disconnect after sustained idle time with no active or waiting downloads</p>
                      </div>
                      <ToggleSwitch
                        label="Auto-disconnect VPN when idle"
                        checked={settings.auto_disconnect_when_idle ?? false}
                        onChange={(v) => setSettings({ ...settings, auto_disconnect_when_idle: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <div>
                        <p className="text-foreground font-medium">Auto-Extract Completed Archives</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Safely extract .zip and .tar archives (with zip-slip protection) on completion</p>
                      </div>
                      <ToggleSwitch
                        label="Auto-extract completed archives"
                        checked={settings.auto_extract_archives ?? false}
                        onChange={(v) => setSettings({ ...settings, auto_extract_archives: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <div>
                        <p className="text-foreground font-medium">Delete Archive After Extract</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Remove source archive file only after extraction succeeds cleanly</p>
                      </div>
                      <ToggleSwitch
                        label="Delete archive after extract"
                        checked={settings.delete_archive_after_extract ?? false}
                        onChange={(v) => setSettings({ ...settings, delete_archive_after_extract: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <div>
                        <p className="text-foreground font-medium">Enable Watch Folder</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Scan a folder for dropped .torrent and .magnet files and auto-queue them</p>
                      </div>
                      <ToggleSwitch
                        label="Enable watch folder"
                        checked={settings.watch_folder_enabled ?? false}
                        onChange={(v) => setSettings({ ...settings, watch_folder_enabled: v })}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1">
                    <div className="space-y-1.5">
                      <label htmlFor="settings-watch-folder" className="text-sm font-medium text-foreground block">
                        Watch Folder Path
                      </label>
                      <Input
                        id="settings-watch-folder"
                        value={settings.watch_folder_path || ''}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, watch_folder_path: e.target.value })}
                        placeholder="/downloads/watch"
                        disabled={!settings.watch_folder_enabled}
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary disabled:opacity-50"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-media-server-type" className="text-sm font-medium text-foreground block">
                        Media Server Refresh
                      </label>
                      <select
                        id="settings-media-server-type"
                        value={settings.media_server_type || 'auto'}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                          setSettings({ ...settings, media_server_type: e.target.value })
                        }
                        className="w-full h-10 px-3 bg-muted border border-border text-foreground rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                      >
                        <option value="auto">Auto-detect (Plex / Jellyfin)</option>
                        <option value="plex">Plex (GET)</option>
                        <option value="jellyfin">Jellyfin (POST)</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-media-server-url" className="text-sm font-medium text-foreground block">
                        Library Refresh URL
                      </label>
                      <Input
                        id="settings-media-server-url"
                        value={settings.jellyfin_webhook_url || ''}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, jellyfin_webhook_url: e.target.value })}
                        placeholder={
                          settings.media_server_type === 'plex'
                            ? 'http://plex.example.com:32400/library/sections/1/refresh'
                            : 'http://jellyfin.local:8096/Library/Refresh'
                        }
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                    </div>
                    <div className="space-y-1.5 md:col-span-2">
                      <label htmlFor="settings-media-server-token" className="text-sm font-medium text-foreground block">
                        Media Server API Token (write-only)
                      </label>
                      <Input
                        id="settings-media-server-token"
                        type="password"
                        autoComplete="new-password"
                        placeholder={
                          settings.media_server_token_set
                            ? 'Configured — leave blank to keep current'
                            : settings.media_server_type === 'plex'
                              ? 'X-Plex-Token header value'
                              : 'Optional X-Plex-Token (Plex) or X-Emby-Token (Jellyfin)'
                        }
                        value={mediaServerTokenInput}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMediaServerTokenInput(e.target.value)}
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                      <p className="text-xs text-muted-foreground">
                        Sends GET with <span className="font-mono">X-Plex-Token</span> for Plex, or POST with <span className="font-mono">X-Emby-Token</span> for Jellyfin. Leave URL blank to disable.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-disk-guard" className="text-sm font-medium text-foreground block">
                        Disk Guard Min Free Space (GB)
                      </label>
                      <Input
                        id="settings-disk-guard"
                        type="number"
                        min={0}
                        max={10000}
                        value={settings.disk_guard_min_free_gb ?? 0}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setSettings({ ...settings, disk_guard_min_free_gb: Math.max(0, parseInt(e.target.value) || 0) })
                        }
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                      <p className="text-xs text-muted-foreground">0 disables the guard. Rejects new downloads (HTTP 507) and pauses active tasks when free space drops below this threshold.</p>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-retention-days" className="text-sm font-medium text-foreground block">
                        History Retention (Days, 0 = keep forever)
                      </label>
                      <Input
                        id="settings-retention-days"
                        type="number"
                        min={0}
                        max={3650}
                        value={settings.history_retention_days ?? 90}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setSettings({ ...settings, history_retention_days: Math.max(0, parseInt(e.target.value) || 0) })
                        }
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                    </div>
                  </div>
                </div>

                <Separator className="bg-secondary" />

                {/* External Webhook Alerts Section */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                      <Webhook className="w-4 h-4 text-indigo-400" />
                      External Webhook Alerts
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isTestingWebhook}
                      onClick={handleTestWebhook}
                      className="text-xs border-border text-foreground hover:bg-accent rounded-xl gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {isTestingWebhook ? 'Sending...' : 'Test Webhook'}
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label htmlFor="settings-webhook-provider" className="text-sm font-medium text-foreground block">
                        Provider
                      </label>
                      <select
                        id="settings-webhook-provider"
                        value={settings.webhook_provider || 'generic'}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                          setSettings({ ...settings, webhook_provider: e.target.value })
                        }
                        className="w-full h-10 px-3 bg-muted border border-border text-foreground rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                      >
                        <option value="generic">Generic JSON Webhook</option>
                        <option value="discord">Discord Webhook</option>
                        <option value="slack">Slack Incoming Webhook</option>
                        <option value="ntfy">ntfy Topic URL</option>
                        <option value="telegram">Telegram Bot API</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-webhook-url" className="text-sm font-medium text-foreground block">
                        Webhook / Endpoint URL
                      </label>
                      <Input
                        id="settings-webhook-url"
                        value={settings.webhook_url || ''}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, webhook_url: e.target.value })}
                        placeholder="https://ntfy.sh/my-topic or Discord/Slack URL"
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-webhook-chat-id" className="text-sm font-medium text-foreground block">
                        Chat ID (Telegram)
                      </label>
                      <Input
                        id="settings-webhook-chat-id"
                        value={settings.webhook_chat_id || ''}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSettings({ ...settings, webhook_chat_id: e.target.value })}
                        placeholder="Optional Telegram chat_id"
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-webhook-token" className="text-sm font-medium text-foreground block">
                        Webhook / Bot Token (write-only)
                      </label>
                      <Input
                        id="settings-webhook-token"
                        type="password"
                        autoComplete="new-password"
                        placeholder={
                          settings.webhook_token_set
                            ? 'Configured — leave blank to keep current'
                            : 'Optional bearer or Telegram bot token'
                        }
                        value={webhookTokenInput}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setWebhookTokenInput(e.target.value)}
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                    </div>
                  </div>
                </div>

                <Separator className="bg-secondary" />

                {/* VPN & Firewall Settings Section */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                    <Lock className="w-4 h-4 text-indigo-400" />
                    VPN & Firewall Settings
                  </div>
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-foreground font-medium">Auto-Connect VPN on Startup</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Connect automatically to the selected server when the backend starts</p>
                      </div>
                      <ToggleSwitch
                        label="Auto-connect VPN on startup"
                        checked={settings.vpn_auto_connect ?? false}
                        onChange={(v) => setSettings({ ...settings, vpn_auto_connect: v })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-vpn-server" className="text-sm font-medium text-foreground block">
                        Startup VPN Server
                      </label>
                      <select
                        id="settings-vpn-server"
                        value={settings.vpn_auto_connect_server || ''}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                          setSettings({ ...settings, vpn_auto_connect_server: e.target.value })
                        }
                        disabled={!settings.vpn_auto_connect}
                        className="w-full h-10 px-3 bg-muted border border-border text-foreground rounded-xl focus:ring-1 focus:ring-primary focus:outline-none disabled:opacity-50"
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
                        <p className="text-foreground font-medium">Auto-Enable Kill Switch on Startup</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Install iptables/ip6tables kill switch rules automatically when the backend starts</p>
                      </div>
                      <ToggleSwitch
                        label="Auto-enable kill switch on startup"
                        checked={settings.killswitch_auto_enable ?? false}
                        onChange={(v) => setSettings({ ...settings, killswitch_auto_enable: v })}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2">
                    <div className="space-y-1.5">
                      <label htmlFor="settings-rpc-secret" className="text-sm font-medium text-foreground block">
                        Aria2 RPC Secret Token
                      </label>
                      <Input
                        id="settings-rpc-secret"
                        type="password"
                        autoComplete="new-password"
                        placeholder={
                          settings.aria2_rpc_secret_set
                            ? 'Configured — leave blank to keep current'
                            : 'RPC Secret token'
                        }
                        value={rpcSecretInput}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRpcSecretInput(e.target.value)}
                        className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                      />
                      <p className="text-xs text-muted-foreground">
                        Write-only token used by the backend to authenticate with aria2 (must match <code>rpc-secret</code> in <code>aria2.conf</code>).
                      </p>
                    </div>
                  </div>
                </div>

                <Separator className="bg-secondary" />

                {/* Notifications Section */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
                      <Bell className="w-4 h-4 text-indigo-400" />
                      Browser Notifications
                    </div>
                    <div className="flex items-center gap-2">
                      {notifPermission === 'granted' ? (
                        <span className="text-xs font-bold px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          Enabled
                        </span>
                      ) : notifPermission === 'denied' ? (
                        <span className="text-xs font-bold px-2 py-1 rounded-lg bg-red-500/10 text-red-400 border border-red-500/20">
                          Blocked
                        </span>
                      ) : notifPermission === 'unsupported' ? (
                        <span className="text-xs font-bold px-2 py-1 rounded-lg bg-slate-500/10 text-muted-foreground border border-slate-500/20">
                          Unsupported
                        </span>
                      ) : (
                        <Button
                          type="button"
                          onClick={handleRequestPermission}
                          className="text-xs font-bold px-2.5 py-1 h-auto bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 hover:bg-indigo-500/20 rounded-lg cursor-pointer"
                        >
                          Enable
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-foreground font-medium">Download Complete</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Notify when a download finishes successfully</p>
                      </div>
                      <ToggleSwitch
                        label="Notify on download complete"
                        checked={settings.notification_download_complete ?? true}
                        onChange={(v) => setSettings({ ...settings, notification_download_complete: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-foreground font-medium">Download Error</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Notify when a download fails</p>
                      </div>
                      <ToggleSwitch
                        label="Notify on download error"
                        checked={settings.notification_download_error ?? true}
                        onChange={(v) => setSettings({ ...settings, notification_download_error: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <div>
                        <p className="text-foreground font-medium">VPN Disconnect</p>
                        <p className="text-xs text-muted-foreground mt-0.5">Notify when VPN tunnel drops</p>
                      </div>
                      <ToggleSwitch
                        label="Notify on VPN disconnect"
                        checked={settings.notification_vpn_disconnect ?? true}
                        onChange={(v) => setSettings({ ...settings, notification_vpn_disconnect: v })}
                      />
                    </div>
                    {notifPermission === 'granted' && (
                      <Button
                        type="button"
                        onClick={handleTestNotification}
                        className="text-xs font-semibold px-3 py-2 h-auto bg-muted border border-border text-foreground hover:bg-accent rounded-xl cursor-pointer"
                      >
                        <Bell className="w-3.5 h-3.5 mr-1.5" />
                        Send Test Notification
                      </Button>
                    )}
                  </div>
                </div>

                <div className="settings-save-bar flex items-center justify-between gap-4">
                  <p className="text-xs text-muted-foreground hidden sm:block">
                    Changes apply live to aria2 and persist in SQLite.
                  </p>
                  <Button
                    type="submit"
                    className="bg-primary hover:brightness-110 text-primary-foreground font-semibold text-sm rounded-lg h-11 px-6 gap-2 cursor-pointer ml-auto"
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
          <Card className="glass border-border p-6 space-y-4">
            <div className="flex items-center gap-2 text-white font-bold text-sm tracking-wide">
              <Puzzle className="w-4 h-4 text-indigo-400" />
              Browser Extension & API Tokens
            </div>
            <p className="text-xs text-muted-foreground">
              Generate a revocable API token for the Download Gateway Chrome Extension or external scripts. Paste it into the extension&apos;s options page; manage or revoke issued tokens below.
            </p>
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <Input
                  aria-label="API token label"
                  placeholder="Token label"
                  value={tokenLabel}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTokenLabel(e.target.value)}
                  className="bg-muted border-border text-foreground rounded-xl sm:col-span-2"
                />
                <Input
                  aria-label="API token expiry in days"
                  type="number"
                  min={1}
                  max={365}
                  value={tokenExpiryDays}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTokenExpiryDays(parseInt(e.target.value) || 90)}
                  className="bg-muted border-border text-foreground rounded-xl"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  onClick={handleGenerateToken}
                  disabled={isGeneratingToken}
                  className="bg-primary hover:brightness-110 text-primary-foreground font-semibold text-xs rounded-xl py-4 px-4 shadow-lg shadow-indigo-950/20 gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isGeneratingToken ? 'animate-spin' : ''}`} />
                  {isGeneratingToken ? 'Generating...' : 'Generate API Token'}
                </Button>
              </div>
              {apiToken && (
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    aria-label="Generated API token"
                    value={apiToken}
                    className="bg-muted border-border text-foreground rounded-xl focus:ring-primary font-mono text-xs flex-1"
                  />
                  <Button
                    type="button"
                    aria-label="Copy API token"
                    onClick={handleCopyToken}
                    className="bg-muted border border-border text-foreground hover:bg-accent rounded-xl py-4 px-3 cursor-pointer"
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
            <Card className="glass border-border">
              <CardHeader>
                <CardTitle className="text-white font-bold text-base tracking-wide flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-indigo-400" />
                  Update Security
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground">
                  Modify account administrative password
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label htmlFor="settings-current-password" className="text-sm font-medium text-foreground block">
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
                    className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="settings-new-password" className="text-sm font-medium text-foreground block">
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
                    className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="settings-confirm-password" className="text-sm font-medium text-foreground block">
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
                    className="bg-muted border-border text-foreground rounded-xl focus:ring-primary"
                  />
                </div>
                <div className="pt-2">
                  <Button
                    type="submit"
                    className="w-full bg-primary hover:brightness-110 text-primary-foreground font-semibold text-xs rounded-xl py-5 shadow-lg shadow-indigo-950/20 hover:shadow-indigo-950/40 cursor-pointer"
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

      {/* Automation Rules, RSS, API Tokens, Backup & Diagnostics */}
      <SettingsAutomationPanel />
    </div>
  )
}
