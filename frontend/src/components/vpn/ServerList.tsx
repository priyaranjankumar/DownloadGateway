import { isAxiosError } from 'axios'
import { useRef } from 'react'
import { Globe, Server, Upload, Trash2 } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useVPNServers, useVPNStatus, useVPNConnect, useUploadVPNConfigs, useDeleteVPNConfig } from '@/hooks/use-vpn'
import { toast } from 'sonner'

function errorDetail(error: Error) {
  const detail = isAxiosError(error) && error.response?.data?.detail
  return typeof detail === 'string' ? detail : error.message
}

export default function ServerList() {
  const { data: servers, isLoading } = useVPNServers()
  const { data: vpn } = useVPNStatus()
  const connectMutation = useVPNConnect()
  const uploadMutation = useUploadVPNConfigs()
  const deleteMutation = useDeleteVPNConfig()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const getFlagEmoji = (countryCode: string) => {
    if (!countryCode) return '🌐'
    const codePoints = countryCode
      .toUpperCase()
      .split('')
      .map((char) => 127397 + char.charCodeAt(0))
    return String.fromCodePoint(...codePoints)
  }

  const handleSelectServer = async (serverId: string, serverName: string) => {
    if (vpn?.connected && vpn.server_id === serverId) return

    toast.promise(connectMutation.mutateAsync(serverId), {
      loading: `Switching VPN server to ${serverName}...`,
      success: `VPN connected to ${serverName}`,
      error: (err) => `Failed to connect to ${serverName}: ${errorDetail(err)}`,
    })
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

  const handleDelete = (serverId: string, serverName: string) => {
    if (!window.confirm(`Delete config "${serverName}"? This cannot be undone.`)) return

    toast.promise(deleteMutation.mutateAsync(serverId), {
      loading: `Deleting ${serverName}...`,
      success: `${serverName} deleted`,
      error: (err) => `Failed to delete: ${errorDetail(err)}`,
    })
  }

  return (
    <Card className="glass border-[#222533] flex flex-col h-full">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-white font-bold text-base tracking-wide flex items-center gap-2">
            <Server className="w-5 h-5 text-indigo-400" />
            VPN Servers
          </CardTitle>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadMutation.isPending}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 border border-indigo-500/30 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".conf"
            multiple
            onChange={handleUpload}
            className="hidden"
          />
        </div>
        <CardDescription className="text-xs text-slate-500">
          WireGuard .conf files · Up to 32 profiles, 10 KiB each
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1 p-0 overflow-hidden min-h-[300px]">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-20 h-full text-xs text-slate-500 font-semibold">
            <div className="w-8 h-8 border-4 border-[#4f46e5] border-t-transparent rounded-full animate-spin mb-3" />
            Scanning configs...
          </div>
        ) : !servers || servers.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-8 text-center text-slate-500 h-full">
            <Globe className="w-10 h-10 text-slate-600 mb-2 stroke-[1.2]" />
            <p className="text-sm font-semibold text-slate-400">No servers found</p>
            <p className="text-[11px] max-w-[220px] mt-1 leading-normal">
              Upload WireGuard <code className="font-mono bg-[#111625] px-1 py-0.5 rounded text-slate-400 text-[10px]">.conf</code> files to add VPN servers.
            </p>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadMutation.isPending}
              className="mt-4 flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 border border-indigo-500/30 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Configs
            </button>
          </div>
        ) : (
          <ScrollArea className="h-[360px] px-6 py-2">
            <div className="space-y-1.5 pb-4">
              {servers.map((srv) => {
                const isActive = vpn?.connected && vpn.server_id === srv.id
                return (
                  <div key={srv.id} className="flex items-center gap-1">
                    <button
                      onClick={() => handleSelectServer(srv.id, srv.name)}
                      disabled={connectMutation.isPending || deleteMutation.isPending}
                      className={`flex-1 flex items-center justify-between p-3 rounded-xl border text-left transition-all duration-200 cursor-pointer ${
                        isActive
                          ? 'bg-gradient-to-r from-[#4f46e5]/20 to-[#7c3aed]/10 text-white border-[#4f46e5] font-semibold pl-4'
                          : 'bg-[#111625]/20 hover:bg-[#111625]/60 border-[#222533]/40 hover:border-[#222533] text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="text-xl" role="img" aria-label={srv.country}>
                          {getFlagEmoji(srv.country_code)}
                        </span>
                        <div>
                          <span className="text-xs font-semibold block">{srv.city || srv.name}</span>
                          <span className="text-[10px] text-slate-500 font-mono block uppercase">
                            {srv.country_code || 'CONFIG'}
                          </span>
                        </div>
                      </div>
                      {isActive && (
                        <div className="w-2 h-2 rounded-full bg-emerald-500 glow-connected" />
                      )}
                    </button>
                    {!isActive && (
                      <button
                        onClick={() => handleDelete(srv.id, srv.name)}
                        disabled={!vpn || deleteMutation.isPending || connectMutation.isPending}
                        className="p-2 rounded-lg text-slate-600 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer disabled:opacity-50"
                        aria-label={`Delete ${srv.name}`}
                        title={`Delete ${srv.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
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
