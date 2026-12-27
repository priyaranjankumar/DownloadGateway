import { useState, useRef, useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { Plus, Link as LinkIcon, FileUp, Sparkles, Clock } from 'lucide-react'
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
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import { useAddBatchDownloads, useAddDownload } from '@/hooks/use-downloads'
import { useCreateSchedule } from '@/hooks/use-schedules'
import { DownloadDirSelect } from './DownloadDirSelect'
import {
  AdvancedFieldKey,
  AdvancedOptionErrors,
  AdvancedOptionsFields,
} from './AdvancedOptionsFields'
import {
  AdvancedOptionsState,
  INITIAL_ADVANCED_OPTIONS,
  MAX_BATCH_ITEMS,
  MAX_CONN_PER_SERVER,
  MAX_SPLIT,
  MIN_CONN_PER_SERVER,
  MIN_SPLIT,
  TORRENT_HARD_LIMIT_BYTES,
  TORRENT_SOFT_LIMIT_BYTES,
  formatChecksumOption,
  formatLocalDatetimeInput,
  isSensitiveHeader,
  parseRawHeaders,
  validateChecksum,
  validateHeaderRows,
  validateIntInRange,
  validateOutFilename,
} from '@/lib/download-options'
import { DownloadOptions } from '@/types/downloads'
import api, { errorDetail } from '@/lib/api'
import { formatBytes } from '@/lib/utils'
import { toast } from 'sonner'

interface AddDownloadDialogProps {
  activeCount?: number
  maxConcurrent?: number | null
}

function stripSensitiveHeaders(state: AdvancedOptionsState): AdvancedOptionsState {
  const headerRows = state.headerRows.map((row) =>
    isSensitiveHeader(row.name) ? { ...row, value: '' } : row
  )
  const rawHeadersText = state.rawHeadersText
    .split(/\r?\n/)
    .map((line) => {
      const idx = line.indexOf(':')
      if (idx === -1) return line
      const name = line.slice(0, idx).trim()
      return isSensitiveHeader(name) ? `${name}: ` : line
    })
    .join('\n')
  return { ...state, headerRows, rawHeadersText }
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
  const [torrentSizeWarning, setTorrentSizeWarning] = useState('')
  const [torrentDragActive, setTorrentDragActive] = useState(false)
  const torrentDragDepthRef = useRef(0)
  const [downloadDir, setDownloadDir] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [advanced, setAdvanced] = useState<AdvancedOptionsState>(INITIAL_ADVANCED_OPTIONS)
  const [advErrors, setAdvErrors] = useState<AdvancedOptionErrors>({})
  const [scheduleEnabled, setScheduleEnabled] = useState(false)
  const [scheduleAt, setScheduleAt] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const outRef = useRef<HTMLInputElement>(null)
  const headersRef = useRef<HTMLTextAreaElement | HTMLInputElement>(null)
  const checksumRef = useRef<HTMLInputElement>(null)
  const splitRef = useRef<HTMLInputElement>(null)
  const maxConnRef = useRef<HTMLInputElement>(null)

  const addDownloadMutation = useAddDownload()
  const addBatchMutation = useAddBatchDownloads()
  const createScheduleMutation = useCreateSchedule()

  const parsedUris = urisInput
    .split('\n')
    .map((u) => u.trim())
    .filter((u) => u.length > 0)
  const isTorrentTab = activeTab === 'torrent'
  const isBatchMode = !isTorrentTab && separateLines && parsedUris.length > 1
  const hasMagnetUri = !isTorrentTab && parsedUris.some((u) => u.toLowerCase().startsWith('magnet:'))

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      // Clear sensitive header secrets and validation errors when closing/cancelling.
      setAdvanced((prev) => stripSensitiveHeaders(prev))
      setAdvErrors({})
      setTorrentDragActive(false)
      torrentDragDepthRef.current = 0
    }
  }

  const resetForm = () => {
    setUrisInput('')
    setSeparateLines(true)
    setTorrentB64('')
    setTorrentName('')
    setTorrentSizeWarning('')
    setTorrentDragActive(false)
    torrentDragDepthRef.current = 0
    setDownloadDir('')
    setAdvancedOpen(false)
    setAdvanced(INITIAL_ADVANCED_OPTIONS)
    setAdvErrors({})
    setScheduleEnabled(false)
    setScheduleAt('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const validateSingleField = (field: AdvancedFieldKey): string | null => {
    if (field === 'out') {
      if (isTorrentTab || isBatchMode) return null
      return validateOutFilename(advanced.out)
    }
    if (field === 'headers') {
      if (isTorrentTab) return null
      if (advanced.rawHeadersMode) {
        const parsed = parseRawHeaders(advanced.rawHeadersText)
        if (parsed.error) return parsed.error
        return validateHeaderRows(parsed.rows).error
      }
      return validateHeaderRows(advanced.headerRows).error
    }
    if (field === 'checksum') {
      if (isTorrentTab || isBatchMode) return null
      return validateChecksum(advanced.checksumAlgo, advanced.checksumDigest)
    }
    if (field === 'split') {
      if (isTorrentTab) return null
      return validateIntInRange(advanced.split, MIN_SPLIT, MAX_SPLIT, 'Splits')
    }
    if (field === 'maxConn') {
      if (isTorrentTab) return null
      return validateIntInRange(
        advanced.maxConn,
        MIN_CONN_PER_SERVER,
        MAX_CONN_PER_SERVER,
        'Connections per server'
      )
    }
    return null
  }

  const handleValidateField = (field: AdvancedFieldKey) => {
    const err = validateSingleField(field)
    setAdvErrors((prev) => {
      if (!err) {
        if (!(field in prev)) return prev
        const next = { ...prev }
        delete next[field]
        return next
      }
      return { ...prev, [field]: err }
    })
  }

  const handleClearFieldError = (field: AdvancedFieldKey) => {
    setAdvErrors((prev) => {
      if (!(field in prev)) return prev
      const next = { ...prev }
      delete next[field]
      return next
    })
  }

  const focusField = (field: AdvancedFieldKey) => {
    const map: Record<AdvancedFieldKey, React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>> = {
      out: outRef,
      headers: headersRef,
      checksum: checksumRef,
      split: splitRef,
      maxConn: maxConnRef,
    }
    requestAnimationFrame(() => {
      map[field].current?.focus()
    })
  }

  // Validate and encode an uploaded or dropped .torrent file as base64
  const processTorrentFile = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.torrent')) {
      toast.error('Please select a valid .torrent file.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    if (file.size > TORRENT_HARD_LIMIT_BYTES) {
      toast.error(
        `Torrent file is too large (${formatBytes(file.size)}). Maximum allowed size is 10 MiB.`
      )
      setTorrentB64('')
      setTorrentName('')
      setTorrentSizeWarning('')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    if (file.size > TORRENT_SOFT_LIMIT_BYTES) {
      setTorrentSizeWarning(
        `Large torrent file (${formatBytes(file.size)}). Base64 upload is ~33% larger (limit: 10 MiB).`
      )
    } else {
      setTorrentSizeWarning('')
    }

    setTorrentName(file.name)
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      // base64 payload is the content after "data:application/x-bittorrent;base64,"
      const b64 = result.split(',')[1] || ''
      setTorrentB64(b64)
    }
    reader.readAsDataURL(file)
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    processTorrentFile(file)
  }

  const handleTorrentDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    torrentDragDepthRef.current += 1
    setTorrentDragActive(true)
  }

  const handleTorrentDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
  }

  const handleTorrentDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    torrentDragDepthRef.current = Math.max(0, torrentDragDepthRef.current - 1)
    if (torrentDragDepthRef.current === 0) {
      setTorrentDragActive(false)
    }
  }

  const handleTorrentDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    torrentDragDepthRef.current = 0
    setTorrentDragActive(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    processTorrentFile(file)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    const fieldOrder: AdvancedFieldKey[] = ['out', 'headers', 'checksum', 'split', 'maxConn']
    const nextErrors: AdvancedOptionErrors = {}
    for (const key of fieldOrder) {
      const err = validateSingleField(key)
      if (err) nextErrors[key] = err
    }
    if (Object.keys(nextErrors).length > 0) {
      setAdvErrors(nextErrors)
      setAdvancedOpen(true)
      const firstKey = fieldOrder.find((k) => Boolean(nextErrors[k]))
      if (firstKey) focusField(firstKey)
      return
    }

    const options: DownloadOptions = {}
    if (downloadDir.trim()) {
      options.dir = downloadDir.trim()
    }
    if (!isTorrentTab && !isBatchMode && advanced.out.trim()) {
      options.out = advanced.out.trim()
    }
    if (!isTorrentTab) {
      const headerRows = advanced.rawHeadersMode
        ? parseRawHeaders(advanced.rawHeadersText).rows
        : advanced.headerRows
      const { headers } = validateHeaderRows(headerRows)
      if (headers.length > 0) {
        options.header = headers
      }
    }
    if (!isTorrentTab && !isBatchMode) {
      const checksum = formatChecksumOption(advanced.checksumAlgo, advanced.checksumDigest)
      if (checksum) options.checksum = checksum
    }
    if (!isTorrentTab && advanced.split.trim()) {
      options.split = advanced.split.trim()
    }
    if (!isTorrentTab && advanced.maxConn.trim()) {
      options['max-connection-per-server'] = advanced.maxConn.trim()
    }
    if (advanced.maxDownloadLimit > 0) {
      options['max-download-limit'] = String(advanced.maxDownloadLimit)
    }
    if (advanced.maxUploadLimit > 0) {
      options['max-upload-limit'] = String(advanced.maxUploadLimit)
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
          if (parsedUris.length === 0) {
            toast.error('Please enter at least one URL')
            return
          }

          if (separateLines && parsedUris.length > 1) {
            const { added, failedUris, firstError } = await submitUrisInBatch(parsedUris, (uri) =>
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
                uris: parsedUris,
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
          if (parsedUris.length === 0) {
            toast.error('Please enter at least one URL')
            return
          }

          if (separateLines && parsedUris.length > 1) {
            if (parsedUris.length > MAX_BATCH_ITEMS) {
              toast.error(`Batch add supports at most ${MAX_BATCH_ITEMS} URLs at a time.`)
              return
            }
            const res = await addBatchMutation.mutateAsync({
              items: parsedUris.map((uri) => ({ uris: [uri] })),
              ...(hasOptions ? { options } : {}),
              skip_duplicates: false,
            })
            const failedUris = res.results
              .filter((r) => !r.ok && !r.skipped)
              .map((r) => r.uri)
            const firstError =
              res.results.find((r) => !r.ok && !r.skipped && r.error)?.error || 'Unknown error'

            if (res.succeeded > 0) {
              const skippedSuffix = res.skipped > 0 ? ` (${res.skipped} skipped)` : ''
              if (freeSlots !== null && res.succeeded > freeSlots) {
                const starting = Math.min(res.succeeded, freeSlots)
                const queued = res.succeeded - starting
                toast.success(
                  starting > 0
                    ? `Added ${res.succeeded} downloads (${starting} starting, ${queued} queued)${skippedSuffix}`
                    : `Added ${res.succeeded} downloads to queue${skippedSuffix}`
                )
              } else {
                toast.success(`Added ${res.succeeded} downloads${skippedSuffix}`)
              }
            } else if (res.skipped > 0 && res.failed === 0) {
              toast.info(`Skipped ${res.skipped} duplicate download(s)`)
            }

            if (failedUris.length > 0) {
              toast.error(`Failed to add ${failedUris.length}: ${firstError}`)
              setUrisInput(failedUris.join('\n'))
              return
            }
          } else {
            // Duplicate warning check for single URI
            if (parsedUris.length === 1) {
              try {
                const { data: dup } = await api.get<{ duplicate: boolean; source: string | null; name: string | null }>(
                  '/downloads/check-duplicate',
                  { params: { uri: parsedUris[0] } }
                )
                if (dup.duplicate) {
                  const ok = await confirmAction({
                    title: 'Possible Duplicate',
                    description: `"${dup.name || parsedUris[0]}" already exists in your ${dup.source}. Queue it anyway?`,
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
                uris: parsedUris,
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

      resetForm()
      setOpen(false)
    } catch (err) {
      if (activeTab === 'uris' && separateLines && parsedUris.length > 1 && !scheduleEnabled) {
        toast.error(`Failed to add batch: ${errorDetail(err)}`)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const busy =
    isSubmitting ||
    addDownloadMutation.isPending ||
    addBatchMutation.isPending ||
    createScheduleMutation.isPending

  return (
    <>
    {confirmDialog}
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button className="bg-primary hover:brightness-110 text-primary-foreground font-semibold text-xs rounded-xl py-4.5 px-4 shadow-lg shadow-indigo-950/20 hover:shadow-indigo-950/40 gap-1.5 cursor-pointer" />}>
        <Plus className="w-4 h-4" />
        Add Task
      </DialogTrigger>
      <DialogContent className="glass border-border sm:max-w-xl max-h-[90vh] overflow-y-auto text-foreground">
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
              <label htmlFor="add-uris-input" className="text-sm font-medium text-foreground block">
                Resource URLs (one per line)
              </label>
              <textarea
                id="add-uris-input"
                placeholder="https://example.com/file.zip&#10;magnet:?xt=urn:btih:..."
                value={urisInput}
                onChange={(e) => setUrisInput(e.target.value)}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full min-h-[120px] bg-muted border border-border rounded-xl p-3 text-foreground text-xs font-mono focus:ring-1 focus:ring-primary focus:outline-none resize-y placeholder:text-slate-700"
              />
              <div className="flex items-center justify-between gap-3 pt-1">
                <div>
                  <p className="text-xs font-semibold text-foreground">Each line is a separate download</p>
                  <p className="text-xs text-muted-foreground">
                    {separateLines
                      ? `Lines are queued separately (up to ${MAX_BATCH_ITEMS} per batch).`
                      : 'Lines are treated as mirrors for a single download.'}
                  </p>
                </div>
                <Switch
                  checked={separateLines}
                  onCheckedChange={setSeparateLines}
                  aria-label="Each line is a separate download"
                  className="data-checked:bg-primary data-unchecked:bg-secondary cursor-pointer"
                />
              </div>
            </TabsContent>

            <TabsContent value="torrent" className="space-y-3">
              <label className="text-sm font-medium text-foreground block">
                Torrent File (.torrent)
              </label>
              <div
                className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-colors flex flex-col items-center justify-center space-y-2 ${
                  torrentDragActive
                    ? 'border-primary bg-primary/10'
                    : 'border-border hover:border-primary/40 bg-muted'
                }`}
                onClick={() => fileInputRef.current?.click()}
                onDragEnter={handleTorrentDragEnter}
                onDragOver={handleTorrentDragOver}
                onDragLeave={handleTorrentDragLeave}
                onDrop={handleTorrentDrop}
              >
                <FileUp className="w-8 h-8 text-muted-foreground" />
                <p className="text-xs text-foreground font-semibold">
                  {torrentName || 'Click to select or drop a torrent file here'}
                </p>
                <p className="text-xs text-muted-foreground">Supports .torrent binary file format (max 10 MiB)</p>
                <input
                  type="file"
                  ref={fileInputRef}
                  accept=".torrent"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
              {torrentSizeWarning && (
                <p className="text-xs text-amber-400">{torrentSizeWarning}</p>
              )}
            </TabsContent>

            {/* Download Location */}
            <div className="space-y-1.5 border-t border-border pt-4">
              <label htmlFor="add-download-dir" className="text-sm font-medium text-foreground block">
                Download To (Optional)
              </label>
              <DownloadDirSelect
                id="add-download-dir"
                value={downloadDir}
                onChange={setDownloadDir}
                allowDefault
              />
            </div>

            {/* Advanced Options */}
            <AdvancedOptionsFields
              open={advancedOpen}
              onOpenChange={setAdvancedOpen}
              state={advanced}
              onChange={setAdvanced}
              errors={advErrors}
              onValidateField={handleValidateField}
              onClearFieldError={handleClearFieldError}
              onReset={() => {
                setAdvanced(INITIAL_ADVANCED_OPTIONS)
                setAdvErrors({})
              }}
              isTorrent={isTorrentTab}
              isBatch={isBatchMode}
              hasMagnetUri={hasMagnetUri}
              fieldRefs={{
                out: outRef,
                headers: headersRef,
                checksum: checksumRef,
                split: splitRef,
                maxConn: maxConnRef,
              }}
            />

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
                  aria-label="Schedule download for later"
                  className="data-checked:bg-primary data-unchecked:bg-secondary cursor-pointer"
                />
              </div>
              {scheduleEnabled && (
                <input
                  type="datetime-local"
                  value={scheduleAt}
                  onChange={(e) => setScheduleAt(e.target.value)}
                  min={formatLocalDatetimeInput()}
                  aria-label="Schedule date and time"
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
              onClick={() => handleOpenChange(false)}
              className="border-border hover:bg-accent text-muted-foreground hover:text-white rounded-xl py-5 px-4 font-semibold text-xs cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="bg-primary hover:brightness-110 text-primary-foreground font-semibold text-xs rounded-xl py-5 px-5 shadow-lg shadow-indigo-950/20 hover:shadow-indigo-950/40 cursor-pointer"
              disabled={busy}
            >
              {busy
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
