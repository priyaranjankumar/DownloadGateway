import { FolderOpen, Loader2 } from 'lucide-react'
import { useFolderList } from '@/hooks/use-files'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface DownloadDirSelectProps {
  id?: string
  value: string
  onChange: (value: string) => void
  allowDefault?: boolean
  defaultLabel?: string
  placeholder?: string
  disabled?: boolean
}

export function DownloadDirSelect({
  id,
  value,
  onChange,
  allowDefault = true,
  defaultLabel = 'Default (/downloads)',
  placeholder,
  disabled = false,
}: DownloadDirSelectProps) {
  const { data: dirGroupsRaw, isLoading: foldersLoading } = useFolderList()
  const dirGroups = (Array.isArray(dirGroupsRaw) ? dirGroupsRaw : []).filter((g) => g && g.root)

  if (foldersLoading) {
    return (
      <div className="flex items-center gap-2 bg-muted border border-border rounded-xl p-3 text-xs text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading folders…
      </div>
    )
  }

  const selectValue = allowDefault ? value || '__default__' : value || ''

  return (
    <Select
      value={selectValue}
      disabled={disabled}
      onValueChange={(v) => {
        if (!v || (allowDefault && v === '__default__')) {
          onChange('')
        } else {
          onChange(v)
        }
      }}
    >
      <SelectTrigger
        id={id}
        className="w-full bg-muted border-border text-foreground rounded-xl py-5 text-xs hover:bg-muted cursor-pointer"
      >
        <FolderOpen className="w-4 h-4 text-muted-foreground shrink-0" />
        <SelectValue placeholder={placeholder ?? (allowDefault ? defaultLabel : 'Select folder…')}>
          {(val: unknown) => {
            if (!val || (allowDefault && val === '__default__')) {
              return allowDefault ? defaultLabel : (placeholder ?? 'Select folder…')
            }
            return String(val)
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="bg-card border-border text-foreground rounded-xl">
        {allowDefault && (
          <SelectItem
            value="__default__"
            className="text-sm rounded-lg focus:bg-primary/20 focus:text-foreground cursor-pointer"
          >
            {defaultLabel}
          </SelectItem>
        )}
        {dirGroups.map((group, idx) => (
          <SelectGroup key={group.root}>
            {(allowDefault || idx > 0) && <SelectSeparator />}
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
  )
}
