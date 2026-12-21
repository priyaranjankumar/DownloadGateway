import { useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Globe, Server, Upload, Trash2, Activity, Zap, ShieldCheck, KeyRound, Copy } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Button } from '@/components/ui/button'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import { useVPNServers, useVPNStatus, useVPNConnect, useUploadVPNConfigs, useDeleteVPNConfig } from '@/hooks/use-vpn'
import api, { errorDetail } from '@/lib/api'
import { toast } from 'sonner'

export default function ServerList() {
  const queryClient = useQueryClient()
  const { data: servers, isLoading } = useVPNServers()
  const { data: vpn } = useVPNStatus()
  const connectMutation = useVPNConnect()
  const uploadMutation = useUploadVPNConfigs()
  const deleteMutation = useDeleteVPNConfig()
  const { confirmAction, confirmDialog } = useConfirmDialog()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [latencies, setLatencies] = useState<Record<string, number | null>>({})
  const [probing, setProbing] = useState(false)
  const [generatedPubKey, setGeneratedPubKey] = useState('')

  const { data: keypairStatus } = useQuery<{ has_saved_key: boolean }>({
    queryKey: ['vpn', 'keypair', 'status'],
    queryFn: async () => {
      const { data } = await api.get<{ has_saved_key: boolean }>('/vpn/keypair/status')
      return data
    },
  })

  const keypairMutation = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<{ public_key: string; private_key_saved: boolean }>('/vpn/keypair', {
        save_private_key: true,
      })
      return data
    },
    onSuccess: (data) => {
      setGeneratedPubKey(data.public_key)
      queryClient.invalidateQueries({ queryKey: ['vpn', 'keypair', 'status'] })
      toast.success('Keypair generated — private key saved for template uploads')
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const dnsCheckMutation = useMutation({
    mutationFn: async () => {
      const { data } = await api.get<{ system_dns: string[]; vpn_dns: string[]; potential_leak: boolean; unexpected_dns: string[] }>('/vpn/dns-check')
      return data
    },
    onSuccess: (res) => {
      if (res.potential_leak) {
        toast.warning(`Potential DNS leak: unexpected nameserver(s) ${res.unexpected_dns.join(', ')}`)
      } else {
        toast.success(`DNS looks clean (${res.system_dns.join(', ') || 'none listed'})`)
      }
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const getFlagEmoji = (countryCode: string) => {
    if (!countryCode) return '🌐'
    const codePoints = countryCode.toUpperCase().split('').map((c) => 127397 + c.charCodeAt(0))
    return String.fromCodePoint(...codePoints)
  }

  const handleSelectServer = (serverId: string, serverName: string) => {
    if (vpn?.connected && vpn.server_id === serverId) return
    toast.promise(connectMutation.mutateAsync(serverId), {
      loading: `Switching VPN server to ${serverName}...`,
      success: `VPN connected to ${serverName}`,
      error: (err) => `Failed to connect to ${serverName}: ${errorDetail(err)}`,
    })
  }

  const handleProbeLatency = async (connectFastest = false) => {
    setProbing(true)
    try {
      const { data } = await api.get<Record<string, number | null>>('/vpn/servers/latency')
      setLatencies(data)
      if (connectFastest) {
        const best = Object.entries(data)
          .filter((entry): entry is [string, number] => typeof entry[1] === 'number')
          .sort((a, b) => a[1] - b[1])[0]
        if (best) {
          const match = servers?.find((s) => s.id === best[0])
          handleSelectServer(best[0], match?.name || best[0])
        } else {
          toast.error('No reachable server endpoints found')
        }
      } else {
        toast.success('Latency probe completed')
      }
    } catch (err) {
      toast.error(errorDetail(err))
    } finally {
      setProbing(false)
    }
  }

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!files.length) return
    if (files.length > 32 || files.some((file) => file.size > 10 * 1024)) {
      toast.error('Choose up to 32 profiles of 10 KiB each')
      return
    }
    toast.promise(uploadMutation.mutateAsync(files), {
      loading: `Uploading ${files.length} config${files.length > 1 ? 's' : ''}...`,
      success: (results) => {
        const ok = results.filter((r) => r.server_id)
        const failed = results.filter((r) => !r.server_id)
        if (failed.length > 0) {
          toast.error(failed.map((r) => `${r.filename}: ${r.message}`).join('; '))
        }
        return `${ok.length} config${ok.length !== 1 ? 's' : ''} uploaded`
      },
      error: (err) => `Upload failed: ${errorDetail(err)}`,
    })
  }

  const handleDelete = async (serverId: string, serverName: string) => {
    const ok = await confirmAction({
      title: `Delete "${serverName}"?`,
      description: 'This removes the WireGuard config file permanently.',
      confirmLabel: 'Delete',
    })
    if (!ok) return
    toast.promise(deleteMutation.mutateAsync(serverId), {
      loading: `Deleting ${serverName}...`,
      success: `${serverName} deleted`,
      error: (err) => `Failed to delete: ${errorDetail(err)}`,
    })
  }

  return (
    <Card className="flex flex-col h-full">
      {confirmDialog}
      <CardHeader className="pb-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-foreground font-bold text-lg flex items-center gap-2.5">
            <Server className="w-5 h-5 text-primary" />
            VPN Servers
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={probing} onClick={() => handleProbeLatency(false)} className="h-9 px-3 text-sm border-border text-foreground rounded-lg cursor-pointer gap-1.5">
              <Activity className="w-4 h-4" /> Ping
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={probing || !servers?.length} onClick={() => handleProbeLatency(true)} className="h-9 px-3 text-sm border-emerald-500/40 text-emerald-400 rounded-lg cursor-pointer gap-1.5">
              <Zap className="w-4 h-4" /> Fastest
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => dnsCheckMutation.mutate()} className="h-9 px-3 text-sm border-border text-foreground rounded-lg cursor-pointer gap-1.5">
              <ShieldCheck className="w-4 h-4" /> DNS Check
            </Button>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadMutation.isPending}
              className="btn-brand flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-4 h-4" /> Upload
            </button>
            <input ref={fileInputRef} type="file" accept=".conf" multiple onChange={handleUpload} className="hidden" />
          </div>
        </div>
        <CardDescription className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>WireGuard .conf files · Up to 32 profiles, 10 KiB each</span>
          <button
            type="button"
            onClick={async () => {
              if (keypairStatus?.has_saved_key) {
                const ok = await confirmAction({
                  title: 'Rotate default WireGuard keypair?',
                  description:
                    'This overwrites the saved default private key used for future template .conf uploads. Existing uploaded profiles are unchanged, and you will need to register the new public key with your VPN provider.',
                  confirmLabel: 'Rotate keypair',
                })
                if (!ok) return
              }
              keypairMutation.mutate()
            }}
            disabled={keypairMutation.isPending}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            {keypairStatus?.has_saved_key ? 'Default key saved (rotate)' : 'Generate default keypair'}
          </button>
        </CardDescription>
        {generatedPubKey && (
          <div className="flex items-center gap-2.5 bg-muted border border-primary/40 rounded-lg px-3.5 py-2.5 text-sm">
            <span className="text-muted-foreground shrink-0 font-medium">Public key:</span>
            <code className="font-mono text-primary truncate flex-1">{generatedPubKey}</code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(generatedPubKey).catch(() => {})
                toast.success('Public key copied — paste it into your VPN provider setup')
              }}
              aria-label="Copy public key"
              className="p-1.5 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <Copy className="w-4 h-4" />
            </button>
          </div>
        )}
      </CardHeader>
      <CardContent className="flex-1 overflow-hidden p-0">
        {isLoading ? (
          <div className="flex justify-center py-12">
            <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : !servers || servers.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground px-6">
            <Globe className="w-10 h-10 mx-auto mb-3 opacity-50" />
            <p className="text-base font-semibold text-foreground">No servers configured</p>
            <p className="text-sm mt-1">Upload WireGuard .conf files using the button above.</p>
          </div>
        ) : (
          <ScrollArea className="h-[460px] px-5 pb-5">
            <div className="space-y-2.5">
              {servers.map((server) => {
                const isActive = vpn?.connected && vpn.server_id === server.id
                const ms = latencies[server.id]
                return (
                  <div
                    key={server.id}
                    className={`flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border transition-colors ${
                      isActive
                        ? 'bg-emerald-500/12 border-emerald-500/45'
                        : 'bg-muted/60 border-border hover:border-primary/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectServer(server.id, server.name)}
                      className="flex items-center gap-3.5 text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <span className="text-2xl leading-none shrink-0">{getFlagEmoji(server.country_code)}</span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-foreground truncate">{server.name}</p>
                        <p className="text-xs font-mono text-muted-foreground truncate mt-0.5">{server.hostname}</p>
                      </div>
                    </button>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {server.id in latencies && (
                        <span
                          className={`text-xs font-mono font-bold px-2.5 py-1 rounded-md border tabular-nums ${
                            typeof ms === 'number'
                              ? 'text-emerald-400 bg-emerald-500/12 border-emerald-500/35'
                              : 'text-muted-foreground bg-secondary border-border'
                          }`}
                        >
                          {typeof ms === 'number' ? `${ms} ms` : 'n/a'}
                        </span>
                      )}
                      {isActive && (
                        <span className="text-xs font-bold uppercase tracking-wide text-emerald-400">
                          Active
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(server.id, server.name)}
                        aria-label={`Delete ${server.name}`}
                        className="p-2 rounded-lg text-muted-foreground hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </ScrollArea>
        )}
      </CardContent>
    </Card>
  )
}
