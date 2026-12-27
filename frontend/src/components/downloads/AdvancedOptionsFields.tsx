import { useState, RefObject } from 'react'
import { ChevronDown, Eye, EyeOff, Plus, RotateCcw, Trash2, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SpeedLimitInput } from './SpeedLimitInput'
import {
  AdvancedOptionsState,
  CHECKSUM_ALGORITHMS,
  CHECKSUM_BY_ID,
  HEADER_PRESETS,
  HeaderRow,
  MAX_CONN_PER_SERVER,
  MAX_SPLIT,
  MIN_CONN_PER_SERVER,
  MIN_SPLIT,
  countActiveAdvancedOptions,
  createHeaderRow,
  formatHeaders,
  isSensitiveHeader,
  parseRawHeaders,
} from '@/lib/download-options'

export type AdvancedFieldKey =
  | 'out'
  | 'headers'
  | 'checksum'
  | 'split'
  | 'maxConn'

export type AdvancedOptionErrors = Partial<Record<AdvancedFieldKey, string>>

interface AdvancedOptionsFieldsProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  state: AdvancedOptionsState
  onChange: (next: AdvancedOptionsState) => void
  errors: AdvancedOptionErrors
  onValidateField: (field: AdvancedFieldKey) => void
  onClearFieldError: (field: AdvancedFieldKey) => void
  onReset: () => void
  isTorrent: boolean
  isBatch: boolean
  hasMagnetUri: boolean
  fieldRefs: {
    out: RefObject<HTMLInputElement | null>
    headers: RefObject<HTMLTextAreaElement | HTMLInputElement | null>
    checksum: RefObject<HTMLInputElement | null>
    split: RefObject<HTMLInputElement | null>
    maxConn: RefObject<HTMLInputElement | null>
  }
}

