import { useEffect, useState } from 'react'
import { Input } from '@/components/ui/input'

export type SpeedUnit = 'B' | 'KB' | 'MB'

const UNIT_FACTOR: Record<SpeedUnit, number> = {
  B: 1,
  KB: 1024,
  MB: 1024 * 1024,
}

function detectBestUnit(bytesPerSec: number): SpeedUnit {
  if (bytesPerSec > 0 && bytesPerSec % (1024 * 1024) === 0) return 'MB'
  if (bytesPerSec > 0 && bytesPerSec % 1024 === 0) return 'KB'
  return bytesPerSec === 0 ? 'MB' : 'B'
}

export interface SpeedLimitInputProps {
  id: string
  label: string
  valueBytes: number
  onChangeBytes: (bytes: number) => void
  placeholder?: string
  hint?: string
  disabled?: boolean
  emptyMeansUnlimited?: boolean
  labelClassName?: string
  defaultUnit?: SpeedUnit
}

export function SpeedLimitInput({
  id,
  label,
  valueBytes,
  onChangeBytes,
  placeholder,
  hint,
  disabled = false,
  emptyMeansUnlimited = false,
  labelClassName = 'text-sm font-medium text-foreground block',
  defaultUnit,
}: SpeedLimitInputProps) {
  const [unit, setUnit] = useState<SpeedUnit>(() =>
    valueBytes > 0 ? detectBestUnit(valueBytes) : (defaultUnit ?? 'MB')
  )

  useEffect(() => {
    if (valueBytes > 0 && valueBytes % UNIT_FACTOR[unit] !== 0) {
      setUnit(detectBestUnit(valueBytes))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueBytes])

  const displayVal: string | number =
    valueBytes === 0
      ? emptyMeansUnlimited
        ? ''
        : 0
      : Math.round((valueBytes / UNIT_FACTOR[unit]) * 100) / 100

  const hintId = hint ? `${id}-hint` : undefined

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={labelClassName}>
        {label}
      </label>
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <div className="flex gap-2">
        <Input
          id={id}
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          disabled={disabled}
          value={displayVal}
          aria-describedby={hintId}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            if (e.target.value.trim() === '') {
              onChangeBytes(0)
              return
            }
            const num = parseFloat(e.target.value)
            if (!Number.isFinite(num) || num <= 0) {
              onChangeBytes(0)
            } else {
              onChangeBytes(Math.round(num * UNIT_FACTOR[unit]))
            }
          }}
          placeholder={placeholder ?? (emptyMeansUnlimited ? 'Unlimited' : '0 = unlimited')}
          className="bg-muted border-border text-foreground rounded-xl focus:ring-primary flex-1 text-xs"
        />
        <select
          aria-label={`${label} unit`}
          disabled={disabled}
          value={unit}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
            setUnit(e.target.value as SpeedUnit)
          }}
          className="w-20 px-2 bg-muted border border-border text-foreground rounded-xl focus:ring-1 focus:ring-primary focus:outline-none text-xs disabled:opacity-50"
        >
          <option value="B">B/s</option>
          <option value="KB">KB/s</option>
          <option value="MB">MB/s</option>
        </select>
      </div>
    </div>
  )
}
