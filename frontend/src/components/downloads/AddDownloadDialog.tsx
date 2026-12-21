import { useState, useRef, useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { useFolderList } from '@/hooks/use-files'
import { Plus, Link as LinkIcon, FileUp, Sparkles, Clock, FolderOpen, Loader2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import { useAddDownload } from '@/hooks/use-downloads'
import { useCreateSchedule } from '@/hooks/use-schedules'
import api, { errorDetail } from '@/lib/api'
import { toast } from 'sonner'

interface AddDownloadDialogProps {
  activeCount?: number
  maxConcurrent?: number | null
}

async function submitUrisInBatch(
  uris: string[],
  submitOne: (uri: string) => Promise<unknown>
): Promise<{ added: number; failedUris: string[]; firstError: string }> {
  let added = 0
  const failedUris: string[] = []
  let firstError = ''
  for (const uri of uris) {
    try {
      await submitOne(uri)
      added += 1
    } catch (err) {
      failedUris.push(uri)
      if (!firstError) firstError = errorDetail(err)
    }
  }
  return { added, failedUris, firstError }
}

export default function AddDownloadDialog({ activeCount, maxConcurrent }: AddDownloadDialogProps) {
  const [searchParams, setSearchParams] = useSearchParams()
  const { confirmAction, confirmDialog } = useConfirmDialog()
  const [open, setOpen] = useState(false)
  const [activeTab, setActiveTab] = useState('uris')
  const [urisInput, setUrisInput] = useState('')

  // Support Header "+" (?new=1) and PWA share_target (?url= / ?text=)
  useEffect(() => {
    const isNew = searchParams.get('new') === '1'
    const sharedUrl = searchParams.get('url') || searchParams.get('text')
    if (isNew || sharedUrl) {
      setOpen(true)
      if (sharedUrl) setUrisInput(sharedUrl)
      const next = new URLSearchParams(searchParams)
      next.delete('new')
      next.delete('url')
      next.delete('text')
      next.delete('title')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])
  const [separateLines, setSeparateLines] = useState(true)
  const [torrentB64, setTorrentB64] = useState('')
  const [torrentName, setTorrentName] = useState('')
  const [downloadDir, setDownloadDir] = useState('')
  const [scheduleEnabled, setScheduleEnabled] = useState(false)
  const [scheduleAt, setScheduleAt] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  
  const addDownloadMutation = useAddDownload()
  const createScheduleMutation = useCreateSchedule()
  const { data: dirGroupsRaw, isLoading: foldersLoading } = useFolderList()
  const dirGroups = Array.isArray(dirGroupsRaw) ? dirGroupsRaw : []

  // Convert uploaded torrent file to base64
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setTorrentName(file.name)
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      // base64 payload is the content after "data:application/x-bittorrent;base64,"
      const b64 = result.split(',')[1]
      setTorrentB64(b64)
    }
    reader.readAsDataURL(file)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    const options: Record<string, string> = {}
    if (downloadDir.trim()) {
      options.dir = downloadDir.trim()
    }

    const hasOptions = Object.keys(options).length > 0
    const freeSlots =
      maxConcurrent !== null && maxConcurrent !== undefined && activeCount !== undefined
        ? Math.max(0, maxConcurrent - activeCount)
        : null

    setIsSubmitting(true)
    try {
      if (scheduleEnabled) {
        if (!scheduleAt.trim()) {
          toast.error('Please choose a schedule date and time')
          return
        }
        const parsedDate = new Date(scheduleAt)
        if (Number.isNaN(parsedDate.getTime())) {
          toast.error('Please enter a valid schedule date and time')
          return
        }
        const utcDate = parsedDate.toISOString()
        const scheduledLabel = parsedDate.toLocaleString()

        if (activeTab === 'uris') {
          const uris = urisInput.split('\n').map((u) => u.trim()).filter((u) => u.length > 0)
          if (uris.length === 0) {
            toast.error('Please enter at least one URL')
            return
          }

          if (separateLines && uris.length > 1) {
            const { added, failedUris, firstError } = await submitUrisInBatch(uris, (uri) =>
              createScheduleMutation.mutateAsync({
                uris: [uri],
                schedule_at: utcDate,
                ...(hasOptions ? { options } : {}),
              })
            )
            if (added > 0) {
              toast.success(`Scheduled ${added} download${added !== 1 ? 's' : ''} for ${scheduledLabel}`)
            }
            if (failedUris.length > 0) {
              toast.error(`Failed to schedule ${failedUris.length}: ${firstError}`)
              setUrisInput(failedUris.join('\n'))
              return
            }
          } else {
            await toast.promise(
              createScheduleMutation.mutateAsync({
                uris,
                schedule_at: utcDate,
                ...(hasOptions ? { options } : {}),
              }),
              {
                loading: 'Scheduling download...',
                success: `Download scheduled for ${scheduledLabel}`,
                error: (err) => `Failed to schedule: ${errorDetail(err)}`,
              }
            )
          }
        } else {
          if (!torrentB64) {
            toast.error('Please upload a torrent file')
            return
          }
          await toast.promise(
            createScheduleMutation.mutateAsync({
              torrent: torrentB64,
              schedule_at: utcDate,
              ...(hasOptions ? { options } : {}),
            }),
            {
              loading: 'Scheduling download...',
              success: `Download scheduled for ${scheduledLabel}`,
              error: (err) => `Failed to schedule: ${errorDetail(err)}`,
            }
          )
        }
      } else {
        if (activeTab === 'uris') {
          const uris = urisInput
            .split('\n')
            .map((u) => u.trim())
            .filter((u) => u.length > 0)

          if (uris.length === 0) {
            toast.error('Please enter at least one URL')
            return
          }

          if (separateLines && uris.length > 1) {
            const { added, failedUris, firstError } = await submitUrisInBatch(uris, (uri) =>
              addDownloadMutation.mutateAsync({ uris: [uri], options })
            )
            if (added > 0) {
              if (freeSlots !== null && added > freeSlots) {
                const starting = Math.min(added, freeSlots)
                const queued = added - starting
                toast.success(
                  starting > 0
                    ? `Added ${added} downloads (${starting} starting, ${queued} queued)`
                    : `Added ${added} downloads to queue`
                )
              } else {
                toast.success(`Added ${added} downloads`)
              }
            }
            if (failedUris.length > 0) {
              toast.error(`Failed to add ${failedUris.length}: ${firstError}`)
              setUrisInput(failedUris.join('\n'))
              return
            }
          } else {
            // Duplicate warning check for single URI
            if (uris.length === 1) {
              try {
                const { data: dup } = await api.get<{ duplicate: boolean; source: string | null; name: string | null }>(
                  '/downloads/check-duplicate',
                  { params: { uri: uris[0] } }
                )
                if (dup.duplicate) {
                  const ok = await confirmAction({
                    title: 'Possible Duplicate',
                    description: `"${dup.name || uris[0]}" already exists in your ${dup.source}. Queue it anyway?`,
                    confirmLabel: 'Queue Anyway',
                    destructive: false,
                  })
                  if (!ok) return
                }
              } catch {
                // Non-blocking check
              }
            }
            await toast.promise(
              addDownloadMutation.mutateAsync({
                uris,
                options,
              }),
              {
                loading: 'Submitting task to aria2...',
                success: freeSlots === 0 ? 'Added to queue (all slots are busy)' : 'Task added successfully!',
                error: (err) => `Failed to add task: ${errorDetail(err)}`,
              }
            )
          }
        } else {
          if (!torrentB64) {
            toast.error('Please upload a torrent file')
            return
          }

          await toast.promise(
            addDownloadMutation.mutateAsync({
              torrent: torrentB64,
              options,
            }),
            {
              loading: 'Uploading torrent metadata to aria2...',
              success: freeSlots === 0 ? 'Torrent added to queue!' : 'Torrent download initialized!',
              error: (err) => `Failed to start torrent: ${errorDetail(err)}`,
            }
          )
        }
      }

      // Reset form states
      setUrisInput('')
      setSeparateLines(true)
      setTorrentB64('')
      setTorrentName('')
      setDownloadDir('')
      setScheduleEnabled(false)
      setScheduleAt('')
      if (fileInputRef.current) fileInputRef.current.value = ''
      setOpen(false)
    } catch {
      // Errors handled by toast.promise
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <>
    {confirmDialog}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button className="bg-primary hover:brightness-110 text-primary-foreground font-semibold text-xs rounded-xl py-4.5 px-4 shadow-lg shadow-indigo-950/20 hover:shadow-indigo-950/40 gap-1.5 cursor-pointer" />}>
        <Plus className="w-4 h-4" />
        Add Task
      </DialogTrigger>
      <DialogContent className="glass border-border sm:max-w-lg text-foreground">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle className="text-white font-bold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-indigo-400" />
              Add New Download Task
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Submit HTTP/FTP links, magnet URIs, or upload .torrent files directly.
            </DialogDescription>
          </DialogHeader>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="py-4 space-y-4">
            <TabsList className="bg-muted border border-border rounded-xl p-1 h-auto w-full grid grid-cols-2">
              <TabsTrigger
                value="uris"
                className="rounded-lg py-2 text-xs font-semibold data-active:bg-primary data-active:text-primary-foreground focus:outline-none"
              >
                <LinkIcon className="w-4 h-4 mr-1.5" />
                URL / Magnet Links
              </TabsTrigger>
              <TabsTrigger
                value="torrent"
                className="rounded-lg py-2 text-xs font-semibold data-active:bg-primary data-active:text-primary-foreground focus:outline-none"
              >
                <FileUp className="w-4 h-4 mr-1.5" />
                Torrent Upload
              </TabsTrigger>
            </TabsList>

            <TabsContent value="uris" className="space-y-3">
              <label className="text-sm font-medium text-foreground block">
                Resource URLs (one per line)
              </label>
              <textarea
                placeholder="https://example.com/file.zip&#10;magnet:?xt=urn:btih:..."
                value={urisInput}
                onChange={(e) => setUrisInput(e.target.value)}
                className="w-full min-h-[120px] bg-muted border border-border rounded-xl p-3 text-foreground text-xs font-mono focus:ring-1 focus:ring-primary focus:outline-none resize-none placeholder:text-slate-700"
              />
              <div className="flex items-center justify-between gap-3 pt-1">
                <div>
                  <p className="text-xs font-semibold text-foreground">Each line is a separate download</p>
                  <p className="text-xs text-muted-foreground">
                    {separateLines
                      ? 'Lines are queued one by one in order.'
                      : 'Lines are treated as mirrors for a single download.'}
                  </p>
                </div>
                <Switch
                  checked={separateLines}
                  onCheckedChange={setSeparateLines}
                  className="data-checked:bg-primary data-unchecked:bg-secondary cursor-pointer"
                />
              </div>
            </TabsContent>

            <TabsContent value="torrent" className="space-y-3">
              <label className="text-sm font-medium text-foreground block">
                Torrent File (.torrent)
              </label>
              <div
                className="border-2 border-dashed border-border hover:border-primary/40 rounded-2xl p-6 text-center cursor-pointer bg-muted hover:bg-muted transition-colors flex flex-col items-center justify-center space-y-2"
                onClick={() => fileInputRef.current?.click()}
              >
                <FileUp className="w-8 h-8 text-muted-foreground" />
                <p className="text-xs text-foreground font-semibold">
                  {torrentName || 'Click to select or drop a torrent file here'}
                </p>
                <p className="text-xs text-muted-foreground">Supports .torrent binary file format</p>
                <input
                  type="file"
                  ref={fileInputRef}
                  accept=".torrent"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
            </TabsContent>

            {/* Download Location */}
            <div className="space-y-1.5 border-t border-border pt-4">
              <label className="text-sm font-medium text-foreground block">
                Download To (Optional)
              </label>
              {foldersLoading ? (
                <div className="flex items-center gap-2 bg-muted border border-border rounded-xl p-3 text-xs text-muted-foreground">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading folders…
                </div>
              ) : (
                <Select value={downloadDir || '__default__'} onValueChange={(v) => setDownloadDir(!v || v === '__default__' ? '' : v)}>
                  <SelectTrigger className="w-full bg-muted border-border text-foreground rounded-xl py-5 text-xs hover:bg-muted cursor-pointer">
                    <FolderOpen className="w-4 h-4 text-muted-foreground shrink-0" />
                    <SelectValue placeholder="Default (/downloads)" />
                  </SelectTrigger>
                  <SelectContent className="bg-card border-border text-foreground rounded-xl">
                    <SelectItem value="__default__" className="text-sm rounded-lg focus:bg-primary/20 focus:text-foreground cursor-pointer">
                      Default (/downloads)
                    </SelectItem>
                    {dirGroups.filter((g) => g && g.root).map((group, idx) => (
                      <SelectGroup key={group.root}>
                        {idx > 0 && <SelectSeparator />}
                        <SelectLabel className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                          {group.root}
                        </SelectLabel>
                        <SelectItem
                          value={group.root}
                          className="text-sm rounded-lg focus:bg-primary/20 focus:text-foreground cursor-pointer font-medium"
                        >
                          {group.root}
                        </SelectItem>
                        {(group.dirs ?? []).map((dir) => (
                          <SelectItem
                            key={`${group.root}/${dir}`}
                            value={`${group.root}/${dir}`}
                            className="text-sm rounded-lg focus:bg-primary/20 focus:text-foreground cursor-pointer pl-4"
                          >
                            └ {dir}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Schedule Toggle */}
            <div className="space-y-2 border-t border-border pt-4">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  Schedule for Later
                </label>
                <Switch
                  checked={scheduleEnabled}
                  onCheckedChange={setScheduleEnabled}
                  className="data-checked:bg-primary data-unchecked:bg-secondary cursor-pointer"
                />
              </div>
              {scheduleEnabled && (
                <input
                  type="datetime-local"
                  value={scheduleAt}
                  onChange={(e) => setScheduleAt(e.target.value)}
                  min={new Date().toISOString().slice(0, 16)}
                  className="w-full bg-muted border border-border rounded-xl p-3 text-foreground text-xs focus:ring-1 focus:ring-primary focus:outline-none"
                  required={scheduleEnabled}
                />
              )}
            </div>
          </Tabs>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              className="border-border hover:bg-accent text-muted-foreground hover:text-white rounded-xl py-5 px-4 font-semibold text-xs cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="bg-primary hover:brightness-110 text-primary-foreground font-semibold text-xs rounded-xl py-5 px-5 shadow-lg shadow-indigo-950/20 hover:shadow-indigo-950/40 cursor-pointer"
              disabled={isSubmitting || addDownloadMutation.isPending || createScheduleMutation.isPending}
            >
              {isSubmitting || addDownloadMutation.isPending || createScheduleMutation.isPending
                ? (scheduleEnabled ? 'Scheduling...' : 'Adding task...')
                : (scheduleEnabled ? 'Schedule Download' : 'Start Download')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    </>
  )
}