export function AdvancedOptionsFields({
  open,
  onOpenChange,
  state,
  onChange,
  errors,
  onValidateField,
  onClearFieldError,
  onReset,
  isTorrent,
  isBatch,
  hasMagnetUri,
  fieldRefs,
}: AdvancedOptionsFieldsProps) {
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set())

  const activeCount = countActiveAdvancedOptions(state, isTorrent, isBatch)
  const outDisabled = isTorrent || isBatch
  const checksumDisabled = isTorrent || isBatch
  const httpOnlyDisabled = isTorrent
  const selectedChecksumSpec = CHECKSUM_BY_ID[state.checksumAlgo]

  const update = (patch: Partial<AdvancedOptionsState>) => {
    onChange({ ...state, ...patch })
  }

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleRawMode = () => {
    if (!state.rawHeadersMode) {
      update({
        rawHeadersMode: true,
        rawHeadersText: formatHeaders(state.headerRows).join('\n'),
      })
      onClearFieldError('headers')
      return
    }
    const { rows, error } = parseRawHeaders(state.rawHeadersText)
    if (error) {
      onValidateField('headers')
      return
    }
    update({ rawHeadersMode: false, headerRows: rows })
    onClearFieldError('headers')
  }

  const addHeaderRow = (presetName = '') => {
    if (state.rawHeadersMode) {
      const prefix = state.rawHeadersText.trim() ? `${state.rawHeadersText.trimEnd()}\n` : ''
      update({ rawHeadersText: `${prefix}${presetName ? `${presetName}: ` : ''}` })
      onClearFieldError('headers')
      return
    }
    update({ headerRows: [...state.headerRows, createHeaderRow(presetName, '')] })
    onClearFieldError('headers')
  }

  const updateHeaderRow = (id: string, patch: Partial<HeaderRow>) => {
    update({
      headerRows: state.headerRows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    })
    onClearFieldError('headers')
  }

  const removeHeaderRow = (id: string) => {
    update({ headerRows: state.headerRows.filter((row) => row.id !== id) })
    onClearFieldError('headers')
  }

  const describedBy = (...ids: Array<string | undefined | false>) => {
    const joined = ids.filter(Boolean).join(' ')
    return joined || undefined
  }

  return (
    <details
      open={open}
      onToggle={(e) => onOpenChange(e.currentTarget.open)}
      className="border-t border-border pt-4 group/adv"
    >
      <summary className="list-none flex items-center justify-between gap-2 cursor-pointer select-none py-1 text-xs font-bold text-muted-foreground uppercase tracking-wider hover:text-foreground transition-colors rounded-md focus-visible:outline-2 focus-visible:outline-primary">
        <span className="flex items-center gap-1.5">
          <ChevronDown
            aria-hidden="true"
            className="w-4 h-4 shrink-0 -rotate-90 group-open/adv:rotate-0 motion-safe:transition-transform motion-safe:duration-200"
          />
          <span>Advanced Options</span>
          {activeCount > 0 && (
            <span className="ml-1 px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/30 normal-case font-semibold text-[11px] tracking-normal">
              {activeCount} set
            </span>
          )}
        </span>
      </summary>

      <div className="pt-4 space-y-4 text-xs">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              setRevealedIds(new Set())
              onReset()
            }}
            disabled={activeCount === 0}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset options
          </button>
        </div>

        {/* Custom Filename (out) */}
        <div className="space-y-1.5">
          <label htmlFor="adv-out" className="text-xs font-semibold text-foreground block">
            Custom Filename (Optional)
          </label>
          <p id="adv-out-hint" className="text-xs text-muted-foreground">
            {isTorrent
              ? 'Not supported for torrents (uses the torrent file layout).'
              : isBatch
                ? 'Disabled in batch mode (each line would overwrite the same filename).'
                : 'Single filename only — no slashes, leading/trailing dots, or spaces.'}
          </p>
          <Input
            ref={fieldRefs.out}
            id="adv-out"
            type="text"
            disabled={outDisabled}
            value={state.out}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="archive-release.tar.gz"
            aria-invalid={Boolean(!outDisabled && errors.out)}
            aria-describedby={describedBy('adv-out-hint', !outDisabled && errors.out && 'adv-out-error')}
            onChange={(e) => {
              update({ out: e.target.value })
              onClearFieldError('out')
            }}
            onBlur={() => onValidateField('out')}
            className="bg-muted border-border text-foreground font-mono text-xs rounded-xl"
          />
          {!outDisabled && errors.out && (
            <p id="adv-out-error" className="flex items-center gap-1.5 text-xs text-rose-400">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{errors.out}</span>
            </p>
          )}
        </div>

        {/* Custom HTTP Headers */}
        <fieldset disabled={httpOnlyDisabled} className="space-y-2 disabled:opacity-60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend className="text-xs font-semibold text-foreground">
              Custom HTTP Headers (Optional)
            </legend>
            {!httpOnlyDisabled && (
              <button
                type="button"
                onClick={toggleRawMode}
                className="text-xs font-medium text-primary hover:underline cursor-pointer"
              >
                {state.rawHeadersMode ? 'Switch to key–value rows' : 'Raw paste mode'}
              </button>
            )}
          </div>
          <p id="adv-headers-hint" className="text-xs text-muted-foreground">
            {isTorrent
              ? 'HTTP headers only apply to HTTP/FTP downloads.'
              : 'Sent on HTTP/FTP requests. Sensitive values (Authorization, Cookie, Proxy-Authorization, X-API-Key) are masked and cleared on close.'}
          </p>
          {!isTorrent && hasMagnetUri && (
            <p className="text-xs text-amber-400">
              Note: custom HTTP headers are ignored for magnet links.
            </p>
          )}

          {!httpOnlyDisabled && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {HEADER_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => addHeaderRow(preset)}
                    className="px-2 py-1 rounded-lg bg-muted border border-border text-[11px] font-mono text-muted-foreground hover:text-foreground hover:border-primary/40 cursor-pointer"
                  >
                    + {preset}
                  </button>
                ))}
              </div>

              {state.rawHeadersMode ? (
                <textarea
                  ref={fieldRefs.headers as RefObject<HTMLTextAreaElement | null>}
                  id="adv-headers-raw"
                  value={state.rawHeadersText}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={'Referer: https://example.com/\nCookie: session=...'}
                  aria-label="Raw HTTP headers, one per line"
                  aria-invalid={Boolean(errors.headers)}
                  aria-describedby={describedBy('adv-headers-hint', errors.headers && 'adv-headers-error')}
                  onChange={(e) => {
                    update({ rawHeadersText: e.target.value })
                    onClearFieldError('headers')
                  }}
                  onBlur={() => onValidateField('headers')}
                  className="w-full min-h-[88px] bg-muted border border-border rounded-xl p-3 text-foreground text-xs font-mono focus:ring-1 focus:ring-primary focus:outline-none resize-y"
                />
              ) : (
                <div className="space-y-2">
                  {state.headerRows.map((row, idx) => {
                    const sensitive = isSensitiveHeader(row.name)
                    const revealed = revealedIds.has(row.id)
                    return (
                      <div key={row.id} className="flex items-center gap-1.5">
                        <Input
                          ref={idx === 0 ? (fieldRefs.headers as RefObject<HTMLInputElement | null>) : undefined}
                          type="text"
                          value={row.name}
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder="Header name"
                          aria-label={`Header ${idx + 1} name`}
                          onChange={(e) => updateHeaderRow(row.id, { name: e.target.value })}
                          onBlur={() => onValidateField('headers')}
                          className="w-2/5 bg-muted border-border text-foreground font-mono text-xs rounded-xl"
                        />
                        <div className="relative flex-1 min-w-0">
                          <Input
                            type={sensitive && !revealed ? 'password' : 'text'}
                            value={row.value}
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            autoComplete="off"
                            placeholder="Value"
                            aria-label={`Header ${idx + 1} value`}
                            onChange={(e) => updateHeaderRow(row.id, { value: e.target.value })}
                            onBlur={() => onValidateField('headers')}
                            className="bg-muted border-border text-foreground font-mono text-xs rounded-xl pr-8"
                          />
                          {sensitive && (
                            <button
                              type="button"
                              onClick={() => toggleReveal(row.id)}
                              aria-pressed={revealed}
                              aria-label={revealed ? `Hide ${row.name} value` : `Show ${row.name} value`}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove header row ${idx + 1}`}
                          onClick={() => removeHeaderRow(row.id)}
                          className="w-8 h-8 shrink-0 text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    )
                  })}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => addHeaderRow('')}
                    className="border-border text-xs rounded-xl gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add header
                  </Button>
                </div>
              )}

              {errors.headers && (
                <p id="adv-headers-error" className="flex items-center gap-1.5 text-xs text-rose-400">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{errors.headers}</span>
                </p>
              )}
            </>
          )}
        </fieldset>

        {/* Checksum Verification */}
        <div className="space-y-1.5">
          <label htmlFor="adv-checksum-digest" className="text-xs font-semibold text-foreground block">
            Checksum Verification (Optional)
          </label>
          <p id="adv-checksum-hint" className="text-xs text-muted-foreground">
            {isTorrent
              ? 'Torrents already verify integrity using built-in piece hashes.'
              : isBatch
                ? 'Disabled in batch mode (one checksum cannot match multiple files).'
                : selectedChecksumSpec
                  ? `Enter the expected ${selectedChecksumSpec.hexLength}-character hexadecimal ${selectedChecksumSpec.label} digest.`
                  : 'Choose an algorithm to verify the downloaded file integrity via aria2.'}
          </p>
          <div className="flex gap-2">
            <select
              aria-label="Checksum algorithm"
              disabled={checksumDisabled}
              value={state.checksumAlgo}
              onChange={(e) => {
                update({
                  checksumAlgo: e.target.value,
                  ...(e.target.value === 'none' ? { checksumDigest: '' } : {}),
                })
                onClearFieldError('checksum')
              }}
              className="w-32 h-8 px-2 bg-muted border border-border text-foreground rounded-xl text-xs disabled:opacity-50"
            >
              <option value="none">None</option>
              {CHECKSUM_ALGORITHMS.map((spec) => (
                <option key={spec.id} value={spec.id}>
                  {spec.label}
                </option>
              ))}
            </select>
            <Input
              ref={fieldRefs.checksum}
              id="adv-checksum-digest"
              type="text"
              disabled={checksumDisabled || state.checksumAlgo === 'none'}
              value={state.checksumDigest}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={
                selectedChecksumSpec
                  ? `${selectedChecksumSpec.hexLength} hex chars`
                  : 'Select algorithm first'
              }
              aria-invalid={Boolean(!checksumDisabled && errors.checksum)}
              aria-describedby={describedBy(
                'adv-checksum-hint',
                !checksumDisabled && errors.checksum && 'adv-checksum-error'
              )}
              onChange={(e) => {
                update({ checksumDigest: e.target.value })
                onClearFieldError('checksum')
              }}
              onBlur={() => onValidateField('checksum')}
              className="flex-1 bg-muted border-border text-foreground font-mono text-xs rounded-xl"
            />
          </div>
          {!checksumDisabled && errors.checksum && (
            <p id="adv-checksum-error" className="flex items-center gap-1.5 text-xs text-rose-400">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{errors.checksum}</span>
            </p>
          )}
        </div>

        {/* Splits & Max Connections per Server */}
        <div className="space-y-1.5">
          <p id="adv-conn-hint" className="text-xs text-muted-foreground">
            {isTorrent
              ? 'Splits and connections-per-server apply to HTTP/FTP downloads only.'
              : `Leave blank for aria2 defaults. aria2 caps connections per server at ${MAX_CONN_PER_SERVER}.`}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="adv-split" className="text-xs font-semibold text-foreground block">
                Splits ({MIN_SPLIT}–{MAX_SPLIT})
              </label>
              <Input
                ref={fieldRefs.split}
                id="adv-split"
                type="number"
                inputMode="numeric"
                min={MIN_SPLIT}
                max={MAX_SPLIT}
                step={1}
                disabled={httpOnlyDisabled}
                value={state.split}
                placeholder="Default"
                aria-invalid={Boolean(!httpOnlyDisabled && errors.split)}
                aria-describedby={describedBy('adv-conn-hint', !httpOnlyDisabled && errors.split && 'adv-split-error')}
                onChange={(e) => {
                  update({ split: e.target.value })
                  onClearFieldError('split')
                }}
                onBlur={() => onValidateField('split')}
                className="bg-muted border-border text-foreground text-xs rounded-xl"
              />
              {!httpOnlyDisabled && errors.split && (
                <p id="adv-split-error" className="flex items-center gap-1.5 text-xs text-rose-400">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{errors.split}</span>
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="adv-max-conn" className="text-xs font-semibold text-foreground block">
                Connections / Server ({MIN_CONN_PER_SERVER}–{MAX_CONN_PER_SERVER})
              </label>
              <Input
                ref={fieldRefs.maxConn}
                id="adv-max-conn"
                type="number"
                inputMode="numeric"
                min={MIN_CONN_PER_SERVER}
                max={MAX_CONN_PER_SERVER}
                step={1}
                disabled={httpOnlyDisabled}
                value={state.maxConn}
                placeholder="Default"
                aria-invalid={Boolean(!httpOnlyDisabled && errors.maxConn)}
                aria-describedby={describedBy('adv-conn-hint', !httpOnlyDisabled && errors.maxConn && 'adv-max-conn-error')}
                onChange={(e) => {
                  update({ maxConn: e.target.value })
                  onClearFieldError('maxConn')
                }}
                onBlur={() => onValidateField('maxConn')}
                className="bg-muted border-border text-foreground text-xs rounded-xl"
              />
              {!httpOnlyDisabled && errors.maxConn && (
                <p id="adv-max-conn-error" className="flex items-center gap-1.5 text-xs text-rose-400">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{errors.maxConn}</span>
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Per-Task Speed Limits */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SpeedLimitInput
            id="adv-max-dl-limit"
            label="Max Download Speed"
            valueBytes={state.maxDownloadLimit}
            onChangeBytes={(bytes) => update({ maxDownloadLimit: bytes })}
            emptyMeansUnlimited
            placeholder="Default / Unlimited"
            labelClassName="text-xs font-semibold text-foreground block"
            defaultUnit="MB"
          />
          <SpeedLimitInput
            id="adv-max-ul-limit"
            label="Max Upload Speed"
            hint={isTorrent ? undefined : 'Applies to BitTorrent / magnet seeding.'}
            valueBytes={state.maxUploadLimit}
            onChangeBytes={(bytes) => update({ maxUploadLimit: bytes })}
            emptyMeansUnlimited
            placeholder="Default / Unlimited"
            labelClassName="text-xs font-semibold text-foreground block"
            defaultUnit="KB"
          />
        </div>
      </div>
    </details>
  )
}
