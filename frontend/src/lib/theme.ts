export type ThemeMode = 'system' | 'dark' | 'light'
export type AccentColor = 'indigo' | 'emerald' | 'cyan' | 'rose' | 'amber'

const SCHEME_KEY = 'color-scheme'
const ACCENT_KEY = 'accent-color'

export function getStoredTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(SCHEME_KEY)
    if (val === 'light' || val === 'dark') return val
  } catch {
    // ignore storage failures
  }
  return 'system'
}

export function applyTheme(mode: ThemeMode): void {
  const meta = document.querySelector('meta[name="color-scheme"]')
  try {
    if (mode === 'system') {
      localStorage.removeItem(SCHEME_KEY)
    } else {
      localStorage.setItem(SCHEME_KEY, mode)
    }
  } catch {
    // ignore storage failures
  }
  if (meta) {
    meta.setAttribute('content', mode === 'system' ? 'light dark' : mode)
  }
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = mode === 'dark' || (mode === 'system' && prefersDark)
  document.documentElement.classList.toggle('dark', isDark)
  document.documentElement.classList.toggle('light', !isDark)
}

export function getStoredAccent(): AccentColor {
  try {
    const val = localStorage.getItem(ACCENT_KEY)
    if (
      val === 'indigo' ||
      val === 'emerald' ||
      val === 'cyan' ||
      val === 'rose' ||
      val === 'amber'
    ) {
      return val
    }
  } catch {
    // ignore storage failures
  }
  return 'indigo'
}

export function applyAccent(accent: AccentColor): void {
  try {
    localStorage.setItem(ACCENT_KEY, accent)
  } catch {
    // ignore storage failures
  }
  document.documentElement.dataset.accent = accent
}
