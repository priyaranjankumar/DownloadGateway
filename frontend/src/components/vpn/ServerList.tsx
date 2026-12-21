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
    <Card className="glass border-[#222533] flex flex-col h-full">
      {confirmDialog}
      <CardHeader className="pb-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-white font-bold text-base tracking-wide flex items-center gap-2">
            <Server className="w-5 h-5 text-indigo-400" />
            VPN Servers
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" disabled={probing} onClick={() => handleProbeLatency(false)} className="h-7 text-[11px] border-[#222533] text-slate-300 rounded-lg cursor-pointer gap-1">
              <Activity className="w-3 h-3" /> Ping
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={probing || !servers?.length} onClick={() => handleProbeLatency(true)} className="h-7 text-[11px] border-emerald-500/30 text-emerald-300 rounded-lg cursor-pointer gap-1">
              <Zap className="w-3 h-3" /> Fastest
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => dnsCheckMutation.mutate()} className="h-7 text-[11px] border-[#222533] text-slate-300 rounded-lg cursor-pointer gap-1">
              <ShieldCheck className="w-3 h-3" /> DNS Check
            </Button>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadMutation.isPending}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 border border-indigo-500/30 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" /> Upload
            </button>
            <input ref={fileInputRef} type="file" accept=".conf" multiple onChange={handleUpload} className="hidden" />
          </div>
        </div>
        <CardDescription className="text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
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
            className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-white cursor-pointer"
          >
            <KeyRound className="w-3 h-3" />
            {keypairStatus?.has_saved_key ? 'Default key saved (rotate)' : 'Generate default keypair'}
          </button>
        </CardDescription>
        {generatedPubKey && (
          <div className="flex items-center gap-2 bg-[#0c101d] border border-indigo-500/30 rounded-xl px-3 py-2 text-[11px]">
            <span className="text-slate-400 shrink-0">Public key:</span>
            <code className="font-mono text-indigo-300 truncate flex-1">{generatedPubKey}</code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(generatedPubKey).catch(() => {})
                toast.success('Public key copied — paste it into Surfshark manual setup')
              }}
              aria-label="Copy public key"
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </CardHeader>
      <CardContent className="flex-1 overflow-hidden p-0">
        {isLoading ? (
          <div className="flex justify-center py-12">
            <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : !servers || servers.length === 0 ? (
          <div className="text-center py-12 text-slate-500 px-6">
            <Globe className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="text-sm font-medium text-slate-400">No servers configured</p>
            <p className="text-xs mt-1">Upload WireGuard .conf files using the button above.</p>
          </div>
        ) : (
          <ScrollArea className="h-[420px] px-4 pb-4">
            <div className="space-y-2">
              {servers.map((server) => {
                const isActive = vpn?.connected && vpn.server_id === server.id
                const ms = latencies[server.id]
                return (
                  <div
                    key={server.id}
                    className={`flex items-center justify-between p-3 rounded-xl border transition-all ${
                      isActive ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-[#111625]/40 border-[#222533]/50 hover:border-indigo-500/30'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectServer(server.id, server.name)}
                      className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <span className="text-xl">{getFlagEmoji(server.country_code)}</span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{server.name}</p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">{server.hostname}</p>
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      {server.id in latencies && (
                        <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${typeof ms === 'number' ? 'text-emerald-400 bg-emerald-500/10' : 'text-slate-500 bg-white/5'}`}>
                          {typeof ms === 'number' ? `${ms}ms` : 'n/a'}
                        </span>
                      )}
                      {isActive && (
                        <span className="text-[10px] font-bold uppercase text-emerald-400">Active</span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(server.id, server.name)}
                        aria-label={`Delete ${server.name}`}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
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
