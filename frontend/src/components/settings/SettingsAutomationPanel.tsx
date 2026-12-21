import { useState, useRef } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Route, Rss, Trash2, Plus, RefreshCw, Download, Upload, FileJson, KeyRound } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import api, { errorDetail } from '@/lib/api'
import { toast } from 'sonner'

interface RoutingRule {
  id: number
  name: string
  pattern: string
  match_type: string
  destination: string
  auto_extract: boolean
  delete_archive: boolean
  enabled: boolean
  priority: number
}

interface RssFeed {
  id: number
  name: string
  url: string
  include_regex: string | null
  exclude_regex: string | null
  destination: string | null
  enabled: boolean
  last_checked_at: string | null
}

interface ApiTokenRow {
  id: number
  label: string
  created_at: string
  expires_at: string | null
  last_used_at: string | null
  revoked_at: string | null
}

export function SettingsAutomationPanel() {
  const queryClient = useQueryClient()
  const importInputRef = useRef<HTMLInputElement>(null)

  const [ruleName, setRuleName] = useState('')
  const [rulePattern, setRulePattern] = useState('')
  const [ruleType, setRuleType] = useState('extension')
  const [ruleDest, setRuleDest] = useState('')

  const [feedName, setFeedName] = useState('')
  const [feedUrl, setFeedUrl] = useState('')
  const [feedInclude, setFeedInclude] = useState('')

  const { data: rules = [] } = useQuery<RoutingRule[]>({
    queryKey: ['automation', 'rules'],
    queryFn: async () => (await api.get<RoutingRule[]>('/automation/rules')).data,
  })

  const { data: feeds = [] } = useQuery<RssFeed[]>({
    queryKey: ['automation', 'rss'],
    queryFn: async () => (await api.get<RssFeed[]>('/automation/rss')).data,
  })

  const { data: tokens = [] } = useQuery<ApiTokenRow[]>({
    queryKey: ['auth', 'api-tokens'],
    queryFn: async () => (await api.get<ApiTokenRow[]>('/auth/api-tokens')).data,
  })

  const addRule = useMutation({
    mutationFn: async () =>
      api.post('/automation/rules', {
        name: ruleName,
        pattern: rulePattern,
        match_type: ruleType,
        destination: ruleDest,
      }),
    onSuccess: () => {
      setRuleName('')
      setRulePattern('')
      setRuleDest('')
      queryClient.invalidateQueries({ queryKey: ['automation', 'rules'] })
      toast.success('Routing rule added')
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const deleteRule = useMutation({
    mutationFn: async (id: number) => api.delete(`/automation/rules/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['automation', 'rules'] }),
    onError: (err) => toast.error(errorDetail(err)),
  })

  const addFeed = useMutation({
    mutationFn: async () =>
      api.post('/automation/rss', {
        name: feedName,
        url: feedUrl,
        include_regex: feedInclude || null,
      }),
    onSuccess: () => {
      setFeedName('')
      setFeedUrl('')
      setFeedInclude('')
      queryClient.invalidateQueries({ queryKey: ['automation', 'rss'] })
      toast.success('RSS feed added')
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const pollFeed = useMutation({
    mutationFn: async (id: number) => (await api.post<{ added: number }>(`/automation/rss/${id}/poll`)).data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['automation', 'rss'] })
      toast.success(`Polled feed — queued ${res.added} new item(s)`)
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const deleteFeed = useMutation({
    mutationFn: async (id: number) => api.delete(`/automation/rss/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['automation', 'rss'] }),
    onError: (err) => toast.error(errorDetail(err)),
  })

  const revokeToken = useMutation({
    mutationFn: async (id: number) => api.delete(`/auth/api-tokens/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'api-tokens'] })
      toast.success('Token revoked')
    },
    onError: (err) => toast.error(errorDetail(err)),
  })

  const downloadJson = async (endpoint: string, filename: string) => {
    try {
      const { data } = await api.get(endpoint)
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      toast.error(errorDetail(err))
    }
  }

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      const { data } = await api.post('/automation/settings-import', parsed)
      queryClient.invalidateQueries()
      toast.success(`Imported ${data.settings} settings, ${data.routing_rules} rules, ${data.rss_feeds} feeds`)
    } catch (err) {
      toast.error(`Import failed: ${errorDetail(err)}`)
    }
  }

  return (
    <div className="space-y-6">
      {/* Routing Rules */}
      <Card className="glass border-[#222533] p-6 space-y-4">
        <div className="flex items-center gap-2 text-white font-bold text-sm">
          <Route className="w-4 h-4 text-indigo-400" />
          Auto-Routing Rules
        </div>
        <p className="text-[11px] text-slate-500">
          Automatically move completed downloads into matching directories (e.g., extension <code>mkv,mp4</code> → <code>/Movies</code>).
        </p>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
          <Input placeholder="Rule name" value={ruleName} onChange={(e) => setRuleName(e.target.value)} className="bg-[#111625]/60 border-[#222533]" />
          <select value={ruleType} onChange={(e) => setRuleType(e.target.value)} className="h-9 px-2 rounded-lg bg-[#111625]/60 border border-[#222533] text-slate-200">
            <option value="extension">Extension</option>
            <option value="contains">Contains</option>
            <option value="regex">Regex</option>
          </select>
          <Input placeholder="mkv,mp4 or pattern" value={rulePattern} onChange={(e) => setRulePattern(e.target.value)} className="bg-[#111625]/60 border-[#222533] font-mono" />
          <div className="flex gap-2">
            <Input placeholder="/Movies" value={ruleDest} onChange={(e) => setRuleDest(e.target.value)} className="bg-[#111625]/60 border-[#222533] font-mono" />
            <Button type="button" size="sm" onClick={() => addRule.mutate()} disabled={!ruleName || !rulePattern || !ruleDest} className="bg-primary text-white cursor-pointer shrink-0">
              <Plus className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
        {rules.length > 0 && (
          <div className="divide-y divide-[#222533]/40 text-xs">
            {rules.map((r) => (
              <div key={r.id} className="flex items-center justify-between py-2 gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-200">{r.name}</span>
                  <span className="text-slate-500 ml-2 font-mono">{r.match_type}: {r.pattern} → {r.destination}</span>
                </div>
                <button type="button" onClick={() => deleteRule.mutate(r.id)} aria-label={`Delete rule ${r.name}`} className="text-rose-400 hover:text-rose-300 cursor-pointer p-1">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* RSS Feeds */}
      <Card className="glass border-[#222533] p-6 space-y-4">
        <div className="flex items-center gap-2 text-white font-bold text-sm">
          <Rss className="w-4 h-4 text-indigo-400" />
          RSS / Atom Subscriptions
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
          <Input placeholder="Feed name" value={feedName} onChange={(e) => setFeedName(e.target.value)} className="bg-[#111625]/60 border-[#222533]" />
          <Input placeholder="https://example.org/rss.xml" value={feedUrl} onChange={(e) => setFeedUrl(e.target.value)} className="bg-[#111625]/60 border-[#222533] font-mono" />
          <div className="flex gap-2">
            <Input placeholder="Include regex (optional)" value={feedInclude} onChange={(e) => setFeedInclude(e.target.value)} className="bg-[#111625]/60 border-[#222533] font-mono" />
            <Button type="button" size="sm" onClick={() => addFeed.mutate()} disabled={!feedName || !feedUrl} className="bg-primary text-white cursor-pointer shrink-0">
              <Plus className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
        {feeds.length > 0 && (
          <div className="divide-y divide-[#222533]/40 text-xs">
            {feeds.map((f) => (
              <div key={f.id} className="flex items-center justify-between py-2 gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-200">{f.name}</span>
                  <span className="text-slate-500 ml-2 font-mono truncate">{f.url}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button type="button" onClick={() => pollFeed.mutate(f.id)} aria-label={`Poll ${f.name}`} className="text-indigo-400 hover:text-white cursor-pointer p-1">
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => deleteFeed.mutate(f.id)} aria-label={`Delete feed ${f.name}`} className="text-rose-400 hover:text-rose-300 cursor-pointer p-1">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Issued API Tokens */}
      {tokens.length > 0 && (
        <Card className="glass border-[#222533] p-6 space-y-3">
          <div className="flex items-center gap-2 text-white font-bold text-sm">
            <KeyRound className="w-4 h-4 text-indigo-400" />
            Issued API Tokens
          </div>
          <div className="divide-y divide-[#222533]/40 text-xs">
            {tokens.map((t) => (
              <div key={t.id} className="flex items-center justify-between py-2 gap-2">
                <div>
                  <span className="font-semibold text-slate-200">{t.label}</span>
                  <span className="text-[10px] text-slate-500 ml-2">
                    {t.revoked_at ? 'Revoked' : `Expires ${t.expires_at ? new Date(t.expires_at).toLocaleDateString() : '—'}`}
                    {t.last_used_at ? ` · Last used ${new Date(t.last_used_at).toLocaleDateString()}` : ''}
                  </span>
                </div>
                {!t.revoked_at && (
                  <Button type="button" variant="outline" size="sm" onClick={() => revokeToken.mutate(t.id)} className="h-7 text-[11px] border-rose-500/30 text-rose-400 cursor-pointer">
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Backup / Restore / Diagnostics */}
      <Card className="glass border-[#222533] p-6 space-y-3">
        <div className="flex items-center gap-2 text-white font-bold text-sm">
          <FileJson className="w-4 h-4 text-indigo-400" />
          Backup, Restore & Diagnostics
        </div>
        <p className="text-[11px] text-slate-500">
          Exports omit secrets (API tokens, RPC secret, webhook token, WireGuard keys).
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => downloadJson('/automation/settings-export', 'download-gateway-backup.json')} className="border-[#222533] text-xs rounded-xl gap-1.5 cursor-pointer">
            <Download className="w-3.5 h-3.5" /> Export Backup
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => importInputRef.current?.click()} className="border-[#222533] text-xs rounded-xl gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Import Backup
          </Button>
          <input ref={importInputRef} type="file" accept=".json,application/json" onChange={handleImport} className="hidden" />
          <Button type="button" variant="outline" size="sm" onClick={() => downloadJson('/automation/diagnostics', 'download-gateway-diagnostics.json')} className="border-[#222533] text-xs rounded-xl gap-1.5 cursor-pointer">
            <Download className="w-3.5 h-3.5" /> Diagnostics Bundle
          </Button>
        </div>
      </Card>
    </div>
  )
}
